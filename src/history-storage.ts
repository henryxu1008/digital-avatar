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
export type HistoryRows={ledger:Ledger;token:TokenUsage;quiz:QuizAttempt;studio:Run&{artifactId:string;courseId?:number}};
export type HistoryKind=keyof HistoryRows;
export type HistoryChange={kind:HistoryKind;owner:string;artifact?:string;courseId?:number;rows:unknown[];positions?:number[];clear?:boolean};
export type HistoryRead={space:string;sequence:number;check:()=>void};
export type Entry={owner:string;kind:HistoryKind;artifact?:string;courseId?:number;time:number;sequence:number;position:number;data:HistoryRows[HistoryKind]};
const span=(prefix:IDBValidKey[])=>IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
// One physical row is both the record and its chronological index. The
// sequence + original ordinal preserve archive order, even for equal dates.
function entryKey(space:string,e:Entry){
 const group=e.kind==='studio'?e.artifact:e.kind==='quiz'?String((e.data as QuizAttempt).courseId):'';
 return [space,1,e.kind,e.owner,group??'',-e.time,-e.sequence,e.position];
}
function guards(space:string,kind:HistoryKind,owner:string,data:Entry['data']){
 const keys:IDBValidKey[][]=[];
 if(kind==='token'||kind==='quiz')keys.push([space,2,kind,data.id]);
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

export async function writeHistory(table:IDBObjectStore,space:string,seq:number,change:HistoryChange,initial=false,batches=new Set<string>()){
 const {owner,kind,artifact,courseId,rows,positions}=change;
 if(!owner||!Array.isArray(rows))throw new StoreConflict();
 if(change.clear){
  const range=span([space,1,kind,owner]);
  if(kind==='studio'&&artifact){
   table.delete(span([space,1,kind,owner,artifact]));
  }else{
   await new Promise<void>((resolve,reject)=>{
    const req=table.openCursor(range);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
     const c=req.result;
     if(!c)return resolve();
     for(const k of guards(space,kind,owner,c.value.data))table.delete(k);
     c.delete();c.continue();
    };
   });
  }
 }
 for(let i=0;i<rows.length;i++){
  const data=rows[i] as Entry['data'];
  if(!data||kind==='ledger'&&!Number.isFinite(data.id)||kind!=='ledger'&&(!data.id||typeof data.id!=='string')||
    kind==='token'&&(data as TokenUsage).userId!==owner||kind==='quiz'&&(data as QuizAttempt).studentId!==owner)throw new StoreConflict();
  const stamp=kind==='ledger'?Number(data.id):Date.parse(kind==='token'?(data as TokenUsage).time:(data as Run).createdAt);
  const e:Entry={owner,kind,artifact,courseId,time:Number.isFinite(stamp)?stamp:0,sequence:seq,position:positions?.[i]??i,data};
  const key=entryKey(space,e);
  table.add(e,key);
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
  if(i%256===255)await promisifyRequest(table.count(key));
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
  if(e?.kind!=='token'||e.data.id!==id)throw new StoreConflict();
  return e.data as TokenUsage;
 });
}

export async function scanHistory<K extends HistoryKind>(ctx:HistoryRead,kind:K,owners:string[],
 visit:(row:HistoryRows[K],owner:string)=>void|false,signal?:AbortSignal,offset=0,groups=['']){
 return useTable('readonly',async table=>{
  await checked(table,ctx);
  const streams=[...new Set(owners)].flatMap(owner=>groups.map(group=>({owner,group,rows:[] as Entry[],index:0,end:false})));
  const limit=Math.max(1,Math.min(64,Math.floor(256/Math.max(1,streams.length))));
  async function fill(s:typeof streams[number]){
   signal?.throwIfAborted();
   if(s.rows.length)ctx.check();
   const prefix=[ctx.space,1,kind,s.owner,s.group];
   const last=s.rows.at(-1);
   let bounds=last?IDBKeyRange.bound(entryKey(ctx.space,last),[...prefix,[]],true,true):span(prefix);
   if(!last&&offset){
    const req=table.openKeyCursor(bounds);
    const first=await promisifyRequest(req);
    if(!first){s.end=true;return}
    first.advance(offset);
    const cursor=await promisifyRequest(req);
    if(!cursor){s.end=true;return}
    bounds=IDBKeyRange.bound(cursor.key,[...prefix,[]],false,true);
   }
   s.rows=await promisifyRequest<Entry[]>(table.getAll(bounds,limit));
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
   if(best.kind!==kind||best.owner!==chosen.owner)throw new StoreConflict();
   const row=kind==='studio'?{...best.data,artifactId:best.artifact,courseId:best.courseId}:best.data;
   if(visit(row as HistoryRows[K],chosen.owner)===false)return;
   if(++chosen.index===chosen.rows.length&&!chosen.end)await fill(chosen);
  }
 });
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
