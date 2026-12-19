import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import {visitorAccounts} from './market-conversations.ts';
import type {VisitorAccount} from './market-conversations.ts';

export const directoryTypes=['管理员','教师','学生','访客'] as const;
export type DirectoryType=typeof directoryTypes[number];
export type DirectoryRow={id:string;name:string;type:DirectoryType;status:'启用'|'停用';orgId?:string;contact?:string;createdAt?:string;user?:User;visitor?:VisitorAccount;demo?:boolean};
const typeFor=(u:User):DirectoryType=>u.role==='管理端'?'管理员':u.role==='教师端'?'教师':'学生';
const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});

export function directoryRows(store:Store):DirectoryRow[]{
 const users:DirectoryRow[]=store.users.map(u=>({id:u.id,name:u.name,type:typeFor(u),status:u.status,orgId:u.orgId,contact:u.phone,createdAt:u.createdAt,user:u}));
 const visitors=[...(store.visitorAccounts||[])];
 return [...users,...visitors.map(v=>({id:v.id,name:v.name,type:'访客' as const,status:v.status||'启用' as const,contact:v.credential?.email,createdAt:v.createdAt,visitor:v,demo:visitorAccounts.some(f=>f.id===v.id)}))];
}
export function sortDirectory(rows:DirectoryRow[],order:string):DirectoryRow[]{
 return [...rows].sort((a,b)=>{
  let result=0;
  if(order==='姓名')result=collator.compare(a.name,b.name);
  else if(order==='状态')result=collator.compare(a.status==='启用'?'0':'1',b.status==='启用'?'0':'1');
  else if(order==='注册时间')result=(b.createdAt?Date.parse(b.createdAt):0)-(a.createdAt?Date.parse(a.createdAt):0);
  return result||directoryTypes.indexOf(a.type)-directoryTypes.indexOf(b.type)||collator.compare(a.id,b.id);
 });
}
export function maskContact(value?:string){
 if(!value)return '—';
 if(value.includes('@')){const [name,domain]=value.split('@');return name.slice(0,2)+'***@'+domain}
 return /^\d{11}$/.test(value)?value.slice(0,3)+'****'+value.slice(-4):'—';
}
export function setVisitorDirectoryStatus(store:Store,actor:User,id:string,status:'启用'|'停用'):Store{
 const admin=activeUser(store,actor.id);if(!admin||!isFull(admin))return store;
 const next=store;
 const visitor=next.visitorAccounts?.find(v=>v.id===id);if(!visitor||(visitor.status||'启用')===status)return store;
 return audit({...next,visitorAccounts:next.visitorAccounts!.map(v=>v.id===id?{...v,status}:v)},admin,`${status}访客账号 ${id}`);
}
