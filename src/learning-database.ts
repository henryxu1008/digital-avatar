import {randomId} from './random-id.ts';
import {promisifyRequest} from 'idb-keyval';
import {mergeCatalogReferences} from './catalog-references.ts';
import {mergeOrder,type Change} from './learning-records.ts';
import {accountChanges,accountView,accountRoot,ownerTypes,linkedTask,source,restoreHistory,type Access} from './account-records.ts';
import {useTable,writeHistory,validateReceipts,archiveRows,StoreConflict} from './history-storage.ts';
export {learningDB,StoreConflict} from './history-storage.ts';
import {summarize,reference,type IndexedRow} from './learning-summary.ts';
import type {Store} from './identity.ts';

// [space] is the revision. [space, string] holds catalog and accounting
// records. [space, 0, string] holds bodies. Numbers sort before strings in
// IndexedDB, so even a missed notification cannot hydrate the body range.
export const catalogPageSize=64,detailPageSize=10;
export type Cell={key:string;tag:string;value:unknown};
export type Patch={id:string;items:(Change&{expected:string|null;order?:unknown})[]};
export type Pointer={version:1|2|3;space:string;pending?:Patch[]};
type Head={sequence:number;last:string;layout?:2|3};
function range(space:string){return IDBKeyRange.bound([space],[space,[]])}
function readHead(table:IDBObjectStore,space:string){
 return promisifyRequest<Head>(table.get([space])).then(head=>{
  if(!head||!Number.isSafeInteger(head.sequence))throw new StoreConflict();
  return head;
 });
}
function writeRow(table:IDBObjectStore,space:string,full:Cell,insert=false){
 const {key,tag,value}=full;
 const summary=summarize(space,key,tag,value);
 const row=summary===value?full:{key,tag,value:summary};
 const write=insert?'add':'put';
 table[write](row,[space,key]);
 if(summary!==value)table[write](full,[space,0,key]);
 else if(!insert&&key.startsWith('task:'))table.delete([space,0,key]);
 return row;
}
async function scan(table:IDBObjectStore,space:string,visit:(row:Cell)=>void,prefix=''){
 let cursor=prefix;
 for(;;){
  const bounds=IDBKeyRange.bound([space,cursor],prefix?[space,prefix+'\uffff']:[space,[]],true,true);
  const batch=await promisifyRequest<Cell[]>(table.getAll(bounds,catalogPageSize));
  for(const cell of batch){
   if(!cell?.key||cell.key<=cursor||!cell.tag||cell.value===undefined)throw new StoreConflict();
   visit(cell);
   cursor=cell.key;
  }
  if(batch.length<catalogPageSize)return;
 }
}
export async function readRecords(space:string,scope?:Access){
 return useTable('readonly',async table=>{
  const head=await readHead(table,space),cells=new Map<string,Cell>();
  const save=(cell:Cell)=>{cells.set(cell.key,cell)};
  if(scope&&head.layout===3){
   // Only the small shared balances/counters are needed across owners.
   // The JSON tuple prefix includes the separator to disambiguate IDs.
   const ranges=['wallet:','bank:','tokens:','presence:','references:','catalog:'];
   for(const id of scope.owners)for(const kind of ownerTypes){
    const single=['tasks','artifacts','quizzes'].includes(kind);
    ranges.push(kind+':['+JSON.stringify(id)+(single?']':','));
   }
   // Follow only published sources and their exact task dependencies.
   // Appending to the set visits each distinct dependent key once.
   for(const k of scope.links){
    const cell=await promisifyRequest<Cell|undefined>(table.get([space,k]));
    if(!cell)continue;
    save(cell);
    const task=linkedTask(k,cell.value);
    if(task)scope.links.add(task);
   }
   for(const prefix of ranges){
    if(prefix.endsWith(']')){
     const cell=await promisifyRequest<Cell|undefined>(table.get([space,prefix]));
     if(cell)save(cell);
    }else await scan(table,space,save,prefix);
   }
  }else await scan(table,space,save);
  return {head,cells};
 });
}

