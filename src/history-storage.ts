import {indexEntry,historyText} from './search-records.ts';
import type {MediaUsage} from './media-billing.ts';
import type {ServiceUsage} from './service-policy.ts';
import type {VisitorAccount} from './market-conversations.ts';
import {createStore,promisifyRequest} from 'idb-keyval';
import type {Ledger} from './identity.ts';
import type {TokenUsage} from './token-accounting.ts';
import type {QuizAttempt} from './course-quiz.ts';
import type {LearningArtifact} from './learning-artifacts.ts';

export const learningDB='digital-avatar-learning-v1';
export const useTable=createStore(learningDB,'records');
export class StoreConflict extends Error{
 constructor(){super('数据已在其他页面更新，请刷新后重新确认。')}
}
export type Run=NonNullable<NonNullable<LearningArtifact['studyProgress']>['quizHistory']>[number];
export type HistoryRows={media:MediaUsage;service:ServiceUsage;visitor:VisitorAccount['ledger'][number];ledger:Ledger;token:TokenUsage;quiz:QuizAttempt;studio:Run&{artifactId:string;courseId?:number}};
export type HistoryKind=keyof HistoryRows;
export type HistoryChange={kind:HistoryKind;owner:string;artifact?:string;courseId?:number;rows:unknown[];positions?:number[];clear?:boolean};
export type HistoryRead={space:string;sequence:number;check:()=>void};
export type Entry={visitorLabel?:string;owner:string;kind:HistoryKind;artifact?:string;courseId?:number;time:number;sequence:number;position:number;data:HistoryRows[HistoryKind]};
const span=(prefix:IDBValidKey[])=>IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
// One physical row is both the record and its chronological index. The
// sequence + original ordinal preserve archive order, even for equal dates.
export function entryKey(space:string,e:Entry){
 const group=e.kind==='studio'?e.artifact:e.kind==='quiz'?String((e.data as QuizAttempt).courseId):'';
 return [space,1,e.kind,e.owner,group??'',-e.time,-e.sequence,e.position];
}
function rowId(data:Entry['data']){
 return 'orderId' in data?data.orderId:data.id;
}
function guards(space:string,kind:HistoryKind,owner:string,data:Entry['data']){
 const keys:IDBValidKey[][]=[];
 if(kind==='token'||kind==='quiz'||kind==='media'||kind==='service')keys.push([space,2,kind,rowId(data)]);
 if(kind==='visitor'){
  const id=rowId(data);
  keys.push([space,2,kind,owner,id]);
  if(typeof id==='string'&&id.startsWith('allocation:')&&!id.startsWith('allocation:batch:'))keys.push([space,2,'visitor-allocation',id]);
 }
 if(kind==='ledger'){
  const l=data as Ledger;
  if(l.voiceRequestId)keys.push([space,2,'voice',owner,l.voiceRequestId]);
  if(l.redeemCode)keys.push([space,2,'redeem',owner,l.redeemCode]);
  // One grant may have a funding leg and multiple recipients. Only one
  // credit/debit for each owner and side belongs to that business batch.
  if(l.grantId)keys.push([space,2,'grant',owner,l.grantId]);
  if(l.allocationId)keys.push([space,2,'allocation',owner,l.allocationId]);
 }
 return keys;
}
// A backup that overlays an aborted write must pass the same receipt
// constraints as a new commit. Legacy imports may contain repeated ids.
export async function validateReceipts(table:IDBObjectStore,space:string,groups:HistoryChange[][]){
 const seen=new Set<string>();
 async function reserve(key:IDBValidKey[]){
  const id=JSON.stringify(key);
  if(seen.has(id)||await promisifyRequest(table.getKey(key))!==undefined)throw new StoreConflict();
  seen.add(id);
 }
 for(const changes of groups){
  const batches=new Set<string>();
  for(const {owner,kind,rows} of changes)for(const row of rows){
   const data=row as Entry['data'];
   for(const k of guards(space,kind,owner,data))await reserve(k);
   if(kind==='ledger'){
    const {grantId,allocationId}=data as Ledger,batch=grantId??allocationId;
    if(batch&&!batches.has(batch)){
     await reserve([space,2,'batch',batch]);
     batches.add(batch);
    }
   }
  }
 }
}

