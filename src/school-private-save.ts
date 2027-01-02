import {portraitOf,uploadPortrait} from './school-portrait.ts';
import type {Store,Avatar} from './identity.ts';
import type {LearningNote} from './learning-notes.ts';
import type {StudentSkill} from './student-skills.ts';
import type {KnowledgeEntry,PersonalKnowledge} from './personal-knowledge.ts';
import type {Resource,ResourceInput} from '../shared/resource-api.ts';
import {libraryGraphSchema,libraryPath} from '../shared/library-api.ts';
import {visibleLibraryResult} from './school-knowledge-results.ts';
import {searchResultSchema} from '../shared/resource-search.ts';
import {request,TeachingError} from './remote-teaching/client.ts';
import {exportSkillPackage} from './skill-package.ts';
import {type AssetReadback,writeAsset,writeAvatar,uploadOriginal,writeLibrary} from './school-assets.ts';
import {applySchoolAssets,readSchoolAssets,upstreamAvatarId} from './school-private.ts';

const outdated=()=>new TeachingError(409,'资料已变化，请保留修改并重新打开后核对。');
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function difference<T extends {id:string|number}>(before:T[]=[],after:T[]=[]){
 const current=new Map(after.map(r=>[r.id,r])),known=new Map(before.map(r=>[r.id,r]));
 const ids=[...new Set([...current.keys(),...known.keys()])].filter(id=>current.get(id)!==known.get(id)&&!equal(current.get(id),known.get(id)));
 if(ids.length>1)throw Error('一次只能修改一项资料。');
 if(ids.length)return {old:known.get(ids[0]),row:current.get(ids[0])};
}
const privateFields=(a:Avatar)=>({name:a.name,intro:a.intro,identity:a.identity,style:a.style,values:a.values??'',boundaries:a.boundaries??''});
function pin(r:Resource){return {resourceId:r.resourceId,revision:r.revision}}
export async function searchSchoolLibrarySources(store:Store,libraryId:string,q:string){
 const result=await request('/resources/search?mode=hybrid&limit=50&libraryId='+encodeURIComponent(libraryId)+'&q='+encodeURIComponent(q.trim()),
  searchResultSchema,store.school);
 return visibleLibraryResult(result,libraryId,store.schoolAssets?.resources??[]);
}
export async function searchSchoolLibrary(store:Store,libraryId:string,q:string){
 return new Set((await searchSchoolLibrarySources(store,libraryId,q)).items.map(item=>item.resourceId));
}

