import {navigation} from './navigation.ts';
import {activeUser,isFull,audit} from './identity.ts';
import type {Store,User} from './identity.ts';

export type AdminRole={id:string;name:string;groups:string[];pages?:string[];enabled:boolean};
export const fullRoleId='builtin-full',limitedRoleId='builtin-limited';
// Account and permission administration stays with the system administrator.
export const configurableGroups=()=>navigation['管理端'].map(g=>g.title).filter(g=>!['运营驾驶舱','用户与权限'].includes(g));
export const groupForAdminPage=(page:string)=>navigation['管理端'].find(g=>g.pages.some(p=>p.title===page))?.title;
export const pagesInGroup=(group:string)=>navigation['管理端'].find(g=>g.title===group)?.pages.map(p=>p.title).filter(p=>p!=='测试数据重置')||[];
// Older local roles have group grants only. Preserve their current access until edited.
const openAlias=(page:string)=>({'订单管理':'服务结算','API与令牌':'API 中心','外部智能体与通道':'智能体与通道','积分账户':'积分与账务','积分发放':'额度与兑换码'} as Record<string,string>)[page]||page;
export const rolePages=(role:AdminRole)=>role.pages?.map(p=>openAlias(p))??role.groups.flatMap(g=>g==='资源运营管理'?[...pagesInGroup(g),'服务结算']:pagesInGroup(g));
export function migrateAdminRolePages(s:Store):Store{
 if(!s.adminRoles)return s;
 const roles=s.adminRoles.map(r=>{
  const pages=[...new Set(rolePages(r).flatMap(p=>p==='技能与MCP'?['技能管理','MCP工具管理']:p==='本地模型'||p==='服务保障'?[]:[p]))];
  const groups=[...new Set(pages.map(p=>groupForAdminPage(p)).filter((g):g is string=>!!g))];
  return {...r,pages,groups};
 });
 return JSON.stringify(roles)===JSON.stringify(s.adminRoles)?s:{...s,adminRoles:roles};
}
export function accountRoleEnabled(s:Store,u:User){
 const current=activeUser(s,u.id);
 return !!current&&(current.role!=='管理端'||!current.adminRoleId||!!s.adminRoles?.some(r=>r.id===current.adminRoleId&&r.enabled));
}
export function canManageGroup(s:Store,u:User,group:string){
 const actor=activeUser(s,u.id);
 if(!actor||actor.role!=='管理端')return false;
 if(isFull(actor))return true;
 if(!actor.adminRoleId||!configurableGroups().includes(group))return false;
 return !!s.adminRoles?.some(r=>r.id===actor.adminRoleId&&r.enabled&&r.groups.includes(group)&&rolePages(r).some(p=>pagesInGroup(group).includes(p)));
}
export function canManageAdminPage(s:Store,u:User,page:string){
 // The school's existing model, operations and directory grants do not
 // authorize changing its brand. Local demo roles cannot supply that grant.
 if(s.school&&page==='品牌与语言')return false;
 if(page==='测试数据重置'){const actor=activeUser(s,u.id);return !!actor&&isFull(actor)}
 page=openAlias(page);
 const group=groupForAdminPage(page);
 if(!group||!canManageGroup(s,u,group))return false;
 const actor=activeUser(s,u.id);
 if(!actor||isFull(actor))return !!actor;
 const role=s.adminRoles?.find(r=>r.id===actor.adminRoleId&&r.enabled);
 return !!role&&rolePages(role).includes(page);
}
export function saveAdminRole(s:Store,u:User,input:AdminRole):Store{
 const actor=activeUser(s,u.id),old=s.adminRoles?.find(r=>r.id===input.id);
 const name=input.name.trim(),groups=[...new Set(input.groups)];
 const inherited=groups.flatMap(g=>old?.groups.includes(g)?rolePages(old).filter(p=>groupForAdminPage(p)===g):pagesInGroup(g));
 const pages=[...new Set(input.pages??inherited)];
 if(!actor||!isFull(actor)||!/^R-[A-Z0-9-]{8,40}$/.test(input.id)||!name||name.length>40||
  ['完整管理','受限管理','超级管理员','系统管理员','历史查看角色'].includes(name)||(s.adminRoles||[]).some(r=>r.id!==input.id&&r.name===name)||
  groups.some(g=>!configurableGroups().includes(g))||pages.some(p=>!groups.includes(groupForAdminPage(p)||''))||
  groups.some(g=>!pages.some(p=>pagesInGroup(g).includes(p))))return s;
 const role={...input,name,groups,pages};
 return audit({...s,adminRoles:old?(s.adminRoles||[]).map(r=>r.id===role.id?role:r):[...(s.adminRoles||[]),role]},actor,(old?'修改':'新增')+'管理员角色 '+name+' · '+(role.enabled?'启用':'停用')+' · '+(pages.join('、')||'无额外菜单'));
}
