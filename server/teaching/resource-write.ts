import {createHash,randomUUID} from 'node:crypto';
import {linkedFreeReply,pinFreeReply,originalFreeTurn} from './student-free-conversation.ts';
import type {Pool,PoolClient} from 'pg';
import type {FileInfo} from '../../shared/resource-files.ts';
import type {Resource,ResourceCommand,ResourceInput,ResourceReceipt,StudioNoteInput,TeacherStudioKnowledgeInput,CourseDiscussionNoteInput,CourseDiscussionNoteView} from '../../shared/resource-api.ts';
import {studioNoteId,studioNoteInput} from './studio-note-source.ts';
import {courseDiscussionNoteId,courseDiscussionProof,courseDiscussionNoteVisible} from './course-discussion-note.ts';
import {confirmTeacherStudioDraft,teacherStudioProof} from './teacher-studio-export.ts';
import {teacherStudioKnowledgeId} from './teacher-studio-knowledge-id.ts';
import {teacherDraftPayload} from '../../shared/teacher-studio.mjs';
import {fileFromBytes,packageLimits,skillPackageCodec} from '../../shared/skill-package.ts';
import {authorizeCourse,inTransaction,lockSchool,lockCourseActivity} from './db.ts';
import {fail,knowledgeAdmin,type Actor} from './context.ts';
import {digest} from './digest.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {avatarMounts,identity,missingResource,resolvePins,visible} from './resource-read.ts';
import {openResourceFile,requireResourceFile,resourceFileInfo} from './resource-uploads.ts';
import {parseResource,splitText,type ParsedResource} from './resource-parser.ts';
import {requireMcpPins} from './school-tool-catalog.ts';
import {indexResourceFragments} from './resource-search.ts';

const stale=()=>fail(409,'当前版本已变化，请保留草稿并核对最新版本。');
// Keep an identical retry from observing a new revision between the initial
// receipt check and preflight. Never hold the lock while parsing a file.
async function lockIntent(client:PoolClient,actor:Actor,requestId:string){
 await lockSchool(client,actor);
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
  [JSON.stringify(['school-resource',...identity(actor),requestId])]);
}
async function receipt(client:PoolClient,actor:Actor,requestId:string,checksum?:string){
 const {rows:[row]}=await client.query<{digest:string;resourceId:string;revision:number}>(`
  SELECT digest,resource_id AS "resourceId",revision FROM teaching.resource_receipts
  WHERE iss=$1 AND actor_id=$2 AND actor_role=$3 AND request_id=$4`,[...identity(actor),requestId]);
 if(!row)return;
 if(checksum&&checksum!==row.digest)fail(409,'请求编号已用于其他操作。');
 return {requestId,resourceId:row.resourceId,revision:row.revision};
}
export function resourceReceipt(pool:Pool,actor:Actor,requestId:string){
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  return await receipt(client,actor,requestId)??missingResource();
 });
}

function rules(actor:Actor,input:ResourceInput){
 const {kind,library,published,indexed,links,fileId,runId,text}=input;
 const manager=knowledgeAdmin(actor);
 if(input.privateMeta&&(manager||kind!==input.privateMeta.kind||input.privateMeta.kind==='skill'&&input.privateMeta.roles||
   input.privateMeta.kind==='knowledge'&&input.privateMeta.officialEntry))fail(400,'资源来源与当前权限不匹配。');
 if(manager&&!['knowledge','skill','officialAvatar'].includes(kind)||
    !manager&&(kind==='officialAvatar'||published))fail(403,'当前身份不能发布此资源。');
 if(!!library!==(manager||kind==='knowledge'))fail(400,'请指定与资源匹配的知识库。');
 if(kind!=='officialAvatar'&&links.length||indexed&&kind!=='knowledge'&&kind!=='note'||
    runId&&kind!=='workspace')fail(400,'资源类型与关联不匹配。');
 if(['knowledge','skill','workspace'].includes(kind)&&!fileId)fail(400,'请选择完整原件。');
 if(kind==='note'&&(!text||fileId)||kind==='voice'&&!text&&!fileId||kind==='officialAvatar'&&!text)
  fail(400,'资源正文或文件不完整。');
}

async function inputFile(client:PoolClient,actor:Actor,input:ResourceInput,prior?:Resource){
 if(!input.fileId)return;
 // An administrator may retain an existing official file on the same record.
 // Attaching a new UUID always requires a completed upload of their own.
 const file=prior?.fileId===input.fileId&&knowledgeAdmin(actor)
  ?await resourceFileInfo(client,actor.iss,input.fileId):await requireResourceFile(client,actor,input.fileId);
 const purpose=['voice','officialAvatar'].includes(input.kind)?'avatar':input.kind;
 if(input.freeReply&&(file.name!=='knowledge.txt'||file.sha256!==createHash('sha256').update(input.text).digest('hex')))fail(400,'整理文本与原件不匹配。');
 if(file.purpose!==purpose)fail(400,'原件用途不匹配。');
 if(input.kind==='voice'&&!/\.(mp3|wav)$/i.test(file.name)||
    input.kind==='officialAvatar'&&!/\.(jpg|jpeg|webp|png)$/i.test(file.name))fail(400,'分身文件类型不匹配。');
 return file;
}

