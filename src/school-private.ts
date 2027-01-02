import {useEffect,type Dispatch,type SetStateAction} from 'react';
import {loadPortrait} from './school-portrait.ts';
import type {Avatar,Store} from './identity.ts';
import type {LearningNote} from './learning-notes.ts';
import type {KnowledgeEntry,PersonalKnowledge} from './personal-knowledge.ts';
import type {PlatformSkill} from './platform-skills.ts';
import type {StudentSkill} from './student-skills.ts';
import type {Me} from '../shared/teaching-api.ts';
import {avatarListSchema,avatarPath,type PrivateAvatar} from '../shared/avatar-api.ts';
import {resourceListSchema,resourceSchema,resourcePath,mountsSchema,type Resource,type Mounts} from '../shared/resource-api.ts';
import {libraryGraphSchema,libraryListSchema,libraryPath,type LibrarySummary} from '../shared/library-api.ts';
import {request,TeachingError} from './remote-teaching/client.ts';
import {mountsPath} from './remote-teaching/resource-journal.ts';
import {readResourceBlob} from './remote-teaching/resource-transfers.ts';
import {fileKind} from './course-file-meta.ts';
import {importSkillPackage,fileFromBytes,readSkillMain,type SkillPackage} from './skill-package.ts';

export type SchoolAssets={resources:Resource[];libraries:LibrarySummary[];mounts:Mounts[];page:string};
const detailPages=['我的分身','知识库','学习笔记','技能库'];
const pages=new Set([...detailPages,'学习首页','学习驾驶仓','会话工作区','AI学习工作台','学习产物','课程管理','技能商品','我的课程','群聊']);
type Page<T>={page:number;pageSize:number;total:number;items:T[]};
export async function scan<T>(me:Me,path:string,schema:{parse:(input:unknown)=>Page<T>},signal:AbortSignal,id:(item:T)=>string){
 const list:T[]=[];
 const seen=new Set<string>();
 for(let page=1;;page++){
  const data=await request(path+(path.includes('?')?'&':'?')+'pageSize=100&page='+page,schema,me,signal);
  if(data.page!==page||data.pageSize!==100||!data.items.length&&data.total>list.length)throw Error('资料清单已变化，请重新打开。');
  for(const item of data.items){
   if(seen.has(id(item)))throw Error('资料清单已变化，请重新打开。');
   seen.add(id(item));list.push(item);
  }
  if(list.length>=data.total)return list;
 }
}
export async function mapLimited<T,R>(rows:T[],fn:(row:T)=>Promise<R>){
 const result:R[]=[];
 for(let i=0;i<rows.length;i+=4)result.push(...await Promise.all(rows.slice(i,i+4).map(fn)));
 return result;
}
// A numeric value only identifies an existing upstream selection. Commands
// always use the server-issued UUID and revision and reject any collision.
export function upstreamAvatarId(id:string){return parseInt(id.replaceAll('-','').slice(-13),16)+1}
function source(me:Me,r:Resource){
 return {me:{school:me.school,userId:me.userId,role:me.role,name:'',courses:[]},resourceId:r.resourceId,revision:r.revision};
}
function note(me:Me,r:Resource):LearningNote{
 const meta=r.privateMeta?.kind==='note'?r.privateMeta:undefined;
 const {courseId,material,book,chapter}=meta??{};
 const studio=meta?.studio;
 return {id:r.resourceId,title:r.title,content:r.text,createdAt:r.updatedAt,updatedAt:r.updatedAt,origin:studio?'Studio':meta?.conversation?'自由对话':meta?.courseDiscussion?'课程对话':'手工记录',
  courseId,courseName:me.courses.find(c=>c.id===courseId)?.name,material,book,chapter,
  ...(meta?.courseDiscussion?{schoolCourseDiscussion:true as const}:{}),
  ...(studio?{sourceArtifactId:studio.taskId,sourceMaterials:studio.sources.map(s=>s.material),
   sourceVersions:Object.fromEntries(studio.sources.map(s=>[s.material,s.fileId])),
   citationLabels:Object.fromEntries(studio.sources.map(s=>[s.material,s.labels]))}:{}),
  attachments:meta?.files?.map(file=>({id:file.fileId,name:file.name,size:file.size,type:'',school:source(me,r)}))};
}
function entry(me:Me,r:Resource):KnowledgeEntry{
 const meta=r.privateMeta?.kind==='knowledge'?r.privateMeta:undefined;
 const file=r.file,kind=file&&fileKind(file.name);
 return {id:r.resourceId,title:r.title,content:r.text,createdAt:r.updatedAt,updatedAt:r.updatedAt,
  sourceType:meta?.source??'上传文件',enabled:r.available&&r.indexed,
  sourceId:meta?.sourceId,courseId:meta?.courseId,courseName:me.courses.find(c=>c.id===meta?.courseId)?.name,
  sourceMaterials:meta?.material?[meta.material]:[],size:meta?.source==='手工文本'?undefined:file?.size,
  fileType:kind??(meta?.source==='上传文件'?'TXT':undefined),
  asset:kind&&file?{id:file.fileId,kind,originalName:file.name,size:file.size,publishedAt:r.updatedAt,school:source(me,r)}:undefined};
}
async function skill(me:Me,r:Resource,avatars:Avatar[],mounts:Mounts[],full:boolean,signal:AbortSignal):Promise<StudentSkill>{
 const meta=r.privateMeta?.kind==='skill'?r.privateMeta:undefined;
 let skillPackage:SkillPackage|undefined;
 if(full&&r.file){
  const blob=await readResourceBlob(me,r,r.file,signal);
  const raw=new Uint8Array(await blob.arrayBuffer());
  if(r.file.name==='SKILL.md'){
   skillPackage={slug:'',files:[fileFromBytes('SKILL.md',raw)]};
   skillPackage.slug=readSkillMain(skillPackage).slug;
  }else skillPackage=importSkillPackage(raw);
 }
 const main=skillPackage&&readSkillMain(skillPackage);
 return {id:r.resourceId,name:r.title,description:main?.description??r.text,config:main?.instruction??'',skillPackage,
  enabled:r.available,updatedAt:r.updatedAt,kind:'prompt',category:meta?.category,fields:meta?.fields??[],
  outputSchema:meta?.outputSchema??'{"type":"object"}',
  avatarIds:avatars.filter((_,i)=>mounts[i].links.some(p=>p.resourceId===r.resourceId&&p.revision===r.revision)).map(a=>a.id)};
}
export async function readSchoolAssets(me:Me,page:string,signal:AbortSignal){
 const [rows,summary,libraries]=await Promise.all([
  scan<PrivateAvatar>(me,avatarPath,avatarListSchema,signal,a=>a.avatarId),
  scan<Resource>(me,resourcePath,resourceListSchema,signal,r=>r.resourceId),
  scan<LibrarySummary>(me,libraryPath+'?scope=personal',libraryListSchema,signal,l=>l.libraryId),
 ]);
 const officialKnowledge=['我的分身','知识库','技能库'].includes(page)?
  await (await import('./school-official.ts')).readOfficialLibraries(me,signal):undefined;
 const tools=page==='我的分身'||page==='技能库'?await (await import('./school-tools.ts')).readTools(me,'mcp',signal):undefined;
 const mounts=await mapLimited(rows,a=>request(mountsPath(a.avatarId),mountsSchema,me,signal));
 const resources=(await mapLimited(summary.filter(r=>r.canEdit||['skill','knowledge'].includes(r.kind)&&r.available),async r=>{
  if(r.canEdit&&(r.kind==='note'||r.kind==='knowledge')&&['学习笔记','知识库','AI学习工作台'].includes(page)){
   try{return await request(resourcePath+'/'+r.resourceId+'?revision='+r.revision,resourceSchema,me,signal)}
   catch(e){
    // The original may have been withdrawn during list -> detail reads.
    // Never display the former Studio snapshot after a current denial.
    if(r.privateMeta?.kind==='note'&&(r.privateMeta.studio||r.privateMeta.courseDiscussion)&&e instanceof TeachingError&&[403,404,409].includes(e.status))return;
    throw e;
   }
  }
  return r;
 })).filter((r):r is Resource=>!!r);
 const graphs=page==='知识库'?await mapLimited(libraries.filter(l=>l.entityCount>0||l.relationCount>0),
  l=>request(libraryPath+'/'+l.libraryId,libraryGraphSchema,me,signal)):[];
 const bases:PersonalKnowledge[]=libraries.map(l=>({id:l.libraryId,name:l.name,intro:l.intro,createdAt:l.updatedAt,
  knowledgeModel:graphs.find(g=>g.libraryId===l.libraryId)?.model??{revision:l.revision,entities:[],relations:[]},
  updatedAt:l.updatedAt,entries:resources.filter(r=>r.kind==='knowledge'&&r.library?.libraryId===l.libraryId).map(r=>entry(me,r))}));
 const avatars:Avatar[]=rows.map((a,i)=>{
  const {avatarId,revision,name,intro,identity,style,values,boundaries}=a;
  const m=mounts[i];
  if(m.avatarId!==avatarId||m.avatarRevision!==revision)throw Error('分身版本已变化，请重新打开。');
  const active=new Set(m.links.filter(p=>resources.some(r=>r.available&&r.resourceId===p.resourceId&&r.revision===p.revision)).map(p=>p.resourceId));
  const knowledgeIds=bases.filter(b=>b.entries.some(e=>active.has(e.id))).map(b=>b.id);
  const officialKnowledgeIds=officialKnowledge?.filter(b=>resources.some(r=>!r.canEdit&&active.has(r.resourceId)&&
   r.kind==='knowledge'&&r.library?.libraryId===b.id&&r.library.revision===b.knowledgeModel?.revision)).map(b=>b.id);
  const mcpTools=m.mcp?.filter(p=>tools?.services.some(s=>s.id===p.serviceId&&s.revision===p.revision&&s.tools.some(t=>t.name===p.toolName)))
   .map(({serviceId,toolName})=>({serviceId,toolName}));
  return {id:upstreamAvatarId(avatarId),officialKnowledgeIds,mcpTools,visibility:'仅自己',name,intro,identity,style,values,boundaries,knowledgeIds,
   school:{avatarId,revision,mountRevision:m.revision}};
 });
 if(new Set(avatars.map(a=>a.id)).size!==avatars.length||avatars.some(a=>!Number.isSafeInteger(a.id)))
  throw Error('分身编号冲突，已停止加载。');
 if(page==='我的分身')await mapLimited(rows.map((row,i)=>({row,avatar:avatars[i]})).filter(p=>p.row.imageFileId),
  ({row,avatar})=>loadPortrait(me,row,avatar,signal));
 const allSkills=await mapLimited(resources.filter(r=>r.kind==='skill'),r=>skill(me,r,avatars,mounts,page==='技能库',signal));
 const officialIds=new Set(resources.filter(r=>!r.canEdit).map(r=>r.resourceId));
 const official=allSkills.filter(s=>officialIds.has(s.id));
 const platformSkills:PlatformSkill[]=official.map(s=>({id:s.id,name:s.name,description:s.description,category:s.category??'',
  instruction:s.config,fields:s.fields,outputSchema:s.outputSchema,roles:[me.role as '教师端'|'学生端'],enabled:s.enabled,
  updatedAt:s.updatedAt,skillPackage:s.skillPackage}));
 const skillBindings=Object.fromEntries(official.map(s=>[s.id,s.avatarIds]));
 const skills=allSkills.filter(s=>!officialIds.has(s.id));
 const learningNotes=resources.filter(r=>r.kind==='note').map(r=>note(me,r));
 signal.throwIfAborted();
 return {tools,officialKnowledge,schoolAssets:{resources,libraries,mounts,page},platformSkills,data:{avatars,skills,skillBindings,knowledgeBases:bases,learningNotes}};
}
// Merge one acknowledged note, not a stale copy of the account's private
// asset catalogue. The caller still checks the live actor/source.
export function applyStudioNote(store:Store,resource:Resource,me:Me){
 return applySourcedNote(store,resource,me,'studio');
}
export function applyCourseDiscussionNote(store:Store,resource:Resource,me:Me){
 return applySourcedNote(store,resource,me,'courseDiscussion');
}
function applySourcedNote(store:Store,resource:Resource,me:Me,kind:'studio'|'courseDiscussion'){
 const assets=store.schoolAssets,p=store.personal[me.userId];
 if(store.school!==me||!assets||!p||resource.kind!=='note'||!resource.canEdit||!resource.available||
   resource.privateMeta?.kind!=='note'||!resource.privateMeta[kind])return store;
 const previous=assets.resources.find(r=>r.resourceId===resource.resourceId);
 if(previous&&previous.revision>resource.revision)return store;
 return {...store,schoolAssets:{...assets,resources:[resource,...assets.resources.filter(r=>r.resourceId!==resource.resourceId)]},
  personal:{...store.personal,[me.userId]:{...p,learningNotes:[note(me,resource),...(p.learningNotes??[]).filter(n=>n.id!==resource.resourceId)]}}};
}

