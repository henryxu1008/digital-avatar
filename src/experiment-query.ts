import {promisifyRequest} from 'idb-keyval';
import {StoreConflict} from './history-storage.ts';
import {expRange,tableCount,type Job,type IndexedTaskData,type Task} from './experiment-projection.ts';
import type {ExperimentRun} from './experiments.ts';

type Key=(string|number)[];
export function expGet<T>(table:IDBObjectStore,space:string,...parts:Key){
 return promisifyRequest<T|undefined>(table.get([space,15,...parts]));
}
export function pageIndex(page:number,count:number,size:number){
 return Math.max(0,Math.min(Number.isSafeInteger(page)?page:0,Math.ceil(count/size)-1));
}
// The ordinary path advances the native cursor to the first requested item.
// Only a substring search needs a scan, and it retains one result page.
export async function indexSlice<T>(table:IDBObjectStore,space:string,key:Key,offset:number,size:number){
 return rangeSlice<T>(table,expRange([space,15,...key]),offset,size);
}
export async function rangeSlice<T>(table:IDBObjectStore,key:IDBKeyRange,offset:number,size:number){
 const req=table.openCursor(key);
 let cursor=await promisifyRequest(req);
 if(cursor&&offset){cursor.advance(offset);cursor=await promisifyRequest(req)}
 const rows:T[]=[];
 while(cursor&&rows.length<size){
  rows.push(cursor.value);
  if(rows.length<size){cursor.continue();cursor=await promisifyRequest(req)}
 }
 return rows;
}
export async function scanIndex<T>(table:IDBObjectStore,space:string,key:Key,visit:(entries:T[])=>Promise<void>,chunk=32){
 const prefix=[space,15,...key];let after:IDBValidKey=prefix;
 for(;;){
  const range=IDBKeyRange.bound(after,[...prefix,[]],true,true);
  const [rows,keys]=await Promise.all([promisifyRequest<T[]>(table.getAll(range,chunk)),promisifyRequest(table.getAllKeys(range,chunk))]);
  if(rows.length)await visit(rows);
  if(rows.length<chunk)break;
  after=keys.at(-1)!;
 }
}
export async function queryPage<T>(table:IDBObjectStore,space:string,key:Key,page:number,size:number,match?:(items:T[])=>Promise<boolean[]>){
 if(!match){
  const count=await tableCount(table,space,key),index=pageIndex(page,count,size);
  return {count,index,entries:await indexSlice<T>(table,space,key,index*size,size)};
 }
 const entries:T[]=[],tail:T[]=[];let count=0;
 await scanIndex<T>(table,space,key,async rows=>{
  const ok=await match(rows);
  rows.forEach((item,i)=>{
   if(!ok[i])return;
   const index=Math.floor(count/size);
   if(page===index)entries.push(item);
   if(count%size===0)tail.length=0;
   tail.push(item);count++;
  });
 },size);
 return {entries:entries.length?entries:tail,count,index:pageIndex(page,count,size)};
}
export async function jobRecords(table:IDBObjectStore,space:string,ids:Iterable<string>){
 const rows=new Map<string,Job>();
 await Promise.all([...new Set(ids)].map(async id=>{
  const job=await expGet<Job>(table,space,'job',id);
  if(!job||job.job.id!==id)throw new StoreConflict();
  rows.set(id,job);
 }));
 return rows;
}
export async function taskRecords(table:IDBObjectStore,space:string,ids:string[]){
 return Promise.all(ids.map(async id=>{
  const row=await expGet<IndexedTaskData>(table,space,'run',id);
  if(!row||row.task.id!==id)throw new StoreConflict();
  return row.task;
 }));
}
export const previewTask=({id,status,assignmentId,courseId,studentId}:Task):ExperimentRun=>({id,status,assignmentId,courseId,studentId});