async function uniquePrivateUpload(client:PoolClient,actor:Actor,input:ResourceInput,file:FileInfo|undefined){
 const meta=input.privateMeta,lib=input.library;
 if(!lib||!file||input.kind!=='knowledge'||meta?.kind!=='knowledge'||meta.source!=='上传文件'||
  meta.courseId||meta.sourceId||meta.material||knowledgeAdmin(actor))return;
 // Call only after validating the current library and completed owner file.
 // Different file UUIDs or concurrent requests for the same verified bytes
 // represent the same upload in this one private library, not across libraries.
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
  [JSON.stringify(['knowledge-upload',...identity(actor),lib.libraryId,file.sha256])]);
 const duplicate=await client.query(`SELECT 1 FROM teaching.asset_heads h JOIN teaching.asset_versions v
    ON (h.iss,h.id,h.revision)=(v.iss,v.resource_id,v.revision)
   JOIN teaching.libraries l ON (l.iss,l.id)=(v.iss,v.library_id)
   JOIN teaching.library_versions lv ON (lv.iss,lv.library_id,lv.revision)=(l.iss,l.id,l.revision)
   JOIN teaching.resource_files f ON (f.iss,f.id)=(v.iss,v.file_id)
   WHERE h.iss=$1 AND h.owner_id=$2 AND h.owner_role=$3 AND h.kind='knowledge'
    AND l.id=$4 AND l.scope='personal' AND l.owner_id=$2 AND l.owner_role=$3 AND lv.enabled
    AND (v.library_revision=l.revision OR v.library_revision BETWEEN lv.original_since AND l.revision)
    AND NOT v.archived AND h.id IS DISTINCT FROM $6::uuid
    AND v.private_meta->>'kind'='knowledge' AND v.private_meta->>'source'='上传文件'
    AND NOT(v.private_meta ?| ARRAY['courseId','sourceId','material','teacherStudio','officialEntry'])
    AND f.owner_id=$2 AND f.owner_role=$3 AND f.status='ready' AND f.purpose='knowledge' AND f.sha256=$5 LIMIT 1`,
  [...identity(actor),lib.libraryId,file.sha256,input.resourceId??null]);
 if(duplicate.rowCount)fail(409,'当前知识库已有此原件，无需重复添加。');
}

async function validateSource(client:PoolClient,actor:Actor,input:ResourceInput,policy?:PublicationPolicy){
 const meta=input.privateMeta;
 if(input.noteReply){
  if(input.kind!=='note'||input.expectedRevision||input.resourceId||input.freeReply||input.runId||input.published||input.indexed||
   meta?.kind!=='note'||meta.courseId||meta.material||meta.book||meta.chapter||meta.studio||meta.files?.length||input.library||input.fileId||input.links.length)
   fail(400,'此回复只能另存为本人的私人笔记。');
  await originalFreeTurn(client,actor,input.noteReply);
 }
 if(meta&&meta.kind!=='skill'){
  if(meta.material&&!meta.courseId)fail(400,'请先选择课程。');
  if(meta.courseId){
   const course=await authorizeCourse(client,actor,meta.courseId,false);
   if(meta.material&&!course.materials.includes(meta.material))stale();
  }
  if(meta.kind==='note'&&meta.files?.length){
   const ids=new Set<string>();
   let size=0;
   for(const f of meta.files){
    const file=await requireResourceFile(client,actor,f.fileId);
    size+=file.size;
    if(ids.has(f.fileId)||size>20*1024*1024||file.purpose!=='workspace'||file.size!==f.size||
      file.name!==f.name||file.sha256!==f.sha256||f.purpose!==file.purpose)fail(400,'笔记附件与原件不一致。');
    ids.add(f.fileId);
   }
  }
 }
 if(meta?.kind==='knowledge'&&meta.sourceId){
  const derived=await client.query<{courseDiscussion:boolean}>(`SELECT (v.private_meta ? 'courseDiscussion') AS "courseDiscussion" FROM teaching.asset_heads h JOIN teaching.asset_versions v
   ON (h.iss,h.id,h.revision)=(v.iss,v.resource_id,v.revision)
   WHERE h.iss=$1 AND h.owner_id=$2 AND h.owner_role=$3 AND h.id=$4
    AND (v.private_meta ? 'studio' OR v.private_meta ? 'teacherStudio' OR v.private_meta ? 'courseDiscussion')
     UNION ALL SELECT false FROM teaching.studio_batches b WHERE b.iss=$1 AND b.owner_id=$2 AND b.owner_role=$3
     AND b.task_id=$4::text AND b.data#>'{plan}' ? 'teacherConversation'`,[...identity(actor),meta.sourceId]);
  if(derived.rows.some(row=>row.courseDiscussion))fail(403,'课程答疑笔记来源受限，不能直接添加到知识库。');
  if(derived.rowCount)fail(403,'当前普通入口仅支持个人 Studio 笔记；来源受限的教师整理稿须通过正式入口保存。');
 }
 if(input.library){
  const {rows:[lib]}=await client.query<{revision:number;public:boolean}>(`
   SELECT l.revision,v.enabled AND v.visibility='public' AS public
   FROM teaching.libraries l JOIN teaching.library_versions v
    ON (l.iss,l.id,l.revision)=(v.iss,v.library_id,v.revision)
   WHERE l.iss=$1 AND l.id=$4 AND ((l.scope='personal' AND v.enabled AND l.owner_id=$2 AND l.owner_role=$3)
    OR (l.scope='official' AND $3='管理端')) FOR SHARE OF l`,[...identity(actor),input.library.libraryId]);
  if(!lib)return missingResource();
  if(lib.revision!==input.library.revision)stale();
  if(input.published&&!lib.public)fail(409,'请先发布对应官方知识库。');
 }
 if(input.runId){
  const {rows:[run]}=await client.query<{course_id:number}>(`SELECT course_id FROM teaching.experiment_runs
   WHERE id=$1 AND student_id=$2`,[input.runId,actor.sub]);
  if(!run||actor.role!=='学生端')return missingResource();
  await authorizeCourse(client,actor,run.course_id,false);
 }
 if(input.links.length){
  const assets=await resolvePins(client,actor,input.links,policy,true);
  if(assets.length!==input.links.length||assets.some(r=>!r.published||!['knowledge','skill'].includes(r.kind)))
   fail(409,'官方分身关联的原件或技能版本不可用。');
 }
}

