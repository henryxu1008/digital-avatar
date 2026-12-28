import {promisifyRequest as read} from 'idb-keyval';
import {activeUser,isFull,type Store,type User} from './identity.ts';
import type {VisitorCredential} from './visitor-auth.ts';
import {verifyVisitorCredential} from './visitor-auth.ts';
import {updateVisitorProfile} from './visitor-profile.ts';
import {directoryRows,setVisitorDirectoryStatus} from './user-directory.ts';
import {guestChanges,guestIndex,guestLogin,guestRead,type GuestListing} from './visitor-store.ts';
import {commerceChanges} from './commerce-index.ts';
import {directoryChanges} from './directory-records.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import {patchFor} from './learning-database.ts';
import {historyContext,commitDirectory,commitGuest} from './local-persistence.ts';
import {pointsRange} from './points-projection.ts';
import {pointPage,withPoints} from './points-query.ts';

async function loginRecord(store:Store,identifier:string,account:boolean){
 const ctx=historyContext(store);
 if(!ctx)throw new StoreConflict();
 ctx.check();
 return useTable('readonly',async table=>{
  if((await read(table.get([ctx.space])))?.sequence!==ctx.sequence)throw new StoreConflict();
  const result=await guestLogin(table,ctx.space,identifier.trim().toLowerCase(),account);
  ctx.check();
  return result;
 });
}
export async function authenticateGuest(store:Store,identifier:string,byId:boolean,password:string,allowDemo:boolean){
 const existing=await loginRecord(store,identifier,byId);
 if(!existing?.credential||!allowDemo&&existing.id==='V001'||!await verifyVisitorCredential(existing.credential,password))throw Error('账号或密码错误');
 if(existing.status==='停用')throw Error('账号已停用，请联系管理员。');
 // Credential verification yields. A password change, revocation or another
 // sign-in while it is running invalidates the identity we just verified.
 const current=await loginRecord(store,identifier,byId);
 if(current?.id!==existing.id||current.tag!==existing.tag)throw new StoreConflict();
 return existing.id;
}
export async function checkGuestContact(store:Store,value:string){
 if(await loginRecord(store,value,false))throw Error('该手机号或邮箱已注册');
}
export async function registerGuest(store:Store,name:string,credential:VisitorCredential){
 const id='V-'+crypto.randomUUID();
 const row={id,name:name.trim(),credential,status:'启用' as const,createdAt:new Date().toISOString(),points:0,ledger:[]};
 if(!row.name||row.name.length>40)throw Error('请输入不超过40字的称呼');
 const before={...store,visitorAccounts:[]},next={...before,visitorAccounts:[row]},cells=new Map();
 const patch=patchFor([...guestChanges(before,next,cells),...commerceChanges(before,next,cells)],cells);
 await commitGuest(store,patch);
 return id;
}
export async function editGuest(store:Store,expected:Parameters<typeof updateVisitorProfile>[2],change:Parameters<typeof updateVisitorProfile>[3]){
 const ctx=historyContext(store);
 if(!ctx||ctx.visitor!==expected.id)throw new StoreConflict();
 ctx.check();
 const {view,cells}=await useTable('readonly',async table=>{
  if((await read(table.get([ctx.space])))?.sequence!==ctx.sequence)throw new StoreConflict();
  return guestRead(table,ctx.space,store,[expected.id]);
 });
 ctx.check();
 const next=updateVisitorProfile(view,expected.id,expected,change);
 if(next===view)throw Error('资料已变更或账号不可用，请关闭后重新编辑');
 const patch=patchFor(guestChanges(view,next,cells),cells);
 if(patch.items.length)await commitGuest(store,patch);
}

export function guestDirectoryPage(store:Store,page:number,order:string,query:string,signal:AbortSignal){
 return withPoints(store,'用户管理',ctx=>{
  const full=isFull(activeUser(store,historyContext(store)!.actor)!);
  const lane=order==='姓名'?'name':order==='状态'?'status':order==='注册时间升序'?'oldest':'newest';
  const term=query.trim().toLowerCase();
  return pointPage<GuestListing,GuestListing>(ctx,guestIndex(ctx.space,lane),page,24,signal,({id,name,status,contact,createdAt,tag})=>{
   if(!full)contact=undefined;
   if(term&&![id,name,contact].some(v=>v?.toLowerCase().includes(term)))return;
   return {id,name,status,contact,createdAt,tag};
  },!!term);
 },signal);
}
export function guestDetail(store:Store,id:string,signal:AbortSignal){
 return withPoints(store,'用户管理',async({table,space})=>{
  const full=isFull(activeUser(store,historyContext(store)!.actor)!);
  const {view}=await guestRead(table,space,store,[id]);
  const visitor=view.visitorAccounts?.[0];
  if(!visitor)throw new StoreConflict();
  const [row]=directoryRows({...view,users:[]});
  const usage=full?await read(table.count(pointsRange([space,1,'service','visitor:'+id,'']))):0;
  return {row:{...row,contact:full?row.contact:undefined,
   visitor:{...visitor,credential:undefined,points:full?visitor.points:0}},usage};
 },signal);
}
export async function changeGuestStatus(store:Store,user:User,entry:GuestListing,status:'启用'|'停用'){
 const patch=await withPoints(store,'用户管理',async({table,space})=>{
  const actor=activeUser(store,historyContext(store)!.actor);
  if(!actor||user.id!==actor.id||!isFull(actor))throw new StoreConflict();
  const {view,cells}=await guestRead(table,space,store,[entry.id]);
  const next=setVisitorDirectoryStatus(view,actor,entry.id,status);
  if(next===view)throw new StoreConflict();
  const edits=guestChanges(view,next,cells);
  if(edits.length!==1||cells.get(edits[0].key)?.tag!==entry.tag)throw new StoreConflict();
  return patchFor([...edits,...directoryChanges(view,next,cells)],cells);
 });
 await commitDirectory(store,patch);
}
