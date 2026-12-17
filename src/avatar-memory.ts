import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
export type MemoryScope='用户级'|'分身级'|'会话级';
export type AvatarMemory={id:string;scope:MemoryScope;avatarId?:number;sessionId?:string;title:string;content:string;createdAt:string;updatedAt:string;enabled:boolean;courseId?:number;source?:'手动录入'|'受控会话提取'|'学习记录';sourceRef?:string};
export type MemorySettings={enabled:boolean;disabledAvatarIds:number[];enabledCourseIds?:number[]};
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
 const now=new Date().toISOString(),item:AvatarMemory={id:old?.id||crypto.randomUUID(),scope:input.scope,avatarId,sessionId,title,content,enabled:input.enabled,createdAt:old?.createdAt||now,updatedAt:now,source:old?.source||'手动录入',sourceRef:old?.sourceRef};
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:old?all.map(m=>m.id===item.id?item:m):[item,...all]}}};
}
export function removeMemory(s:Store,u:User,id:string):Store{
 const p=personal(s,u);if(!p||!memoriesFor(s,u).some(m=>m.id===id))return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:memoriesFor(s,u).filter(m=>m.id!==id)}}};
}
export function recallMemory(s:Store,u:User,avatarId:number,query:string,sessionId?:string):AvatarMemory[]{
 const p=personal(s,u),settings=memorySettings(s,u),q=query.trim().toLowerCase();
 if(!p||!settings.enabled||settings.disabledAvatarIds.includes(avatarId)||!p.avatars.some(a=>a.id===avatarId)||!q)return [];
 return memoriesFor(s,u).filter(m=>m.enabled&&m.courseId===undefined&&(m.scope==='用户级'||m.avatarId===avatarId&&(m.scope==='分身级'||m.scope==='会话级'&&!!sessionId&&m.sessionId===sessionId))&&[m.title,m.content].join(' ').toLowerCase().includes(q));
}

/** Preserve the effective privacy state when retiring the old global switch. */
export function avatarMemoryEnabled(s:Store,u:User,id:number){const p=personal(s,u),m=memorySettings(s,u);return !!p?.avatars.some(a=>a.id===id)&&m.enabled&&!m.disabledAvatarIds.includes(id)}
export function setAvatarMemoryEnabled(s:Store,u:User,id:number,enabled:boolean):Store{
 const p=personal(s,u);if(!p?.avatars.some(a=>a.id===id))return s;const old=memorySettings(s,u);
 const disabled=new Set(old.enabled?old.disabledAvatarIds:p.avatars.map(a=>a.id));
 if(enabled)disabled.delete(id);else disabled.add(id);
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySettings:{...old,enabled:true,disabledAvatarIds:[...disabled]},memorySessions:!enabled?{...p.memorySessions,[String(id)]:undefined}:p.memorySessions}}};
}
export function courseMemoryEnabled(s:Store,u:User,cid:number){return !!personal(s,u)&&courseIds(s,u).includes(cid)&&!!memorySettings(s,u).enabledCourseIds?.includes(cid)}
export function setCourseMemoryEnabled(s:Store,u:User,cid:number,enabled:boolean):Store{
 const p=personal(s,u);if(!p||!courseIds(s,u).includes(cid))return s;const old=memorySettings(s,u),ids=new Set(old.enabledCourseIds||[]);
 if(enabled)ids.add(cid);else ids.delete(cid);
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySettings:{...old,enabledCourseIds:[...ids]}}}};
}
export function editMemoryContent(s:Store,u:User,id:string,title:string,content:string):Store{
 const p=personal(s,u),old=memoriesFor(s,u).find(m=>m.id===id);title=title.trim();content=content.trim();
 if(!p||!old||!title||title.length>120||!content||content.length>4000)return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:p.memories!.map(m=>m.id===id?{...m,title,content,updatedAt:new Date().toISOString()}:m)}}};
}
type Candidate={scope:MemoryScope;avatarId?:number;courseId?:number;sessionId?:string;title:string;content:string;source:'受控会话提取'|'学习记录';sourceRef:string};
function putCandidate(s:Store,u:User,input:Candidate):Store{
 const p=personal(s,u);if(!p||p.memoryProcessedRefs?.includes(input.sourceRef))return s;
 if(input.courseId!==undefined?!courseMemoryEnabled(s,u,input.courseId):input.avatarId===undefined||!avatarMemoryEnabled(s,u,input.avatarId))return s;
 const now=new Date().toISOString(),all=memoriesFor(s,u),same=all.find(m=>m.scope===input.scope&&m.avatarId===input.avatarId&&m.courseId===input.courseId&&m.sessionId===input.sessionId&&m.title===input.title&&m.content===input.content);
 const item:AvatarMemory={...input,id:crypto.randomUUID(),createdAt:now,updatedAt:now,enabled:true};
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:same?all:[item,...all],memoryProcessedRefs:[...(p.memoryProcessedRefs||[]),input.sourceRef]}}};
}
export function memorySession(s:Store,u:User,id:number){return personal(s,u)?.memorySessions?.[String(id)]}
export function finishMemorySession(s:Store,u:User,id:number,nextSession:string):Store{
 const p=personal(s,u);if(!p?.avatars.some(a=>a.id===id)||!nextSession)return s;
 const current=memorySession(s,u,id);let next=s;
 if(current&&avatarMemoryEnabled(s,u,id)){
 const turns=(p.agentChats?.['personal-'+id]||[]).filter(t=>t.sessionId===current&&t.memoryEligible===true);
 for(const [i,t] of turns.entries()){
 const content=t.q.match(/^(?:请)?(?:帮我)?记住[：:\s]+(.{1,400})$/)?.[1]?.trim();
 // Explicit statements only. No inferred facts or credential-like strings.
 if(content&&!/(密码|口令|身份证|银行卡|验证码|密钥|secret|password|token|\d{7,})/i.test(content))next=putCandidate(next,u,{scope:'分身级',avatarId:id,title:'用户明确要求记住的信息',content,source:'受控会话提取',sourceRef:'chat:'+id+':'+current+':'+i});
 }
 }
 const live=personal(next,u)!;return {...next,personal:{...next.personal,[u.id]:{...live,memorySessions:{...live.memorySessions,[String(id)]:nextSession}}}};
}
export function ensureMemorySession(s:Store,u:User,id:number,session:string):Store{
 const p=personal(s,u);if(!p?.avatars.some(a=>a.id===id)||memorySession(s,u,id))return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySessions:{...p.memorySessions,[String(id)]:session}}}};
}
export function addCourseLearningMemory(s:Store,u:User,cid:number,point:string,ref:string):Store{
 if(!point.trim()||point.length>180||!ref)return s;
 return putCandidate(s,u,{scope:'分身级',courseId:cid,title:'待巩固知识点',content:'需复习：'+point,source:'学习记录',sourceRef:'course:'+cid+':'+ref});
}
export function recallCourseMemory(s:Store,u:User,cid:number){return courseMemoryEnabled(s,u,cid)?memoriesFor(s,u).filter(m=>m.enabled&&m.courseId===cid&&m.scope==='分身级').slice(0,3):[]}
