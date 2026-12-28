import {remoteMemory} from './memory-client.ts';
import {reference,textId,type IndexedRow} from './learning-summary.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {isPersonalUser} from './personal-access.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,isFull,audit,studentsFor} from './identity.ts';
export type MemoryScope='用户级'|'分身级'|'会话级';
export type AvatarMemory={id:string;scope:MemoryScope;avatarId?:number;sessionId?:string;title:string;content:string;createdAt:string;updatedAt:string;enabled:boolean;courseId?:number;source?:'手动录入'|'受控会话提取'|'学习记录';sourceRef?:string;learningPoint?:string;sourceRefs?:string[];suppressed?:boolean};
export type MemorySettings={enabled:boolean;disabledAvatarIds:number[];enabledCourseIds?:number[]};
function personal(s:Store,u:User){const actor=activeUser(s,u.id);return isPersonalUser(actor)?s.personal[actor.id]:undefined}
export function memoriesFor(s:Store,u:User):AvatarMemory[]{return remoteMemory?[]:personal(s,u)?.memories||[]}
function compareMemoryText(content:string){
 let digest:string|undefined;
 return (m:AvatarMemory)=>{
  const ref=reference(m);
  return ref?ref.text===(digest??=textId(content)):m.content===content;
 };
}
export function matchesMemoryText(m:AvatarMemory,content:string){return compareMemoryText(content)(m)}
export function memorySettings(s:Store,u:User):MemorySettings{return personal(s,u)?.memorySettings||{enabled:false,disabledAvatarIds:[]}}
export function setMemorySettings(s:Store,u:User,enabled:boolean,avatarId?:number):Store{
 const p=personal(s,u);if(!p||avatarId!==undefined&&!p.avatars.some(a=>a.id===avatarId))return s;
 const old=memorySettings(s,u),settings=avatarId===undefined?{...old,enabled}:{...old,disabledAvatarIds:enabled?old.disabledAvatarIds.filter(id=>id!==avatarId):[...new Set([...old.disabledAvatarIds,avatarId])]};
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySettings:settings}}};
}
export function sensitiveMemory(text:string){return /(密码|口令|身份证|银行卡|验证码|密钥|secret|password|token|\d{7,})/i.test(text)}
export function saveMemory(s:Store,u:User,input:{id?:string;scope:MemoryScope;avatarId?:number;sessionId?:string;title:string;content:string;enabled:boolean}):Store{
 const p=personal(s,u),all=memoriesFor(s,u),old=all.find(m=>m.id===input.id),title=input.title.trim(),content=input.content.trim();
 if(!p||input.id&&!old||!title||title.length>120||!content||content.length>4000||sensitiveMemory(title+' '+content)||!['用户级','分身级','会话级'].includes(input.scope))return s;
 const avatarId=input.scope==='用户级'?undefined:input.avatarId,sessionId=input.scope==='会话级'?input.sessionId?.trim():undefined;
 if(input.scope!=='用户级'&&!p.avatars.some(a=>a.id===avatarId)||input.scope==='会话级'&&(!sessionId||sessionId.length>100))return s;
 const matches=compareMemoryText(content);
 if(all.some(m=>m.id!==input.id&&m.scope===input.scope&&m.avatarId===avatarId&&m.sessionId===sessionId&&m.title===title&&matches(m)))return s;
 const now=new Date().toISOString(),item:AvatarMemory={id:old?.id||crypto.randomUUID(),scope:input.scope,avatarId,sessionId,title,content,enabled:input.enabled,createdAt:old?.createdAt||now,updatedAt:now,source:old?.source||'手动录入',sourceRef:old?.sourceRef};
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:old?all.map(m=>m.id===item.id?item:m):[item,...all]}}};
}
export function removeMemory(s:Store,u:User,id:string):Store{
 const p=personal(s,u);if(!p||!memoriesFor(s,u).some(m=>m.id===id))return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:memoriesFor(s,u).filter(m=>m.id!==id)}}};
}
export function recallCandidates(s:Store,u:User,avatarId:number,sessionId?:string):AvatarMemory[]{
 if(!avatarMemoryEnabled(s,u,avatarId))return [];
 return memoriesFor(s,u).filter(m=>m.enabled&&!m.suppressed&&m.courseId===undefined&&(m.scope==='用户级'||m.avatarId===avatarId&&(m.scope==='分身级'||m.scope==='会话级'&&!!sessionId&&m.sessionId===sessionId)));
}
export function recallMemory(s:Store,u:User,avatarId:number,query:string,sessionId?:string):AvatarMemory[]{
 const q=query.trim().toLowerCase();
 return q?recallCandidates(s,u,avatarId,sessionId).filter(m=>!reference(m)&&[m.title,m.content].join(' ').toLowerCase().includes(q)):[];
}

