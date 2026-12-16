import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
export type MemoryScope='用户级'|'分身级'|'会话级';
export type AvatarMemory={id:string;scope:MemoryScope;avatarId?:number;sessionId?:string;title:string;content:string;createdAt:string;updatedAt:string;enabled:boolean};
export type MemorySettings={enabled:boolean;disabledAvatarIds:number[]};
function personal(s:Store,u:User){const actor=activeUser(s,u.id);return actor?.role==='学生端'?s.personal[actor.id]:undefined}
export function memoriesFor(s:Store,u:User):AvatarMemory[]{return personal(s,u)?.memories||[]}
export function memorySettings(s:Store,u:User):MemorySettings{return personal(s,u)?.memorySettings||{enabled:false,disabledAvatarIds:[]}}
export function setMemorySettings(s:Store,u:User,enabled:boolean,avatarId?:number):Store{
 const p=personal(s,u);if(!p||avatarId!==undefined&&!p.avatars.some(a=>a.id===avatarId))return s;
 const old=memorySettings(s,u),settings=avatarId===undefined?{...old,enabled}:{...old,disabledAvatarIds:enabled?old.disabledAvatarIds.filter(id=>id!==avatarId):[...new Set([...old.disabledAvatarIds,avatarId])]};
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySettings:settings}}};
}
export function saveMemory(s:Store,u:User,input:{id?:string;scope:MemoryScope;avatarId?:number;sessionId?:string;title:string;content:string;enabled:boolean}):Store{
 const p=personal(s,u),all=memoriesFor(s,u),old=all.find(m=>m.id===input.id),title=input.title.trim(),content=input.content.trim();
 if(!p||input.id&&!old||!title||title.length>120||!content||content.length>4000||!['用户级','分身级','会话级'].includes(input.scope))return s;
 const avatarId=input.scope==='用户级'?undefined:input.avatarId,sessionId=input.scope==='会话级'?input.sessionId?.trim():undefined;
 if(input.scope!=='用户级'&&!p.avatars.some(a=>a.id===avatarId)||input.scope==='会话级'&&(!sessionId||sessionId.length>100))return s;
 if(all.some(m=>m.id!==input.id&&m.scope===input.scope&&m.avatarId===avatarId&&m.sessionId===sessionId&&m.title===title&&m.content===content))return s;
 const now=new Date().toISOString(),item:AvatarMemory={id:old?.id||crypto.randomUUID(),scope:input.scope,avatarId,sessionId,title,content,enabled:input.enabled,createdAt:old?.createdAt||now,updatedAt:now};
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
