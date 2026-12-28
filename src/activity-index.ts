import {projectCandidates} from './experiment-candidate-index.ts';
import {indexDirectory} from './directory-index.ts';
import {guestCell,projectGuests} from './visitor-store.ts';
import {splitProducts,projectProducts} from './product-records.ts';
import {splitRoster,rosterSize,projectRosters,validateRosters} from './roster-records.ts';
import {promisifyRequest} from 'idb-keyval';
import {StoreConflict,useTable,entryKey,writeHistory,clearHistory,type Entry,type HistoryChange} from './history-storage.ts';
import type {Cell} from './learning-database.ts';
import type {Store} from './identity.ts';
import {activityChange,activityLanes,activityLane,activityRow,shapeKey,type ActivityCounts} from './activity-records.ts';
import {projectExperiments,experimentCourseUsed,projectExperimentHistory,dropExperimentEntry} from './experiment-projection.ts';
import {projectPoints,projectPointsHistory,dropPointsEntry} from './points-projection.ts';
import {projectOperations,projectOperationsHistory,dropOperationsEntry} from './operations-projection.ts';

type Delta={cell:Cell;old?:Cell};
type State={schema:9;sequence:number;ready:boolean;counts:ActivityCounts;recipients:number;step:number;after?:IDBValidKey;offset:number;importing:boolean;source?:string};
type Revision={sequence:number;layout:number};
const sources=['dir-users:','dir-classes:','dir-courses:','dir-personal:','prod:','guest:','wallet:','bank:'];
const history=['ledger','token','media','service','visitor'] as const;
const size=64;
const rowsRange=(space:string,p:string,after?:IDBValidKey)=>IDBKeyRange.bound(after??[space,p],[space,p+'\uffff'],true,true);

async function project(table:IDBObjectStore,space:string,state:State,changes:Delta[],initial:boolean,store?:Store){
 if(!changes.length)return;
 for(const {cell,old} of changes){
  if(!cell.key.startsWith('act-'))continue;
  const lane=activityLane(cell.key);
  const row=cell.value!==undefined?activityRow(cell).row:undefined;
  if(lane==='creditDistributionJobs'||lane==='creditAllocationBatches'){
   const recipients=rosterSize;
   state.recipients+=(row?recipients(cell):0)-(old?recipients(old):0);
   if(!Number.isSafeInteger(state.recipients)||state.recipients<0)throw new StoreConflict();
  }
  const count=(state.counts[lane]??0)+Number(cell.value!==undefined)-Number(old!==undefined);
  if(count<0)throw new StoreConflict();
  state.counts[lane]=count;
 }
 await projectCandidates(table,space,changes,initial);
 await projectGuests(table,space,changes,initial);
 await projectProducts(table,space,changes,initial);
 await projectRosters(table,space,changes,initial);
 await projectExperiments(table,space,changes,initial);
 await projectPoints(table,space,changes,initial,store);
 await projectOperations(table,space,changes,initial,store);
}
async function entries(table:IDBObjectStore,space:string,rows:Entry[],initial:boolean,store?:Store){
 if(!rows.length)return;
 await projectExperimentHistory(table,space,rows,initial);
 await projectPointsHistory(table,space,rows,initial,store);
 await projectOperationsHistory(table,space,rows,initial,store);
}
export async function updateActivities(table:IDBObjectStore,space:string,changes:Delta[],history:HistoryChange[],sequence:number,store?:Store){
 const state=await promisifyRequest<State|undefined>(table.get([space,14]));
 // Bare historical fixtures have no activity projections yet. A real mounted
 // project always has a complete generation before accepting mutations.
 const batches=new Set<string>();
 if(!state&&!store&&!changes.some(c=>c.cell.key.startsWith('act-'))){
  for(const change of history)await writeHistory(table,space,sequence+1,change,false,batches);
  return;
 }
 if(!state?.ready||state.sequence!==sequence)throw new StoreConflict();
 // Remove while old ownership is still indexed. Stream new receipts only
 // after projecting changes to the roster and product catalogue.
 for(const change of history)if(change.clear)await clearHistory(table,space,change,async e=>{
  await dropExperimentEntry(table,space,e);
  dropPointsEntry(table,space,e);
  await dropOperationsEntry(table,space,e);
 });
 await project(table,space,state,changes,false,store);
 const batch:Entry[]=[];
 for(const change of history)await writeHistory(table,space,sequence+1,{...change,clear:false},false,batches,e=>{
  batch.push(e);
  if(batch.length===size)return entries(table,space,batch.splice(0),false,store);
 });
 await entries(table,space,batch,false,store);
 for(const {cell,old} of changes)if(!cell.value&&old&&cell.key.startsWith('dir-courses:')){
  const {id}=(old.value as {row:{id:number}}).row;
  if(await experimentCourseUsed(table,space,id))throw new StoreConflict();
 }
 state.sequence++;
 table.put(state,[space,14]);
}

