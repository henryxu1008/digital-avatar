import {get,update} from 'idb-keyval';
import {activeUser,type Avatar,type Store,type User} from './identity.ts';
import {isPersonalUser} from './personal-access.ts';
import {archiveSnapshot,historyContext} from './local-persistence.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import {knowledgeSourceIssue} from './personal-knowledge.ts';
import {officialKnowledgeIssue} from './official-knowledge.ts';
import {productReference} from './directory-state.ts';
import {storedCourseFileSize} from './course-file-store.ts';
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

// Use metadata from this account's existing projection. Never load other
// users' records or expand the project backup to count private resources.
export async function inventoryPersonal(store:Store,user:User,check:()=>void,
 fileSize=storedCourseFileSize,skillFile=readBackupSkillAsset){
 const p=personal(store,user),ids=new Set(p.avatars.map(a=>a.id));
 const bases=new Map(p.knowledgeBases?.map(k=>[k.id,k]));
 const missing=new Set<string>(),unverified=new Set<string>();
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
   if(!ok){unavailable++;for(const id of skill.avatarIds)missingSkills.add(id)}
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
  return {id:a.id,fields,omitted};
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
