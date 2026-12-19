import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import {visitorAccounts} from './market-conversations.ts';
import type {VisitorAccount} from './market-conversations.ts';
import {rolePages} from './admin-roles.ts';

export const directoryTypes=['管理员','教师','学生','访客'] as const;
export type DirectoryType=typeof directoryTypes[number];
export type DirectoryRow={id:string;name:string;type:DirectoryType;status:'启用'|'停用';orgId?:string;contact?:string;createdAt?:string;user?:User;visitor?:VisitorAccount;demo?:boolean};
export function directoryRoleName(store:Store,row:DirectoryRow){
 if(row.type!=='管理员'||!row.user)return '';
 return store.adminRoles?.find(r=>r.id===row.user?.adminRoleId)?.name||(!row.user.adminRoleId&&row.user.access==='完整管理'?'系统管理员':'历史查看角色');
}
export function directoryClasses(store:Store,row:DirectoryRow){
 if(row.type==='教师')return store.classes.filter(c=>c.teacherId===row.id);
 if(row.type==='学生')return store.classes.filter(c=>c.studentIds.includes(row.id));
 return [];
}
export function directoryDate(value?:string){
 if(!value||!Number.isFinite(Date.parse(value)))return '';
 const d=new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
export function directoryDateTime(value?:string){
 if(!value||!Number.isFinite(Date.parse(value)))return '';
 const d=new Date(value);
 return `${directoryDate(value)} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
export function visitorRegistrationTime(visitor:VisitorAccount){
 if(visitor.createdAt&&directoryDate(visitor.createdAt))return visitor.createdAt;
 // Older demo accounts recorded their opening time in the initial ledger entry.
 return visitor.ledger?.find(entry=>entry.orderId==='opening:'+visitor.id&&directoryDate(entry.time))?.time;
}
export function directoryInformation(store:Store,row:DirectoryRow,full:boolean):{primary:string;secondary:string}{
 if(row.type==='管理员'){
  const role=store.adminRoles?.find(r=>r.id===row.user?.adminRoleId);
  return {primary:directoryRoleName(store,row),secondary:role?(role.enabled?`业务角色 · ${rolePages(role).length} 项菜单`:'角色已停用'):row.user?.access==='完整管理'?'系统角色 · 全部菜单':'历史查看角色 · 只读'};
 }
 if(row.type==='教师'){
  const classes=directoryClasses(store,row),ids=new Set(classes.map(c=>c.id)),courses=store.courses.filter(c=>ids.has(c.classId));
  return {primary:classes.length?classes[0].name:'未分配班级',secondary:`${classes.length} 个授课班级 · ${courses.length} 门课程`};
 }
 if(row.type==='学生'){
  const classes=directoryClasses(store,row);
  return {primary:classes.length?classes[0].name:'未分配班级',secondary:[row.user?.admissionYear?row.user.admissionYear+' 级':'',row.user?.major||'',classes.length>1?`另有 ${classes.length-1} 个班级`:''].filter(Boolean).join(' · ')||'学籍信息未配置'};
 }
 return {primary:full&&row.visitor?`${row.visitor.points.toFixed(2)} 积分`:'访客账号',secondary:directoryDate(row.createdAt)?'注册于 '+directoryDate(row.createdAt):'注册时间未记录'};
}
const typeFor=(u:User):DirectoryType=>u.role==='管理端'?'管理员':u.role==='教师端'?'教师':'学生';
const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});

export function directoryRows(store:Store):DirectoryRow[]{
 const users:DirectoryRow[]=store.users.map(u=>({id:u.id,name:u.name,type:typeFor(u),status:u.status,orgId:u.orgId,contact:u.phone,createdAt:u.createdAt,user:u}));
 const visitors=[...(store.visitorAccounts||[])];
 return [...users,...visitors.map(v=>({id:v.id,name:v.name,type:'访客' as const,status:v.status||'启用' as const,contact:v.credential?.email,createdAt:visitorRegistrationTime(v),visitor:v,demo:visitorAccounts.some(f=>f.id===v.id)}))];
}
export function sortDirectory(rows:DirectoryRow[],order:string):DirectoryRow[]{
 return [...rows].sort((a,b)=>{
  let result=0;
  if(order==='姓名')result=collator.compare(a.name,b.name);
  else if(order==='状态')result=collator.compare(a.status==='启用'?'0':'1',b.status==='启用'?'0':'1');
  else if(order==='注册时间'||order==='注册时间升序'){
   const at=a.createdAt?Date.parse(a.createdAt):NaN,bt=b.createdAt?Date.parse(b.createdAt):NaN;
   if(!Number.isFinite(at)&&Number.isFinite(bt))return 1;
   if(Number.isFinite(at)&&!Number.isFinite(bt))return -1;
   if(Number.isFinite(at)&&Number.isFinite(bt))result=order==='注册时间'?bt-at:at-bt;
  }
  return result||directoryTypes.indexOf(a.type)-directoryTypes.indexOf(b.type)||collator.compare(a.id,b.id);
 });
}
export function directoryContact(value?:string){return value||'—'}
export function setVisitorDirectoryStatus(store:Store,actor:User,id:string,status:'启用'|'停用'):Store{
 const admin=activeUser(store,actor.id);if(!admin||!isFull(admin))return store;
 const next=store;
 const visitor=next.visitorAccounts?.find(v=>v.id===id);if(!visitor||(visitor.status||'启用')===status)return store;
 return audit({...next,visitorAccounts:next.visitorAccounts!.map(v=>v.id===id?{...v,status}:v)},admin,`${status}访客账号 ${id}`);
}
