import type {Store,User} from './identity.ts';
import {activeUser,courseIds,studentsFor,audit} from './identity.ts';
import {avatarMemoryEnabled,sensitiveMemory} from './avatar-memory.ts';
import {canManageAdminPage} from './admin-roles.ts';

export type InteractionMemory={
 id:string;avatarId:number;participantId?:string;participantName:string;groupId?:string;groupName?:string;groupNames?:string[];semanticStatus?:'pending'|'ready'|'error';semanticEmpty?:boolean;semanticRevision?:number;semanticDistilledRevision?:number;
 kind:'普通会话'|'课程学习'|'小组会话';kinds?:('普通会话'|'课程学习'|'小组会话')[];courseId?:number;courseName?:string;courseNames?:string[];title:string;content:string;sourceRef:string;
 sourceRefs?:string[];sourceTurns?:{ref:string;kind:'普通会话'|'课程学习'|'小组会话';question:string;answer?:string;courseId?:number;time:string}[];turns:number;createdAt:string;updatedAt:string;enabled:boolean;
};
type Capture={ownerId:string;avatarId:number;participantId?:string;participantName?:string;groupId?:string;groupName?:string;serviceKey?:string;serviceReplyId?:string;kind:InteractionMemory['kind'];courseId?:number;sourceRef:string;question:string;answer?:string};
const clean=(v:string,n:number)=>v.replace(/\s+/g,' ').trim().slice(0,n);
const stableId=(value:string)=>value.trim().toLowerCase();
const stripConversationLead=(value:string)=>value.replace(/^(?:(?:请问|想问下|我想知道|能不能|可以帮我|请帮我|帮我|请|那|还有|然后|关于)\s*)+/,'').replace(/[？?。！!]+$/,'').trim();
function distillQuestion(value:string){
 const text=clean(value,600).replace(/^#+\s*/,'').replace(/^\s*[-*•]\s*/,'');
 const lead=stripConversationLead(text);
 return clean(lead||text,120);
}
function distillAnswer(value:string){
 const text=value.replace(/```[\s\S]*?```/g,' ').replace(/<[^>]*>/g,' ').replace(/^\s{0,3}#{1,6}\s+/gm,'').replace(/^\s*[-*•]\s+/gm,'').replace(/\s+/g,' ').trim();
 if(!text)return '';
 const sentences=text.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
 return clean(sentences.slice(0,2).join(' '),240);
}
function explicitUserSignal(value:string){
 const text=clean(value,600);
 const match=text.match(/(?:我(?:目前|现在|正在|希望|喜欢|偏好|习惯|计划|目标是|不太理解|不懂|容易|需要|更想要|更喜欢)|请以后|以后请|之后请)[^。！？!?]{2,100}/);
 return match?clean(match[0],120):'';
}

function eligible(s:Store,input:Capture){
 const owner=activeUser(s,input.ownerId),avatar=owner&&s.personal[owner.id]?.avatars.find(a=>a.id===input.avatarId);
 if(!owner||!['教师端','学生端'].includes(owner.role)||!avatar||!avatarMemoryEnabled(s,owner,avatar.id))return false;
 if(input.kind==='小组会话'){
  const room=s.discussionRooms?.find(r=>r.id===input.groupId&&!r.closedAt),productKey=input.serviceKey||'',parts=productKey.split(':');
  const product=owner&&s.personal[owner.id]?.trainingProducts?.find(p=>p.id===parts[2]&&p.avatarId===input.avatarId&&p.status==='已发布');
  const serviceMessage=room?.messages.find(m=>m.id===input.serviceReplyId&&m.serviceReply?.serviceKey===productKey);
  if(!room||!input.groupName||parts[0]!=='service'||parts[1]!==input.ownerId||!product||!serviceMessage)return false;
  if(input.participantId){
   const participant=activeUser(s,input.participantId),memberMessage=room.messages.find(m=>input.sourceRef.endsWith(':'+m.id)&&m.senderId===input.participantId);
   if(!participant||!['教师端','学生端'].includes(participant.role)||!room.studentIds.includes(participant.id)||!memberMessage)return false;
  }
  return true;
 }
 const participant=input.participantId&&activeUser(s,input.participantId),visitor=input.participantId&&s.visitorAccounts?.find(v=>'visitor:'+v.id===input.participantId&&v.status!=='停用');
 if((!participant&&!visitor)||!input.participantName)return false;
 if(input.courseId!==undefined)return !!participant&&participant.role==='学生端'&&courseIds(s,owner).includes(input.courseId)&&courseIds(s,participant).includes(input.courseId)&&studentsFor(s,owner).some(x=>x.id===participant.id)&&s.courses.find(c=>c.id===input.courseId)?.courseAvatar?.ownerId===owner.id&&s.courses.find(c=>c.id===input.courseId)?.courseAvatar?.avatarId===input.avatarId;
 return true;
}

/** Store person-specific interactions and an optional shared group summary separately. */
export function captureInteractionMemory(s:Store,input:Capture):Store{
 if(!eligible(s,input)||!input.sourceRef.trim()||!input.question.trim())return s;
 const question=clean(input.question,600),answer=distillAnswer(input.answer||''),topic=distillQuestion(question);
 const signal=explicitUserSignal(question),turnNote=[(input.kind==='小组会话'?(input.participantId?'成员个人发言/提问':'全组讨论要点'):'互动要点')+'：'+topic,signal?'明确表达：'+signal:'',answer?'回应摘要：'+answer:''].filter(Boolean).join('\n');
 const course=input.courseId===undefined?undefined:s.courses.find(c=>c.id===input.courseId);
 if(sensitiveMemory(question+' '+(input.answer||'')))return s;
 const owner=activeUser(s,input.ownerId)!,p=s.personal[owner.id],rows=p.interactionMemories||[];
 if(rows.some(m=>(m.sourceRefs||[m.sourceRef]).includes(input.sourceRef)))return s;
 const key=(m:InteractionMemory)=>m.avatarId===input.avatarId&&(input.participantId?m.participantId===input.participantId:!!input.groupId&&m.groupId===input.groupId&&!m.participantId);
 const previous=rows.find(key),now=new Date().toISOString();
 const title=input.participantId?(input.participantName||'成员')+' · 互动记忆':(input.groupName||'小组')+' · 全组记忆';
 const courseNames=[...new Set([...(previous?.courseNames||(previous?.courseName?[previous.courseName]:[])),...(course?[course.name]:[])])];
 const groupNames=[...new Set([...(previous?.groupNames||(previous?.groupName?[previous.groupName]:[])),...(input.groupName?[input.groupName]:[])])];
 const sourceTurns=[...(previous?.sourceTurns||[]),{ref:input.sourceRef,kind:input.kind,question:clean(input.question,240),answer:clean(input.answer||'',500)||undefined,courseId:input.courseId,time:now}].slice(-20);
 const history=previous?previous.content.split('\n').filter(line=>!line.startsWith('课程背景：')&&!line.startsWith('互动场景：')).slice(-20).join('\n')+'\n':'';
 const context=(courseNames.length?'课程背景：'+courseNames.join('、')+'\n':'')+(groupNames.length?'互动场景：小组 '+groupNames.join('、')+'\n':'');
 const content=(context+history+turnNote).slice(-4000),semantic=!!p.semanticDistillationEnabled,revision=(previous?.semanticRevision||0)+1;
 const memory:InteractionMemory=previous?{...previous,title,content,kind:input.kind,kinds:[...new Set([...(previous.kinds||[previous.kind]),input.kind])],courseNames,groupNames,participantName:input.participantName||previous.participantName,groupId:input.groupId||previous.groupId,groupName:input.groupName||previous.groupName,turns:previous.turns+1,sourceRefs:[...(previous.sourceRefs||[previous.sourceRef]),input.sourceRef].slice(-500),sourceTurns,semanticRevision:revision,...(semantic?{semanticStatus:'pending' as const}:{semanticStatus:previous.semanticStatus==='ready'?'ready' as const:undefined}),updatedAt:now,enabled:true,courseId:input.courseId??previous.courseId,courseName:course?.name||previous.courseName}:{id:crypto.randomUUID(),avatarId:input.avatarId,participantId:input.participantId,participantName:input.participantName||input.groupName||'全组',groupId:input.groupId,groupName:input.groupName,groupNames,kind:input.kind,kinds:[input.kind],courseId:input.courseId,courseName:course?.name,courseNames,title,content,sourceRef:input.sourceRef,sourceRefs:[input.sourceRef],sourceTurns,semanticStatus:semantic?'pending':undefined,semanticRevision:semantic?1:0,turns:1,createdAt:now,updatedAt:now,enabled:true};
 const nextRows=previous?rows.map(m=>m.id===previous.id?memory:m):[memory,...rows];
 return {...s,personal:{...s.personal,[owner.id]:{...p,interactionMemories:nextRows}}};
}

export function semanticDistillationEnabled(s:Store,u:User){return !!activeUser(s,u.id)&&!!s.personal[u.id]?.semanticDistillationEnabled}
export function setSemanticDistillationEnabled(s:Store,u:User,enabled:boolean):Store{
 const actor=activeUser(s,u.id),p=actor&&s.personal[actor.id];if(!actor||!p||!['教师端','学生端'].includes(actor.role))return s;
 return {...s,personal:{...s.personal,[actor.id]:{...p,semanticDistillationEnabled:enabled}}};
}
export function applySemanticDistillation(s:Store,u:User,id:string,revision:number,summary:string):Store{
 const actor=activeUser(s,u.id),p=actor&&s.personal[actor.id],rows=p?.interactionMemories||[],old=rows.find(row=>row.id===id);
 const text=summary.trim();if(!actor||!p||!old||old.semanticRevision!==revision||text.length>1200||text&&sensitiveMemory(text))return s;
 const base=old.content.split('\n').filter(line=>!line.startsWith('语义蒸馏：')).join('\n'),content=(text?base+'\n语义蒸馏：'+text:base).slice(-4000);
 return {...s,personal:{...s.personal,[actor.id]:{...p,interactionMemories:rows.map(row=>row.id===id?{...row,content,semanticStatus:'ready',semanticEmpty:!text,semanticDistilledRevision:revision,updatedAt:new Date().toISOString()}:row)}}};
}
export function markSemanticDistillationFailed(s:Store,u:User,id:string,revision:number):Store{
 const actor=activeUser(s,u.id),p=actor&&s.personal[actor.id],rows=p?.interactionMemories||[],old=rows.find(row=>row.id===id);if(!actor||!p||!old||old.semanticRevision!==revision)return s;
 return {...s,personal:{...s.personal,[actor.id]:{...p,interactionMemories:rows.map(row=>row.id===id?{...row,semanticStatus:'error'}:row)}}};
}
export function retrySemanticDistillation(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id),p=actor&&s.personal[actor.id],rows=p?.interactionMemories||[],old=rows.find(row=>row.id===id);if(!actor||!p||!old||old.semanticStatus!=='error')return s;
 return {...s,personal:{...s.personal,[actor.id]:{...p,interactionMemories:rows.map(row=>row.id===id?{...row,semanticStatus:'pending'}:row)}}};
}

/** Course is provenance only; retrieval stays within the same person and/or group. */
export function recallInteractionMemory(s:Store,ownerId:string,avatarId:number,context:{participantId?:string;groupId?:string}):InteractionMemory[]{
 const owner=activeUser(s,ownerId);if(!owner||!['教师端','学生端'].includes(owner.role)||!avatarMemoryEnabled(s,owner,avatarId))return [];
 const participant=context.participantId&&(activeUser(s,context.participantId)||s.visitorAccounts?.find(v=>'visitor:'+v.id===context.participantId&&v.status!=='停用'));
 if(context.participantId&&!participant)return [];
 const rows=(s.personal[owner.id]?.interactionMemories||[]).filter(m=>m.enabled&&m.avatarId===avatarId);
 if(context.groupId){
  const room=s.discussionRooms?.find(item=>item.id===context.groupId&&!item.closedAt);
  if(!room||context.participantId&&!room.studentIds.includes(context.participantId))return [];
  return rows.filter(m=>m.groupId===context.groupId&&!m.participantId).slice(0,1);
 }
 if(!participant)return [];
 return rows.filter(m=>m.participantId===context.participantId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,3);
}

export function interactionMemoriesFor(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!actor||!['教师端','学生端'].includes(actor.role))return [];
 return (s.personal[actor.id]?.interactionMemories||[]).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
export function publishedAvatarMemoryTargets(s:Store){
 const targets=new Map<string,{key:string;ownerId:string;ownerName:string;ownerRole:'教师端'|'学生端';avatarId:number;avatarName:string;products:string[]}>();
 for(const owner of s.users.filter(item=>item.status==='启用'&&(item.role==='教师端'||item.role==='学生端'))){
  const personal=s.personal[owner.id];
  for(const product of (personal?.trainingProducts||[]).filter(item=>item.status==='已发布')){
   const avatar=personal?.avatars.find(item=>item.id===product.avatarId);if(!avatar)continue;
   const key=owner.id+':'+avatar.id,existing=targets.get(key);
   if(existing){if(!existing.products.includes(product.name))existing.products.push(product.name)}
   else targets.set(key,{key,ownerId:owner.id,ownerName:owner.name,ownerRole:owner.role as '教师端'|'学生端',avatarId:avatar.id,avatarName:avatar.name,products:[product.name]});
  }
 }
 return [...targets.values()].sort((a,b)=>a.ownerName.localeCompare(b.ownerName,'zh-CN')||a.avatarName.localeCompare(b.avatarName,'zh-CN'));
}
export function governPublishedAvatarInteractionMemory(s:Store,u:User,targetKey:string,id:string,action:'view'|'delete'|'edit',reason:string,patch?:{title:string;content:string}):Store{
 const actor=activeUser(s,u.id),target=publishedAvatarMemoryTargets(s).find(item=>item.key===targetKey),owner=target&&activeUser(s,target.ownerId),memory=owner&&s.personal[owner.id]?.interactionMemories?.find(item=>item.id===id&&item.avatarId===target.avatarId),why=reason.trim();
 if(!actor||!canManageAdminPage(s,actor,'记忆治理')||!target||!owner||!memory||!why||why.length>200)return s;
 let next=s;
 if(action==='delete')next={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],interactionMemories:(s.personal[owner.id].interactionMemories||[]).filter(item=>item.id!==id)}}};
 if(action==='edit'){
  const title=patch?.title.trim()||'',content=patch?.content.trim()||'';
  if(!patch||!title||title.length>120||!content||content.length>4000||sensitiveMemory(title+' '+content))return s;
  next={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],interactionMemories:(s.personal[owner.id].interactionMemories||[]).map(item=>item.id===id?{...item,title,content,updatedAt:new Date().toISOString()}:item)}}};
 }
 return audit(next,actor,'资源广场分身记忆治理 '+action+' / '+target.ownerId+' / '+target.avatarId+' / '+id+' / '+why);
}
export function editInteractionMemory(s:Store,u:User,id:string,title:string,content:string):Store{
 const actor=activeUser(s,u.id),old=actor&&s.personal[actor.id]?.interactionMemories?.find(m=>m.id===id),t=title.trim(),c=content.trim();
 if(!actor||!['教师端','学生端'].includes(actor.role)||!old||!t||t.length>120||!c||c.length>4000||sensitiveMemory(t+' '+c))return s;
 const p=s.personal[actor.id];return {...s,personal:{...s.personal,[actor.id]:{...p,interactionMemories:(p.interactionMemories||[]).map(m=>m.id===id?{...m,title:t,content:c,updatedAt:new Date().toISOString()}:m)}}};
}
export function removeInteractionMemory(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);if(!actor||!['教师端','学生端'].includes(actor.role)||!s.personal[actor.id]?.interactionMemories?.some(m=>m.id===id))return s;
 const p=s.personal[actor.id];return {...s,personal:{...s.personal,[actor.id]:{...p,interactionMemories:(p.interactionMemories||[]).filter(m=>m.id!==id)}}};
}
export const interactionPartition=(m:InteractionMemory)=>m.participantId?'person:'+stableId(m.participantId):'group:'+stableId(m.groupId||'');