/** Preserve the effective privacy state when retiring the old global switch. */
export function avatarMemoryEnabled(s:Store,u:User,id:number){const p=personal(s,u),m=memorySettings(s,u);return !remoteMemory&&!!p?.avatars.some(a=>a.id===id)&&m.enabled&&!m.disabledAvatarIds.includes(id)}
export function setAvatarMemoryEnabled(s:Store,u:User,id:number,enabled:boolean):Store{
 const p=personal(s,u);if(!p?.avatars.some(a=>a.id===id))return s;const old=memorySettings(s,u);
 const disabled=new Set(old.enabled?old.disabledAvatarIds:p.avatars.map(a=>a.id));
 if(enabled)disabled.delete(id);else disabled.add(id);
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySettings:{...old,enabled:true,disabledAvatarIds:[...disabled]},memorySessions:!enabled?{...p.memorySessions,[String(id)]:undefined}:p.memorySessions}}};
}
export function courseMemoryEnabled(s:Store,u:User,cid:number){return !remoteMemory&&!!personal(s,u)&&courseIds(s,u).includes(cid)&&!!memorySettings(s,u).enabledCourseIds?.includes(cid)}
export function setCourseMemoryEnabled(s:Store,u:User,cid:number,enabled:boolean):Store{
 const p=personal(s,u);if(!p||!courseIds(s,u).includes(cid))return s;const old=memorySettings(s,u),ids=new Set(old.enabledCourseIds||[]);
 if(enabled)ids.add(cid);else ids.delete(cid);
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySettings:{...old,enabledCourseIds:[...ids]}}}};
}
export function editMemoryContent(s:Store,u:User,id:string,title:string,content:string):Store{
 const p=personal(s,u),old=memoriesFor(s,u).find(m=>m.id===id);title=title.trim();content=content.trim();
 if(!p||!old||!title||title.length>120||!content||content.length>4000||sensitiveMemory(title+' '+content))return s;
 const {__learningRef:_,...metadata}=old as AvatarMemory&IndexedRow;
 const updated={...metadata,title,content,updatedAt:new Date().toISOString()};
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:p.memories!.map(m=>m.id===id?updated:m)}}};
}
type Candidate={scope:MemoryScope;avatarId?:number;courseId?:number;sessionId?:string;title:string;content:string;source:'受控会话提取'|'学习记录';sourceRef:string;learningPoint?:string};
function putCandidate(s:Store,u:User,input:Candidate):Store{
 const p=personal(s,u);if(!p||p.memoryProcessedRefs?.includes(input.sourceRef))return s;
 if(input.courseId!==undefined?!courseMemoryEnabled(s,u,input.courseId):input.scope==='用户级'?!p.avatars.some(a=>avatarMemoryEnabled(s,u,a.id)):input.avatarId===undefined||!avatarMemoryEnabled(s,u,input.avatarId))return s;
 const matches=compareMemoryText(input.content);
 const now=new Date().toISOString(),all=memoriesFor(s,u),same=all.find(m=>m.scope===input.scope&&m.avatarId===input.avatarId&&m.courseId===input.courseId&&m.sessionId===input.sessionId&&(input.learningPoint?m.learningPoint===input.learningPoint||!m.learningPoint&&matches(m):m.title===input.title&&matches(m)));
 const item:AvatarMemory={...input,sourceRefs:[input.sourceRef],id:crypto.randomUUID(),createdAt:now,updatedAt:now,enabled:true};
 return {...s,personal:{...s.personal,[u.id]:{...p,memories:same?all.map(m=>m.id===same.id?{...m,sourceRefs:[...new Set([...(m.sourceRefs||[m.sourceRef].filter(Boolean) as string[]),input.sourceRef])]}:m):[item,...all],memoryProcessedRefs:[...(p.memoryProcessedRefs||[]),input.sourceRef]}}};
}
/** Explicit requests only; keep the prototype's parser conservative and shared by both capture paths. */
export function parseMemoryRequest(input:string):{scope:MemoryScope;content:string}|undefined{
 const m=input.trim().match(/^(?:请(?:你)?\s*)?(?:(?:帮|替)我\s*)?记住\s*(?:(用户级|分身级|会话级))?[：:，,\s]+([\s\S]{1,400})$/);
 const content=m?.[2]?.trim();if(!content||/(密码|口令|身份证|银行卡|验证码|密钥|secret|password|token|\d{7,})/i.test(content))return undefined;
 return {scope:(m?.[1]||'分身级') as MemoryScope,content};
}
export function memorySession(s:Store,u:User,id:number){return personal(s,u)?.memorySessions?.[String(id)]}
export type MemoryDistillTask={id:string;avatarId:number;avatarName:string;start:number;end:number;createdAt:string;status:'已完成'|'已跳过';memoryIds:string[];reason:string};
export function memoryDistillTasksFor(s:Store,u:User):MemoryDistillTask[]{const p=personal(s,u);return p?(p.memoryDistillTasks||[]).filter(t=>p.avatars.some(a=>a.id===t.avatarId)):[]}
export function finishMemorySession(s:Store,u:User,id:number,nextSession:string):Store{
 const p=personal(s,u);if(!p?.avatars.some(a=>a.id===id)||!nextSession)return s;
 const current=memorySession(s,u,id);let next=s;
 if(current&&avatarMemoryEnabled(s,u,id)){
 const turns=(p.agentChats?.['personal-'+id]||[]).filter(t=>t.sessionId===current&&t.memoryEligible===true);
 for(const [i,t] of turns.entries()){
 const request=parseMemoryRequest(t.q);if(!request)continue;const {scope,content}=request;
 // Explicit statements only. No inferred facts or credential-like strings.
 next=putCandidate(next,u,{scope,avatarId:scope==='用户级'?undefined:id,sessionId:scope==='会话级'?current:undefined,title:'用户明确要求记住的信息',content,source:'受控会话提取',sourceRef:'chat:'+id+':'+current+':'+i});
 }
 }
 const live=personal(next,u)!,turnCount=(p.agentChats?.['personal-'+id]||[]).filter(t=>t.sessionId===current).length,taskId='distill-'+id+'-'+current;
 const enabled=avatarMemoryEnabled(s,u,id),memoryIds=enabled&&current?(live.memories||[]).filter(m=>(m.sourceRefs||[m.sourceRef]).some(ref=>ref?.startsWith('chat:'+id+':'+current+':'))).map(m=>m.id):[];
 const tasks=live.memoryDistillTasks||[],task:MemoryDistillTask={id:taskId,avatarId:id,avatarName:p.avatars.find(a=>a.id===id)!.name,start:0,end:turnCount,createdAt:new Date().toISOString(),status:memoryIds.length?'已完成':'已跳过',memoryIds,reason:!enabled?'记忆已关闭，未新增记忆':memoryIds.length?'按授权处理明确记忆请求':'没有新的有效记忆请求'};
 return {...next,personal:{...next.personal,[u.id]:{...live,memorySessions:{...live.memorySessions,[String(id)]:nextSession},memoryDistillTasks:current&&turnCount&&!tasks.some(t=>t.id===taskId)?[task,...tasks]:tasks}}};
}
export function ensureMemorySession(s:Store,u:User,id:number,session:string):Store{
 const p=personal(s,u);if(!p?.avatars.some(a=>a.id===id)||memorySession(s,u,id))return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,memorySessions:{...p.memorySessions,[String(id)]:session}}}};
}
export function addCourseLearningMemory(s:Store,u:User,cid:number,point:string,ref:string):Store{
 if(!point.trim()||point.length>180||!ref)return s;
 return putCandidate(s,u,{scope:'分身级',courseId:cid,title:'待巩固知识点',content:'需复习：'+point,learningPoint:point,source:'学习记录',sourceRef:'course:'+cid+':'+ref});
}
export function recallCourseMemory(s:Store,u:User,cid:number){return courseMemoryEnabled(s,u,cid)?memoriesFor(s,u).filter(m=>m.enabled&&!m.suppressed&&m.courseId===cid&&m.scope==='分身级').slice(0,3):[]}