export async function clearHistory(table:IDBObjectStore,space:string,{owner,kind,artifact}:HistoryChange,remove?:(entry:Entry)=>Promise<void>){
  if(!owner)throw new StoreConflict();
  if(kind==='ledger'||kind==='visitor'||kind==='service'||kind==='media')table.delete(span([space,3,'history',kind,owner]));
  const range=span([space,1,kind,owner]);
  if(kind==='studio'&&artifact){
   table.delete(span([space,1,kind,owner,artifact]));
  }else{
   const req=table.openCursor(range);
   let cursor=await promisifyRequest(req);
   while(cursor){
    const e=cursor.value as Entry;
    if(remove&&kind!=='quiz'&&kind!=='studio')await remove(e);
    for(const k of guards(space,kind,owner,e.data))table.delete(k);
    if(kind==='service'){
     const seller=(e.data as ServiceUsage).ownerId;
     if(seller)table.delete([space,4,'service',seller,'',-e.time,-e.sequence,e.position]);
    }
    cursor.delete();
    cursor.continue();
    cursor=await promisifyRequest(req);
   }
  }
}
export async function writeHistory(table:IDBObjectStore,space:string,seq:number,change:HistoryChange,initial=false,batches=new Set<string>(),append?:(entry:Entry)=>Promise<void>|void){
 const {owner,kind,artifact,courseId,rows,positions}=change;
 if(!owner||!Array.isArray(rows))throw new StoreConflict();
 if(change.clear)await clearHistory(table,space,change);
 for(let i=0;i<rows.length;i++){
  const data=rows[i] as Entry['data'];
  const id=data&&rowId(data);
  if(!data||kind==='ledger'&&!Number.isFinite(id)||kind!=='ledger'&&(!id||typeof id!=='string')||
    kind==='token'&&(data as TokenUsage).userId!==owner||kind==='quiz'&&(data as QuizAttempt).studentId!==owner||
    kind==='media'&&(data as MediaUsage).userId!==owner||kind==='service'&&(data as ServiceUsage).buyerId!==owner)throw new StoreConflict();
  const stamp=kind==='ledger'?Number(id):Date.parse(kind==='studio'||kind==='quiz'?(data as Run).createdAt:(data as TokenUsage).time);
  const e:Entry={owner,kind,artifact,courseId,time:Number.isFinite(stamp)?stamp:0,sequence:seq,position:positions?.[i]??i,data};
  const key=entryKey(space,e);
  table.add(e,key);
  secondary(table,space,e);
  if(kind==='ledger'){
   const {grantId,allocationId}=data as Ledger;
   const batch=grantId??allocationId;
   if(batch&&!batches.has(batch)){
    // Reserve the business id once per transaction, not once per recipient.
    const marker=[space,2,'batch',batch];
    if(initial)table.put(true,marker);else table.add(true,marker);
    batches.add(batch);
   }
  }
  for(const k of guards(space,kind,owner,data)){
   // Preserve old duplicate external references on import. A new request
   // with an already settled id aborts the entire optimistic transaction.
   if(initial&&kind==='ledger')table.put(key,k);
   else table.add(key,k);
  }
  if(append&&kind!=='quiz'&&kind!=='studio'){
   const pending=append(e);
   if(pending)await pending;
  }
  if(i%64===63)await promisifyRequest(table.count(key));
 }
}
async function checked(table:IDBObjectStore,ctx:HistoryRead){
 ctx.check();
 const head=await promisifyRequest<{sequence:number}>(table.get([ctx.space]));
 if(!head||head.sequence!==ctx.sequence)throw new StoreConflict();
}