export function applySchoolAssets(store:Store,assets:Awaited<ReturnType<typeof readSchoolAssets>>){
 const id=store.school!.userId;
 return {...store,officialKnowledge:assets.officialKnowledge,mcpServices:assets.tools?.services,mcpCallRecords:assets.tools?.records,platformSkills:assets.platformSkills,schoolAssets:assets.schoolAssets,personal:{...store.personal,[id]:{...store.personal[id],...assets.data}}};
}

function studioResources(resources:Resource[]){
 return resources.filter(r=>r.kind==='note'&&r.canEdit&&r.privateMeta?.kind==='note'&&!!(r.privateMeta.studio||r.privateMeta.courseDiscussion));
}
const studioFingerprint=(resources:Resource[])=>studioResources(resources).map(r=>r.resourceId+':'+r.revision).sort().join('|');
function removeStudioNotes(store:Store,me:Me,allowed=new Set<string>()):Store{
 const p=store.personal[me.userId],assets=store.schoolAssets;
 if(store.school!==me||!p||!assets)return store;
 const removed=new Set(studioResources(assets.resources).filter(r=>!allowed.has(r.resourceId)).map(r=>r.resourceId));
 if(!removed.size)return store;
 return {...store,schoolAssets:{...assets,resources:assets.resources.filter(r=>!removed.has(r.resourceId))},
  personal:{...store.personal,[me.userId]:{...p,learningNotes:p.learningNotes?.filter(n=>!removed.has(n.id))}}};
}

