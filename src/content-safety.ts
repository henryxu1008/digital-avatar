import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
export const safetyScopes=['对话输入','对话输出','公开发布','社区评论'] as const;
export type SafetyScope=typeof safetyScopes[number];
export type SafetyRule={id:string;term:string;scope:SafetyScope;enabled:boolean;updatedAt:string};
export function contentBlocked(s:Store,text:string,scope:SafetyScope){const normalized=text.normalize('NFKC').toLocaleLowerCase();return (s.safetyRules||[]).some(r=>r.enabled&&r.scope===scope&&normalized.includes(r.term.normalize('NFKC').toLocaleLowerCase()))}
export function safetyRulesFor(s:Store,u:User){const a=activeUser(s,u.id);return a&&canManageAdminPage(s,a,'敏感词与策略')?s.safetyRules||[]:[]}
export function saveSafetyRule(s:Store,u:User,input:{id?:string;term:string;scope:SafetyScope;enabled:boolean}):Store{
 const a=activeUser(s,u.id),term=input.term.trim(),all=s.safetyRules||[],old=all.find(r=>r.id===input.id);
 if(!a||!canManageAdminPage(s,a,'敏感词与策略')||input.id&&!old||!term||term.length>100||!safetyScopes.includes(input.scope)||all.some(r=>r.id!==input.id&&r.term.toLowerCase()===term.toLowerCase()&&r.scope===input.scope))return s;
 const row:SafetyRule={id:old?.id||crypto.randomUUID(),term,scope:input.scope,enabled:input.enabled,updatedAt:new Date().toISOString()};
 return audit({...s,safetyRules:old?all.map(r=>r.id===old.id?row:r):[row,...all]},a,'更新内容安全规则 '+row.id);
}
export function removeSafetyRule(s:Store,u:User,id:string):Store{
 const a=activeUser(s,u.id);if(!a||!canManageAdminPage(s,a,'敏感词与策略')||!s.safetyRules?.some(r=>r.id===id))return s;
 return audit({...s,safetyRules:s.safetyRules.filter(r=>r.id!==id)},a,'删除内容安全规则 '+id);
}
