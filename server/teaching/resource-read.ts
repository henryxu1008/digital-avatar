import type {Pool,PoolClient} from 'pg';
import {teacherStudioKnowledgeSourceSchema,type Fragments,type Mounts,type Resource,type ResourceKind,type ResourceList,type ResourcePin} from '../../shared/resource-api.ts';
import type {Fragment,SearchMode,SearchResult} from '../../shared/resource-search.ts';
import {authorizedCourses,inTransaction,lockSchool} from './db.ts';
import {fail,knowledgeAdmin,type Actor} from './context.ts';
import {publishedLibraryAllowed,type PublicationPolicy} from './library-graph.ts';
import {searchResources} from './resource-search.ts';
import {studioNoteVisible} from './studio-note-source.ts';
import {courseDiscussionNoteVisible} from './course-discussion-note.ts';
import {teacherStudioSourceVisible} from './teacher-studio-export.ts';
import {teacherStudioKnowledgeId} from './teacher-studio-knowledge-id.ts';

export const missingResource=()=>fail(404,'资源不存在、已撤回或当前账号无权访问。');
export function identity(actor:Actor){
 if(actor.role!=='学生端'&&actor.role!=='教师端'&&!knowledgeAdmin(actor))fail(403,'当前身份没有资源权限。');
 return [actor.iss,actor.sub,actor.role];
}

type Options={ids?:string[];archived?:boolean;detail?:boolean;kind?:ResourceKind;q?:string;indexed?:boolean;lock?:boolean};
type Row=Resource&{courseId?:number;isOfficial:boolean;skillPolicy:string|null;ownLibrary:boolean};
const owns=`((h.owner_role=$3 AND h.owner_id=$2) OR (h.owner_role='管理端' AND $3='管理端'))`;
const publicLibrary=`(l.scope='official' AND lv.enabled AND lv.visibility='public' AND l.revision=v.library_revision)`;

