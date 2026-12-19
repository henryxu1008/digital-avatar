import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull} from './identity.ts';
export function auditRecords(s:Store,u:User){const actor=activeUser(s,u.id);return actor&&canManageAdminPage(s,actor,'日志与审计')?[...s.audits].sort((a,b)=>b.time.localeCompare(a.time)):[]}
export function filterAudit(s:Store,u:User,query:string,actorId:string,day:string){const q=query.trim().toLowerCase();return auditRecords(s,u).filter(a=>(!actorId||a.actorId===actorId)&&(!day||a.time.slice(0,10)===day)&&(!q||[a.action,a.actorId,a.id].some(v=>v.toLowerCase().includes(q))))}