// The old root remains authoritative until all lanes and histories have
// committed. Resuming uses the last durable key, never the number of queued
// requests. A changed generation invalidates every derived range together.
// Stream a legacy list into the same transaction as its compact header.
// Children are indexed separately in bounded pages after the parent pass.
async function separate(table:IDBObjectStore,space:string,parent:Cell,guard:()=>void){
 const product=parent.key.startsWith('dir-personal:');
 let head:Cell|undefined,n=0;
 for(const row of product?splitProducts(parent):splitRoster(parent)){
  if(row.key===parent.key){
   if(head)throw new StoreConflict();
   head=row;
  }else{
   table.add(row,[space,row.key]);
   if(product)indexDirectory(table,space,row);
   if(++n%size===0){await promisifyRequest(table.count([space,row.key]));guard()}
  }
 }
 if(!head)throw new StoreConflict();
 if(head!==parent){
  if(product)indexDirectory(table,space,head,parent);
  table.put(head,[space,head.key]);
 }
 return head;
}

export async function ensureActivities(space:string,legacy?:Store,guard:()=>void=()=>{},source?:string,profiles=legacy){
 for(;;){
  guard();
  const ready=await useTable('readwrite',async table=>{
   const done=promisifyRequest(table.transaction);
   void done.catch(()=>{});
   try{
    const head=await promisifyRequest<Revision>(table.get([space]));
    if(head?.layout!==6||!Number.isSafeInteger(head.sequence))throw new StoreConflict();
    let state=await promisifyRequest<State|undefined>(table.get([space,14]));
    if(state?.schema===9&&state.sequence===head.sequence&&(legacy===undefined||state.source===source)){
     if(state.ready)return true;
    }else{
     table.delete(IDBKeyRange.bound([space,22],[space,23],false,true));
     table.delete(IDBKeyRange.bound([space,14],[space,21],false,true));
     state={schema:9,sequence:head.sequence,counts:{},recipients:0,ready:false,step:profiles?.visitorAccounts?-1:0,offset:0,importing:!!legacy,source};
     if(legacy){
      table.delete(rowsRange(space,'act-'));
      const value=activityLanes.filter(lane=>legacy[lane]!==undefined);
      for(const lane of value)if(!Array.isArray(legacy[lane]))throw new StoreConflict();
      table.put({key:shapeKey,tag:space,value},[space,shapeKey]);
     }else if(!await promisifyRequest(table.getKey([space,shapeKey])))throw new StoreConflict();
    }
    const relative=state.step-sources.length;
    const prefix=relative===activityLanes.length?'roster-member:':sources[state.step],lane=activityLanes[relative];
    const kind=history[relative-activityLanes.length-1];
    let n=0;
    if(state.step===-1){
     const guests=profiles?.visitorAccounts;
     if(!Array.isArray(guests))throw new StoreConflict();
     for(const profile of guests.slice(state.offset,state.offset+size)){
      const row=guestCell(profile,state.offset++,space);
      table.add(row,[space,row.key]);
      n++;
     }
    }else if(prefix||lane){
     let batch:Cell[];
     if(lane&&state.importing){
      if(!legacy)throw new StoreConflict();
      const start=state.offset;
      batch=(legacy[lane]??[]).slice(start,start+size).map((row,i)=>{
       const {key,value}=activityChange(lane,row,start+i);
       const cell={key,value,tag:space};
       table.add(cell,[space,key]);
       return cell;
      });
      state.offset+=batch.length;
     }else{
      batch=await promisifyRequest<Cell[]>(table.getAll(rowsRange(space,prefix??'act-'+lane+':',state.after),size));
      if(batch.length)state.after=[space,batch.at(-1)!.key];
     }
     if(prefix==='dir-personal:'||lane==='creditDistributionJobs'||lane==='creditAllocationBatches'){
      for(let i=0;i<batch.length;i++)batch[i]=await separate(table,space,batch[i],guard);
     }
     n=batch.length;
     await project(table,space,state,batch.map(cell=>({cell})),true);
    }else if(kind){
     const key=[space,1,kind];
     const batch=await promisifyRequest<Entry[]>(table.getAll(IDBKeyRange.bound(state.after??key,[...key,[]],true,true),size));
     n=batch.length;
     if(n)state.after=entryKey(space,batch[n-1]);
     await entries(table,space,batch,true);
    }else{
     const [guests,wallets]=await Promise.all(['guest:','commerce-visitor:'].map(p=>
      promisifyRequest(table.count(rowsRange(space,p)))));
     if(guests!==wallets)throw new StoreConflict();
     await validateRosters(table,space);
     state.ready=true;
    }
    if(n<size){state.step++;state.offset=0;delete state.after}
    guard();
    table.put(state,[space,14]);
    await done;
    return state.ready;
   }catch(error){
    try{table.transaction.abort()}catch{/* already aborted */}
    await done.catch(()=>{});
    throw error;
   }
  });
  if(ready)return;
 }
}
