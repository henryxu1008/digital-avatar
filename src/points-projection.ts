import {jobCounts,rosterSize} from './roster-records.ts';
import {promisifyRequest} from 'idb-keyval';
import type {Ledger,Store,User} from './identity.ts';
import type {Cell} from './learning-database.ts';
import type {LedgerIndex} from './ledger-index.ts';
import type {AllocationBatch} from './credit-allocation.ts';
import type {AutomationAward} from './credit-automation-engine.ts';
import {distributionCounts,type DistributionJob} from './credit-distribution-jobs.ts';
import {entryKey,StoreConflict,type Entry} from './history-storage.ts';
import {directoryEntry} from './directory-index.ts';
import {activityRow} from './activity-records.ts';
import {codeUsage,demoCreditCodes} from './credit-governance.ts';

export const pointKey=(space:string,...path:IDBValidKey[])=>[space,16,...path];
export const pointsRange=(prefix:IDBValidKey[],after?:IDBValidKey)=>IDBKeyRange.bound(after??prefix,[...prefix,[]],!!after,true);
export type WalletRow={
 id:string;name:string;role:'教师端'|'学生端';rank:number;orgId:string;number:string;
 enabled:boolean;balance:number;units:number;createdAt?:string;ledgerCount:number;
};
export type WalletTotals={count:number;units:number;ledgerCount:number};
export type JobRow=Omit<DistributionJob,'recipients'|'batchIds'>&{counts:ReturnType<typeof distributionCounts>};
export type CreditRecord=Omit<AllocationBatch,'recipients'>&{source:'job'|'batch'|'award'|'legacy';count:number;owner?:string};
type Delta={cell:Cell;old?:Cell};
const units=(n:number)=>Math.round(n*10000);

function rowForUser(cell:Cell,old?:WalletRow):WalletRow|undefined{
 if(cell.value===undefined)return;
 const {rank,row}=directoryEntry(cell),u=row as User;
 if(u.role!=='学生端'&&u.role!=='教师端')return;
 return {id:u.id,name:u.name,role:u.role,createdAt:u.createdAt,orgId:u.orgId,enabled:u.status==='启用',
  number:(u.role==='学生端'?u.studentNumber:u.employeeNumber)||u.id,rank,balance:old?.balance??0,units:old?.units??0,ledgerCount:old?.ledgerCount??0};
}

function writeAccount(table:IDBObjectStore,space:string,totals:WalletTotals,row:WalletRow,n:1|-1){
 const {rank,id,role,enabled,balance}=row;
 totals.count+=n;
 totals.ledgerCount+=row.ledgerCount*n;
 totals.units+=units(balance)*n;
 const write=(path:IDBValidKey[],value:unknown)=>{
  const key=pointKey(space,...path);
  if(n===1)table.put(value,key);else table.delete(key);
 };
 write(['account',id],row);
 write(['list',rank,id],id);
 write(['role',role,rank,id],id);
 if(enabled)write(['active',role,rank,id],id);
 if(units(balance)!==row.units)write(['differences',rank,id],id);
}

// Seed order is users, wallet, bank. Ordinary writes can change all three
// components in any order, so fold each owner once per transaction.
async function accountRows(table:IDBObjectStore,space:string,changes:Cell[],initial:boolean){
 const owners=new Map<string,{user?:Cell;wallet?:Cell;bank?:Cell}>();
 for(const cell of changes){
  const kind=cell.key.startsWith('dir-users:')?'user':cell.key.startsWith('wallet:')?'wallet':cell.key.startsWith('bank:')?'bank':undefined;
  if(!kind)continue;
  const [id]=JSON.parse(cell.key.slice(cell.key.indexOf(':')+1));
  if(!owners.has(id))owners.set(id,{});
  owners.get(id)![kind]=cell;
 }
 if(!owners.size)return;
 const totalKey=pointKey(space,'total');
 const totals:WalletTotals=await promisifyRequest(table.get(totalKey))??{count:0,units:0,ledgerCount:0};
 const entries=Array.from(owners);
 for(let i=0;i<entries.length;i+=64)await Promise.all(entries.slice(i,i+64).map(async([id,{user,wallet,bank}])=>{
  const old:WalletRow|undefined=initial&&user?undefined:await promisifyRequest(table.get(pointKey(space,'account',id)));
  const row=user?rowForUser(user,old):old&&{...old};
  if(old&&user)writeAccount(table,space,totals,old,-1);
  if(!row)return;
  if(!old&&user&&!initial){
   const suffix=JSON.stringify([id]);
   [wallet,bank]=await Promise.all([wallet??promisifyRequest(table.get([space,'wallet:'+suffix])),bank??promisifyRequest(table.get([space,'bank:'+suffix]))]);
  }
  if(wallet)row.balance=Number(wallet.value??0);
  if(bank){
   const index=bank.value as LedgerIndex|undefined;
   row.units=index?index.incomeUnits-index.expenseUnits:0;
   row.ledgerCount=index?.count??0;
  }
  if(!Number.isFinite(row.balance)||!Number.isFinite(row.units))throw new StoreConflict();
  if(old&&!user){
   totals.units+=units(row.balance)-units(old.balance);
   totals.ledgerCount+=row.ledgerCount-old.ledgerCount;
   const delta=units(row.balance)!==row.units;
   if(row.balance!==old.balance||row.units!==old.units||row.ledgerCount!==old.ledgerCount)table.put(row,pointKey(space,'account',row.id));
   if(delta!==(units(old.balance)!==old.units)){
    const key=pointKey(space,'differences',row.rank,row.id);
    if(delta)table.put(row.id,key);else table.delete(key);
   }
  }else writeAccount(table,space,totals,row,1);
 }));
 table.put(totals,totalKey);
}