const {importSkillPackage,packageIssue,readSkillMain}=skillPackageCodec(content=>{
 if(/^skill-asset:v1:[a-f0-9]{64}$/.test(content))throw Error('Missing package file');
 return content;
});
export async function parseSkill(pool:Pool|PoolClient,actor:Actor,file:FileInfo){
 if(file.size>packageLimits.zipBytes)fail(413,'技能原件上限为 10 MiB。');
 const buffers:Uint8Array[]=[];
 for await(const bytes of openResourceFile(pool,actor.iss,file.fileId))buffers.push(bytes);
 const raw=Buffer.concat(buffers);
 try{
  if(file.name.toLowerCase().endsWith('.zip'))return importSkillPackage(raw);
  if(file.name!=='SKILL.md')throw Error('SKILL.md');
  const pkg={slug:'',files:[fileFromBytes('SKILL.md',raw)]};
  pkg.slug=readSkillMain(pkg).slug;
  if(packageIssue(pkg))throw Error('SKILL.md');
  return pkg;
 }catch{fail(400,'技能包无效，请核对 SKILL.md 元数据、正文、文件路径与大小。')}
}

// Called only for an authorized current skill. A downloaded ZIP keeps all
// its files, while a model task may consume just the validated instructions.
export async function skillInstructions(pool:Pool,actor:Actor,file:FileInfo){
 return readSkillMain(await parseSkill(pool,actor,file));
}

type Prepared=ParsedResource&{checks?:string[];skillPolicy?:string};
async function prepare(pool:Pool,actor:Actor,input:ResourceInput,file?:FileInfo):Promise<Prepared>{
 let parsed:Prepared={status:'ready',parser:'plain-v1',fragments:[]};
 if(input.kind==='skill'&&file){
  const pkg=await parseSkill(pool,actor,file);
  // Validate the original package, never reconstruct missing scripts or run it.
  parsed.parser='skill-package-v1';
  parsed.checks=pkg.files.filter(f=>f.encoding==='utf8').map(f=>f.content);
 }else if(input.kind==='knowledge'&&file){
  parsed=await parseResource({...file,bytes:openResourceFile(pool,actor.iss,file.fileId)});
 }else if(input.kind==='note'&&input.indexed){
  try{parsed.fragments=splitText(input.text)}
  catch{fail(413,'笔记分段过多，请分开保存。')}
 }
 if(input.indexed&&parsed.status==='ready'&&parsed.fragments.length)
  parsed.fragments=await indexResourceFragments(parsed.fragments);
 return parsed;
}