// A single read policy for search, summaries, details, downloads and pins.
// Authorize first, then count and paginate. A superseded library never makes
// the same old attachment public again, even if its text is restored.
export async function visible(client:PoolClient,actor:Actor,policy:PublicationPolicy|undefined,options:Options={}):Promise<Resource[]>{
 const {ids,archived=false,detail=false,kind,q,indexed,lock}=options;
 if(ids&&!ids.length)return [];
 const blocked=await policy?.(client);
 const {rows}=await client.query<Row>(`
 SELECT h.id AS "resourceId",h.kind,h.revision,h.owner_role='管理端' AS "isOfficial",
  v.title,v.private_meta AS "privateMeta",CASE WHEN $8 OR (h.owner_role='管理端' AND $9) THEN v.body ELSE '' END AS text,
  v.published,v.skill_policy AS "skillPolicy",v.indexed,v.archived,v.parser,v.status,v.fragment_count AS "fragmentCount",v.links,
  v.created_at AS "updatedAt",v.indexed_at AS "indexedAt",v.run_id AS "runId",er.course_id AS "courseId",
  v.file_id AS "fileId",CASE WHEN f.id IS NOT NULL THEN json_build_object(
   'fileId',f.id,'name',f.name,'size',f.size_bytes,'purpose',f.purpose,'sha256',f.sha256) END AS file,
  CASE WHEN v.library_id IS NOT NULL THEN json_build_object(
   'libraryId',v.library_id,'revision',v.library_revision) END AS library,
  ${owns} AS "canEdit",
  (l.scope='personal' AND l.owner_role=$3 AND l.owner_id=$2 AND lv.enabled) IS TRUE AS "ownLibrary",
  (NOT v.archived AND (v.library_id IS NULL OR l.revision=v.library_revision OR (l.scope='personal' AND lv.enabled AND v.library_revision BETWEEN lv.original_since AND l.revision))
   AND (v.file_id IS NULL OR f.status='ready')
   AND v.status IN ('ready','media')) IS TRUE AS available
 FROM teaching.asset_heads h JOIN teaching.asset_versions v
  ON (h.iss,h.id,h.revision)=(v.iss,v.resource_id,v.revision)
 LEFT JOIN teaching.libraries l ON (l.iss,l.id)=(v.iss,v.library_id)
 LEFT JOIN teaching.library_versions lv ON (lv.iss,lv.library_id,lv.revision)=(l.iss,l.id,l.revision)
 LEFT JOIN teaching.resource_files f ON (f.iss,f.id)=(v.iss,v.file_id)
 LEFT JOIN teaching.experiment_runs er ON er.id=v.run_id AND er.student_id=$2
 WHERE h.iss=$1 AND v.archived=$4 AND ($5::uuid[] IS NULL OR h.id=ANY($5))
  AND ($6::text IS NULL OR h.kind=$6) AND ($7::text IS NULL OR strpos(lower(v.title),lower($7))>0)
  AND (v.library_id IS NULL OR l.scope<>'personal' OR lv.enabled)
  AND ((${owns} AND NOT coalesce(v.private_meta ? 'roles',false)) OR
   ($3 IN ('学生端','教师端') AND h.owner_role='管理端' AND NOT v.archived AND v.published
    AND (${publicLibrary} OR (h.kind='skill' AND v.library_id IS NULL AND (v.private_meta->'roles') ? $3::text))))
  ${indexed?'AND v.indexed':''}
 ORDER BY h.id ${lock?'FOR SHARE OF h':''}`,[...identity(actor),archived,ids??null,kind??null,q||null,detail,!!blocked]);
 const courses=rows.some(r=>r.runId||r.privateMeta&&r.privateMeta.kind!=='skill'&&r.privateMeta.courseId)?new Set((await authorizedCourses(client,actor)).map(c=>c.course_id)):undefined;
 const approvals=new Map<string,boolean>();
 const output:Resource[]=[];
 for(const row of rows){
  const {courseId,isOfficial,skillPolicy,ownLibrary,...item}=row;
  // A ZIP has no searchable fragments. Retire its approval on a rules
  // change until publication checks every text file in the package again.
  if(isOfficial&&item.published&&item.kind==='skill'&&blocked&&skillPolicy!==blocked.fingerprint)
   item.available=false;
  const meta=item.privateMeta;
  if(!meta)delete item.privateMeta;
  if(meta&&meta.kind!=='skill'&&meta.courseId&&!courses?.has(meta.courseId))continue;
  if(meta?.kind==='note'&&meta.studio&&!await studioNoteVisible(client,actor,item.resourceId,meta))continue;
  if(meta?.kind==='note'&&meta.courseDiscussion&&!await courseDiscussionNoteVisible(client,actor,item,lock))continue;
  if(meta?.kind==='knowledge'&&(meta.teacherStudio||meta.source==='学习产物')){
   const parsed=teacherStudioKnowledgeSourceSchema.safeParse(meta.teacherStudio);
   const source=parsed.success?parsed.data:undefined;
   // The original edited draft is a durable private snapshot; every read,
   // search, pin and archive projection stays tied to its exact course and task.
   // In particular, a text-only derived edition never becomes a general upload.
   if(!source||meta.source!=='学习产物'||meta.courseId!==source.courseId||meta.sourceId!==source.taskId||
    item.kind!=='knowledge'||actor.role!=='教师端'||isOfficial||!item.canEdit||item.published||item.fileId||
    !ownLibrary||!item.library||meta.officialEntry||
    item.resourceId!==teacherStudioKnowledgeId(actor,source.taskId,item.library.libraryId)||
    !await teacherStudioSourceVisible(client,actor,source))continue;
  }
  if(meta&&meta.kind!=='note'&&!meta.enabled)item.available=false;
  if(item.runId&&(!courseId||!courses?.has(courseId)))continue;
  if(!item.canEdit&&!item.available)continue;
  if(isOfficial&&!item.canEdit&&blocked){
   const lib=item.library;
   if(lib&&!approvals.has(lib.libraryId))approvals.set(lib.libraryId,
    await publishedLibraryAllowed(client,actor,lib.libraryId,lib.revision,blocked));
   if(lib&&!approvals.get(lib.libraryId)||!lib&&(meta?.kind!=='skill'||!meta.roles)||blocked(item.title)||blocked(item.text)||item.file&&blocked(item.file.name))continue;
   // Policy changes can also affect indexed original text after publication.
   if(item.fragmentCount){
    const content=await client.query<{text:string}>(`SELECT fragment->>'text' AS text FROM teaching.asset_fragments
     WHERE iss=$1 AND resource_id=$2 AND revision=$3 ORDER BY ordinal`,[actor.iss,item.resourceId,item.revision]);
    if(content.rowCount!==item.fragmentCount||blocked(content.rows.map(f=>f.text).join('\n')))continue;
   }
  }
  if(item.kind==='officialAvatar'&&item.links.length){
   const pins=await resolvePins(client,actor,item.links,policy,false);
   if(pins.length!==item.links.length){
    if(!item.canEdit)continue;
    item.available=false;
   }
  }
  if(!detail)item.text='';
  item.updatedAt=new Date(item.updatedAt).toISOString();
  if(item.indexedAt)item.indexedAt=new Date(item.indexedAt).toISOString();
  if(!item.indexedAt)delete item.indexedAt;
  if(!item.library)delete item.library;
  if(!item.fileId)delete item.fileId;
  if(!item.file)delete item.file;
  if(!item.runId)delete item.runId;
  output.push(item);
 }
 return output;
}