export function useSchoolAssets(me:Me|undefined,page:string,set:Dispatch<SetStateAction<Store>>,notify:(s:string)=>void){
 useEffect(()=>{
  if(!me||me.role==='管理端'||!pages.has(page))return;
  let read:AbortController|undefined,authority:AbortController|undefined,ready=false,lastStudio='';
  const notesPage=['学习笔记','AI学习工作台','学习产物'].includes(page);
  const refresh=async()=>{
   authority?.abort();read?.abort();
   const controller=read=new AbortController();
   try{
    const data=await readSchoolAssets(me,page,controller.signal);
    if(!controller.signal.aborted){
     ready=true;lastStudio=studioFingerprint(data.schoolAssets.resources);
     set(s=>s.school===me?applySchoolAssets(s,data):s);
    }
   }catch(e){
    if(controller.signal.aborted)return;
    lastStudio='';set(s=>removeStudioNotes(s,me));
    if(e instanceof TeachingError&&[401,403].includes(e.status))window.dispatchEvent(new Event('school-refresh'));
    if(page==='学习驾驶仓'||detailPages.includes(page))notify(e instanceof TeachingError?e.message:'资料暂时无法读取，请联网后重新打开。');
   }finally{if(read===controller)read=undefined}
  };
  // Do not start a second timer or reload the entire private workspace on
  // each heartbeat. A lightweight server catalogue recheck drops revoked
  // derived bodies (ordinary notes are unchanged); load detail only if the
  // derived collection changed, including a save from a different device.
  const recheck=async()=>{
   // A slow catalogue call must reach its own deadline. Aborting it on
   // every heartbeat could otherwise keep revoked content indefinitely.
   if(!notesPage||!ready||read||authority)return;
   const controller=authority=new AbortController();
   try{
    const rows=await scan<Resource>(me,resourcePath+'?kind=note',resourceListSchema,controller.signal,r=>r.resourceId);
    if(controller.signal.aborted)return;
    const allowed=new Set(studioResources(rows).map(r=>r.resourceId));
    set(s=>removeStudioNotes(s,me,allowed));
    if(studioFingerprint(rows)!==lastStudio)void refresh();
   }catch{
    if(!controller.signal.aborted){lastStudio='';set(s=>removeStudioNotes(s,me))}
   }finally{if(authority===controller)authority=undefined}
  };
  const online=()=>{if(!ready||notesPage)void refresh()};
  const focus=()=>{if(notesPage)void refresh()};
  void refresh();
  window.addEventListener('online',online);
  window.addEventListener('focus',focus);
  window.addEventListener('school-assets-refresh',focus);
  window.addEventListener('school-authority-checked',recheck);
  return ()=>{authority?.abort();read?.abort();window.removeEventListener('online',online);window.removeEventListener('focus',focus);
   window.removeEventListener('school-assets-refresh',focus);window.removeEventListener('school-authority-checked',recheck)};
 },[me,page,set,notify]);
}
