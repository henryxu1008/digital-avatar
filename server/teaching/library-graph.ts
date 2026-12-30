import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {
 saveLibrarySchema,type LibraryCommand,type LibraryGraph,type LibraryList,type LibraryReceipt,
 type LibraryScope,type LibrarySummary,type LibraryVersions,type SaveLibrary,
} from '../../shared/library-api.ts';
import {parseModel} from '../../shared/knowledge-model.ts';
import {digest} from './commands.ts';
import {requireResourceFile,resourceFileInfo} from './resource-uploads.ts';
import {fail,knowledgeAdmin,type Actor} from './context.ts';
import {account,inTransaction,lockSchool,snapshot} from './db.ts';

const missing=()=>fail(404,'知识库不存在。');
type PublicationCheck=((text:string)=>boolean)&{cacheKey?:object;fingerprint?:string};
export type PublicationPolicy=(client?:PoolClient)=>PublicationCheck|undefined|Promise<PublicationCheck|undefined>;
type SummaryRow=Omit<LibrarySummary,'updatedAt'>&{created_at:Date};
const summary=({created_at,...row}:SummaryRow):LibrarySummary=>({...row,updatedAt:created_at.toISOString()});

type VisibleBody=Pick<SaveLibrary,'entries'|'entities'>;
const publicEntries=`jsonb_path_query_array(v.entries,'$[*] ? (@.enabled == true)')`;
function restrictedBody({entries,entities}:VisibleBody,blocked:PublicationCheck){
 return entries.some(e=>e.enabled&&(blocked(e.title)||blocked(e.content)))
  ||entities.some(e=>blocked(e.name)||blocked(e.description)||!!e.keyword&&blocked(e.keyword));
}

function restricted(fields:LibraryGraph|SaveLibrary,blocked:PublicationCheck){
 const entities='model' in fields?fields.model.entities:fields.entities;
 return blocked(fields.name)||blocked(fields.intro)
  ||restrictedBody({entries:fields.entries,entities},blocked);
}

// Only reuse verdicts when the caller provides the same immutable policy
// snapshot. Scope checks always run in PostgreSQL, including on a cache hit.
const publicationCache=new WeakMap<object,Map<string,boolean>>();
async function filterCatalog(client:PoolClient,iss:string,rows:SummaryRow[],blocked:PublicationCheck){
 const {cacheKey}=blocked;
 let cache=cacheKey&&publicationCache.get(cacheKey);
 if(cacheKey&&!cache){
  cache=new Map();
  publicationCache.set(cacheKey,cache);
 }
 const approved=new Set<string>(),pending:SummaryRow[]=[];
 const key=(row:Pick<SummaryRow,'libraryId'|'revision'>)=>JSON.stringify([iss,row.libraryId,row.revision]);
 for(const row of rows){
  if(blocked(row.name)||blocked(row.intro))continue;
  const verdict=cache?.get(key(row));
  if(verdict===undefined)pending.push(row);
  else if(verdict)approved.add(row.libraryId);
 }
 // Entries can be several MiB. Fetch only cache misses in small batches,
 // pinned to the exact school and versions from this read's catalog cursor.
 for(let i=0;i<pending.length;i+=4){
  const batch=pending.slice(i,i+4);
  const result=await client.query<VisibleBody&{libraryId:string;revision:number}>(`
   SELECT v.library_id AS "libraryId",v.revision,v.entities,${publicEntries} AS entries
   FROM teaching.library_versions v
   JOIN unnest($2::uuid[],$3::int[]) AS selected(library_id,revision) USING (library_id,revision)
   WHERE v.iss=$1 AND v.enabled AND v.visibility='public'`,
   [iss,batch.map(r=>r.libraryId),batch.map(r=>r.revision)]);
  for(const body of result.rows){
   const allowed=!restrictedBody(body,blocked);
   if(allowed)approved.add(body.libraryId);
   if(cache){
    if(cache.size>=4096)cache.delete(cache.keys().next().value!);
    cache.set(key(body),allowed);
   }
  }
 }
 return rows.filter(row=>approved.has(row.libraryId));
}

function principal(actor:Actor){
 if(actor.role!=='学生端'&&actor.role!=='教师端'&&!knowledgeAdmin(actor))return missing();
 return [actor.iss,actor.sub,actor.role];
}

// Parameters 1–3 always describe the current, verified campus identity.
// Official publication grants read access only to the current version.
const manager=`((l.scope='personal' AND l.owner_id=$2 AND l.owner_role=$3)
 OR (l.scope='official' AND $3='管理端'))`;
const published=`(l.scope='official' AND $3 IN ('学生端','教师端') AND v.enabled AND v.visibility='public')`;