async function saveNote(row:LearningNote,prior:Resource|undefined,s:Store,signal:AbortSignal){
 const studio=prior?.privateMeta?.kind==='note'?prior.privateMeta.studio:undefined;
 if(row.publishedForStudents||row.studentIds?.length||row.chatSnapshot||row.agentSnapshot||
   (row.sourceArtifactId!==undefined&&row.sourceArtifactId!==studio?.taskId)||studio&&row.sourceArtifactId!==studio.taskId||
   row.classIds?.some(id=>id!=='course:'+row.courseId))throw Error('当前仅支持个人笔记，不能替代课程发布。');
 const files=[];
 for(const attachment of row.attachments??[]){
  let file=prior?.privateMeta?.kind==='note'?prior.privateMeta.files?.find(f=>f.fileId===attachment.id):undefined;
  if(!file){
   if(attachment.school)throw outdated();
   const blob=await (await import('./chat-attachments.tsx')).readChatAttachment(attachment.id);
   if(!blob||blob.size!==attachment.size)throw Error('附件已失效，请重新选择原件。');
   const {fileId,size,name,purpose,sha256}=await uploadOriginal(s.school!,new File([blob],attachment.name),'workspace',signal);
   file={fileId,size,name,purpose,sha256};
  }
  files.push(file);
 }
 return {kind:'note',title:row.title,text:row.content,indexed:prior?.indexed??false,
  privateMeta:{kind:'note',courseId:row.courseId,material:row.material,book:row.book,chapter:row.chapter,
   files:files.length?files:undefined}} as const;
}
async function saveSkill(row:StudentSkill,s:Store,signal:AbortSignal,original?:File){
 if(row.kind!=='prompt'||!row.skillPackage)throw Error('学校服务只接受已校验的指令技能包。');
 // Use a fixed entry date. Otherwise the same ZIP export gets a different
 // fingerprint on retry and the upload and save receipts become unreachable.
 const canonical=exportSkillPackage(row.skillPackage,new Date(2000,0,1));
 let file=new File([new Uint8Array(canonical)],row.skillPackage.slug+'.zip');
 if(original){
  const {importSkillPackage}=await import('./skill-package.ts');
  const unmodified=exportSkillPackage(importSkillPackage(new Uint8Array(await original.arrayBuffer())),new Date(2000,0,1));
  if(canonical.length===unmodified.length&&canonical.every((v,i)=>v===unmodified[i]))file=original;
 }
 const {fileId}=await uploadOriginal(s.school!,file,'skill',signal);
 return {kind:'skill',title:row.name,text:row.description,fileId,indexed:false,privateMeta:{
  kind:'skill',enabled:row.enabled,category:row.category,fields:row.fields,outputSchema:row.outputSchema}} as const;
}
async function saveEntry(row:KnowledgeEntry,libraryId:string,prior:Resource|undefined,s:Store,signal:AbortSignal,original?:File){
 const lib=s.schoolAssets!.libraries.find(l=>l.libraryId===libraryId);
 if(!lib)throw outdated();
 if(row.sourceType==='学习产物'||row.sourceChatTime!==undefined)throw Error('请先核对学习产物的来源与可用范围。');
 let fileId=prior?.fileId;
 if(!fileId||prior?.text!==row.content||original){
  let file=original;
  if(!file&&row.asset){
   const {loadCourseFile}=await import('./course-files.ts');
   const data=await loadCourseFile(row.asset);
   file=new File([data.blob],row.asset.originalName);
  }
  if(!file&&row.sourceType==='上传文件')throw Error('请选择完整原件。');
  file??=new File([row.content],'knowledge.txt',{type:'text/plain'});
  fileId=(await uploadOriginal(s.school!,file,'knowledge',signal)).fileId;
 }
 return {kind:'knowledge',title:row.title,text:row.content,fileId,indexed:row.enabled,
  library:{libraryId,revision:lib.revision},privateMeta:{kind:'knowledge',source:row.sourceType,
   sourceId:row.sourceType==='学习笔记'?row.sourceId:undefined,enabled:row.enabled,
   courseId:row.courseId,material:row.sourceMaterials[0]}} as const;
}