const stamp=(time:string)=>-(Date.parse(time)||0);
const recordKey=(space:string,source:string,id:string,time:string)=>pointKey(space,'records',stamp(time),source,id);
async function creditRecord(table:IDBObjectStore,space:string,cell:Cell,remove:boolean,shared=0){
 const lane=cell.key.slice(4,cell.key.indexOf(':'));
 const {rank,row}=activityRow(cell);
 function record(r:CreditRecord){
  const key=recordKey(space,r.source,r.id,r.time);
  if(remove)table.delete(key);else table.put(r,key);
 }
 if(lane==='creditAutomationAwards'){
  const a=row as AutomationAward;
  record({id:a.id,role:a.role,amount:a.amount,total:a.amount,time:a.createdAt,actorId:'',source:'award',owner:a.accountId,count:1});
 }
 if(lane==='creditDistributionJobs'){
  const {recipients,batchIds,...job}=row as DistributionJob;
  const counts=jobCounts(cell);
  const key=pointKey(space,'jobs',rank,job.id);
  if(remove)table.delete(key);else table.put({...job,counts},key);
  if(counts.success)record({id:job.id,role:job.role,amount:job.amount,total:units(job.amount*counts.success)/10000,
   time:job.createdAt,actorId:job.actorId,note:job.note,source:'job',count:counts.success});
  for(let i=shared;i<batchIds.length;i++){
   const id=batchIds[i];
   const child=pointKey(space,'child',id);
   if(remove)table.delete(child);else table.put(true,child);
   const batch:CreditRecord|undefined=await promisifyRequest(table.get(pointKey(space,'batch',id)));
   if(batch){
    const k=recordKey(space,'batch',id,batch.time);
    if(remove)table.put(batch,k);else table.delete(k);
   }
  }
 }
 if(lane==='creditAllocationBatches'){
  const {recipients,...batch}=row as AllocationBatch;
  const item:CreditRecord={...batch,source:'batch',count:rosterSize(cell)};
  const key=pointKey(space,'batch',item.id);
  if(remove)table.delete(key);else table.put(item,key);
  if(remove||!await promisifyRequest(table.getKey(pointKey(space,'child',item.id))))record(item);
 }
}
export async function projectPoints(table:IDBObjectStore,space:string,changes:Delta[],initial:boolean,_store?:Store){
 await accountRows(table,space,changes.map(c=>c.cell),initial);
 for(const {cell,old} of changes){
  if(!cell.key.startsWith('act-credit'))continue;
  // Appending a batch must not delete and recreate all prior child links.
  let shared=0;
  if(old&&cell.value!==undefined&&cell.key.startsWith('act-creditDistributionJobs:')){
   const prev=activityRow<'creditDistributionJobs'>(old).row.batchIds;
   const ids=activityRow<'creditDistributionJobs'>(cell).row.batchIds;
   while(shared<prev.length&&prev[shared]===ids[shared])shared++;
  }
  if(old)await creditRecord(table,space,old,true,shared);
  if(cell.value!==undefined)await creditRecord(table,space,cell,false,shared);
 }
}

