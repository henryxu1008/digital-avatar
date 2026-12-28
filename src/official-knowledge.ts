import {productReference} from './directory-state.ts';
import {reference,textId} from './learning-summary.ts';
import {rankDocuments} from './knowledge-rank.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {MaterialAsset,DocumentSection} from './course-file-meta.ts';
import {splitKnowledgeSections} from './personal-knowledge.ts';
import {knowledgeBlocked} from './knowledge-policy.ts';
import {withoutKnowledgeRef} from './personal-knowledge.ts';

export type OfficialKnowledgeEntry={id:string;title:string;content:string;sections:DocumentSection[];asset?:MaterialAsset;enabled:boolean;createdAt:string;updatedAt:string;updatedBy:string;hitCount:number;indexLimited?:boolean};
export type OfficialKnowledge={id:string;name:string;intro:string;visibility:'公开使用'|'内部使用';enabled:boolean;entries:OfficialKnowledgeEntry[];createdAt:string;updatedAt:string;updatedBy:string;indexRebuiltAt?:string;knowledgeModel?:import('./knowledge-model.ts').KnowledgeModel};
const allowed=(s:Store,u:User)=>canManageAdminPage(s,u,'知识库治理');
const now=()=>new Date().toISOString();
function rebuildSections(e:{content:string;sections?:DocumentSection[]}):DocumentSection[]{
 const sections=e.sections?.filter(s=>s.text?.trim());
 if(!sections?.length)return splitKnowledgeSections([{label:'正文',text:e.content}]);
 return sections.flatMap(s=>{
  if(s.text.length<=800)return [s];
  return Array.from({length:Math.ceil(s.text.length/800)},(_,i)=>({label:s.label+' · '+(i+1),text:s.text.slice(i*800,(i+1)*800)}));
 });
}
const write=(s:Store,u:User,rows:OfficialKnowledge[],action:string)=>audit({...s,officialKnowledge:rows},u,action);
export function saveOfficialKnowledge(s:Store,u:User,d:{id?:string;name:string;intro:string;visibility:OfficialKnowledge['visibility'];enabled:boolean}):Store{
 const actor=activeUser(s,u.id),rows=s.officialKnowledge||[],old=rows.find(k=>k.id===d.id),name=d.name.trim();
 if(!actor||!allowed(s,actor)||d.id&&!old||!name||name.length>80||d.intro.length>500||!['公开使用','内部使用'].includes(d.visibility)||rows.some(k=>k.id!==d.id&&k.name.toLowerCase()===name.toLowerCase()))return s;
 const time=now(),item:OfficialKnowledge={...old,id:old?.id||crypto.randomUUID(),name,intro:d.intro.trim(),visibility:d.visibility,enabled:d.enabled,entries:old?.entries||[],createdAt:old?.createdAt||time,updatedAt:time,updatedBy:actor.id};
 return write(s,actor,old?rows.map(k=>k.id===old.id?item:k):[item,...rows],(old?'编辑':'创建')+'官方知识库 '+name);
}
export function changeOfficialEntry(s:Store,u:User,baseId:string,action:{type:'add';title:string;sections:DocumentSection[];asset?:MaterialAsset;indexLimited?:boolean}|{type:'replace';id:string;sections:DocumentSection[];asset:MaterialAsset;indexLimited?:boolean}|{type:'edit';id:string;title:string;content:string}|{type:'toggle'|'remove';id:string}|{type:'repair';id?:string;batch?:OfficialKnowledgeEntry[];more?:boolean}):Store{
 const actor=activeUser(s,u.id),base=s.officialKnowledge?.find(k=>k.id===baseId);if(!actor||!allowed(s,actor)||!base)return s;
 let entries=base.entries;
 const previous='id' in action&&entries.find(e=>e.id===action.id);
 const time=new Date(Math.max(Date.now(),previous?(Date.parse(previous.updatedAt)||0)+1:0)).toISOString();
 if(action.type==='add'){
  const title=action.title.trim(),content=action.sections.map(x=>x.text.trim()).filter(Boolean).join('\n');
  if(!title||title.length>200||!content||content.length>100000||entries.some(e=>e.title===title))return s;
  entries=[{id:crypto.randomUUID(),title,content,sections:splitKnowledgeSections(action.sections),asset:action.asset,indexLimited:action.indexLimited,enabled:true,createdAt:time,updatedAt:time,updatedBy:actor.id,hitCount:0},...entries];
 }else if(action.type==='replace'){
  const old=entries.find(e=>e.id===action.id),content=action.sections.map(x=>x.text.trim()).filter(Boolean).join('\n');
  if(!old?.asset||old.asset.kind!==action.asset.kind||!content||content.length>100000)return s;
  entries=entries.map(e=>e.id===old.id?{...withoutKnowledgeRef(e),asset:action.asset,content,sections:splitKnowledgeSections(action.sections),indexLimited:action.indexLimited,updatedAt:time,updatedBy:actor.id}:e);
 }else if(action.type==='edit'){
  const title=action.title.trim(),content=action.content.trim(),old=entries.find(e=>e.id===action.id);
  if(!old||old.asset||!title||title.length>200||!content||content.length>100000||entries.some(e=>e.id!==old.id&&e.title===title))return s;
  entries=entries.map(e=>e.id===old.id?{...withoutKnowledgeRef(e),title,content,sections:splitKnowledgeSections([{label:'正文',text:content}]),updatedAt:time,updatedBy:actor.id}:e);
 }else if(action.type==='repair'){
  if(action.id&&!entries.some(e=>e.id===action.id))return s;
  const batch=action.batch&&new Map(action.batch.map(e=>[e.id,e]));
  if(!batch&&entries.some(e=>(!action.id||action.id===e.id)&&reference(e)))return s;
  // A rebuild may replace the section index, never the versioned source text.
  if(batch)for(const full of batch.values()){
   const original=entries.find(e=>e.id===full.id),ref=reference(original);
   if(!original||reference(full)||full.updatedAt!==original.updatedAt||
    (ref?ref.text!==textId(full.content):original.content!==full.content))return s;
  }
  entries=entries.map(e=>{
   if(action.id&&e.id!==action.id)return e;
   const full=batch?batch.get(e.id):e;
   if(!full||reference(full)||full.updatedAt!==e.updatedAt)return e;
   return {...withoutKnowledgeRef(e),content:full.content,sections:rebuildSections(full)};
  });
  // Do not advertise a completed rebuild until the last batch commits.
  if(action.more)return {...s,officialKnowledge:s.officialKnowledge!.map(k=>k.id===baseId?{...k,entries}:k)};
 }else{
  if(!entries.some(e=>e.id===action.id))return s;
  entries=action.type==='remove'?entries.filter(e=>e.id!==action.id):entries.map(e=>e.id===action.id?{...e,enabled:!e.enabled,updatedAt:time,updatedBy:actor.id}:e);
 }
 return write(s,actor,(s.officialKnowledge||[]).map(k=>k.id===baseId?{...k,entries,...(action.type==='repair'?{indexRebuiltAt:time}:{updatedAt:time,updatedBy:actor.id})}:k),'官方知识库 '+base.name+' · '+action.type);
}
export function removeOfficialKnowledge(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id),base=s.officialKnowledge?.find(k=>k.id===id);
 if(!actor||!allowed(s,actor)||!base||(s.platformAgents||[]).some(a=>a.knowledgeIds?.includes(id))||Object.values(s.personal).some(p=>p.avatars.some(a=>a.officialKnowledgeIds?.includes(id))))return s;
 return write(s,actor,(s.officialKnowledge||[]).filter(k=>k.id!==id),'删除官方知识库 '+base.name);
}
export function officialKnowledgeImpact(s:Store,id:string){
 const mountedOfficial=(s.platformAgents||[]).filter(a=>a.knowledgeIds?.includes(id));
 const mountedPersonal=Object.values(s.personal).reduce((n,p)=>n+p.avatars.filter(a=>a.officialKnowledgeIds?.includes(id)).length,0);
 const publishedOfficial=(s.platformServices||[]).filter(p=>p.published&&mountedOfficial.some(a=>a.id===p.agentId)).length;
 const publishedPersonal=productReference(s,'knowledge','official:'+id)??Object.values(s.personal).reduce((n,p)=>n+(p.trainingProducts||[]).filter(x=>x.status==='已发布'&&x.knowledgeGrants?.some(g=>g.baseId==='official:'+id)).length,0);
 return {mountedOfficial:mountedOfficial.length,mountedPersonal,publishedOfficial,publishedPersonal,canDelete:!mountedOfficial.length&&!mountedPersonal};
}
export function officialKnowledgeIssue(s:Store,ids:string[],publicUse:boolean){
 return !Array.isArray(ids)||ids.length>30||new Set(ids).size!==ids.length||ids.some(id=>{const k=s.officialKnowledge?.find(x=>x.id===id);return !k||!k.enabled||publicUse&&(k.visibility!=='公开使用'||k.entries.some(e=>e.enabled&&knowledgeBlocked(s,e)))});
}
export function officialTerms(question:string){
 const words=question.toLowerCase().match(/[a-z0-9]{2,}|[\u3400-\u9fff]{2,}/g)||[];
 return [...new Set(words.flatMap(w=>/[\u3400-\u9fff]/.test(w)?Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2)):[w]))].slice(0,100);
}
export function officialDocuments(s:Store,ids:string[],includeInternal:boolean){
 return (s.officialKnowledge??[]).filter(k=>ids.includes(k.id)&&k.enabled&&(includeInternal||!officialKnowledgeIssue(s,[k.id],true)))
  .flatMap(k=>k.entries.filter(e=>e.enabled&&(includeInternal||!knowledgeBlocked(s,e,true)))
  .map(entry=>({baseId:k.id,name:k.name,entry})));
}
function matchKnowledge(s:Store,ids:string[],question:string,includeInternal:boolean){
 return rankDocuments(officialDocuments(s,ids,includeInternal),officialTerms(question));
}
export function officialKnowledgeMatch(s:Store,ids:string[],question:string){return matchKnowledge(s,ids,question,false)}
export function testOfficialKnowledge(s:Store,u:User,ids:string[],question:string){
 const actor=activeUser(s,u.id);
 return actor&&allowed(s,actor)?matchKnowledge(s,ids,question,true):[];
}
/** Administrators may rebuild the local index without reading private document contents. */
export function repairPersonalKnowledgeIndex(s:Store,u:User,ownerId:string,id:string):Store{
 const actor=activeUser(s,u.id),personal=s.personal[ownerId],base=personal?.knowledgeBases?.find(k=>k.id===id);
 if(!actor||!allowed(s,actor)||!base||base.entries.some(reference))return s;
 const indexRebuiltAt=now(),entries=base.entries.map(e=>({...e,sections:rebuildSections(e)}));
 return audit({...s,personal:{...s.personal,[ownerId]:{...personal,knowledgeBases:personal.knowledgeBases!.map(k=>k.id===id?{...k,entries,indexRebuiltAt}:k)}}},actor,'重建个人知识库索引 '+ownerId+' / '+id);
}