function fields(item:Resource):ResourceInput{
 const {resourceId,revision,kind,title,text,fileId,library,links,runId,privateMeta}=item;
 // Restoring never silently re-grants publication or private note indexing.
 return {resourceId,expectedRevision:revision,kind,title,text,fileId,library,links,runId,privateMeta,indexed:false,published:false};
}
// Only the dedicated Studio operation may first attach authoritative
// provenance. A normal private edit can change the person's own title/text
// or attachments, but not detach the source, rebind it or index it.
function resourceFields(command:Exclude<ResourceCommand,{kind:'mount'}>,prior?:Resource):ResourceInput{
 const source=prior?.privateMeta;
 if(source?.kind==='knowledge'&&source.teacherStudio&&command.kind!=='resourceArchive')
  fail(409,'请从原教师 Studio 整理稿保存，不能通过普通资料编辑或恢复移除来源。');
 if(command.kind!=='resource')return fields(prior!);
 const input=command.body,meta=input.privateMeta;
 if(meta?.kind==='knowledge'&&(meta.teacherStudio||meta.source==='学习产物'))
  fail(400,'教师 Studio 知识来源只能由服务器从原整理稿确认。');
 if(meta?.kind==='note'&&meta.conversation)fail(400,'原会话来源由服务器确认。');
 if(meta?.kind==='note'&&meta.courseDiscussion)fail(400,'课程答疑笔记来源由服务器确认。');
 if(source?.kind==='note'&&source.courseDiscussion){
  if(meta?.kind!=='note'||meta.courseId!==source.courseId||meta.material||meta.studio||meta.book||meta.chapter||meta.files?.length||
   meta.conversation||input.noteReply||input.freeReply||input.indexed||input.published||input.links.length||input.fileId||input.library||input.text.length>20000)
   fail(409,'不能改变课程答疑笔记的原始来源或使用范围。');
  return {...input,privateMeta:{...meta,courseDiscussion:source.courseDiscussion}};
 }

 if(input.noteReply&&meta?.kind==='note')return {...input,privateMeta:{...meta,conversation:input.noteReply}};
 if(source?.kind==='note'&&source.conversation){
  if(meta?.kind!=='note'||meta.courseId||meta.material||meta.studio||meta.book||meta.chapter||input.indexed||input.published||input.links.length||input.fileId||input.library)
   fail(409,'不能改变原会话笔记的使用范围。');
  return {...input,privateMeta:{...meta,conversation:source.conversation}};
 }
 if(meta?.kind==='note'&&meta.studio)fail(400,'学习产物来源只能由服务器确认。');
 if(source?.kind==='note'&&source.studio){
  if(meta?.kind!=='note'||meta.courseId!==source.courseId||meta.material!==source.material||input.indexed)
   fail(409,'不能改变原始学习产物的来源或权限。');
  return {...input,privateMeta:{...meta,studio:source.studio}};
 }
 return input;
}
async function previous(client:PoolClient,actor:Actor,command:Exclude<ResourceCommand,{kind:'mount'}>,lock:boolean){
 const id=command.kind==='resource'?command.body.resourceId:command.resourceId;
 if(!id)return;
 // Lock the head separately. A joined FOR SHARE can wait on the winner,
 // then re-test the newer head against the old version snapshot and return
 // an apparent 404 instead of a real 409 conflict to the second editor.
 if(lock){
  const {rows:[head]}=await client.query<{revision:number}>(`SELECT revision FROM teaching.asset_heads
   WHERE iss=$1 AND owner_role=$3 AND (owner_id=$2 OR $3='管理端') AND id=$4 FOR NO KEY UPDATE`,
   [...identity(actor),id]);
  if(!head)return missingResource();
  if(head.revision!==command.body.expectedRevision)stale();
 }
 const [current]=await visible(client,actor,undefined,{ids:[id],detail:true,archived:command.kind==='resourceRestore'});
 if(!current?.canEdit||knowledgeAdmin(actor)&&current.privateMeta?.kind==='knowledge')return missingResource();
 if(current.revision!==command.body.expectedRevision)stale();
 // A generic note edit / archive takes the same current original lock as the dedicated save.
 if(lock&&current.privateMeta?.kind==='note'&&current.privateMeta.courseDiscussion&&!await courseDiscussionNoteVisible(client,actor,current,true))stale();
 if(command.kind==='resource'&&current.kind!==command.body.kind)fail(400,'不能更改资源类型。');
 return current;
}

async function store(client:PoolClient,actor:Actor,result:ResourceReceipt,input:ResourceInput,parsed:Prepared,archive:boolean){
 const {resourceId,revision}=result;
 if(revision===1){
  await client.query(`INSERT INTO teaching.asset_heads(iss,owner_id,owner_role,id,kind,revision)
   VALUES($1,$2,$3,$4,$5,1)`,[actor.iss,actor.sub,actor.role,resourceId,input.kind]);
 }else{
  const changed=await client.query(`UPDATE teaching.asset_heads SET revision=$3
   WHERE iss=$1 AND id=$2 AND revision=$3-1`,[actor.iss,resourceId,revision]);
  if(changed.rowCount!==1)stale();
  await client.query('DELETE FROM teaching.asset_fragments WHERE iss=$1 AND resource_id=$2',[actor.iss,resourceId]);
 }
 const indexed=input.indexed&&parsed.status==='ready'&&parsed.fragments.length>0;
 await client.query(`INSERT INTO teaching.asset_versions(iss,resource_id,revision,author_id,title,body,file_id,
   library_id,library_revision,run_id,links,published,indexed,indexed_at,archived,status,parser,fragment_count,skill_policy${input.privateMeta?',private_meta':''})
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,CASE WHEN $13 THEN now() END,$14,$15,$16,$17,$18${input.privateMeta?',$19':''})`,
  [actor.iss,resourceId,revision,actor.sub,input.title,input.text,input.fileId,input.library?.libraryId,
   input.library?.revision,input.runId,JSON.stringify(input.links),input.published,indexed,archive,
   parsed.status,parsed.parser,parsed.fragments.length,parsed.skillPolicy,...(input.privateMeta?[JSON.stringify(input.privateMeta)]:[])]);
 if(parsed.fragments.length)await insertFragments(client,actor.iss,resourceId,revision,parsed.fragments);
}
async function insertFragments(client:PoolClient,iss:string,resourceId:string,revision:number,fragments:ParsedResource['fragments']){
 await client.query(`INSERT INTO teaching.asset_fragments(iss,resource_id,revision,ordinal,fragment)
  SELECT $1,$2,$3,i,f FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY x(f,i)`,
  [iss,resourceId,revision,JSON.stringify(fragments)]);
}

