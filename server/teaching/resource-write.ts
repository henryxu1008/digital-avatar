import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {FileInfo} from '../../shared/resource-files.ts';
import type {Resource,ResourceCommand,ResourceInput,ResourceReceipt} from '../../shared/resource-api.ts';
import {fileFromBytes,packageLimits,skillPackageCodec} from '../../shared/skill-package.ts';
import {authorizeCourse,inTransaction,lockSchool} from './db.ts';
import {fail,knowledgeAdmin,type Actor} from './context.ts';
import {digest} from './digest.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {avatarMounts,identity,missingResource,resolvePins,visible} from './resource-read.ts';
import {openResourceFile,requireResourceFile,resourceFileInfo} from './resource-uploads.ts';
import {parseResource,splitText,type ParsedResource} from './resource-parser.ts';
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
 if(file.purpose!==purpose)fail(400,'原件用途不匹配。');
 if(input.kind==='voice'&&!/\.(mp3|wav)$/i.test(file.name)||
    input.kind==='officialAvatar'&&!/\.(jpg|jpeg|webp|png)$/i.test(file.name))fail(400,'分身文件类型不匹配。');
 return file;
}

async function validateSource(client:PoolClient,actor:Actor,input:ResourceInput,policy?:PublicationPolicy){
 if(input.library){
  const {rows:[lib]}=await client.query<{revision:number;public:boolean}>(`
   SELECT l.revision,v.enabled AND v.visibility='public' AS public
   FROM teaching.libraries l JOIN teaching.library_versions v
    ON (l.iss,l.id,l.revision)=(v.iss,v.library_id,v.revision)
   WHERE l.iss=$1 AND l.id=$4 AND ((l.scope='personal' AND l.owner_id=$2 AND l.owner_role=$3)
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
 const {resourceId,revision,kind,title,text,fileId,library,links,runId}=item;
 // Restoring never silently re-grants publication or private note indexing.
 return {resourceId,expectedRevision:revision,kind,title,text,fileId,library,links,runId,indexed:false,published:false};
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
 if(!current?.canEdit)return missingResource();
 if(current.revision!==command.body.expectedRevision)stale();
 if(command.kind==='resource'&&current.kind!==command.body.kind)fail(400,'不能更改资源类型。');
 return current;
}

async function store(client:PoolClient,actor:Actor,result:ResourceReceipt,input:ResourceInput,parsed:Prepared,archive:boolean){
 const {resourceId,revision}=result;
 if(revision===1){
  await client.query(`INSERT INTO teaching.asset_heads(iss,owner_id,owner_role,id,kind,revision)
   VALUES($1,$2,$3,$4,$5,1)`,[...identity(actor),resourceId,input.kind]);
 }else{
  const changed=await client.query(`UPDATE teaching.asset_heads SET revision=$3
   WHERE iss=$1 AND id=$2 AND revision=$3-1`,[actor.iss,resourceId,revision]);
  if(changed.rowCount!==1)stale();
  await client.query('DELETE FROM teaching.asset_fragments WHERE iss=$1 AND resource_id=$2',[actor.iss,resourceId]);
 }
 const indexed=input.indexed&&parsed.status==='ready'&&parsed.fragments.length>0;
 await client.query(`INSERT INTO teaching.asset_versions(iss,resource_id,revision,author_id,title,body,file_id,
   library_id,library_revision,run_id,links,published,indexed,indexed_at,archived,status,parser,fragment_count,skill_policy)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,CASE WHEN $13 THEN now() END,$14,$15,$16,$17,$18)`,
  [actor.iss,resourceId,revision,actor.sub,input.title,input.text,input.fileId,input.library?.libraryId,
   input.library?.revision,input.runId,JSON.stringify(input.links),input.published,indexed,archive,
   parsed.status,parsed.parser,parsed.fragments.length,parsed.skillPolicy]);
 if(parsed.fragments.length)await client.query(`INSERT INTO teaching.asset_fragments(iss,resource_id,revision,ordinal,fragment)
  SELECT $1,$2,$3,i,f FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY x(f,i)`,
  [actor.iss,resourceId,revision,JSON.stringify(parsed.fragments)]);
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
   if(replay)return {replay};
   const prior=await previous(client,actor,command,false);
   const input=command.kind==='resource'?command.body:fields(prior!);
   rules(actor,input);
   await validateSource(client,actor,input,policy);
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
   // The avatar row lock protects the persona revision. A concurrent insert
   // into its separate mount history can still postdate the SELECT snapshot.
   // Arbitrate on the unique next revision and roll back the losing receipt.
   const inserted=await client.query(`INSERT INTO teaching.avatar_mounts(iss,avatar_id,revision,avatar_revision,links)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT (iss,avatar_id,revision) DO NOTHING`,
    [actor.iss,resourceId,revision,avatarRevision,JSON.stringify(links)]);
   if(!inserted.rowCount)stale();
   return result;
  }
  const prior=await previous(client,actor,command,true);
  const input=command.kind==='resource'?command.body:fields(prior!);
  if(command.kind==='resourceArchive'){
   await store(client,actor,result,input,{parser:prior!.parser,status:prior!.status,fragments:[]},true);
   return result;
  }
  rules(actor,input);
  await validateSource(client,actor,input,policy);
  const file=await inputFile(client,actor,input,prior);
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
  await store(client,actor,result,input,parsed!,false);
  return result;
 });
}