async function managedLibrary(client:PoolClient,actor:Actor,libraryId:string,lock=false){
 const {rows}=await client.query<{scope:LibraryScope;revision:number}>(`
  SELECT l.scope,l.revision FROM teaching.libraries l
  WHERE l.iss=$1 AND l.id=$4 AND ${manager} ${lock?'FOR NO KEY UPDATE':''}`,[...principal(actor),libraryId]);
 return rows[0]??missing();
}

export function listLibraries(pool:Pool,actor:Actor,scope:LibraryScope,page:number,pageSize:number,policy?:PublicationPolicy):Promise<LibraryList>{
 return snapshot(pool,async client=>{
  const params=[...principal(actor),scope];
  if(scope==='personal'&&actor.role==='管理端')return missing();
  await account(client,actor);
  const from=`FROM teaching.libraries l
   JOIN teaching.library_versions v ON v.iss=l.iss AND v.library_id=l.id AND v.revision=l.revision
   WHERE l.iss=$1 AND l.scope=$4 AND (l.scope<>'personal' OR v.enabled) ${scope==='official'?'AND NOT v.archived':''} AND (${manager} OR ${published})`;
  const query=`
   SELECT l.id AS "libraryId",l.scope,l.revision,v.name,v.intro,v.enabled,v.visibility,v.created_at,
    ${manager} AS "canEdit",v.entity_count AS "entityCount",v.relation_count AS "relationCount",
    CASE WHEN ${manager} THEN v.entry_count ELSE v.enabled_entry_count END AS "entryCount"
   ${from} ORDER BY v.created_at DESC,l.id`;
  const offset=(page-1)*pageSize;
  const blocked=scope==='official'&&actor.role!=='管理端'&&await policy?.(client);
  if(blocked){
   // Apply the same policy as detail reads before pagination and counting.
   await client.query('DECLARE library_catalog NO SCROLL CURSOR FOR '+query,params);
   let total=0;
   const items:LibrarySummary[]=[];
   for(;;){
    const {rows}=await client.query<SummaryRow>('FETCH FORWARD 200 FROM library_catalog');
    for(const row of await filterCatalog(client,actor.iss,rows,blocked)){
     if(total>=offset&&items.length<pageSize)items.push(summary(row));
     total++;
    }
    if(rows.length<200)break;
   }
   return {items,page,pageSize,total};
  }
  const count=await client.query<{total:number}>('SELECT count(*)::int AS total '+from,params);
  const {rows}=await client.query<SummaryRow>(query+' LIMIT $5 OFFSET $6',[...params,pageSize,offset]);
  return {items:rows.map(summary),page,pageSize,total:count.rows[0].total};
 });
}

async function loadLibrary(client:PoolClient,actor:Actor,libraryId:string,revision?:number):Promise<LibraryGraph>{
 const {rows}=await client.query<Omit<LibraryGraph,'model'>&LibraryGraph['model']>(`
  SELECT l.id AS "libraryId",l.scope,v.name,v.intro,v.enabled,v.visibility,
   (${manager} AND $5::int IS NULL) AS "canEdit",v.revision,v.entities,v.relations,
   CASE WHEN ${manager} THEN v.entries ELSE ${publicEntries} END AS entries
  FROM teaching.libraries l JOIN teaching.library_versions v
   ON v.iss=l.iss AND v.library_id=l.id AND v.revision=coalesce($5::int,l.revision)
  WHERE l.iss=$1 AND l.id=$4 AND (${manager} OR ($5::int IS NULL AND ${published}))`,
  [...principal(actor),libraryId,revision??null]);
 if(!rows.length)return missing();
 const {revision:version,entities,relations,...fields}=rows[0];
 // Public text is publishable independently of the private original.
 if(actor.role!=='管理端')fields.entries=fields.entries.map(({id,title,content,enabled})=>({id,title,content,enabled}));
 return {...fields,model:{revision:version,entities,relations}};
}

// Resource publication must apply exactly the same checks as a graph read,
// in the same transaction as the version/attachment lookup.
export async function publishedLibraryAllowed(client:PoolClient,actor:Actor,libraryId:string,revision:number,blocked:PublicationCheck){
 const graph=await loadLibrary(client,actor,libraryId);
 return graph.scope==='official'&&graph.model.revision===revision&&!restricted(graph,blocked);
}

export function getLibraryGraph(pool:Pool,actor:Actor,libraryId:string,revision?:number,policy?:PublicationPolicy):Promise<LibraryGraph>{
 return snapshot(pool,async client=>{
  principal(actor);
  await account(client,actor);
  const graph=await loadLibrary(client,actor,libraryId,revision);
  const blocked=graph.scope==='official'&&actor.role!=='管理端'&&await policy?.(client);
  if(blocked&&restricted(graph,blocked))return missing();
  return graph;
 });
}