async function changeLibrary(s:Store,old:PersonalKnowledge|undefined,row:PersonalKnowledge|undefined,readback:AssetReadback,file?:File){
 const me=s.school!,data=s.schoolAssets!,signal=readback.signal;
 const editedGraph=!!old&&!!row&&!equal(old.knowledgeModel,row.knowledgeModel);
 if(!old||!row||row.name!==old.name||row.intro!==old.intro||editedGraph){
  const prior=old&&data.libraries.find(l=>l.libraryId===old.id);
  if(old&&!prior)throw outdated();
  const graph=prior&&await request(libraryPath+'/'+prior.libraryId,libraryGraphSchema,me,signal);
  if(graph&&graph.model.revision!==prior?.revision)throw outdated();
  const next=row??old!;
  if(editedGraph&&row.knowledgeModel?.revision!==(prior?.revision??0)+1)throw outdated();
  const model=editedGraph?row.knowledgeModel:graph?.model;
  const saved=await writeLibrary(me,old?.id,{scope:'personal',expectedRevision:prior?.revision??0,name:next.name,
   intro:next.intro,privateAction:old?row?editedGraph?'graph':'rename':'archive':undefined,enabled:!!row,visibility:'internal',entries:graph?.entries??[],
   entities:model?.entities??[],relations:model?.relations??[]},readback);
  return saved.libraryId;
 }
 const item=difference(old.entries,row.entries);
 if(!item)return;
 const prior=item.old&&data.resources.find(r=>r.resourceId===item.old!.id);
 if(item.old&&!prior)throw outdated();
 if(!item.row)return archive(s,prior!,readback);
 return upsert(s,prior,await saveEntry(item.row,row.id,prior,s,signal,file),readback);
}
async function archive(s:Store,item:Resource,readback:AssetReadback){
 const saved=await writeAsset(s.school!,{kind:'resourceArchive',resourceId:item.resourceId,body:{expectedRevision:item.revision}},readback);
 return saved.resourceId;
}
async function upsert(s:Store,prior:Resource|undefined,fields:Omit<ResourceInput,'expectedRevision'|'links'|'published'>,readback:AssetReadback){
 const result=await writeAsset(s.school!,{kind:'resource',body:{...fields,expectedRevision:prior?.revision??0,resourceId:prior?.resourceId,
  links:[],published:false}},readback);
 return result.resourceId;
}

type PortraitEdit={image?:string};
async function changeAvatar(s:Store,next:Store,id:number,readback:AssetReadback,edit?:PortraitEdit){
 const me=s.school!,assets=s.schoolAssets!,a=s.personal[me.userId],b=next.personal[me.userId];
 const old=a.avatars.find(v=>v.id===id),row=b.avatars.find(v=>v.id===id);
 if(old&&!old.school)throw outdated();
 if(!row){
  if(!old?.school)throw outdated();
  await writeAvatar(me,{kind:'archive',avatarId:old.school.avatarId,body:{expectedRevision:old.school.revision}},readback);
  return id;
 }
 const defaults={enabled:false,disabledAvatarIds:[]};
 if(row.visibility!=='仅自己'||row.image||row.consultation||row.childAgentIds?.length||
    !equal(row.knowledgeGraph,old?.knowledgeGraph)||!equal(b.memorySettings??defaults,a.memorySettings??defaults)&&!!old)
  throw Error('当前仅可保存私人分身基本信息、人格及已授权资源关联。');
 if(edit&&assets.page!=='我的分身')throw outdated();
 const changed=edit&&edit.image!==(old&&portraitOf(old));
 const imageFileId=changed?edit.image?await uploadPortrait(me,edit.image,readback.signal):null:undefined;
 if(!old){
  const saved=await writeAvatar(me,{kind:'create',body:{expectedRevision:0,...privateFields(row),imageFileId:imageFileId??undefined}},readback);
  return upstreamAvatarId(saved.avatarId);
 }
 const info=old.school!;
 if(changed||!equal(privateFields(old),privateFields(row))){
  await writeAvatar(me,{kind:'save',avatarId:info.avatarId,body:{expectedRevision:info.revision,...privateFields(row),imageFileId}},readback);
  return id;
 }
 // Trimming a profile can leave no change. Do not treat it as a mount update.
 if(edit)throw Error('基本信息没有变更。');
 const m=assets.mounts.find(m=>m.avatarId===info.avatarId);
 if(!m||m.revision!==info.mountRevision)throw outdated();
 const links=m.links.filter(p=>{
  const r=assets.resources.find(r=>p.resourceId===r.resourceId);
  return !!r&&!['knowledge','skill'].includes(r.kind);
 });
 for(const baseId of row.knowledgeIds??[]){
  const originals=assets.resources.filter(r=>r.kind==='knowledge'&&r.library?.libraryId===baseId&&r.available&&r.indexed);
  if(!originals.length)throw Error('知识库没有可用的已索引原件。');
  links.push(...originals.map(pin));
 }
 for(const libraryId of row.officialKnowledgeIds??[]){
  const base=s.officialKnowledge?.find(r=>r.id===libraryId&&r.enabled&&r.visibility==='公开使用');
  const active=assets.resources.filter(r=>!r.canEdit&&r.published&&r.available&&r.indexed&&r.kind==='knowledge'&&
   r.library?.libraryId===libraryId&&r.library.revision===base?.knowledgeModel?.revision);
  if(!base||!active.length)throw Error('官方资料暂不可用，请核对授权和索引状态。');
  links.push(...active.map(pin));
 }
 for(const selected of b.skills??[]){
  if(!selected.avatarIds.includes(id))continue;
  const item=assets.resources.find(r=>r.resourceId===selected.id&&r.kind==='skill'&&r.available);
  if(!item)throw outdated();
  links.push(pin(item));
 }
 for(const [skillId,bindings] of Object.entries(b.skillBindings??{})){
  if(!bindings.includes(id))continue;
  const item=assets.resources.find(r=>!r.canEdit&&r.resourceId===skillId&&r.kind==='skill'&&r.available);
  if(!item)throw outdated();
  links.push(pin(item));
 }
 if(links.length>100)throw Error('挂载资源超过 100 项。');
 const {toolPin}=await import('./school-tools.ts');
 const mcp=s.mcpServices?(row.mcpTools??[]).map(r=>toolPin(s,r)):undefined;
 await writeAsset(me,{kind:'mount',avatarId:info.avatarId,body:{avatarRevision:info.revision,expectedRevision:info.mountRevision,links,mcp}},readback);
 return id;
}

