import {get,update} from 'idb-keyval';
import {activeUser,type Avatar,type Store,type User} from './identity.ts';
import {isPersonalUser} from './personal-access.ts';
import {archiveSnapshot,historyContext} from './local-persistence.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import {knowledgeSourceIssue} from './personal-knowledge.ts';
import {officialKnowledgeIssue} from './official-knowledge.ts';
import {productReference} from './directory-state.ts';
import {storedCourseBlob,storedCourseFileSize} from './course-file-store.ts';
import {fileKind} from './course-file-meta.ts';
import {exportSkillPackage,type PackageFile} from './skill-package.ts';
import {readBackupSkillAsset,skillAssetKeys} from './skill-asset-storage.ts';
import {personalitySnapshot} from './avatar-personality.ts';
import {avatarFieldsSchema} from '../shared/avatar-fields.ts';
import {randomId} from './random-id.ts';
import {avatarSourceSpace,makeAvatarTransfer,type OmittedKind} from './avatar-transfer.ts';

function personal(store:Store,user:User){
 const actor=activeUser(store,user.id);
 if(!isPersonalUser(actor)||actor.role!==user.role||!Object.hasOwn(store.personal,user.id)
   ||store.users.filter(u=>u.id===user.id).length!==1)throw new StoreConflict();
 return store.personal[user.id];
}

export function privateText(a:Avatar){
 const {identity,style,values,boundaries}=personalitySnapshot(a);
 return avatarFieldsSchema.parse({name:a.name,intro:a.intro,identity,style,values,boundaries});
}

// Do not convert borrowed classroom material, platform skills or product
// instruction snapshots into an unrestricted personal upload.
function originals(store:Store,user:User,avatar:Avatar,p:ReturnType<typeof personal>){
 const sources=[];
 for(const base of p.knowledgeBases??[]){
  if(!(avatar.knowledgeIds?.includes(base.id)??(base.avatarId===avatar.id)))continue;
  for(const entry of base.entries){
   const asset=entry.asset;
   if(!entry.enabled||entry.createdBy!==user.id||entry.sourceType!=='上传文件'||entry.id.startsWith('demo-kb-v1-')||
    entry.courseId!==undefined||entry.courseName||entry.sourceVersions||knowledgeSourceIssue(store,user,entry)||
    !asset?.id||asset.demo||!asset.size||entry.sourceId!==asset.id||!asset.originalName||
    !fileKind(asset.originalName)||fileKind(asset.originalName)!==asset.kind||
    entry.targetAvatarId!==undefined&&entry.targetAvatarId!==avatar.id)continue;
   sources.push({kind:'knowledge' as const,key:JSON.stringify(['knowledge',base.id,entry.id,asset.id]),
    name:asset.originalName,asset,entry});
  }
 }
 for(const skill of p.skills??[]){
  const pkg=skill.skillPackage;
  if(!skill.enabled||skill.kind!=='prompt'||!skill.avatarIds.includes(avatar.id)||skill.id.startsWith('demo-skill-')||
   !pkg?.files?.some(f=>f.path==='SKILL.md')||!pkg.files.every(f=>f.content))continue;
  sources.push({kind:'skill' as const,key:JSON.stringify(['skill',skill.id]),name:skill.name,pkg,skill});
 }
 return sources;
}

export async function readAvatarOriginal(store:Store,user:User,avatarId:number,key:string,check:()=>void,
 file=storedCourseBlob,skillFile=readBackupSkillAsset){
 function selected(){
  check();
  const p=personal(store,user),avatars=p.avatars.filter(a=>a.id===avatarId);
  if(avatars.length!==1)throw new StoreConflict();
  const matches=originals(store,user,avatars[0],p).filter(r=>r.key===key);
  if(matches.length!==1)throw new StoreConflict();
  return matches[0];
 }
 const source=selected();
 if(source.kind==='knowledge'){
  const blob=await file(source.asset.id);
  if(!blob?.size||blob.size!==source.asset.size||selected().asset!==source.asset)throw new StoreConflict();
  return {blob,name:source.name};
 }
 const files:PackageFile[]=[];
 for(const part of source.pkg.files){
  const [ref]=skillAssetKeys(part.content);
  const content=ref&&part.content==='skill-asset:v1:'+ref?await skillFile(ref):part.content;
  check();
  if(!content||/^skill-asset:v1:[a-f0-9]{64}$/.test(content))throw new StoreConflict();
  files.push({...part,content});
 }
 if(selected().pkg!==source.pkg)throw new StoreConflict();
 const zip=exportSkillPackage({slug:source.pkg.slug,files});
 return {blob:new Blob([new Uint8Array(zip)],{type:'application/zip'}),name:source.pkg.slug+'.zip'};
}

