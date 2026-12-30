import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {
 AvatarCommand,AvatarFields,AvatarList,AvatarReceipt,AvatarSource,PrivateAvatar,TeachingCapabilities,
} from '../../shared/avatar-api.ts';
import {fail,type Actor} from './context.ts';
import {inTransaction,lockSchool} from './db.ts';
import {digest} from './digest.ts';

const missing=()=>fail(404,'私人分身不存在。');
const personal=(actor:Actor)=>actor.role==='学生端'||actor.role==='教师端';
function owner(actor:Actor){
 if(!personal(actor))fail(403,'仅师生可使用私人分身。');
 return [actor.iss,actor.sub,actor.role];
}

// Recheck the live account, and any bound OIDC session, under the same roster
// lock for reads, receipt lookups and writes. Private text has no course ACL.
export function capabilities(pool:Pool,actor:Actor):Promise<TeachingCapabilities>{
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  return {role:actor.role,privateAvatars:personal(actor)};
 });
}

type AvatarRow=Omit<PrivateAvatar,'updatedAt'>&{updatedAt:Date|string};
const project=(row:AvatarRow):PrivateAvatar=>({...row,updatedAt:new Date(row.updatedAt).toISOString()});
const owned='a.iss=$1 AND a.owner_id=$2 AND a.owner_role=$3';
const selectAvatar=`
 SELECT a.id AS "avatarId",a.revision,a.archived,v.created_at AS "updatedAt",
  NOT a.archived AND a.id=(SELECT a.id FROM teaching.avatars a
    WHERE ${owned} AND NOT a.archived ORDER BY a.created_at,a.id LIMIT 1) AS "primary",
  v.name,v.intro,v.identity,v.style,v.values_text AS "values",v.boundaries
 FROM teaching.avatars a JOIN teaching.avatar_revisions v
  ON v.iss=a.iss AND v.avatar_id=a.id AND v.revision=a.revision
 WHERE ${owned}`;

export function listAvatars(pool:Pool,actor:Actor,archived:boolean,page:number,pageSize:number):Promise<AvatarList>{
 return inTransaction(pool,async client=>{
  const params=[...owner(actor),archived];
  await lockSchool(client,actor);
  // Count and page from the same snapshot, including an empty final page.
  const {rows:[row]}=await client.query<{items:AvatarRow[];total:number}>(`
   SELECT count(*)::int AS total,ARRAY(
    SELECT to_jsonb(item)
    FROM (${selectAvatar} AND a.archived=$4 ORDER BY a.created_at,a.id LIMIT $5 OFFSET $6) AS item
   ) AS items
   FROM teaching.avatars a WHERE ${owned} AND a.archived=$4`,
   [...params,pageSize,(page-1)*pageSize]);
  return {items:row.items.map(project),total:row.total,page,pageSize};
 });
}

// Caller has checked the current school account in this transaction.
export async function readPrivateAvatar(client:PoolClient,actor:Actor,avatarId:string):Promise<PrivateAvatar>{
 const {rows}=await client.query<AvatarRow>(selectAvatar+' AND a.id=$4 AND NOT a.archived',[...owner(actor),avatarId]);
 return project(rows[0]??missing());
}
export function getAvatar(pool:Pool,actor:Actor,avatarId:string):Promise<PrivateAvatar>{
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  return readPrivateAvatar(client,actor,avatarId);
 });
}

async function readReceipt(client:PoolClient,actor:Actor,requestId:string,checksum?:string):Promise<AvatarReceipt>{
 const {rows:[row]}=await client.query<{avatar_id:string;revision:number;digest:string}>(`
  SELECT r.avatar_id,r.revision,r.digest FROM teaching.avatar_receipts r
  JOIN teaching.avatars a ON a.iss=r.iss AND a.id=r.avatar_id
  WHERE ${owned} AND r.actor_id=$2 AND r.actor_role=$3 AND r.request_id=$4`,[...owner(actor),requestId]);
 if(!row)fail(404,'私人分身回执不存在。');
 if(checksum!==undefined&&row.digest!==checksum)fail(409,'请求编号已用于其他分身操作，请核对原回执。');
 return {requestId,avatarId:row.avatar_id,revision:row.revision};
}