export async function resolvePins(client:PoolClient,actor:Actor,pins:ResourcePin[],policy?:PublicationPolicy,lock=false){
 const items=await visible(client,actor,policy,{ids:pins.map(p=>p.resourceId),lock});
 const versions=new Map(pins.map(p=>[p.resourceId,p.revision]));
 return items.filter(item=>item.available&&versions.get(item.resourceId)===item.revision&&
  ['knowledge','skill','note','voice'].includes(item.kind));
}
export async function avatarMounts(client:PoolClient,actor:Actor,avatarId:string,policy?:PublicationPolicy,lock:boolean|'share'=false):Promise<Mounts>{
 const params=[...identity(actor),avatarId];
 if(lock){
  // The mount history advances by INSERT, without touching its avatar head.
  // In READ COMMITTED a SELECT waiting on the head keeps its old statement
  // snapshot. Acquire the head first, then read the history in a new snapshot.
  const head=await client.query('SELECT a.id FROM teaching.avatars a WHERE a.iss=$1 AND a.owner_id=$2 AND a.owner_role=$3 AND a.id=$4 AND NOT a.archived FOR '+(lock==='share'?'SHARE':'NO KEY UPDATE')+' OF a',params);
  if(!head.rowCount)return missingResource();
 }
 const {rows:[row]}=await client.query<Mounts>(`
  SELECT a.id AS "avatarId",a.revision AS "avatarRevision",coalesce(m.revision,0) AS revision,
   CASE WHEN EXISTS (SELECT FROM teaching.avatar_revisions r WHERE r.iss=a.iss AND r.avatar_id=a.id
           AND r.archived AND r.revision>m.avatar_revision) THEN '[]'::jsonb ELSE coalesce(m.links,'[]') END AS links,
   CASE WHEN NOT EXISTS (SELECT FROM teaching.avatar_revisions r WHERE r.iss=a.iss AND r.avatar_id=a.id
    AND r.archived AND r.revision>m.avatar_revision) THEN to_jsonb(m)->'mcp' END AS mcp
  FROM teaching.avatars a LEFT JOIN LATERAL (SELECT * FROM teaching.avatar_mounts m
    WHERE m.iss=a.iss AND m.avatar_id=a.id ORDER BY m.revision DESC LIMIT 1) m ON true
  WHERE a.iss=$1 AND a.owner_id=$2 AND a.owner_role=$3 AND a.id=$4 AND NOT a.archived`,params);
 if(!row)return missingResource();
 if(!row.mcp)delete row.mcp;
 const current=await resolvePins(client,actor,row.links,policy);
 // Unavailable entries are identifiers the owner originally pinned. Never
 // return titles, excerpts or a substitute version through a stale mount.
 return {...row,unavailable:row.links.length-current.length};
}
export async function listResources(pool:Pool,actor:Actor,page:number,pageSize:number,options:Options,policy?:PublicationPolicy):Promise<ResourceList>{
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const items=await visible(client,actor,policy,options);
  items.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  return {items:items.slice((page-1)*pageSize,page*pageSize),page,pageSize,total:items.length};
 });
}
export async function resourceDetail(pool:Pool,actor:Actor,resourceId:string,policy?:PublicationPolicy,revision?:number){
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const [item]=await visible(client,actor,policy,{ids:[resourceId],detail:true});
  if(!item||revision!==undefined&&revision!==item.revision)return missingResource();
  return item;
 });
}
export async function resourceFragments(pool:Pool,actor:Actor,resourceId:string,revision:number|undefined,
 page:number,pageSize:number,policy?:PublicationPolicy):Promise<Fragments>{
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const [item]=await visible(client,actor,policy,{ids:[resourceId]});
  if(!item?.available||revision!==undefined&&revision!==item.revision)return missingResource();
  const {rows}=await client.query<Fragment>(`SELECT fragment->>'text' AS text,fragment->>'location' AS location
    FROM teaching.asset_fragments WHERE iss=$1 AND resource_id=$2 AND revision=$3 ORDER BY ordinal LIMIT $4 OFFSET $5`,
   [actor.iss,resourceId,item.revision,pageSize,(page-1)*pageSize]);
  return {page,pageSize,items:rows,total:item.fragmentCount};
 });
}

