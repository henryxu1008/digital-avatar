import {guestIndex,guestLabel,guestRead,guestScan,guestTotals} from './visitor-store.ts';
import {promisifyRequest} from 'idb-keyval';
import {activeUser,type Store,type Ledger} from './identity.ts';
import {StoreConflict,useTable,type Entry} from './history-storage.ts';
import {historyContext} from './local-persistence.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {pointKey,pointsRange,type WalletRow,type WalletTotals} from './points-projection.ts';
import {readHistoryPage} from './history-page.ts';
import {readWallets} from './points-accounts.ts';
import {reconciliationRows} from './credit-governance.ts';

export type PointsRead={table:IDBObjectStore;space:string;sequence:number;check:()=>void};
export async function withPoints<T>(store:Store,page:string,read:(ctx:PointsRead)=>Promise<T>,signal?:AbortSignal,mode:'readonly'|'readwrite'='readonly'){
 const ctx=historyContext(store),user=activeUser(store,ctx?.actor??null);
 if(!ctx||!user||!canManageAdminPage(store,user,page))throw new StoreConflict();
 const check=()=>{signal?.throwIfAborted();ctx.check()};
 check();
 return useTable(mode,async table=>{
  if((await promisifyRequest(table.get([ctx.space])))?.sequence!==ctx.sequence)throw new StoreConflict();
  const result=await read({table,space:ctx.space,sequence:ctx.sequence,check});
  check();
  return result;
 });
}