export function getAvatarReceipt(pool:Pool,actor:Actor,requestId:string){
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  return readReceipt(client,actor,requestId);
 });
}

// A new import request can refer to an already imported source. Only its
// original version counts, even if the owner has since edited or archived it.
async function bindSource(client:PoolClient,actor:Actor,source:AvatarSource,avatarId:string,checksum:string){
 const params=[...owner(actor),source.space,source.legacyId];
 const claim=await client.query(`
  INSERT INTO teaching.avatars(iss,owner_id,owner_role,source_space,legacy_id,id,source_digest,revision)
  VALUES ($1,$2,$3,$4,$5,$6,$7,1)
  ON CONFLICT (iss,owner_id,owner_role,source_space,legacy_id) DO NOTHING`,[...params,avatarId,checksum]);
 if(claim.rowCount)return {avatarId,reused:false};
 const {rows:[original]}=await client.query<{id:string;source_digest:string}>(`
  SELECT id,source_digest FROM teaching.avatars a WHERE ${owned} AND source_space=$4 AND legacy_id=$5`,params);
 if(original?.source_digest!==checksum)fail(409,'同一来源的分身文本已变化，请核对后再编辑。');
 return {avatarId:original.id,reused:true};
}

export function executeAvatar(pool:Pool,actor:Actor,requestId:string,command:AvatarCommand):Promise<AvatarReceipt>{
 return inTransaction(pool,async client=>{
  const identity=owner(actor);
  await lockSchool(client,actor);
  const checksum=digest(command);
  const expected=command.body.expectedRevision;
  const source=command.kind==='create'?command.body.source:undefined;
  const target=command.kind==='create'?randomUUID():command.avatarId;
  const {avatarId,reused}=source
   ?await bindSource(client,actor,source,target,checksum)
   :{avatarId:target,reused:false};
  // Claim before CAS: a lost reply must replay the original receipt even if
  // another device has already changed this object. All failures roll back.
  const revision=expected+1;
  const claim=await client.query(`
   INSERT INTO teaching.avatar_receipts(iss,actor_id,actor_role,request_id,kind,digest,avatar_id,revision)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (iss,actor_id,actor_role,request_id) DO NOTHING`,
   [...identity,requestId,command.kind,checksum,avatarId,revision]);
  if(!claim.rowCount)return readReceipt(client,actor,requestId,checksum);
  const result={requestId,avatarId,revision};
  if(reused)return result;
  const archived=command.kind==='archive';
  let fields:AvatarFields;
  if(command.kind==='create'){
   fields=command.body;
   if(!source)await client.query(`
    INSERT INTO teaching.avatars(iss,owner_id,owner_role,id,revision) VALUES ($1,$2,$3,$4,1)`,[...identity,avatarId]);
  }else{
   const {rows:[current]}=await client.query<{revision:number;archived:boolean}>(`
    SELECT revision,archived FROM teaching.avatars a WHERE ${owned} AND a.id=$4 FOR NO KEY UPDATE`,
    [...identity,avatarId]);
   if(!current)return missing();
   if(current.revision!==expected||current.archived!==(command.kind==='restore'))
    fail(409,'私人分身已变更，请刷新并核对当前版本。');
   if(command.kind==='save')fields=command.body;
   else{
    const {rows}=await client.query<AvatarFields>(`
     SELECT name,intro,identity,style,values_text AS "values",boundaries FROM teaching.avatar_revisions
     WHERE iss=$1 AND avatar_id=$2 AND revision=$3`,[actor.iss,avatarId,expected]);
    fields=rows[0]??missing();
   }
   await client.query('UPDATE teaching.avatars SET revision=$3,archived=$4 WHERE iss=$1 AND id=$2',
    [actor.iss,avatarId,revision,archived]);
  }
  await client.query(`
   INSERT INTO teaching.avatar_revisions(iss,avatar_id,revision,archived,name,intro,identity,style,values_text,boundaries)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
   [actor.iss,avatarId,revision,archived,fields.name,fields.intro,fields.identity,fields.style,fields.values,fields.boundaries]);
  return result;
 });
}