export async function executeResource(pool:Pool,actor:Actor,requestId:string,command:ResourceCommand,
 policy?:PublicationPolicy):Promise<ResourceReceipt>{
 const checksum=digest(command);
 // Parse without holding roster locks, then check the current identity, source,
 // consent, file and expected revision again in the committing transaction.
 let parsed:Prepared|undefined;
 if(command.kind!=='mount'&&command.kind!=='resourceArchive'){
  const pre=await inTransaction(pool,async client=>{
   await lockIntent(client,actor,requestId);
   const replay=await receipt(client,actor,requestId,checksum);
   if(replay){if(command.kind==='resource'&&command.body.noteReply)await originalFreeTurn(client,actor,command.body.noteReply);return {replay}};
   const prior=await previous(client,actor,command,false);
   const input=resourceFields(command,prior);
   rules(actor,input);
   await validateSource(client,actor,input,policy);
   if(input.freeReply)await linkedFreeReply(client,actor,input,policy);
   return {input,file:await inputFile(client,actor,input,prior)};
  });
  if(pre.replay)return pre.replay;
  parsed=await prepare(pool,actor,pre.input,pre.file);
 }
 return inTransaction(pool,async client=>{
  await lockIntent(client,actor,requestId);
  const resourceId=command.kind==='resource'?command.body.resourceId??randomUUID():
   command.kind==='mount'?command.avatarId:command.resourceId;
  const revision=command.body.expectedRevision+1;
  const result={requestId,resourceId,revision};
  const claim=await client.query(`INSERT INTO teaching.resource_receipts
    (iss,actor_id,actor_role,request_id,digest,resource_id,revision,kind)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
   [...identity(actor),requestId,checksum,resourceId,revision,command.kind]);
  if(!claim.rowCount)return await receipt(client,actor,requestId,checksum)??missingResource();
  if(command.kind==='mount'){
   const current=await avatarMounts(client,actor,command.avatarId,policy,true);
   const {avatarRevision,expectedRevision,links}=command.body;
   if(current.revision!==expectedRevision||current.avatarRevision!==avatarRevision)stale();
   const resolved=await resolvePins(client,actor,links,policy,true);
   if(resolved.length!==links.length||resolved.filter(a=>a.kind==='voice').length>1)
    fail(409,'关联包含失效版本或多个音色，请重新核对。');
   // Keep the unique next-revision constraint as the final write guard.
   const mcp=command.body.mcp??current.mcp;
   if(mcp?.length)await requireMcpPins(client,actor,mcp);
   const inserted=await client.query(`INSERT INTO teaching.avatar_mounts(iss,avatar_id,revision,avatar_revision,links${mcp?',mcp':''})
    VALUES($1,$2,$3,$4,$5${mcp?',$6':''}) ON CONFLICT (iss,avatar_id,revision) DO NOTHING`,
    [actor.iss,resourceId,revision,avatarRevision,JSON.stringify(links),...(mcp?[JSON.stringify(mcp)]:[])]);
   if(!inserted.rowCount)stale();
   return result;
  }
  const prior=await previous(client,actor,command,true);
  const input=resourceFields(command,prior);
  if(command.kind==='resourceArchive'){
   await store(client,actor,result,input,{parser:prior!.parser,status:prior!.status,fragments:[]},true);
   return result;
  }
  rules(actor,input);
  await validateSource(client,actor,input,policy);
  const file=await inputFile(client,actor,input,prior);
  await uniquePrivateUpload(client,actor,input,file);
  if(input.published){
   if(parsed!.status!=='ready')fail(409,'原件尚未解析，不能发布。');
   const check=await policy?.(client);
   if(check&&input.kind==='skill'){
    if(!check.fingerprint)fail(409,'无法确认审核规则版本，请稍后重新发布技能。');
    parsed!.skillPolicy=check.fingerprint;
   }
   if(check&&[input.title,input.text,file?.name??'',...parsed!.checks??[],
    parsed!.fragments.map(f=>f.text).join('\n')].some(t=>check(t)))fail(403,'资源未通过当前发布规则。');
  }
  const mount=input.freeReply&&await linkedFreeReply(client,actor,input,policy);
  if(mount&&(parsed!.status!=='ready'||!parsed!.fragments.length))fail(409,'整理条目未成功建立索引。');
  await store(client,actor,result,input,parsed!,false);
  if(mount)await pinFreeReply(client,actor,input.freeReply!,mount,result);
  return result;
 });
}

async function currentCourseDiscussionNote(c:PoolClient,a:Actor,courseId:number,discussionId:string){
 const proof=await courseDiscussionProof(c,a,courseId,discussionId,true);
 const id=courseDiscussionNoteId(a,courseId,discussionId);
 const [live]=await visible(c,a,undefined,{ids:[id],detail:true});
 const note=live??(await visible(c,a,undefined,{ids:[id],detail:true,archived:true}))[0];
 return {courseId,...proof,note};
}
export function readCourseDiscussionNote(pool:Pool,actor:Actor,courseId:number,discussionId:string):Promise<CourseDiscussionNoteView>{
 return inTransaction(pool,async c=>{await lockSchool(c,actor);return currentCourseDiscussionNote(c,actor,courseId,discussionId)});
}
export function saveCourseDiscussionNote(pool:Pool,actor:Actor,requestId:string,courseId:number,body:CourseDiscussionNoteInput):Promise<ResourceReceipt>{
 const resourceId=courseDiscussionNoteId(actor,courseId,body.source.discussionId),checksum=digest({kind:'courseDiscussionNote',courseId,body});
 return inTransaction(pool,async c=>{
  await lockIntent(c,actor,requestId);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['course-discussion-note',actor.iss,resourceId])]);
  const {rows:[head]}=await c.query<{owner_id:string;owner_role:string;kind:string;revision:number}>(
   'SELECT owner_id,owner_role,kind,revision FROM teaching.asset_heads WHERE iss=$1 AND id=$2 FOR NO KEY UPDATE',[actor.iss,resourceId]);
  if(head&&(head.owner_id!==actor.sub||head.owner_role!==actor.role||head.kind!=='note'))return missingResource();
  const original=await courseDiscussionProof(c,actor,courseId,body.source.discussionId,true);
  if(original.source.revision!==body.source.revision||original.source.digest!==body.source.digest)stale();
  const current=(await currentCourseDiscussionNote(c,actor,courseId,body.source.discussionId)).note;
  if(head&&(!current||current.revision!==head.revision))return missingResource();
  const replay=await receipt(c,actor,requestId,checksum);
  // Replaying a lost acknowledgment never recreates an archived note or applies a new edit.
  if(replay){if(!current||current.archived||replay.resourceId!==resourceId||replay.revision>current.revision)stale();return replay}
  if((head?.revision??0)!==body.expectedRevision)stale();
  const next={requestId,resourceId,revision:(head?.revision??0)+1};
  const input:ResourceInput={kind:'note',title:current?.title??Array.from(original.question.trim()).slice(0,120).join(''),
   text:body.content,expectedRevision:body.expectedRevision,indexed:false,published:false,links:[],
   ...(head?{resourceId}:{}),privateMeta:{kind:'note',courseId,courseDiscussion:original.source}};
  rules(actor,input);
  await c.query(`INSERT INTO teaching.resource_receipts
    (iss,actor_id,actor_role,request_id,digest,resource_id,revision,kind) VALUES($1,$2,$3,$4,$5,$6,$7,'resource')`,
    [...identity(actor),requestId,checksum,resourceId,next.revision]);
  await store(c,actor,next,input,{parser:'plain-v1',status:'ready',fragments:[]},false);
  return next;
 });
}

// The POST is idempotent by both source and explicit request ID. A lost
// response does not regenerate a card, charge a wallet or create another
// note. Archive and restore retain the immutable resource history, and a
// delayed replay cannot silently undo a user's deletion on another device.
export async function saveStudioNote(pool:Pool,actor:Actor,requestId:string,body:StudioNoteInput):Promise<ResourceReceipt>{
 return inTransaction(pool,async client=>{
  await lockIntent(client,actor,requestId);
  const checksum=digest({kind:'studioNote',body}),replay=await receipt(client,actor,requestId,checksum);
  await authorizeCourse(client,actor,body.courseId,false);
  await lockCourseActivity(client,[body.courseId]);
  const input=await studioNoteInput(client,actor,body);
  const draftHash=input.privateMeta?.kind==='note'?input.privateMeta.studio?.teacherDraftHash:undefined;
  const resourceId=studioNoteId(actor,body.taskId,draftHash);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
   [JSON.stringify(['studio-note',actor.iss,resourceId])]);
  const {rows:[head]}=await client.query<{owner_id:string;owner_role:string;kind:string;revision:number}>(`
   SELECT owner_id,owner_role,kind,revision FROM teaching.asset_heads
   WHERE iss=$1 AND id=$2 FOR NO KEY UPDATE`,[actor.iss,resourceId]);
  if(head&&(head.owner_id!==actor.sub||head.owner_role!==actor.role||head.kind!=='note'))return missingResource();
  const prior=head?(await visible(client,actor,undefined,{ids:[resourceId],detail:true}))[0]:undefined;
  const archived=head&&!prior?(await visible(client,actor,undefined,{ids:[resourceId],archived:true,detail:true}))[0]:undefined;
  const original=prior||archived;
  if(head&&(!original||original.privateMeta?.kind!=='note'||original.privateMeta.studio?.taskId!==body.taskId||
    original.privateMeta.studio.digest!==body.digest||original.privateMeta.studio.teacherDraftHash!==draftHash))return missingResource();
  if(replay){
   if(!prior||replay.resourceId!==resourceId||replay.revision>prior.revision)stale();
   return replay;
  }
  const result={requestId,resourceId,revision:prior?.revision??((head?.revision??0)+1)};
  // A fresh explicit save may restore a removed note; a replay of an old
  // request above may not. This does not replace a live personally edited one.
  await client.query(`INSERT INTO teaching.resource_receipts
   (iss,actor_id,actor_role,request_id,digest,resource_id,revision,kind)
   VALUES($1,$2,$3,$4,$5,$6,$7,'resource')`,[...identity(actor),requestId,checksum,resourceId,result.revision]);
  if(!prior)await store(client,actor,result,result.revision===1?input:{...input,resourceId,expectedRevision:result.revision-1},
   {parser:'plain-v1',status:'ready',fragments:[]},false);
  return result;
 });
}

// Save the already committed teacher draft to the chosen, existing private
// library. No independent upload or raw-file shortcut is created: searchable
// fragments and the canonical text share one authorized resource revision.
// The resource revision, avatar pin and receipt commit together.
export async function saveTeacherStudioKnowledge(pool:Pool,actor:Actor,requestId:string,body:TeacherStudioKnowledgeInput,
 policy?:PublicationPolicy):Promise<ResourceReceipt>{
 const resourceId=teacherStudioKnowledgeId(actor,body.taskId,body.library.libraryId),checksum=digest({kind:'teacherStudioKnowledge',body});
 const confirm=async(c:PoolClient):Promise<ResourceInput>=>{
  await lockCourseActivity(c,[body.courseId]);
  const proof=await confirmTeacherStudioDraft(c,actor,body);
  if(!proof.savedDraft||proof.savedDraft.revision!==body.draftRevision||teacherDraftPayload(proof.savedDraft)!==teacherDraftPayload(body.draft))
   fail(409,'教学产物的整理稿已更新；请先确认保存当前编辑版本。');
  const input:ResourceInput={kind:'knowledge',title:proof.title,text:proof.text,expectedRevision:0,indexed:true,published:false,
   library:body.library,links:[],privateMeta:{kind:'knowledge',courseId:body.courseId,source:'学习产物',sourceId:body.taskId,
    enabled:true,teacherStudio:{...proof.source,draftRevision:body.draftRevision}}};
  // The source was already verified by the dedicated proof above. Reuse
  // the normal current library check without the generic copy restriction.
  await validateSource(c,actor,{...input,privateMeta:undefined},policy);
  return input;
 };
 const recover=async(c:PoolClient,replay:ResourceReceipt)=>{
  // A historic receipt records the original operation, not authority to
  // see a revoked copy or re-attach it to a different/replaced avatar.
  await teacherStudioProof(c,actor,body);
  const [current]=await visible(c,actor,policy,{ids:[resourceId]});
  const mount=await avatarMounts(c,actor,body.avatarId,policy);
  if(replay.resourceId!==resourceId||!current?.canEdit||!current.available||
   current.library?.libraryId!==body.library.libraryId||!mount.links.some(p=>p.resourceId===resourceId&&p.revision===current.revision))
   return missingResource();
  return replay;
 };
 const initial=await inTransaction(pool,async c=>{
  await lockIntent(c,actor,requestId);
  const replay=await receipt(c,actor,requestId,checksum);
  return replay?{replay:await recover(c,replay)}:{input:await confirm(c)};
 });
 if(initial.replay)return initial.replay;
 let fragments;
 try{fragments=await indexResourceFragments(splitText(initial.input!.text))}
 catch{fail(413,'教师整理稿分段过多，请精简后重新保存。')}
 if(!fragments?.length)fail(409,'整理稿未建立可检索索引。');
 return inTransaction(pool,async c=>{
  await lockIntent(c,actor,requestId);
  const replay=await receipt(c,actor,requestId,checksum);
  if(replay)return recover(c,replay);
  const input=await confirm(c);
  if(digest(input)!==digest(initial.input))stale();
  // Serialize the stable entry across different devices or target avatars.
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teacher-studio-knowledge',actor.iss,resourceId])]);
  const mount=await avatarMounts(c,actor,body.avatarId,policy,true);
  if(mount.avatarRevision!==body.avatarRevision||mount.revision!==body.mountRevision)
   fail(409,'目标分身或知识库关联已变化，请重新选择。');
  const {rows:[head]}=await c.query<{owner_id:string;owner_role:string;kind:string;revision:number}>(`
   SELECT owner_id,owner_role,kind,revision FROM teaching.asset_heads WHERE iss=$1 AND id=$2 FOR NO KEY UPDATE`,[actor.iss,resourceId]);
  if(head&&(head.owner_id!==actor.sub||head.owner_role!==actor.role||head.kind!=='knowledge'))return missingResource();
  const prior=head?(await visible(c,actor,policy,{ids:[resourceId],detail:true}))[0]:undefined;
  const archived=head&&!prior?(await visible(c,actor,policy,{ids:[resourceId],detail:true,archived:true}))[0]:undefined;
  const old=prior||archived,meta=old?.privateMeta,next=input.privateMeta;
  if(next?.kind!=='knowledge'||!next.teacherStudio)return stale();
  if(head&&(!old||meta?.kind!=='knowledge'||!meta.teacherStudio||old.library?.libraryId!==body.library.libraryId||
   old.revision!==head.revision||old.published||old.fileId||meta.teacherStudio.taskId!==body.taskId||
   meta.teacherStudio.courseId!==body.courseId||meta.teacherStudio.digest!==body.digest||meta.teacherStudio.draftRevision>body.draftRevision||
   meta.teacherStudio.draftRevision===body.draftRevision&&meta.teacherStudio.draftHash!==next.teacherStudio.draftHash))return stale();

  // Preserve other avatar pins and do not take an unrelated target as a
  // substitute. A prior pin to this exact library entry may be stale from
  // the owner's explicit update on another avatar; only that pin may move.
  const other=mount.links.filter(p=>p.resourceId!==resourceId);
  const resolved=await resolvePins(c,actor,other,policy,true);
  const existingPin=mount.links.find(p=>p.resourceId===resourceId);
  if(resolved.length!==other.length||other.length>=100||
   !resolved.some(row=>row.canEdit&&row.kind==='knowledge'&&row.indexed&&row.library?.libraryId===body.library.libraryId)&&!(existingPin&&old))
   fail(409,'请先选择该分身已经实际关联的私人知识库。');
  if(mount.mcp?.length)await requireMcpPins(c,actor,mount.mcp);
  const identical=!!(prior?.available&&prior.indexed&&meta?.kind==='knowledge'&&meta.teacherStudio?.draftRevision===body.draftRevision);
  if(identical&&(prior!.text!==input.text||prior!.title!==input.title))return stale();
  const revision=identical?prior!.revision:(head?.revision??0)+1;
  const result={requestId,resourceId,revision};
  if(!identical)await store(c,actor,result,input,{status:'ready',parser:'plain-v1',fragments},false);
  if(!existingPin||existingPin.revision!==revision){
   const links=existingPin?mount.links.map(p=>p.resourceId===resourceId?{resourceId,revision}:p):[...mount.links,{resourceId,revision}];
   const linked=await c.query(`INSERT INTO teaching.avatar_mounts(iss,avatar_id,revision,avatar_revision,links,mcp)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[actor.iss,body.avatarId,mount.revision+1,mount.avatarRevision,JSON.stringify(links),mount.mcp?JSON.stringify(mount.mcp):null]);
   if(!linked.rowCount)stale();
  }
  await c.query(`INSERT INTO teaching.resource_receipts(iss,actor_id,actor_role,request_id,digest,resource_id,revision,kind)
   VALUES($1,$2,$3,$4,$5,$6,$7,'resource')`,[...identity(actor),requestId,checksum,resourceId,revision]);
  return result;
 });
}

