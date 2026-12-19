import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit,isFull} from './identity.ts';
import {directoryFor} from './agent-directory.ts';
import type {DiscoverAgent} from './agent-directory.ts';
export type AgentFeedback={id:string;ownerId:string;agentId:string;agentName:string;rating:number;comment:string;updatedAt:string;status:'待处理'|'已处理';resolution?:string};
export function ownAgentFeedback(s:Store,u:User){const a=activeUser(s,u.id);return a&&['学生端','教师端'].includes(a.role)?(s.agentFeedback||[]).filter(f=>f.ownerId===a.id):[]}
export function allAgentFeedback(s:Store,u:User){const a=activeUser(s,u.id);return a&&canManageAdminPage(s,a,'商品管理')?s.agentFeedback||[]:[]}
export function saveAgentFeedback(s:Store,u:User,platform:DiscoverAgent[],agentId:string,rating:number,comment:string):Store{
 const actor=activeUser(s,u.id),agent=directoryFor(s,u,platform).find(a=>a.id===agentId);comment=comment.trim();
 if(!actor||!agent||!Number.isInteger(rating)||rating<1||rating>5||comment.length>1000)return s;
 const old=ownAgentFeedback(s,actor).find(f=>f.agentId===agentId);
 const row:AgentFeedback={id:old?.id||crypto.randomUUID(),ownerId:actor.id,agentId,agentName:agent.name,rating,comment,updatedAt:new Date().toISOString(),status:'待处理'};
 return audit({...s,agentFeedback:old?(s.agentFeedback||[]).map(f=>f.id===old.id?row:f):[row,...(s.agentFeedback||[])]},actor,'提交智能体评价 '+agentId);
}
export function resolveAgentFeedback(s:Store,u:User,id:string,resolution:string):Store{
 const actor=activeUser(s,u.id),row=(s.agentFeedback||[]).find(f=>f.id===id);resolution=resolution.trim();
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!row||row.status==='已处理'||!resolution||resolution.length>1000)return s;
 return audit({...s,agentFeedback:(s.agentFeedback||[]).map(f=>f.id===id?{...f,status:'已处理',resolution}:f)},actor,'处理智能体评价 '+id);
}
