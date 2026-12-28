import {promisifyRequest} from 'idb-keyval';
import {pointKey} from './points-projection.ts';
import {activeUser,SESSION_KEY,type Store} from './identity.ts';
import {accountRoleEnabled,canManageAdminPage} from './admin-roles.ts';
import {historyContext} from './local-persistence.ts';
import {findCommerce,scanHistories,StoreConflict,type HistoryRows,type Entry} from './history-storage.ts';
import {visitWallet,scanPoints,withPoints} from './points-query.ts';
import {scanOperations,allTime} from './operations-query.ts';
import {commerceSearchText,type CommerceKind} from './commerce-index.ts';

type Mode='buyer'|'seller'|'admin';
type Options={mode?:Mode;offset?:number;term?:string;visitorLabels?:boolean};
const visitorSession='digital-avatar-visitor';
function authorize(store:Store,principal:string,kind:CommerceKind,mode:Mode){
 const ctx=historyContext(store);
 const id=kind==='visitor'?principal:principal.slice('visitor:'.length);
 if(mode==='buyer'&&(kind==='visitor'||principal.startsWith('visitor:'))){
  if(!id||ctx&&(ctx.visitor!==id||sessionStorage.getItem(visitorSession)!==id)||
   !store.visitorAccounts?.some(v=>v.id===id&&v.status!=='停用'))throw new StoreConflict();
 }else{
  const actor=activeUser(store,principal);
  if(!actor||!accountRoleEnabled(store,actor)||ctx&&(ctx.actor!==principal||sessionStorage.getItem(SESSION_KEY)!==principal))throw new StoreConflict();
  if(mode==='admin'){
   if(!canManageAdminPage(store,actor,kind==='visitor'?'积分与账务':'服务结算'))throw new StoreConflict();
  }else if(actor.role==='管理端'||mode==='seller'&&kind!=='service')throw new StoreConflict();
 }
 ctx?.check();
 return ctx;
}

function inMemory(store:Store,kind:CommerceKind,mode:Mode,principal:string):Entry[]{
 const list:Entry[]=[];
 function add(owner:string,data:HistoryRows[CommerceKind]){
  if(mode==='buyer'&&owner!==principal||mode==='seller'&&(!('ownerId' in data)||data.ownerId!==principal))return;
  list.push({owner,kind,data,time:Date.parse(data.time)||0,position:list.length,sequence:0});
 }
 if(kind==='visitor')for(const v of store.visitorAccounts??[])for(const r of v.ledger)add(v.id,r);
 if(kind==='service')for(const r of store.serviceUsage??[])add(r.buyerId,r);
 if(kind==='media')for(const r of store.mediaUsage??[])add(r.userId,r);
 return list;
}
// Global chronological references replace a stream and cursor per visitor.
// The allocation lane deliberately never reads purchases or service receipts.
function visitGuestEntries(store:Store,allocation:boolean,signal:AbortSignal|undefined,offset:number,term:string|undefined,
 visit:(row:HistoryRows['visitor'],owner:string)=>void|false){
 const query=term?.toLowerCase();
 return withPoints(store,allocation?'额度与兑换码':'积分与账务',ctx=>scanPoints<IDBValidKey[]>(ctx,
  pointKey(ctx.space,allocation?'visitorAllocated':'visitor'),query?0:offset,async keys=>{
   const rows=await Promise.all(keys.map(key=>promisifyRequest<Entry>(ctx.table.get([ctx.space,...key]))));
   for(const entry of rows){
    if(entry?.kind!=='visitor')throw new StoreConflict();
    const row=entry.data as HistoryRows['visitor'];
    if(query&&!row.orderId.toLowerCase().includes(query))continue;
    if(query&&offset){offset--;continue}
    if(visit(row,entry.owner)===false)return false;
   }
  }),signal);
}
export async function visitCommerce<K extends CommerceKind>(store:Store,principal:string,kind:K,
 visit:(row:HistoryRows[K],owner:string,label?:string)=>void|false,signal?:AbortSignal,{mode='buyer',offset=0,term,visitorLabels}:Options={}){
 if(!Number.isSafeInteger(offset)||offset<0||!['buyer','seller','admin'].includes(mode))throw new StoreConflict();
 const ctx=authorize(store,principal,kind,mode);
 if(visitorLabels&&(kind!=='visitor'||mode!=='buyer'))throw new StoreConflict();
 signal?.throwIfAborted();
 if(!ctx){
  const query=term?.toLowerCase();
  const labels=visitorLabels&&kind==='visitor'?new Map(store.serviceUsage?.filter(r=>r.buyerId==='visitor:'+principal).map(r=>[r.id,r.productName||r.productId])):undefined;
  for(const e of inMemory(store,kind,mode,principal).sort((a,b)=>b.time-a.time)){
   signal?.throwIfAborted();
   if(query&&!commerceSearchText(kind,e.data).toLowerCase().includes(query))continue;
   if(offset){offset--;continue}
   const label=labels?.get((e.data as HistoryRows['visitor']).orderId);
   if(visit(e.data as HistoryRows[K],e.owner,label)===false)break;
  }
  return;
 }
 if(mode==='admin'&&(kind==='media'||kind==='service')){
  const q=term?.toLowerCase();
  let skip=q?offset:0;
  return scanOperations(store,principal,kind,allTime,signal,offset-skip,e=>{
   if(q&&!commerceSearchText(kind,e.data).toLowerCase().includes(q))return;
   if(skip){skip--;return}
   return visit(e.data as HistoryRows[K],e.owner);
  });
 }
 if(mode==='admin')return visitGuestEntries(store,false,signal,offset,term,(row,id)=>visit(row as HistoryRows[K],id));
 const streams=[principal].map(owner=>({kind,owner,group:'',seller:mode==='seller',visitorLabels}));
 await scanHistories(ctx,streams,e=>{
  if(e.kind!==kind||mode==='buyer'&&e.owner!==principal||
    mode==='seller'&&(!('ownerId' in e.data)||e.data.ownerId!==principal))throw new StoreConflict();
  return visit(e.data as HistoryRows[K],e.owner,e.visitorLabel);
 },signal,offset,term);
 ctx.check();
}