// The caller has just verified the original paid image receipt, room grant
// and stored file hash inside the conversation delivery transaction.
export async function attachGeneratedImage(c:PoolClient,actor:Actor,fileId:string){
 const resourceId=randomUUID(),file=await requireResourceFile(c,actor,fileId);
 const input:ResourceInput={kind:'workspace',title:file.name,text:'',fileId,indexed:false,published:false,links:[],expectedRevision:0};
 rules(actor,input);
 await store(c,actor,{resourceId,revision:1,requestId:randomUUID()},input,{status:'media',parser:'none',fragments:[]},false);
 return {resourceId,revision:1};
}
export async function storeStudioPackage(c:PoolClient,actor:Actor,requestId:string,input:ResourceInput,
 archive:boolean,policy:PublicationPolicy|undefined,expected:{slug:string;files:{path:string;content:string;encoding:string}[]}){
 if(!actor.permissions?.includes('skills:manage')||actor.role!=='管理端'||!input.fileId||!input.resourceId||
  input.privateMeta?.kind!=='skill'||!input.privateMeta.roles?.length)fail(403,'缺少技能管理授权。');
 const file=await resourceFileInfo(c,actor.iss,input.fileId);
 const pkg=await parseSkill(c,actor,file);
 const canonical=(v:typeof expected)=>({slug:v.slug,files:[...v.files].sort((a,b)=>a.path.localeCompare(b.path))});
 if(file.purpose!=='skill'||digest(canonical(pkg))!==digest(canonical(expected)))fail(400,'技能原件与当前发布内容不匹配。');
 const check=input.published&&await policy?.(c);
 if(check&&(!check.fingerprint||[input.title,input.text,file.name,...pkg.files.filter(f=>f.encoding==='utf8').map(f=>f.content)]
  .some(value=>check(value))))fail(403,'技能未通过学校发布规则。');
 await store(c,actor,{requestId,revision:input.expectedRevision+1,resourceId:input.resourceId},input,
  {parser:'skill-package-v1',status:'ready',fragments:[],skillPolicy:check?check.fingerprint:undefined},archive);
}