export async function findToken(ctx:HistoryRead,id:string,owner?:string){
 return useTable('readonly',async table=>{
  await checked(table,ctx);
  const key=await promisifyRequest<IDBValidKey|undefined>(table.get([ctx.space,2,'token',id]));
  if(!key||owner&&(!Array.isArray(key)||key[3]!==owner))return;
  const e=await promisifyRequest<Entry>(table.get(key));
  if(e?.kind!=='token'||rowId(e.data)!==id)throw new StoreConflict();
  return e.data as TokenUsage;
 });
}

export function indexHistoryEntry(table:IDBObjectStore,space:string,e:Entry){
 const key=entryKey(space,e);
 // Imports may contain legacy ledger references with repeated timestamps.
 if(e.kind==='ledger'){
  const {grantId,allocationId}=e.data as Ledger;
  if(grantId||allocationId)table.put(true,[space,2,'batch',(grantId??allocationId)!]);
 }
 for(const guard of guards(space,e.kind,e.owner,e.data)){
  if(e.kind==='ledger')table.put(key,guard);
  else table.add(key,guard);
 }
 secondary(table,space,e);
}
function secondary(table:IDBObjectStore,space:string,e:Entry){
 indexEntry(table,space,e);
 if(e.kind==='service'){
  const seller=(e.data as ServiceUsage).ownerId;
  if(seller)table.add(entryKey(space,e).slice(1),[space,4,'service',seller,'',-e.time,-e.sequence,e.position]);
 }
}
export async function findCommerce<K extends 'media'|'service'|'visitor'>(ctx:HistoryRead,kind:K,id:string,owner?:string){
 return useTable('readonly',async table=>{
  await checked(table,ctx);
  if(kind==='visitor'&&!owner)throw new StoreConflict();
  const key=await promisifyRequest<IDBValidKey[]|undefined>(table.get(kind==='visitor'?[ctx.space,2,kind,owner!,id]:[ctx.space,2,kind,id]));
  if(!key||owner&&key[3]!==owner)return;
  if(key[0]!==ctx.space||key[1]!==1||key[2]!==kind)throw new StoreConflict();
  const e=await promisifyRequest<Entry>(table.get(key));
  if(e?.kind!==kind||e.owner!==key[3]||rowId(e.data)!==id)throw new StoreConflict();
  ctx.check();
  return e.data as HistoryRows[K];
 });
}
type Stream={kind:HistoryKind;owner:string;group:string;seller?:boolean;visitorLabels?:boolean};
export async function scanHistories(ctx:HistoryRead,inputs:Stream[],visit:(e:Entry)=>void|false,signal?:AbortSignal,offset=0,term?:string){
 return useTable('readonly',async table=>{
  await checked(table,ctx);
  const query=term?.toLowerCase()??'';
  const streams=inputs.flatMap(s=>{
   const indexed=query.length>=2&&!s.seller&&['ledger','media','service','visitor'].includes(s.kind);
   return (indexed?[query.slice(-2),'']:[undefined]).map(gram=>({
    ...s,gram,rows:[] as Entry[],index:0,end:false,after:undefined as IDBValidKey|undefined
   }));
  });
  const limit=Math.max(1,Math.min(64,Math.floor(256/Math.max(1,streams.length))));
  async function fill(s:typeof streams[number]){
   signal?.throwIfAborted();ctx.check();
   const prefix=s.gram!==undefined?[ctx.space,3,'history',s.kind,s.owner,s.gram]:
    [ctx.space,s.seller?4:1,s.kind,s.owner,s.group];
   const upper=[...prefix,[]];
   let bounds=s.after?IDBKeyRange.bound(s.after,upper,true,true):span(prefix);
   if(!s.after&&offset&&!query&&streams.length===1){
    const req=table.openKeyCursor(bounds);
    const first=await promisifyRequest(req);
    if(!first){s.end=true;return}
    first.advance(offset);
    offset=0;
    const cursor=await promisifyRequest(req);
    if(!cursor){s.end=true;return}
    bounds=IDBKeyRange.bound(cursor.key,upper,false,true);
   }
   if(s.gram!==undefined||s.seller){
    const keys=await promisifyRequest(table.getAllKeys(bounds,limit)) as IDBValidKey[][];
    s.after=keys.at(-1);
    s.rows=await Promise.all(keys.map(async k=>{
     const key=s.seller?[ctx.space,...await promisifyRequest<IDBValidKey[]>(table.get(k))]:
      [ctx.space,1,s.kind,s.owner,s.group,...k.slice(-3)];
     const entry=await promisifyRequest<Entry>(table.get(key));
     if(!entry)throw new StoreConflict();
     return entry;
    }));
   }else{
    s.rows=await promisifyRequest<Entry[]>(table.getAll(bounds,limit));
    if(s.rows.length)s.after=entryKey(ctx.space,s.rows.at(-1)!);
   }
   // Resolve labels in the same snapshot. Neither an entire usage-id map
   // nor a copy of product names is kept in the visitor balance index.
   if(s.kind==='visitor'&&s.visitorLabels)await Promise.all(s.rows.map(async e=>{
    const id=(e.data as HistoryRows['visitor']).orderId,owner='visitor:'+s.owner;
    const key=await promisifyRequest<IDBValidKey[]|undefined>(table.get([ctx.space,2,'service',id]));
    if(!key||key[3]!==owner)return;
    if(key[0]!==ctx.space||key[1]!==1||key[2]!=='service')throw new StoreConflict();
    const entry=await promisifyRequest<Entry>(table.get(key));
    const usage=entry?.data as ServiceUsage;
    if(entry?.kind!=='service'||entry.owner!==owner||usage.buyerId!==owner||usage.id!==id)throw new StoreConflict();
    e.visitorLabel=usage.productName||usage.productId;
   }));
   s.index=0;s.end=s.rows.length<limit;
  }
  await Promise.all(streams.map(fill));
  for(;;){
   signal?.throwIfAborted();
   let chosen:typeof streams[number]|undefined,best:Entry|undefined;
   for(const s of streams){
    const e=s.rows[s.index];
    if(e&&(!best||e.time>best.time||e.time===best.time&&(e.sequence>best.sequence||e.sequence===best.sequence&&e.position<best.position))){
     chosen=s;best=e;
    }
   }
   if(!chosen||!best)break;
   if(best.kind!==chosen.kind||(chosen.seller?(best.data as ServiceUsage).ownerId:best.owner)!==chosen.owner)throw new StoreConflict();
   if(!query||historyText(best).toLowerCase().includes(query)){
    if(offset)offset--;
    else if(visit(best)===false)return;
   }
   if(++chosen.index===chosen.rows.length&&!chosen.end)await fill(chosen);
  }
 });
}
export function scanHistory<K extends HistoryKind>(ctx:HistoryRead,kind:K,owners:string[],
 visit:(row:HistoryRows[K],owner:string)=>void|false,signal?:AbortSignal,offset=0,groups=[''],term?:string){
 return scanHistories(ctx,[...new Set(owners)].flatMap(owner=>groups.map(group=>({kind,owner,group}))),best=>{
  const row=kind==='studio'?{...best.data,artifactId:best.artifact,courseId:best.courseId}:best.data;
  return visit(row as HistoryRows[K],best.owner);
 },signal,offset,term);
}

export async function archiveRows(table:IDBObjectStore,space:string){
 const rows:Entry[]=[];
 let range=span([space,1]);
 for(;;){
  const batch=await promisifyRequest<Entry[]>(table.getAll(range,64));
  rows.push(...batch);
  if(batch.length<64)return rows;
  range=IDBKeyRange.bound(entryKey(space,batch.at(-1)!),[space,1,[]],true,true);
 }
}