export async function buyerService(store:Store,principal:string,id:string){
 const ctx=authorize(store,principal,'service','buyer');
 const value=ctx?await findCommerce(ctx,'service',id,principal):store.serviceUsage?.find(s=>s.id===id);
 ctx?.check();
 return value?.buyerId===principal?value:undefined;
}

// Merge at the database cursor, before offset/filter/page/export. Avoid reading
// all media attachments or all visitor wallets to merge one page of results.
export async function visitAdminEntries(store:Store,principal:string,group:'wallet'|'model'|'token'|'media',
 visit:(entry:Entry)=>void|false,signal:AbortSignal,offset:number){
 const wallet=group==='wallet',kind:CommerceKind=wallet?'visitor':'media';
 const ctx=authorize(store,principal,kind,'admin');
 signal.throwIfAborted();
 if(ctx)return wallet?visitWallet(store,principal,visit,signal,offset):scanOperations(store,principal,group,allTime,signal,offset,visit);
 const users=store.users.filter(u=>u.role!=='管理端').map(u=>u.id);
 const list:Entry[]=[];
 if(wallet)for(const owner of users)for(const data of store.personal[owner]?.ledger??[])list.push({kind:'ledger',owner,data,time:data.id,sequence:0,position:list.length});
 if(!wallet&&group!=='media')for(const data of store.tokenUsage??[])list.push({kind:'token',owner:data.userId,data,time:Date.parse(data.time),sequence:0,position:list.length});
 const other=group==='token'?[]:inMemory(store,kind,'admin',principal);
 for(const row of list.concat(other).sort((a,b)=>b.time-a.time).slice(offset))if(visit(row)===false)break;
}

// Administrators who may distribute credits do not automatically have
// permission to list visitor purchases or view arbitrary account entries.
export async function visitVisitorAllocations(store:Store,principal:string,
 visit:(row:HistoryRows['visitor'],owner:string)=>void|false,signal:AbortSignal,legacy=false){
 const actor=activeUser(store,principal),ctx=historyContext(store);
 if(!actor||!accountRoleEnabled(store,actor)||!canManageAdminPage(store,actor,'额度与兑换码')||
  ctx&&(ctx.actor!==principal||sessionStorage.getItem(SESSION_KEY)!==principal))throw new StoreConflict();
 const select=(row:HistoryRows['visitor'],owner:string)=>{
  if(row.amount>0&&row.orderId.startsWith('allocation:')&&(!legacy||!row.orderId.startsWith('allocation:batch:')))return visit(row,owner);
 };
 if(ctx)return visitGuestEntries(store,true,signal,0,undefined,select);
 for(const e of inMemory(store,'visitor','admin',principal).sort((a,b)=>b.time-a.time))
  if(select(e.data as HistoryRows['visitor'],e.owner)===false)return;
}
