import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
export type MemoryScope='用户级'|'分身级'|'会话级';
export type AvatarMemory={id:string;scope:MemoryScope;avatarId?:number;sessionId?:string;title:string;content:string;createdAt:string;updatedAt:string;enabled:boolean;origin?:'本人录入'|'会话摘录';sourceTaskId?:string};
export type MemorySettings={enabled:boolean;disabledAvatarIds:number[]};
function personal(s:Store,u:User){const actor=activeUser(s,u.id);return actor?.role==='学生端'?s.personal[actor.id]:undefined}
export function memoriesFor(s:Store,u:User):AvatarMemory[]{return personal(s,u)?.memories||[]}
export function memorySettings(s:Store,u:User):MemorySettings{return personal(s,u)?.memorySettings||{enabled:false,disabledAvatarIds:[]}}
export function setMemorySettings(s:Store,u:User,enabled:boolean,avatarId?:number):Store{
 const p=personal(s,u);if(!p||avatarId!==undefined&&!p.avatars.some(a=>a.id===avatarId))return s;
 const old=memorySettings(s,u),settings=avatarId===undefined?{...old,enabled}:{...old,disabledAvatarIds:enabled?old.disabledAvatarIds.filter(id=>id!==avatarId):[...new Set([...old.disabledAvatarIds,avatarId])]};
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySettings:settings}}};
}
export function saveMemory(s:Store,u:User,input:{id?:string;scope:MemoryScope;avatarId?:number;sessionId?:string;title:string;content:string;enabled:boolean;origin?:AvatarMemory['origin'];sourceTaskId?:string}):Store{
 const p=personal(s,u),all=memoriesFor(s,u),old=all.find(m=>m.id===input.id),title=input.title.trim(),content=input.content.trim();
 if(!p||input.id&&!old||!title||title.length>120||!content||content.length>4000||!['用户级','分身级','会话级'].includes(input.scope))return s;
 const avatarId=input.scope==='用户级'?undefined:input.avatarId,sessionId=input.scope==='会话级'?input.sessionId?.trim():undefined;
 if(input.scope!=='用户级'&&!p.avatars.some(a=>a.id===avatarId)||input.scope==='会话级'&&(!sessionId||sessionId.length>100))return s;
 if(all.some(m=>m.id!==input.id&&m.scope===input.scope&&m.avatarId===avatarId&&m.sessionId===sessionId&&m.title===title&&m.content===content))return s;
 const now=new Date().toISOString(),item:AvatarMemory={id:old?.id||crypto.randomUUID(),scope:input.scope,avatarId,sessionId,title,content,enabled:input.enabled,createdAt:old?.createdAt||now,updatedAt:now,origin:old?.origin||input.origin||'本人录入',sourceTaskId:old?.sourceTaskId||input.sourceTaskId};
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:old?all.map(m=>m.id===item.id?item:m):[item,...all]}}};
}
export function removeMemory(s:Store,u:User,id:string):Store{
 const p=personal(s,u);if(!p||!memoriesFor(s,u).some(m=>m.id===id))return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:memoriesFor(s,u).filter(m=>m.id!==id)}}};
}
export function recallMemory(s:Store,u:User,avatarId:number,query:string,sessionId?:string):AvatarMemory[]{
 const p=personal(s,u),settings=memorySettings(s,u),q=query.trim().toLowerCase();
 if(!p||!settings.enabled||settings.disabledAvatarIds.includes(avatarId)||!p.avatars.some(a=>a.id===avatarId)||!q)return [];
 return memoriesFor(s,u).filter(m=>m.enabled&&(m.scope==='用户级'||m.avatarId===avatarId&&(m.scope==='分身级'||m.scope==='会话级'&&!!sessionId&&m.sessionId===sessionId))&&[m.title,m.content].join(' ').toLowerCase().includes(q));
}

export type MemoryDistillTask={id:string;avatarId:number;avatarName:string;start:number;end:number;createdAt:string;status:'已完成'|'已跳过';memoryIds:string[];reason:string};
export function memoryDistillTasksFor(s:Store,u:User):MemoryDistillTask[]{const p=personal(s,u);return p?(p.memoryDistillTasks||[]).filter(t=>p.avatars.some(a=>a.id===t.avatarId)):[]}
export function canEndMemorySession(s:Store,u:User,avatarId:number){const p=personal(s,u);return !!p&&p.avatars.some(a=>a.id===avatarId)&&(p.agentChats?.['personal-'+avatarId]?.length||0)>(p.memorySessionCursors?.[avatarId]||0)}
// Conservative local extractive method: only explicit student instructions, never assistant assertions or inferred traits.
export function endMemorySession(s:Store,u:User,avatarId:number):Store{
 const p=personal(s,u),avatar=p?.avatars.find(a=>a.id===avatarId);if(!p||!avatar||!canEndMemorySession(s,u,avatarId))return s;
 const turns=p.agentChats?.['personal-'+avatarId]||[],start=p.memorySessionCursors?.[avatarId]||0,end=turns.length,id='distill-'+avatarId+'-'+start+'-'+end;
 const settings=memorySettings(s,u),enabled=settings.enabled&&!settings.disabledAvatarIds.includes(avatarId);
 let next=s;const memoryIds:string[]=[];
 if(enabled){for(const turn of turns.slice(start,end)){if(!turn.memoryEligible)continue;const content=turn.q.match(/^(?:请记住|记住)[：:]\s*(.+)$/s)?.[1]?.trim();if(!content||content.length>2000)continue;const before=memoriesFor(next,u);next=saveMemory(next,u,{scope:'分身级',avatarId,title:content.slice(0,120),content,enabled:true,origin:'会话摘录',sourceTaskId:id});const added=memoriesFor(next,u).find(m=>!before.some(b=>b.id===m.id));if(added)memoryIds.push(added.id)}}
 const latest=personal(next,u)!;const task:MemoryDistillTask={id,avatarId,avatarName:avatar.name,start,end,createdAt:new Date().toISOString(),status:memoryIds.length?'已完成':'已跳过',memoryIds,reason:!enabled?'记忆已关闭，未保存任何新记忆':memoryIds.length?'仅摘录本人明确要求记住的内容':'没有新的明确记忆指令，或内容已经存在'};
 return {...next,personal:{...next.personal,[u.id]:{...latest,memorySessionCursors:{...latest.memorySessionCursors,[avatarId]:end},memoryDistillTasks:[task,...(latest.memoryDistillTasks||[])]}}};
}
