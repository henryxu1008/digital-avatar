import type {Store,User} from './identity.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {activeUser} from './identity.ts';
import {avatarMemoryEnabled,setAvatarMemoryEnabled,sensitiveMemory} from './avatar-memory.ts';

export type InteractionMemory={
 localEpoch?:string;id:string;avatarId:number;participantId?:string;participantName:string;groupId?:string;groupName?:string;groupNames?:string[];semanticStatus?:'pending'|'ready'|'error';semanticEmpty?:boolean;semanticRevision?:number;semanticDistilledRevision?:number;
 kind:'普通会话'|'课程学习'|'小组会话';kinds?:('普通会话'|'课程学习'|'小组会话')[];courseId?:number;courseName?:string;courseNames?:string[];title:string;content:string;sourceRef:string;
 sourceRefs?:string[];sourceTurns?:{ref:string;kind:'普通会话'|'课程学习'|'小组会话';question:string;answer?:string;courseId?:number;time:string}[];turns:number;createdAt:string;updatedAt:string;enabled:boolean;
};
type Capture={ownerId:string;avatarId:number;participantId?:string;participantName?:string;groupId?:string;groupName?:string;serviceKey?:string;serviceReplyId?:string;kind:InteractionMemory['kind'];courseId?:number;sourceRef:string;question:string;answer?:string};
// Pages is a local preview, never a campus authority. Keep no third party's
// conversation in the avatar owner's store. New records hold source references,
// not a second copy of private messages or mounted materials.
const stableId=(value:string)=>value.trim().toLowerCase();
function allow(s:Store,u:User,id:number){
 const p=s.personal[u.id];return !s.school&&!!activeUser(s,u.id)&&!avatarBlocked(s,u.id,id)&&!!p?.avatars.some(a=>a.id===id)&&
  (p.localInteractionEpoch===undefined?avatarMemoryEnabled(s,u,id):!!p.localInteractionEpoch&&!p.memorySettings?.disabledAvatarIds.includes(id));
}
export function localAvatarInteractionEnabled(s:Store,u:User,id:number){return allow(s,u,id)}
export function setLocalAvatarInteractionEnabled(s:Store,u:User,id:number,enabled:boolean):Store{
 const p=s.personal[u.id];
 if(s.school||!activeUser(s,u.id)||!p?.avatars.some(a=>a.id===id)||p.localInteractionEpoch===null||allow(s,u,id)===enabled)return s;
 let next:Store;
 if(p.localInteractionEpoch!==undefined){
  const others=new Set(p.memorySettings?.disabledAvatarIds||[]);if(enabled)others.delete(id);else others.add(id);
  next={...s,personal:{...s.personal,[u.id]:{...p,memorySettings:{...p.memorySettings,enabled:p.memorySettings?.enabled??false,disabledAvatarIds:[...others]}}}};
 }else next=setAvatarMemoryEnabled(s,u,id,enabled);
 // The avatar-specific switch cannot revive earlier local source pointers.
 // Keep opaque pointer tombstones for deduplication if a completed turn is replayed.
 return enabled||next===s?next:{...next,personal:{...next.personal,[u.id]:{...next.personal[u.id],interactionMemories:p.interactionMemories?.map(row=>row.avatarId!==id?row:{...row,enabled:false,localEpoch:'withdrawn',title:'',content:'',sourceTurns:undefined})}}};
}
export function localInteractionEnabled(s:Store,u:User){
 const p=s.personal[u.id];return !s.school&&!!p&&(p.localInteractionEpoch!==undefined?!!p.localInteractionEpoch:p.avatars.some(a=>allow(s,u,a.id)));
}
export function setLocalInteractionEnabled(s:Store,u:User,enabled:boolean):Store{
 const a=activeUser(s,u.id),p=s.personal[u.id];if(s.school||!a||!p||!['教师端','学生端'].includes(a.role))return s;
 return {...s,personal:{...s.personal,[a.id]:{...p,localInteractionEpoch:enabled?crypto.randomUUID():null}}};
}
function source(s:Store,u:User,avatarId:number,ref:string){
 for(const room of s.personal[u.id]?.generalChats||[]){
  if(room.avatarId!==avatarId||room.archivedAt||!ref.startsWith('general:'+room.id+':'))continue;
  const id=ref.slice(('general:'+room.id+':').length),i=room.messages.findIndex(m=>m.role==='user'&&m.id===id),q=room.messages[i],a=room.messages[i+1];
  if(i>=0&&q?.role==='user'&&a?.role==='assistant'&&a.usageId&&!room.messages.slice(0,i+2).some(m=>m.attachment||m.documentText))return {q,a};
 }
}
const sourceText='仅保留来源引用，不另存问答正文。';
function authorized(s:Store,u:User,row:InteractionMemory){
 if(!allow(s,u,row.avatarId)||row.kind!=='普通会话'||row.participantId!==u.id||!!row.groupId||row.courseId!==undefined||row.kinds?.some(k=>k!=='普通会话')||
  row.localEpoch!==undefined&&row.localEpoch!==(s.personal[u.id].localInteractionEpoch??'avatar-setting')||row.localEpoch===undefined&&s.personal[u.id].localInteractionEpoch!==undefined)return false;
 const refs=row.sourceRefs??[row.sourceRef];
 return Array.isArray(refs)&&refs.length>0&&refs.includes(row.sourceRef)&&refs.every(ref=>typeof ref==='string'&&!!source(s,u,row.avatarId,ref));
}
export function captureInteractionMemory(s:Store,input:Capture):Store{
 const u=activeUser(s,input.ownerId);
 if(!u||!allow(s,u,input.avatarId)||input.kind!=='普通会话'||input.participantId!==u.id||input.courseId!==undefined||input.groupId)return s;
 const pair=source(s,u,input.avatarId,input.sourceRef);
 if(!pair||pair.q.text!==input.question||pair.a.text!==input.answer||sensitiveMemory(pair.q.text+' '+pair.a.text))return s;
 const p=s.personal[u.id],rows=p.interactionMemories||[];
 if(rows.some(m=>m.sourceRef===input.sourceRef))return s;
 const time=new Date().toISOString(),row:InteractionMemory={id:crypto.randomUUID(),localEpoch:p.localInteractionEpoch??'avatar-setting',avatarId:input.avatarId,participantId:u.id,participantName:u.name,kind:'普通会话',title:u.name+' · 互动记忆',content:sourceText,sourceRef:input.sourceRef,sourceRefs:[input.sourceRef],turns:1,createdAt:time,updatedAt:time,enabled:true};
 return {...s,personal:{...s.personal,[u.id]:{...p,interactionMemories:[row,...rows]}}};
}
// Local conversation history is not an authorized persona knowledge source.
export function recallInteractionMemory(_s:Store,_ownerId:string,_avatarId:number,_context:{participantId?:string;groupId?:string;courseId?:number}):InteractionMemory[]{return []}
export function interactionMemoriesFor(s:Store,u:User):InteractionMemory[]{
 if(s.school)return [];
 const actor=activeUser(s,u.id);if(!actor||!['教师端','学生端'].includes(actor.role))return [];
 return (s.personal[u.id]?.interactionMemories||[]).filter(r=>authorized(s,actor,r)).map(row=>{
  const refs=row.sourceRefs??[row.sourceRef];
  const turns=refs.map(ref=>{const pair=source(s,actor,row.avatarId,ref)!;return {ref,kind:'普通会话' as const,question:pair.q.text.slice(0,240),time:row.updatedAt}});
  // Never expose a legacy aggregated summary: only the still readable original turns.
  return {id:row.id,avatarId:row.avatarId,participantId:actor.id,participantName:actor.name,kind:'普通会话' as const,title:actor.name+' · 互动记忆',content:sourceText,sourceRef:row.sourceRef,sourceRefs:[...new Set(refs)],sourceTurns:turns,turns:turns.length,enabled:true,createdAt:row.createdAt,updatedAt:row.updatedAt};
 }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
export function removeInteractionMemory(s:Store,u:User,id:string):Store{
 const p=s.personal[u.id],old=p?.interactionMemories?.find(m=>m.id===id);
 if(!p||!old||!authorized(s,u,old))return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,interactionMemories:p.interactionMemories!.filter(m=>m.id!==id)}}};
}
export const interactionPartition=(m:InteractionMemory)=>m.participantId?'person:'+stableId(m.participantId):'group:'+stableId(m.groupId||'');