/** Current review evidence governs whether historical weak-point memories remain eligible. */
export function syncCourseLearningMemories(s:Store,u:User,cid:number,rows:{point:string;ref:string}[]):Store{
 if(!courseMemoryEnabled(s,u,cid))return s;let next=s;
 for(const row of rows)next=addCourseLearningMemory(next,u,cid,row.point,row.ref);
 const p=personal(next,u)!;const points=new Set(rows.map(r=>r.point));
 const memories=(p.memories||[]).map(m=>{if(m.courseId!==cid||m.source!=='学习记录')return m;const point=m.learningPoint||m.content.replace(/^需复习：/,'');const suppressed=!points.has(point);return !!m.suppressed===suppressed?m:{...m,learningPoint:point,suppressed}});
 return memories.some((m,i)=>m!==p.memories?.[i])?{...next,personal:{...next.personal,[u.id]:{...p,memories}}}:next;
}
export type MemoryEnginePreference={backend:'pgvector'|'独立记忆服务';vectorModel:string};
export function memoryEnginePreference(s:Store,u:User):MemoryEnginePreference|undefined{const a=activeUser(s,u.id);return a&&canManageAdminPage(s,a,'记忆治理')?s.memoryEnginePreference||{backend:'pgvector',vectorModel:''}:undefined}
export function saveMemoryEnginePreference(s:Store,u:User,input:MemoryEnginePreference):Store{
 const a=activeUser(s,u.id);if(!a||!canManageAdminPage(s,a,'记忆治理')||!['pgvector','独立记忆服务'].includes(input.backend)||!input.vectorModel.trim()||input.vectorModel.length>120)return s;
 return audit({...s,memoryEnginePreference:{...input,vectorModel:input.vectorModel.trim()}},a,'保存记忆引擎配置（未切换运行服务）');
}
export function memoryGovernanceStudents(s:Store,u:User){
 if(!canManageAdminPage(s,u,'记忆治理'))return [];
 const ids=new Set(s.classes.flatMap(c=>c.studentIds));
 return s.users.filter(x=>x.role==='学生端'&&x.status==='启用'&&ids.has(x.id));
}
export function memoryGovernanceRows(s:Store,u:User,studentId:string){if(!memoryGovernanceStudents(s,u).some(x=>x.id===studentId))return [];return (s.personal[studentId]?.memories||[])}
export function governMemory(s:Store,u:User,studentId:string,id:string,action:'view'|'delete'|'edit',reason:string,patch?:{title:string;content:string}):Store{
 const a=activeUser(s,u.id),owner=activeUser(s,studentId),m=memoryGovernanceRows(s,u,studentId).find(x=>x.id===id);
 if(!a||!owner||!m||!reason.trim()||reason.length>200)return s;
 let next=s;if(action==='delete')next=removeMemory(s,owner,id);if(action==='edit'){if(!patch)return s;next=editMemoryContent(s,owner,id,patch.title,patch.content)}
 if(action!=='view'&&next===s)return s;
 return audit(next,a,'记忆治理 '+action+' / '+studentId+' / '+id+' / '+reason.trim());
}