export function officialOriginal(pool:Pool,actor:Actor,libraryId:string,revision:number,fileId:string){
 return inTransaction(pool,async client=>{
  if(!knowledgeAdmin(actor))return missing();
  await lockSchool(client,actor);
  const graph=await loadLibrary(client,actor,libraryId);
  if(graph.scope!=='official'||graph.model.revision!==revision||!graph.entries.some(e=>e.file?.fileId===fileId))return missing();
  return resourceFileInfo(client,actor.iss,fileId);
 });
}

export function libraryVersions(pool:Pool,actor:Actor,libraryId:string,page:number,pageSize:number):Promise<LibraryVersions>{
 return snapshot(pool,async client=>{
  principal(actor);
  await account(client,actor);
  const current=await managedLibrary(client,actor,libraryId);
  const {rows}=await client.query<{
   revision:number;created_at:Date;author:string;entity_count:number;relation_count:number;restored_from:number|null;
   name:string;visibility:SaveLibrary['visibility'];enabled:boolean;entry_count:number;
  }>(`
   SELECT revision,created_at,author,entity_count,relation_count,restored_from,name,visibility,enabled,entry_count
   FROM teaching.library_versions WHERE iss=$1 AND library_id=$2
   ORDER BY revision DESC LIMIT $3 OFFSET $4`,[actor.iss,libraryId,pageSize,(page-1)*pageSize]);
  const items=rows.map(r=>({
   name:r.name,visibility:r.visibility,enabled:r.enabled,entryCount:r.entry_count,
   revision:r.revision,author:r.author,createdAt:r.created_at.toISOString(),
   entityCount:r.entity_count,relationCount:r.relation_count,...(r.restored_from?{restoredFrom:r.restored_from}:{})
  }));
  return {libraryId,page,pageSize,total:current.revision,items};
 });
}

async function readReceipt(client:PoolClient,actor:Actor,requestId:string,checksum?:string):Promise<LibraryReceipt>{
 const {rows}=await client.query<{library_id:string;revision:number;digest:string}>(`
  SELECT r.library_id,r.revision,r.digest FROM teaching.library_receipts r
  JOIN teaching.libraries l ON l.iss=r.iss AND l.id=r.library_id
  WHERE r.iss=$1 AND r.actor_id=$2 AND r.actor_role=$3 AND r.request_id=$4 AND ${manager}`,
  [...principal(actor),requestId]);
 const row=rows[0];
 if(!row)fail(404,'知识库回执不存在。');
 if(checksum!==undefined&&row.digest!==checksum)fail(409,'此请求编号已用于其他内容，请核对原回执。');
 return {requestId,libraryId:row.library_id,revision:row.revision};
}

export function getLibraryReceipt(pool:Pool,actor:Actor,requestId:string):Promise<LibraryReceipt>{
 return snapshot(pool,async client=>{
  principal(actor);
  await account(client,actor);
  return readReceipt(client,actor,requestId);
 });
}

async function validatedDraft(client:PoolClient,actor:Actor,command:LibraryCommand):Promise<SaveLibrary>{
 let input:SaveLibrary;
 if(command.kind==='restore'){
  const {scope,name,intro,enabled,entries,model}=await loadLibrary(client,actor,command.libraryId,command.body.revision);
  // Restoring an older publication must never silently re-publish it.
  input={scope,name,intro,enabled,entries,visibility:'internal',expectedRevision:command.body.expectedRevision,
   entities:model.entities,relations:model.relations};
 }else input=command.body;
 const result=saveLibrarySchema.safeParse(input);
 if(!result.success)fail(400,'知识库资料或图谱格式无效。');
 const {expectedRevision,entities,relations}=result.data;
 try{
  const model=parseModel({revision:expectedRevision,entities,relations});
  return {...result.data,entities:model.entities,relations:model.relations};
 }catch(error){fail(400,error instanceof Error?error.message:'知识图谱数据格式无效。')}
}