// Project only the approved text into the existing P2 search and mounting
// pipeline. The administrative source file is never part of this projection.
export async function indexOfficialEntries(c:PoolClient,a:Actor,receipt:{requestId:string;libraryId:string;revision:number},
 draft:import('../../shared/library-api.ts').SaveLibrary){
 if(!knowledgeAdmin(a)||draft.scope!=='official'||!draft.catalog)fail(403,'缺少知识库管理授权。');
 const {libraryId,revision,requestId}=receipt;
 type Row={id:string;revision:number;source:string;count:number;library_revision:number};
 const {rows}=await c.query<Row>(`SELECT h.id,h.revision,v.private_meta->>'officialEntry' AS source,
  v.fragment_count AS count,v.library_revision FROM teaching.asset_heads h JOIN teaching.asset_versions v
  ON (v.iss,v.resource_id,v.revision)=(h.iss,h.id,h.revision)
  WHERE v.iss=$1 AND v.library_id=$2 AND h.kind='knowledge' AND h.owner_role='管理端'
   AND v.private_meta->>'kind'='knowledge' AND NOT v.archived ORDER BY h.id FOR UPDATE OF h`,[a.iss,libraryId]);
 const active=new Map(rows.map(r=>[r.source,r]));
 for(const entry of draft.entries){
  if(!entry.enabled)continue;
  const prior=active.get(entry.id);active.delete(entry.id);
  const resourceId=prior?.id??randomUUID(),expectedRevision=prior?.revision??0;
  const fragments:ParsedResource['fragments']=[];
  const {appendText}=await import('./resource-parser-text.ts');
  try{appendText(fragments,'正文',entry.content)}
  catch{fail(413,'官方知识资料超过分段上限。')}
  if(draft.reindex&&prior){
   if(prior.count!==fragments.length||prior.library_revision!==revision)stale();
   await c.query('DELETE FROM teaching.asset_fragments WHERE iss=$1 AND resource_id=$2',[a.iss,resourceId]);
   await insertFragments(c,a.iss,resourceId,prior.revision,fragments);
   continue;
  }
  await store(c,a,{requestId,resourceId,revision:expectedRevision+1},{
   kind:'knowledge',expectedRevision,title:entry.title.slice(0,120).replace(/[\ud800-\udbff]$/,''),text:entry.content,
   published:draft.enabled&&draft.visibility==='public',indexed:true,library:{libraryId,revision},links:[],
   privateMeta:{kind:'knowledge',source:'手工文本',officialEntry:entry.id,enabled:true},
  },{status:'ready',parser:'plain-v1',fragments},false);
 }
 for(const {id,revision:previous} of active.values()){
  await store(c,a,{requestId,resourceId:id,revision:previous+1},{
   kind:'knowledge',expectedRevision:previous,title:draft.name,text:'',published:false,indexed:false,links:[],
   library:{libraryId,revision},
  },{status:'ready',parser:'plain-v1',fragments:[]},true);
 }
}
