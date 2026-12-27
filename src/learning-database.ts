import {randomId} from './random-id.ts';
import {createStore,promisifyRequest} from 'idb-keyval';
import {changes,mergeOrder,type Change} from './learning-records.ts';
import type {Store} from './identity.ts';

// Compound keys keep imported backups and resets in separate generations.
// A namespace is published only after its entire first transaction commits.
export const learningDB='digital-avatar-learning-v1';
const useTable=createStore(learningDB,'records');
export type Cell={key:string;tag:string;value:unknown};
export type Patch={id:string;items:(Change&{expected:string|null;order?:unknown})[]};
export type Pointer={version:1;space:string;pending?:Patch[]};
type Head={sequence:number;last:string};
export class StoreConflict extends Error{
 constructor(){super('数据已在其他页面更新，请刷新后重新确认。')}
}
function range(space:string){return IDBKeyRange.bound([space],[space,[]])}
export async function readRecords(space:string){
 return useTable('readonly',async table=>{
  const data=await promisifyRequest<(Cell|Head)[]>(table.getAll(range(space)));
  const head=data.shift() as Head;
  if(!head||!Number.isSafeInteger(head.sequence))throw new StoreConflict();
  const cells=new Map<string,Cell>();
  for(const cell of data as Cell[]){
   if(!cell.key||!cell.tag||cell.value===undefined||cells.has(cell.key))throw new StoreConflict();
   cells.set(cell.key,cell);
  }
  return {head,cells};
 });
}

export async function seedRecords(space:string,store:Store){
 const entries=changes(null,store),cells=new Map<string,Cell>(),head={sequence:0,last:''};
 await useTable('readwrite',async table=>{
  const done=promisifyRequest(table.transaction);
  try{
   table.add(head,[space]);
   for(const {key,value} of entries){
    const cell={key,value,tag:space};
    cells.set(key,cell);table.add(cell,[space,key]);
   }
  }catch(error){table.transaction.abort();await done.catch(()=>{});throw error}
  await done;
 });
 return {head,cells};
}

export function discardRecords(space:string){
 return useTable('readwrite',table=>{
  table.delete(range(space));return promisifyRequest(table.transaction);
 });
}
export function values(cells:Map<string,Cell>){
 return new Map(Array.from(cells,([key,cell])=>[key,cell.value]));
}

export function patchFor(items:Change[],cells:Map<string,Cell>):Patch{
 return {id:randomId(),items:items.map(item=>{
  const old=cells.get(item.key);
  return {...item,expected:old?.tag??null,...(/^(tasks|artifacts|usage):/.test(item.key)?{order:old?.value}:{})};
 })};
}
export function applyPatch(cells:Map<string,Cell>,patch:Patch){
 for(const {key,value} of patch.items){
  if(value===undefined)cells.delete(key);
  else cells.set(key,{key,value,tag:patch.id});
 }
}

function resolveItem(id:string,item:Patch['items'][number],old?:Cell){
 const {key,expected}=item;
 if((old?.tag??null)===expected)return {key,value:item.value,tag:id};
 const value=mergeOrder(key,item.order,item.value,old?.value);
 if(value===undefined)throw new StoreConflict();
 // Another queued edit based on the optimistic order must merge again.
 return {key,value,tag:randomId()};
}

// Validate a journal against the exact durable versions before replacing
// either side of the original backup. Preview never mutates IndexedDB.
export function previewJournal(cells:Map<string,Cell>,head:Head,patches:Patch[]){
 for(const patch of patches.slice(patches.findIndex(p=>p.id===head.last)+1)){
  if(!patch.id||!Array.isArray(patch.items))throw new StoreConflict();
  for(const item of patch.items){
   const row=resolveItem(patch.id,item,cells.get(item.key));
   if(row.value===undefined)cells.delete(row.key);
   else cells.set(row.key,row);
  }
 }
}

// Read the versions and write the entire step in ONE readwrite transaction.
// A concurrent writer of another row need not lose its work. A changed wallet
// or a replaced/deleted task never gets overwritten by a stale response.
export async function transact(space:string,patches:Patch[],guard:()=>void){
 return useTable('readwrite',async table=>{
  const tx=table.transaction,done=promisifyRequest(tx);
  // Attach the rejection handler before awaiting any individual request.
  void done.catch(()=>{});
  try{
   const head=await promisifyRequest<Head|undefined>(table.get([space]));
   if(!head||!Number.isSafeInteger(head.sequence))throw new StoreConflict();
   const from=patches.findIndex(p=>p.id===head.last)+1;
   const merged:Change[]=[];
   for(const patch of patches.slice(from)){
    if(!patch.id||!Array.isArray(patch.items))throw new StoreConflict();
    const old=await Promise.all(patch.items.map(({key})=>promisifyRequest<Cell|undefined>(table.get([space,key]))));
    guard();
    for(const [i,item] of patch.items.entries()){
     const {key,value,tag}=resolveItem(patch.id,item,old[i]);
     if(tag!==patch.id)merged.push({key,value});
     if(value===undefined)table.delete([space,key]);
     else table.put({key,value,tag},[space,key]);
    }
    head.sequence++;head.last=patch.id;
    table.put(head,[space]);
   }
   await done;
   return {head,merged};
  }catch(error){
   try{tx.abort()}catch{/* transaction already aborted */}
   await done.catch(()=>{});throw error;
  }
 });
}

export async function readChanges(space:string,keys:string[]){
 return useTable('readonly',async table=>{
  const [head,...entries]=await Promise.all([promisifyRequest<Head>(table.get([space])),
   ...keys.map(key=>promisifyRequest<Cell|undefined>(table.get([space,key]))) ] as const);
  if(!head)throw new StoreConflict();
  return {head,entries};
 });
}