export function executeLibrary(pool:Pool,actor:Actor,requestId:string,command:LibraryCommand,policy?:PublicationPolicy):Promise<LibraryReceipt>{
 return inTransaction(pool,async client=>{
  const identity=principal(actor);
  await lockSchool(client,actor);
  const scope=actor.role==='管理端'?'official':'personal';
  if(command.kind!=='restore'&&command.body.scope!==scope)return missing();
  const libraryId=command.kind==='create'?randomUUID():command.libraryId;
  const current=command.kind==='create'?0:(await managedLibrary(client,actor,libraryId,true)).revision;
  const revision=command.kind==='save'&&command.body.reindex?current:current+1,checksum=digest(command);
  // Claim before checking the expected revision. A waiting retry must receive
  // the original result even if later publications have advanced the library.
  const claim=await client.query(`
   INSERT INTO teaching.library_receipts(iss,actor_id,actor_role,request_id,kind,digest,library_id,revision)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (iss,actor_id,actor_role,request_id) DO NOTHING`,
   [...identity,requestId,command.kind,checksum,libraryId,revision]);
  if(!claim.rowCount)return readReceipt(client,actor,requestId,checksum);
  if(current!==command.body.expectedRevision)fail(409,'知识库已更新，请重新打开后编辑。');
  const draft=await validatedDraft(client,actor,command);
  if(scope==='official'){
   const currentVersion=current?await loadLibrary(client,actor,libraryId):undefined;
   if(draft.reindex){
    const {entities,relations,entries,name,intro,visibility,enabled}=draft;
    if(!currentVersion||digest({entities,relations,entries,name,intro,visibility,enabled})!==digest({
      entities:currentVersion.model.entities,relations:currentVersion.model.relations,entries:currentVersion.entries,
      name:currentVersion.name,intro:currentVersion.intro,visibility:currentVersion.visibility,enabled:currentVersion.enabled,
    }))fail(409,'索引重建不能更改来源内容。');
   }
   const old=new Map(currentVersion?.entries.map(e=>[e.id,e.file]));
   // Restoring an authorized immutable version never introduces a new file.
   if(command.kind!=='restore')for(const entry of draft.entries){
    const file=entry.file;
    if(!file||old.get(entry.id)&&digest(old.get(entry.id))===digest(file))continue;
    if(file.purpose!=='knowledge'||digest(await requireResourceFile(client,actor,file.fileId))!==digest(file))
     fail(400,'官方资料原件无效。');
   }
   if(draft.archived){
    const references=await client.query(`SELECT 1 FROM teaching.asset_heads h JOIN teaching.asset_versions v
     ON (v.iss,v.resource_id,v.revision)=(h.iss,h.id,h.revision)
     WHERE v.iss=$1 AND v.library_id=$2 AND NOT v.archived AND v.private_meta->>'officialEntry' IS NULL LIMIT 1`,[actor.iss,libraryId]);
    if(references.rowCount)fail(409,'请先解除已关联的资源。');
   }
  }
  // A private rename or graph edit must not detach or resurrect files.
  // Full graph changes and restore still invalidate all old library pins.
  let originalSince:number|undefined;
  if(draft.privateAction){
   const {rows:[prior]}=await client.query<{first:number}>(`
    SELECT coalesce(original_since,revision) AS first FROM teaching.library_versions
     WHERE iss=$1 AND library_id=$2 AND revision=$3 AND enabled AND visibility='internal'
      AND entries=$4::jsonb AND ($7::boolean OR (entities=$5::jsonb AND relations=$6::jsonb))`,
    [actor.iss,libraryId,current,JSON.stringify(draft.entries),JSON.stringify(draft.entities),JSON.stringify(draft.relations),draft.privateAction==='graph']);
   if(!prior)fail(409,'知识库来源发生变化，请重新打开。');
   if(draft.privateAction!=='archive')originalSince=prior.first;
  }
  const blocked=scope==='official'&&draft.enabled&&draft.visibility==='public'&&await policy?.(client);
  if(blocked&&restricted(draft,blocked))
   fail(400,'知识库内容未通过公开发布检查。');
  const receipt={requestId,libraryId,revision};
  if(draft.reindex){
   await (await import('./resource-write.ts')).indexOfficialEntries(client,actor,receipt,draft);
   return receipt;
  }
  if(command.kind==='create'){
   const personal=scope==='personal';
   await client.query(`
    INSERT INTO teaching.libraries(id,iss,scope,owner_id,owner_role,revision) VALUES ($1,$2,$3,$4,$5,$6)`,
    [libraryId,actor.iss,scope,personal?actor.sub:null,personal?actor.role:null,revision]);
  }else{
   await client.query('UPDATE teaching.libraries SET revision=$3 WHERE iss=$1 AND id=$2',[actor.iss,libraryId,revision]);
  }
  const saved=await client.query(`
   INSERT INTO teaching.library_versions
    (iss,author_id,author,library_id,revision,restored_from,name,intro,enabled,visibility,entries,entities,relations${originalSince?',original_since':draft.archived?',archived':''})
   SELECT iss,id,name,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb${originalSince?',$14':draft.archived?',true':''}
   FROM teaching.accounts WHERE iss=$1 AND id=$2 AND role=$3 AND enabled`,
   [...identity,libraryId,revision,command.kind==='restore'?command.body.revision:null,
    draft.name,draft.intro,draft.enabled,draft.visibility,
    JSON.stringify(draft.entries),JSON.stringify(draft.entities),JSON.stringify(draft.relations),...(originalSince?[originalSince]:[])]);
  if(!saved.rowCount)return missing();
  if(draft.catalog)await (await import('./resource-write.ts')).indexOfficialEntries(client,actor,receipt,draft);
  return receipt;
 });
}