async function writeGeneration(space:string,layout:2|3,fill:(table:IDBObjectStore,head:Head,put:(cell:Cell)=>void)=>Promise<void>){
 const cells=new Map<string,Cell>(),head:Head={sequence:0,last:'',layout};
 await useTable('readwrite',async table=>{
  const done=promisifyRequest(table.transaction);
  void done.catch(()=>{});
  try{
   await fill(table,head,cell=>cells.set(cell.key,writeRow(table,space,cell,true)));
   table.add(head,[space]);
   await done;
  }catch(error){
   try{table.transaction.abort()}catch{/* already aborted */}
   await done.catch(()=>{});throw error;
  }
 });
 return {head,cells};
}
export function seedRecords(space:string,store:Store){
 return writeGeneration(space,3,async(table,_head,put)=>{
  let n=0;
  const batches=new Set<string>();
  for(const {key,value,history} of accountChanges(null,store,new Map())){
   if(history)await writeHistory(table,space,0,history,true,batches);
   // Upgrading an existing catalog copies a single original at a time.
   const ref=reference(value);
   if(ref){
    const row=await promisifyRequest<Cell>(table.get([ref.space,0,key]));
    if(!row||row.tag!==ref.tag||row.key!==key)throw new StoreConflict();
    put({key,value:row.value,tag:space});
   }else put({key,value,tag:space});
   // Drain the write queue in this same transaction before cloning more data.
   if(++n%catalogPageSize===0)await promisifyRequest(table.count([space,key]));
  }
 });
}
// Never mutate the previous generation during upgrade, including its journal.
// Each v1 body is visited once, with a bounded number of clones in flight.
export function upgradeRecords(old:string,space:string){
 return writeGeneration(space,2,async(table,head,put)=>{
  const previous=await readHead(table,old);
  if(previous.layout)throw new StoreConflict();
  head.sequence=previous.sequence;head.last=previous.last;
  await scan(table,old,put);
 });
}

export function discardRecords(space:string){
 return useTable('readwrite',table=>{
  table.delete(range(space));return promisifyRequest(table.transaction);
 });
}
export function values(cells:Map<string,Cell>){
 return {get:(key:string)=>cells.get(key)?.value};
}