function postEntry(table:IDBObjectStore,space:string,e:Entry,remove:boolean){
 const {time,sequence,position,kind,owner}=e;
 const key=pointKey(space,'entries',-time,kind,owner,-sequence,position);
 if(remove)table.delete(key);else table.put(entryKey(space,e).slice(1),key);
 let id:string|undefined,amount:number|undefined,role:'教师端'|'访客端'='教师端';
 if(kind==='ledger'){
  const ledgerKey=pointKey(space,'ledger',-time,owner,-sequence,position);
  if(remove)table.delete(ledgerKey);else table.put(entryKey(space,e).slice(1),ledgerKey);
  const l=e.data as Ledger;
  if(l.redeemCode){
   const receipt=pointKey(space,'redeemed',l.redeemCode,owner);
   if(remove)table.delete(receipt);else table.put(true,receipt);
  }
  if(l.allocationId&&!l.allocationId.startsWith('batch:')&&l.reason==='管理端分配教师积分'&&l.amount>0){
   id='legacy-teacher-'+owner+'-'+l.id;amount=l.amount;
  }
 }else if(kind==='visitor'){
  const l=e.data as {orderId:string;amount:number};
  const visitorKey=pointKey(space,'visitor',-time,owner,-sequence,position);
  if(remove)table.delete(visitorKey);else table.put(entryKey(space,e).slice(1),visitorKey);
  if(l.orderId.startsWith('allocation:')&&l.amount>0){
   const allocation=pointKey(space,'visitorAllocated',-time,owner,-sequence,position);
   if(remove)table.delete(allocation);else table.put(entryKey(space,e).slice(1),allocation);
  }
  if(l.orderId.startsWith('allocation:')&&!l.orderId.startsWith('allocation:batch:')){
   id='legacy-visitor-'+owner+'-'+l.orderId;amount=l.amount;role='访客端';
  }
 }
 if(id&&amount!==undefined&&Number.isFinite(new Date(time).getTime())){
  const iso=new Date(time).toISOString(),legacy=recordKey(space,'legacy',id,iso);
  if(remove)table.delete(legacy);else table.put({id,role,amount,total:amount,count:1,actorId:'',owner,source:'legacy',time:iso},legacy);
 }
}
export function dropPointsEntry(table:IDBObjectStore,space:string,e:Entry){
 if(e.kind==='ledger'||e.kind==='visitor')postEntry(table,space,e,true);
}
export async function projectPointsHistory(table:IDBObjectStore,space:string,entries:Entry[],initial:boolean,store?:Store){
 const owners=[...new Set(entries.filter(e=>e.kind==='ledger').map(e=>e.owner))],known=new Set<string>();
 for(let i=0;i<owners.length;i+=64)await Promise.all(owners.slice(i,i+64).map(async id=>{
  if(await promisifyRequest(table.getKey(pointKey(space,'account',id))))known.add(id);
 }));
 for(const e of entries){
  if(e.kind!=='visitor'&&(e.kind!=='ledger'||!known.has(e.owner)))continue;
  const code=e.kind==='ledger'?(e.data as Ledger).redeemCode:undefined;
  if(code&&!initial){
   // The per-owner receipt alone cannot enforce a campus-wide quota.
   // Count after all prior rows of this same transaction, before this one.
   const config=store?.creditCodes?.find(c=>c.code===code)??demoCreditCodes.find(c=>c.code===code);
   const count=await promisifyRequest(table.count(pointsRange(pointKey(space,'redeemed',code))));
   if(!config||'enabled' in config&&!config.enabled||count>=('limit' in config?config.limit:100000))throw new StoreConflict();
  }
  postEntry(table,space,e,false);
 }
}

const counter='points-uses:[]',campusCount='points-count:[]',size=Symbol('ledger size');
export function campusLedgerCount(store:Store){return (store as Store&{[size]?:number})[size]}
export async function readCodeUses(table:IDBObjectStore,space:string,cells:Map<string,Cell>,root:Store){
 const codes=[...new Set([...demoCreditCodes,...root.creditCodes??[]].map(c=>c.code))],counts=new Map<string,number>();
 for(let i=0;i<codes.length;i+=64)await Promise.all(codes.slice(i,i+64).map(async code=>{
  counts.set(code,await promisifyRequest(table.count(pointsRange(pointKey(space,'redeemed',code)))));
 }));
 cells.set(counter,{key:counter,tag:space,value:counts});
 const totals=await promisifyRequest<WalletTotals|undefined>(table.get(pointKey(space,'total')));
 cells.set(campusCount,{key:campusCount,tag:space,value:totals?.ledgerCount??0});
}
export function withCodeUses(view:Store,cells:Map<string,Cell>):Store{
 const counts=cells.get(counter)?.value as Map<string,number>|undefined;
 return counts?Object.assign(view,{[codeUsage]:counts,[size]:cells.get(campusCount)?.value}):view;
}