/** Resolve only sources belonging to this active student, never other accounts. */
export function memoryConversationSources(s:Store,u:User,m:AvatarMemory){
 const p=personal(s,u);if(!p||!memoriesFor(s,u).some(x=>x.id===m.id))return [];
 return (m.sourceRefs||[m.sourceRef]).flatMap(ref=>{const market=ref?.match(/^market:([^:]+):([^:]+)$/);if(market){const c=s.marketConversations?.find(c=>c.id===market[1]&&c.principalId===u.id);const m=c?.messages.find(m=>m.id===market[2]&&m.role==='用户');return m?[{ref:ref!,name:'个人服务会话',question:m.text}]:[]}
 const match=ref?.match(/^chat:(\d+):([^:]+):(\d+)$/);if(!match)return [];
 const id=Number(match[1]),session=match[2],index=Number(match[3]),turn=(p.agentChats?.['personal-'+id]||[]).filter(t=>t.sessionId===session&&t.memoryEligible===true)[index];
 return turn?[{ref:ref!,name:p.avatars.find(a=>a.id===id)?.name||'原分身已删除',question:turn.q}]:[]});
}

/** Session-only requests are usable immediately in that same session; end-of-session
 * distillation reuses the same source reference, never copies them into long-term scope. */
export function captureCurrentSessionMemory(s:Store,u:User,id:number):Store{
 const p=personal(s,u),session=memorySession(s,u,id);if(!p||!session||!avatarMemoryEnabled(s,u,id))return s;
 const turns=(p.agentChats?.['personal-'+id]||[]).filter(t=>t.sessionId===session&&t.memoryEligible===true);
 const index=turns.length-1,request=parseMemoryRequest(turns[index]?.q||'');
 if(request?.scope!=='会话级')return s;const {content}=request;
 return putCandidate(s,u,{scope:'会话级',avatarId:id,sessionId:session,title:'用户明确要求记住的信息',content,source:'受控会话提取',sourceRef:'chat:'+id+':'+session+':'+index});
}

