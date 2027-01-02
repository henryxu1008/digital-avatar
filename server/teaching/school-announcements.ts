import type {Pool,PoolClient} from 'pg';
import {inTransaction} from './db.ts';
import {noticeAuthority as authority} from './school-notice-authority.ts';
import {promoteNoticeUpload,resourceFileInfo} from './resource-uploads.ts';
import {noticeMime,noticeFile} from '../../shared/school-notice-media.ts';
import {fail,type Actor} from './context.ts';
import type {PublishInput,MarkNotices} from '../../shared/school-announcements.ts';
const versions='teaching.school_announcement_versions',reads='teaching.school_announcement_reads';
const advisory=(c:PoolClient,key:string[])=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['campus-notice',...key])]);
const links='teaching.school_announcement_files';
async function attachments(c:PoolClient,iss:string,id:string,version:number):Promise<string[]>{
 const {rows}=await c.query<{file_id:string}>(`SELECT file_id FROM ${links} WHERE (iss,id,version)=($1,$2,$3) ORDER BY ordinal`,[iss,id,version]);
 return rows.map(r=>r.file_id);
}
export function listNotices(pool:Pool,a:Actor,page:number){
 return inTransaction(pool,async c=>{
  await authority(c,a);
  const {rows:[result]}=await c.query(`WITH latest AS (SELECT DISTINCT ON(id) * FROM ${versions}
    WHERE iss=$1 ORDER BY id,version DESC), visible AS (
    SELECT l.id,l.version,l.status,l.title,l.content,l.audience,l.created_at AS "updatedAt",l.iss,
     EXISTS(SELECT FROM ${reads} r WHERE (r.iss,r.id,r.version,r.account_id)=(l.iss,l.id,l.version,$2)) AS read
    FROM latest l WHERE l.status<>'删除' AND ($3='管理端' OR (l.status='已发布' AND l.audience IN ('全部',$3)))),
   slice AS (SELECT * FROM visible ORDER BY "updatedAt" DESC,id LIMIT 100 OFFSET $4)
   SELECT (SELECT count(*)::int FROM visible) AS total,(SELECT count(*)::int FROM visible WHERE NOT read) AS unread,coalesce(jsonb_agg((to_jsonb(s)-'iss')||jsonb_build_object('media',
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'size',f.size_bytes,'sha256',f.sha256) ORDER BY v.ordinal),'[]')
     FROM ${links} v JOIN teaching.resource_files f ON (f.iss,f.id)=(v.iss,v.file_id)
     WHERE (v.iss,v.id,v.version)=(s.iss,s.id,s.version))) ORDER BY s."updatedAt" DESC,s.id)
    FILTER(WHERE s.id IS NOT NULL),'[]'::jsonb) AS items FROM slice s`,[a.iss,a.sub,a.role,(page-1)*100]);
  return {...result,items:result.items.map((r:{media:{name:string}[]})=>({...r,media:r.media.map(f=>noticeFile.parse({...f,kind:noticeMime(f.name).split('/')[0]}))})),page};
 });
}
export function saveNotice(pool:Pool,a:Actor,requestId:string,body:PublishInput){
 return inTransaction(pool,async c=>{
  await authority(c,a,true);
  if(body.status==='删除'&&body.attachmentIds?.length)fail(400,'删除草稿不能附加文件。');
  await advisory(c,[a.iss,'request',a.sub,requestId]);await advisory(c,[a.iss,'notice',body.id]);
  const {rows:[seen]}=await c.query('SELECT * FROM '+versions+' WHERE iss=$1 AND actor_id=$2 AND request_id=$3',[a.iss,a.sub,requestId]);
  if(seen){
   const prev=await attachments(c,a.iss,body.id,body.expectedVersion),ids=body.attachmentIds??prev;
   if(JSON.stringify(await attachments(c,a.iss,seen.id,seen.version))!==JSON.stringify(body.status==='删除'?[]:ids))fail(409,'公告附件与原操作不一致。');
   if(seen.id!==body.id||seen.version!==body.expectedVersion+1||seen.status!==body.status||seen.audience!==body.audience||seen.title!==body.title||seen.content!==body.content)
    fail(409,'此操作编号已经用于另一项公告修改。');
   return {id:body.id,version:seen.version};
  }
  const {rows:[old]}=await c.query('SELECT version,status FROM '+versions+' WHERE iss=$1 AND id=$2 ORDER BY version DESC LIMIT 1',[a.iss,body.id]);
  if(old?.status==='删除'||(old?.version??0)!==body.expectedVersion)fail(409,'公告版本已变化，请刷新列表后重试。');
  if((body.status==='删除'&&old?.status!=='草稿')||(!old&&body.status==='已停用')||
   (body.status==='草稿'&&old&&old.status!=='草稿')||(body.status==='已停用'&&old?.status==='草稿'))
   fail(409,'此公告状态不允许该操作。');
  const prev=await attachments(c,a.iss,body.id,body.expectedVersion),ids=body.attachmentIds??prev;
  // A current attachment may be kept by another operator. A new one must be
  // this operator's pending private upload, never an unrelated ready file.
  if(body.status!=='删除')for(const id of ids.filter(id=>!prev.includes(id)).sort())await promoteNoticeUpload(c,a,id);
  const version=body.expectedVersion+1;
  await c.query('INSERT INTO '+versions+'(iss,id,version,actor_id,request_id,status,audience,title,content) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
   [a.iss,body.id,version,a.sub,requestId,body.status,body.audience,body.title,body.content]);
  if(body.status!=='删除'&&ids.length)await c.query(`INSERT INTO ${links}(iss,id,version,ordinal,file_id) SELECT $1,$2,$3,ord-1,f FROM unnest($4::uuid[]) WITH ORDINALITY q(f,ord)`,[a.iss,body.id,version,ids]);
  return {id:body.id,version};
 });
}
export function noticeOriginal(pool:Pool,a:Actor,id:string,version:number,fileId:string){
 return inTransaction(pool,async c=>{
  await authority(c,a);await advisory(c,[a.iss,'notice',id]);
  const {rowCount}=await c.query(`SELECT 1 FROM (SELECT version,status,audience FROM ${versions}
    WHERE iss=$1 AND id=$2 ORDER BY version DESC LIMIT 1) latest
   JOIN ${links} l ON (l.iss,l.id,l.version,l.file_id)=($1,$2,latest.version,$4)
   WHERE latest.version=$3 AND latest.status<>'删除' AND ($5='管理端' OR latest.status='已发布' AND latest.audience IN ('全部',$5))`,
   [a.iss,id,version,fileId,a.role]);
  if(!rowCount)fail(404,'此版本的公告附件不可用。');
  const f=await resourceFileInfo(c,a.iss,fileId);
  if(f.purpose!=='announcement')fail(404,'此版本的公告附件不可用。');
  return f;
 });
}
export function acknowledgeNotices(pool:Pool,a:Actor,body:MarkNotices){
 return inTransaction(pool,async c=>{
  await authority(c,a);if(a.role==='管理端')fail(403,'只有师生接收端可以确认已读。');
  const items=[...body.items].sort((x,y)=>x.id.localeCompare(y.id));
  if(new Set(items.map(v=>v.id)).size!==items.length)fail(400,'同一公告不能重复出现。');
  for(const v of items)await advisory(c,[a.iss,'notice',v.id]);
  const ids=items.map(v=>v.id),revs=items.map(v=>v.version);
  const {rows:[check]}=await c.query(`WITH requested AS (SELECT * FROM unnest($3::uuid[],$4::int[]) q(id,version)),
   latest AS (SELECT DISTINCT ON(id) id,version,status,audience FROM ${versions} WHERE iss=$1 AND id=ANY($3) ORDER BY id,version DESC)
   SELECT count(*)::int AS n FROM requested JOIN latest USING (id,version) WHERE latest.status='已发布' AND latest.audience IN ('全部',$2)`,[a.iss,a.role,ids,revs]);
  if(check.n!==ids.length)fail(409,'所见公告版本或受众已变化，请刷新通知。');
  await c.query(`INSERT INTO ${reads}(iss,id,version,account_id) SELECT $1,id,version,$2 FROM unnest($3::uuid[],$4::int[]) q(id,version) ON CONFLICT DO NOTHING`,[a.iss,a.sub,ids,revs]);
  return {count:ids.length};
 });
}