export function patchFor(items:Change[],cells:Map<string,Cell>):Patch{
 return {id:randomId(),items:items.map(item=>{
  const old=cells.get(item.key);
  return {...item,expected:old?.tag??null,...(/^(tasks|artifacts|usage|catalog):/.test(item.key)?{order:old?.value}:{})};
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
 const value=key.startsWith('catalog:')?mergeCatalogReferences(item.order,item.value,old?.value):mergeOrder(key,item.order,item.value,old?.value);
 if(value===undefined)throw new StoreConflict();
 return {key,value,tag:randomId()};
}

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

// Validate and commit every line of the same step in a single transaction.
// Never read a body to compare versions, advance progress or remove a row.
export async function transact(space:string,patches:Patch[],guard:()=>void){
 return useTable('readwrite',async table=>{
  const tx=table.transaction,done=promisifyRequest(tx);
  void done.catch(()=>{});
  try{
   const head=await readHead(table,space);
   if(head.layout!==3)throw new StoreConflict();
   const from=patches.findIndex(p=>p.id===head.last)+1;
   const merged:Change[]=[],summaries:Cell[]=[];
   for(const patch of patches.slice(from)){
    if(!patch.id||!Array.isArray(patch.items))throw new StoreConflict();
    const batches=new Set<string>();
    for(let offset=0;offset<patch.items.length;offset+=catalogPageSize){
     const items=patch.items.slice(offset,offset+catalogPageSize);
     const old=await Promise.all(items.map(({key})=>promisifyRequest<Cell|undefined>(table.get([space,key]))));
     guard();
     for(const [i,item] of items.entries()){
      const row=resolveItem(patch.id,item,old[i]),{key,value,tag}=row;
      if(tag!==patch.id)merged.push({key,value});
      if(item.history)await writeHistory(table,space,head.sequence+1,item.history,false,batches);
      if(value===undefined){
       table.delete([space,key]);
       if(reference(old[i]?.value))table.delete([space,0,key]);
      }else{
       const saved=writeRow(table,space,row);
       if(saved!==row)summaries.push(saved);
      }
     }
    }
    head.sequence++;head.last=patch.id;
    table.put(head,[space]);
   }
   await done;
   return {head,merged,summaries};
  }catch(error){
   try{tx.abort()}catch{/* transaction already aborted */}
   await done.catch(()=>{});
   if(tx.error?.name==='ConstraintError'||(error as DOMException)?.name==='ConstraintError')throw new StoreConflict();
   throw error;
  }
 });
}

export async function readChanges(space:string,keys:string[]){
 return useTable('readonly',async table=>{
  const head=await readHead(table,space),entries:(Cell|undefined)[]=[];
  for(let offset=0;offset<keys.length;offset+=catalogPageSize){
   entries.push(...await Promise.all(keys.slice(offset,offset+catalogPageSize)
    .map(key=>promisifyRequest<Cell|undefined>(table.get([space,key])))));
  }
  return {head,entries};
 });
}

export async function readPage<T extends IndexedRow>(owner:string,kind:'artifact'|'task',rows:T[]){
 if(rows.length>detailPageSize)throw new RangeError('学习记录超出单页上限。');
 if(!rows.some(reference))return rows;
 return useTable('readonly',table=>Promise.all(rows.map(async row=>{
  const ref=reference(row);
  if(!ref)return row;
  if(ref.owner!==owner)throw new StoreConflict();
  const key=kind+':'+JSON.stringify([owner,row.id]);
  const full=await promisifyRequest<Cell>(table.get([ref.space,0,key]));
  if(!full||full.key!==key||full.tag!==ref.tag||(full.value as T)?.id!==row.id||reference(full.value))throw new StoreConflict();
  return {...full.value as T,...('studyProgress' in row?{studyProgress:row.studyProgress}:{})};
 })));
}

// Only explicit backup and replacement need every body. Use fixed-size
// batches, preserving pending local edits that have no disk reference yet.
export async function expandProject(store:Store,pending:Patch[]=[],sequence=source(store)?.sequence){
 const ref=source(store);
 if(ref){
  const {cells,head}=await readRecords(ref.space);
  if(head.sequence!==sequence)throw new StoreConflict();
  const outstanding=pending.slice(pending.findIndex(p=>p.id===head.last)+1);
  previewJournal(cells,head,outstanding);
  const full=accountView(accountRoot(store),cells,null,ref.space,head.sequence);
  store=await expandHistory(full,cells,ref.space,head.sequence,outstanding);
 }
 return expandBodies(store);
}
export async function expandHistory(store:Store,cells:Map<string,Cell>,space:string,sequence:number,pending:Patch[]=[]){
 const rows=await useTable('readonly',async table=>{
  if((await readHead(table,space)).sequence!==sequence)throw new StoreConflict();
  if(pending.length)await validateReceipts(table,space,pending.map(p=>p.items.flatMap(i=>i.history?[i.history]:[])));
  return archiveRows(table,space);
 });
 return restoreHistory(store,cells,rows,pending.flatMap(p=>p.items.flatMap(i=>i.history?[i.history]:[])));
}
export async function expandBodies(store:Store){
 const personal={...store.personal};
 for(const [uid,p] of Object.entries(personal)){
  async function expand<T extends IndexedRow>(rows:T[],kind:'artifact'|'task'){
   const all:T[]=[];
   for(let i=0;i<rows.length;i+=detailPageSize)all.push(...await readPage(uid,kind,rows.slice(i,i+detailPageSize)));
   return all;
  }
  if(p.learningArtifacts?.some(reference)||p.studioTasks?.some(reference)){
   personal[uid]={...p,...(p.learningArtifacts?{learningArtifacts:await expand(p.learningArtifacts,'artifact')}:{}),
    ...(p.studioTasks?{studioTasks:await expand(p.studioTasks,'task')}:{})};
  }
 }
 return {...store,personal};
}