// A single global index permits an exact jump to a deep page. Never create a
// cursor per school account or retain an unbounded merge buffer.
export async function scanPoints<T>(ctx:PointsRead,prefix:IDBValidKey[],offset:number,
 visit:(rows:T[])=>Promise<void|false>|void|false,limit=64,after?:IDBValidKey){
 const {table}=ctx;
 let range=pointsRange(prefix,after);
 if(offset){
  const req=table.openKeyCursor(range);
  const first=await promisifyRequest(req);
  if(!first)return;
  first.advance(offset);
  const cursor=await promisifyRequest(req);
  if(!cursor)return;
  range=IDBKeyRange.bound(cursor.key,range.upper,false,true);
 }
 for(;;){
  ctx.check();
  const [rows,keys]=await Promise.all([promisifyRequest<T[]>(table.getAll(range,limit)),promisifyRequest(table.getAllKeys(range,limit))]);
  if(!rows.length||await visit(rows)===false||rows.length<limit)return;
  range=pointsRange(prefix,keys.at(-1));
 }
}
export async function pointPage<T,R>(ctx:PointsRead,prefix:IDBValidKey[],page:number,size:number,signal:AbortSignal,
 project:(row:T)=>Promise<R|undefined>|R|undefined,filtered=false){
 const count=filtered?undefined:await promisifyRequest(ctx.table.count(pointsRange(prefix)));
 return readHistoryPage<R>((visit,_signal,offset)=>scanPoints<T>(ctx,prefix,offset,async rows=>{
  for(const row of await Promise.all(rows.map(project))){
   if(row!==undefined&&visit(row)===false)return false;
  }
 },filtered?64:size),page,count,signal,size);
}
export function getAccount(ctx:PointsRead,id:string){
 return promisifyRequest<WalletRow|undefined>(ctx.table.get(pointKey(ctx.space,'account',id)));
}
export async function namesForRecords(ctx:PointsRead,id:string){
 return (await promisifyRequest<string|undefined>(ctx.table.get([ctx.space,12,'name','users',id])))??id;
}
type Account={id:string;role:string;name:string;balance:number};
export function accountsPage(store:Store,page:number,role:string,term:string,signal:AbortSignal){
 return withPoints(store,'积分与账务',async ctx=>{
  const {table,space}=ctx;
  const totals:WalletTotals=await promisifyRequest(table.get(pointKey(space,'total')))??{count:0,units:0,ledgerCount:0};
  const visitors=await guestTotals(table,space);
  const list=role?pointKey(space,'role',role):pointKey(space,'list');
  const matches=(v:Account)=>!term||(v.id+' '+v.name).toLowerCase().includes(term);
  const include=!role||role==='访客端';
  const campus=await promisifyRequest(table.count(pointsRange(list)));
  const result=await readHistoryPage<Account>(async(visit,_signal,offset)=>{
   let done=false;
   if(offset<campus)await scanPoints<string>(ctx,list,offset,async ids=>{
    for(const row of await Promise.all(ids.map(id=>getAccount(ctx,id)))){
     if(!row)throw new StoreConflict();
     if(matches(row)&&visit(row)===false){done=true;return false}
    }
   },term?64:15);
   if(include&&!done)await guestScan(table,space,Math.max(0,offset-campus),false,rows=>{
    ctx.check();
    for(const {id,name,points} of rows){
     const row={id,name,role:'访客端',balance:points};
     if(matches(row)&&visit(row)===false)return false;
    }
   });
  },page,term?undefined:campus+(include?visitors.count:0),signal);
  return {...result,accounts:totals.count+visitors.count,balance:(totals.units+visitors.units)/10000};
 },signal);
}
async function visitorAccount(ctx:PointsRead,id:string){
 const guest=await guestLabel(ctx.table,ctx.space,id);
 return {name:guest?.name??id,role:'访客端'};
}
type WalletEntry=Entry&{account?:{name:string;role:string}};
async function walletRows(ctx:PointsRead,visit:(e:WalletEntry)=>void|false,offset:number,filter=false){
 return scanPoints<IDBValidKey[]>(ctx,pointKey(ctx.space,'entries'),offset,async keys=>{
  const entries=await Promise.all(keys.map(async key=>{
   const e=await promisifyRequest<Entry>(ctx.table.get([ctx.space,...key]));
   if(!e||e.kind!=='ledger'&&e.kind!=='visitor')throw new StoreConflict();
   const account=e.kind==='ledger'?await getAccount(ctx,e.owner):await visitorAccount(ctx,e.owner);
   if(e.kind==='ledger'&&!account)throw new StoreConflict();
   return {...e,account};
  }));
  for(const entry of entries)if(visit(entry)===false)return false;
 },filter?64:15);
}
export function visitCampusLedger(store:Store,visit:(row:Ledger,owner:string)=>void|false,offset:number,term?:string,signal?:AbortSignal){
 const query=term?.toLowerCase()??'';
 return withPoints(store,'积分与账务',ctx=>scanPoints<IDBValidKey[]>(ctx,pointKey(ctx.space,'ledger'),query?0:offset,async keys=>{
  const entries=await Promise.all(keys.map(key=>promisifyRequest<Entry>(ctx.table.get([ctx.space,...key]))));
  for(const e of entries){
   if(e?.kind!=='ledger')throw new StoreConflict();
   const row=e.data as Ledger;
   if(query&&!row.reason.toLowerCase().includes(query))continue;
   if(query&&offset){offset--;continue}
   if(visit(row,e.owner)===false)return false;
  }
 },query?64:15),signal);
}
export function visitWallet(store:Store,principal:string,visit:(entry:Entry)=>void|false,signal:AbortSignal,offset:number):Promise<void>{
 if(historyContext(store)?.actor!==principal)throw new StoreConflict();
 return withPoints(store,'积分与账务',ctx=>walletRows(ctx,visit,offset),signal);
}
export type AccountEntry={key:string;id:string;name:string;role:string;amount:number;reason:string;time:number;reference?:string;kind?:string;courseId?:number;classId?:string};
type SelectedAccount={id:string;role:string};
export function ledgerPage(store:Store,page:number,matches:((row:AccountEntry)=>boolean)|undefined,signal:AbortSignal,selected?:SelectedAccount){
 return withPoints(store,'积分与账务',async ctx=>{
  const prefix=selected?[ctx.space,1,selected.role==='访客端'?'visitor':'ledger',selected.id,'']:pointKey(ctx.space,'entries');
  const total=matches?undefined:await promisifyRequest(ctx.table.count(pointsRange(prefix)));
  const owner=selected?(selected.role==='访客端'?await visitorAccount(ctx,selected.id):await getAccount(ctx,selected.id)):undefined;
  if(selected&&selected.role!=='访客端'&&owner?.role!==selected.role)throw new StoreConflict();
  function source(visit:(row:WalletEntry)=>void|false,offset:number){
   if(!selected)return walletRows(ctx,visit,offset,!!matches);
   return scanPoints<Entry>(ctx,prefix,offset,rows=>{
    for(const entry of rows)if(visit({...entry,account:owner})===false)return false;
   },matches?64:15);
  }
  return readHistoryPage<AccountEntry>((visit,_signal,offset)=>source(({data,owner:id,account,time})=>{
   let row:AccountEntry;
   if('orderId' in data){
    row={key:id+':'+data.orderId,id,name:account?.name??id,role:'访客端',amount:data.amount,
     reason:data.orderId,time,reference:data.orderId};
   }else{
    const l=data as Ledger;
    row={key:id+':'+l.id,id,name:account!.name,role:account!.role,amount:l.amount,reason:l.reason,time,
     reference:l.allocationId||l.grantId||l.redeemCode,kind:l.walletKind,courseId:l.courseId??l.grantCourseId,classId:l.classId};
   }
   if(!matches||matches(row))return visit(row);
  },offset),page,total,signal);
 },signal);
}
export function differencesPage(store:Store,page:number,signal:AbortSignal){
 return withPoints(store,'对账管理',async ctx=>{
  const key=pointKey(ctx.space,'differences'),total=await promisifyRequest(ctx.table.count(pointsRange(key)));
  const actor=activeUser(store,historyContext(store)!.actor)!;
  const empty={...store,users:[actor],personal:{}};
  const differences=guestIndex(ctx.space,'differences'),visitors=await promisifyRequest(ctx.table.count(pointsRange(differences)));
  return readHistoryPage<ReturnType<typeof reconciliationRows>[number]>(async(visit,_signal,offset)=>{
   let done=false;
   if(offset<total)await scanPoints<string>(ctx,key,offset,async ids=>{
    const {view}=await readWallets(ctx.table,ctx.space,{...empty,visitorAccounts:[]},ids);
    for(const row of reconciliationRows(view,actor))if(visit(row)===false){done=true;return false}
   },15);
   if(!done)await scanPoints<string>(ctx,differences,Math.max(0,offset-total),async ids=>{
    const {view}=await guestRead(ctx.table,ctx.space,empty,ids);
    for(const row of reconciliationRows(view,actor))if(visit(row)===false)return false;
   },15);
  },page,total+visitors,signal);
 },signal);
}