// Only an explicit change to one upstream entity is translated. Never send
// Store, browser identifiers, local billing fields or generated demo data.
export async function commitPrivate(s:Store,next:Store,kind:'note'|'knowledge'|'avatar'|'skill',id?:number,file?:File,portrait?:PortraitEdit){
 const me=s.school,assets=s.schoolAssets;
 if(!me||!assets||s===next||next.school!==me||!assets.page)throw outdated();
 const prev=s.personal[me.userId],data=next.personal[me.userId];
 const signal=new AbortController().signal,readback:AssetReadback={signal};
 let saved:string|number|undefined;
 if(kind==='avatar'){
  if(id===undefined)throw outdated();
  saved=await changeAvatar(s,next,id,readback,portrait);
 }else if(kind==='knowledge'||prev.knowledgeBases!==data.knowledgeBases){
  const update=difference(prev.knowledgeBases,data.knowledgeBases);
  if(!update)throw outdated();
  saved=await changeLibrary(s,update.old,update.row,readback,file);
 }else if(kind==='note'){
  const item=difference(prev.learningNotes,data.learningNotes);
  if(!item)throw outdated();
  const prior=item.old&&assets.resources.find(r=>r.resourceId===item.old!.id);
  if(item.old&&!prior)throw outdated();
  saved=item.row?await upsert(s,prior,await saveNote(item.row,prior,s,signal),readback):await archive(s,prior!,readback);
 }else{
  const item=difference(prev.skills,data.skills);
  if(!item)throw outdated();
  const prior=item.old&&assets.resources.find(r=>r.resourceId===item.old!.id);
  if(item.old&&!prior)throw outdated();
  if(item.row&&item.old&&!equal(item.old.avatarIds,item.row.avatarIds)){
   const changed=prev.avatars.filter(a=>item.row!.avatarIds.includes(a.id)!==item.old!.avatarIds.includes(a.id));
   if(changed.length!==1)throw outdated();
   saved=await changeAvatar(s,next,changed[0].id,readback);
  }else saved=item.row?await upsert(s,prior,await saveSkill(item.row,s,signal,file),readback):await archive(s,prior!,readback);
 }
 const result=await readSchoolAssets(me,assets.page,signal);
 await readback.finish?.();
 return {saved,next:applySchoolAssets(s,result),apply:(current:Store)=>current.school===me&&current.schoolAssets===assets?
  applySchoolAssets(current,result):current};
}