// Use metadata from this account's existing projection. Never load other
// users' records or expand the project backup to count private resources.
export async function inventoryPersonal(store:Store,user:User,check:()=>void,
 fileSize=storedCourseFileSize,skillFile=readBackupSkillAsset){
 const p=personal(store,user),ids=new Set(p.avatars.map(a=>a.id));
 const bases=new Map(p.knowledgeBases?.map(k=>[k.id,k]));
 const missing=new Set<string>(),unverified=new Set<string>();
 const verifiedEntries=new Set<object>(),invalidSkills=new Set<object>();
 let files=0,unavailable=0,entries=0,examples=0,pending=0,unknownCreator=0,otherCreator=0;
 check();
 for(const base of bases.values()){
  for(const e of base.entries){
   entries++;
   if(!e.createdBy)unknownCreator++;
   else if(e.createdBy!==user.id)otherCreator++;
   const issue=knowledgeSourceIssue(store,user,e);
   if(issue){
    unverified.add(base.id);
    pending++;
   }
   if(e.asset?.demo||e.id.startsWith('demo-kb-v1-')){examples++;continue}
   if(e.asset||e.sourceType==='上传文件'){
    files++;
    // Never open the source behind an expired or unverified course grant.
    if(issue){unavailable++;continue}
    const n=e.asset?.id?await fileSize(e.asset.id).catch(()=>undefined):undefined;
    if(!n||n!==e.asset?.size){missing.add(base.id);unavailable++}
    else verifiedEntries.add(e);
    check();
   }
  }
 }
 const skills=new Set<number>(),missingSkills=new Set<number>();
 for(const bindings of Object.values(p.skillBindings??{}))for(const id of bindings)skills.add(id);
 for(const skill of p.skills??[]){
  for(const id of skill.avatarIds)skills.add(id);
  for(const file of skill.skillPackage?.files??[]){
   files++;
   let ok=!!file.content;
   const [key]=skillAssetKeys(file.content);
   if(key&&file.content==='skill-asset:v1:'+key){
    try{ok=!!await skillFile(key)}catch{ok=false}
    check();
   }
   if(!ok){invalidSkills.add(skill);unavailable++;for(const id of skill.avatarIds)missingSkills.add(id)}
  }
 }
 let unresolved=0;
 const seen=new Set<number>();
 const avatars=p.avatars.map(a=>{
  if(!Number.isSafeInteger(a.id)||a.id<=0||seen.has(a.id))throw new StoreConflict();
  seen.add(a.id);
  const omitted:OmittedKind[]=['音色绑定','记忆'];
  const linked=a.knowledgeIds??[...bases.values()].filter(k=>k.avatarId===a.id).map(k=>k.id);
  if(a.image)omitted.push('头像');
  if(linked.length)omitted.push('知识库');
  if(a.officialKnowledgeIds?.length)omitted.push('官方知识库');
  if(a.knowledgeGraph)omitted.push('知识图谱');
  if(skills.has(a.id))omitted.push('技能包');
  if(a.childAgentIds?.length)omitted.push('子分身');
  if(a.mcpTools?.length)omitted.push('MCP 工具');
  if(a.visibility!=='仅自己'||p.avatarShares?.some(t=>t.avatarId===a.id))omitted.push('分享授权');
  if(productReference(store,'avatar',user.id,a.id)||p.trainingProducts?.some(t=>t.avatarId===a.id))omitted.push('公开服务');
  if(linked.some(key=>!bases.has(key)||missing.has(key))||missingSkills.has(a.id)||a.childAgentIds?.some(id=>!ids.has(id)))
   omitted.push('缺失的关联');
  if(linked.some(key=>unverified.has(key))||officialKnowledgeIssue(store,a.officialKnowledgeIds??[],true))
   omitted.push('授权待核实');
  let fields;
  try{fields=privateText(a)}catch{unresolved++}
  const attachments=originals(store,user,a,p)
   .filter(item=>item.kind==='knowledge'?verifiedEntries.has(item.entry):!invalidSkills.has(item.skill))
   .map(({kind,key,name})=>({kind,key,name}));
  return {id:a.id,fields,omitted,attachments};
 });
 check();
 return {avatars,counts:{avatars:avatars.length,unresolved,entries,unknownCreator,otherCreator,pending,files,unavailable,examples,
  demoSkills:p.skills?.filter(s=>s.id.startsWith('demo-skill-')).length??0,
  demoTasks:p.studioTasks?.filter(t=>t.batchId.startsWith('demo-artifact-v1-')).length??0,
  skills:p.skills?.length??0,notes:(p.learningNotes?.length??0)+p.notes.length,artifacts:p.learningArtifacts?.length??0,
  tasks:p.studioTasks?.length??0,orders:p.trainingOrders?.length??0}};
}

const installKey='avatar-transfer-installation-v1';
async function installation(){
 // This origin marker is not part of the portable project. Initialize only
 // on explicit export and share a single ID across competing tabs.
 const saved=await get<string>(installKey,useTable);
 if(saved)return saved;
 let id='';
 await update<string>(installKey,current=>id=current||randomId(),useTable);
 return id;
}
export async function inspectLocalInventory(store:Store,user:User){
 const ctx=historyContext(store);
 if(!ctx||ctx.actor!==user.id)throw new StoreConflict();
 ctx.check();
 const {space,sequence}=await archiveSnapshot(store);
 const result=await inventoryPersonal(store,user,ctx.check);
 const verify=async()=>{
  ctx.check();
  const latest=await archiveSnapshot(store);
  if(space!==latest.space||sequence!==latest.sequence)throw new StoreConflict();
  ctx.check();
 };
 await verify();
 return {
  ...result,
  origin:location.origin,sequence,
  ledger:ctx.total('ledger',user.id),
  tokens:ctx.total('token',user.id),
  async exportAttachment(id:number,key:string){
   await verify();
   if(!result.avatars.find(a=>a.id===id)?.attachments.some(a=>a.key===key))throw new StoreConflict();
   const resultFile=await readAvatarOriginal(store,user,id,key,ctx.check);
   await verify();
   return resultFile;
  },
  async exportOne(id:number){
   await verify();
   const row=result.avatars.find(a=>a.id===id);
   if(!row?.fields)throw new StoreConflict();
   const key=avatarSourceSpace(location.origin,space,await installation(),user.id,user.role);
   await verify();
   return makeAvatarTransfer([{source:{space:key,legacyId:id},fields:row.fields,omitted:row.omitted}]);
  },
 };
}