/** Capture only explicit requests in the owner's own published service conversation. */
export function captureMarketMemory(s:Store,u:User,avatarId:number,sessionId:string,messageId:string):Store{
 const p=personal(s,u),c=s.marketConversations?.find(c=>c.id===sessionId&&c.principalId===u.id&&!c.archivedAt);
 const parts=c?.agentKey.split(':')||[],product=p?.trainingProducts?.find(x=>x.id===parts[2]&&x.avatarId===avatarId&&x.status==='已发布');
 const message=c?.messages.find(m=>m.id===messageId&&m.role==='用户');
 if(!p||!c||parts[0]!=='service'||parts[1]!==u.id||!product||!message||!avatarMemoryEnabled(s,u,avatarId))return s;
 const request=parseMemoryRequest(message.text);if(!request)return s;
 return putCandidate(s,u,{scope:request.scope,avatarId:request.scope==='用户级'?undefined:avatarId,sessionId:request.scope==='会话级'?sessionId:undefined,title:'用户明确要求记住的信息',content:request.content,source:'受控会话提取',sourceRef:'market:'+sessionId+':'+messageId});
}

/** Private memories are only available to the owner using their own avatar. */
export function recallOwnServiceMemory(s:Store,buyerId:string,ownerId:string|undefined,avatarId:number|undefined,sessionId?:string):AvatarMemory[]{
 if(!ownerId||buyerId!==ownerId||avatarId===undefined)return [];
 const u=activeUser(s,buyerId);if(!u||!avatarMemoryEnabled(s,u,avatarId))return [];
 const activeSession=!!sessionId&&!!s.marketConversations?.some(c=>c.id===sessionId&&c.principalId===buyerId&&!c.archivedAt&&c.agentKey.startsWith('service:'+ownerId+':')&&pAvatarMatches(s,ownerId,c.agentKey,avatarId));
 return memoriesFor(s,u).filter(m=>m.enabled&&!m.suppressed&&m.courseId===undefined&&(m.scope==='用户级'||m.avatarId===avatarId&&(m.scope==='分身级'||m.scope==='会话级'&&activeSession&&m.sessionId===sessionId))).slice(0,3);
}
function pAvatarMatches(s:Store,ownerId:string,key:string,avatarId:number){
 const parts=key.split(':');return !!s.personal[ownerId]?.trainingProducts?.some(p=>p.id===parts[2]&&p.avatarId===avatarId&&p.status==='已发布');
}