async function searchable(client:PoolClient,actor:Actor,avatarId?:string,policy?:PublicationPolicy){
 await lockSchool(client,actor);
 if(avatarId){
  const mounts=await avatarMounts(client,actor,avatarId,policy);
  return (await resolvePins(client,actor,mounts.links,policy)).filter(r=>r.indexed);
 }
 return (await visible(client,actor,policy,{indexed:true})).filter(r=>r.available);
}
// Callers pass only current resources authorized in this transaction. The
// same cap and query apply to the workspace search and agent retrieval.
export async function searchCandidates(client:PoolClient,actor:Actor,items:Resource[]){
  if(!items.length)return [];
  if(items.some(item=>!item.available||!item.indexed))return missingResource();
  const derived=items.filter(item=>item.privateMeta?.kind==='knowledge'&&!!item.privateMeta.teacherStudio);
  if(derived.length){
   // Agent excerpts can be prepared from an earlier transaction. Never read
   // a formerly-authorized Studio snapshot's fragments after source withdrawal.
   await lockSchool(client,actor);
   const current=await visible(client,actor,undefined,{ids:derived.map(r=>r.resourceId),indexed:true});
   const versions=new Map(current.filter(r=>r.available).map(r=>[r.resourceId,r.revision]));
   if(derived.some(r=>versions.get(r.resourceId)!==r.revision))return missingResource();
  }
  // Never send an entire school's collection to the ranker. Bound each
  // query's working set and report overload instead of truncating silently.
  if(items.reduce((n,item)=>n+item.fragmentCount,0)>20000)fail(413,'请指定分身缩小检索范围。');
  const {rows}=await client.query<ResourcePin&{fragment:Fragment;title:string}>(`
   SELECT f.resource_id AS "resourceId",f.revision,f.fragment,v.title
   FROM teaching.asset_fragments f JOIN teaching.asset_versions v USING(iss,resource_id,revision)
    JOIN unnest($2::uuid[],$3::int[]) AS pins(resource_id,revision) USING(resource_id,revision)
   WHERE f.iss=$1 ORDER BY f.resource_id,f.ordinal`,[actor.iss,items.map(i=>i.resourceId),items.map(i=>i.revision)]);
  return rows.map(({fragment,...meta})=>({...meta,...fragment}));
}
export async function retrieve(pool:Pool,actor:Actor,query:string,mode:SearchMode,limit:number,
 avatarId?:string,policy?:PublicationPolicy,libraryId?:string):Promise<SearchResult>{
 const scope=(items:Resource[])=>libraryId?items.filter(r=>r.library?.libraryId===libraryId):items;
 const candidates=await inTransaction(pool,async client=>{
  const items=scope(await searchable(client,actor,avatarId,policy));
  return searchCandidates(client,actor,items);
 });
 const result=await searchResources(candidates,query,mode,limit);
 // Ranking can outlive a school session, unmount or publication. Recheck
 // before returning even a single citation, without holding locks on inference.
 return inTransaction(pool,async client=>{
  const items=scope(await searchable(client,actor,avatarId,policy));
  const versions=new Map(items.map(item=>[item.resourceId,item.revision]));
  return {...result,items:result.items.filter(hit=>versions.get(hit.resourceId)===hit.revision)};
 });
}
