import {splitProducts} from './product-index.ts';
import {promisifyRequest} from 'idb-keyval';
import {emptyStatistics,seedStatistics} from './directory-statistics-store.ts';
import type {Store} from './identity.ts';
import type {Change} from './learning-records.ts';
import type {Cell} from './learning-database.ts';
import {StoreConflict} from './history-storage.ts';
import {directoryEntry,dirKey,indexDirectory,directoryLanes,personalHot,type Lane} from './directory-index.ts';
import {directoryScope,type DirectoryScope} from './directory-state.ts';
import {courseFields,courseLists} from './resource-fields.ts';

export {directoryLanes};
const courseHot=new Set<string>(courseFields);
type Id=number|string;
type Entry={rank:number;row:object};
export function directoryRoot(store:object){
 const out={...store} as Partial<Store>&{[directoryScope]?:DirectoryScope};
 for(const lane of directoryLanes)delete out[lane];
 delete out[directoryScope];
 return out;
}
function* rows(s:Store,lane:Lane):Generator<[Id,object]>{
 if(lane==='personal'){
  for(const id of Object.keys(s.personal))yield [id,s.personal[id]];
 }else for(const row of s[lane]??[])yield [row.id,row];
}
function record(lane:Lane,row:object,legacy=false){
 const omit=lane==='personal'?personalHot:courseLists.some(k=>k===lane)?courseHot:null;
 return omit?Object.fromEntries(Object.entries(row).filter(([k])=>!omit.has(k)&&(legacy||lane!=='personal'||k!=='trainingProducts'))):row;
}
function equal(a:object,b:object){
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&Reflect.get(a,k)===Reflect.get(b,k));
}
// Missing records outside the projection have no before image and never
// generate tombstones. Existing ranks are independent of page boundaries.
export function* directoryChanges(before:Store,next:Store,cells:Map<string,Cell>):Generator<Change>{
 for(const lane of directoryLanes){
  if(before[lane]===next[lane])continue;
  if(lane==='audits'){
   // Audit appends and their entity changes must commit together. Two
   // managers editing disjoint entities do not share a mutable audit head.
   const n=next.audits.length-before.audits.length;
   if(n<0||!before.audits.every((row,i)=>next.audits[n+i]===row))throw new StoreConflict();
   const first=(cells.get(dirKey(lane,before.audits[0]?.id??'-'))?.value as Entry|undefined)?.rank??0;
   const start=Math.min(first-n,-Date.now()*1000);
   for(let i=0;i<n;i++){
    const row=next.audits[i];
    yield {key:dirKey(lane,row.id),value:{rank:start+i,row}};
   }
   continue;
  }
  const old=new Map(rows(before,lane)),seen=new Set<Id>();
  let added=0;
  for(const [id,row] of rows(next,lane)){
   if(seen.has(id))throw new StoreConflict();
   seen.add(id);
   const prior=old.get(id);
   old.delete(id);
   if(row===prior)continue;
   const shell=record(lane,row);
   if(prior&&equal(record(lane,prior),shell))continue;
   const key=dirKey(lane,id),saved=cells.get(key)?.value as Entry|undefined;
   if(!!saved!==!!prior)throw new StoreConflict();
   yield {key,value:{rank:saved?.rank??Date.now()*1000+added++,row:shell}};
  }
  for(const id of old.keys())yield {key:dirKey(lane,id)};
 }
}

// Both legacy project installs and stream restores pass the v5 cold shape.
// Backpressure bounds the number of outstanding IDB requests on large imports.
export async function seedDirectory(table:IDBObjectStore,space:string,store:Store,sequence=0){
 const statistics=emptyStatistics(sequence),batch:Cell[]=[];
 for(const lane of directoryLanes){
  if((lane==='personal'?!store.personal||typeof store.personal!=='object'||Array.isArray(store.personal):
   !Array.isArray(store[lane])&&!(lane.startsWith('archived')&&store[lane]===undefined)))throw new StoreConflict();
  let rank=0;
  for(const [id,row] of rows(store,lane)){
   const key=dirKey(lane,id),cell={key,tag:space,value:{rank:rank++,row:record(lane,row,true)}};
   let pending=0;
   for(const part of lane==='personal'?splitProducts(cell):[cell]){
    indexDirectory(table,space,part);
    const added=table.add(part,[space,part.key]);
    if(part.key===key)batch.push(part);
    else if(++pending===64){await promisifyRequest(added);pending=0}
    if(batch.length===64){await seedStatistics(table,space,statistics,batch);batch.length=0}
   }
  }
 }
 await seedStatistics(table,space,statistics,batch);
}
export function directoryView(root:object,cells:Map<string,Cell>,state?:DirectoryScope):Store{
 const groups=new Map<Lane,Entry[]>(),profiles:[string,object][]=[];
 for(const [key,cell] of cells){
  if(!key.startsWith('dir-'))continue;
  const {lane,id,row,rank}=directoryEntry(cell);
  if(lane==='personal')profiles.push([String(id),row]);
  else{
   if(!groups.has(lane))groups.set(lane,[]);
   groups.get(lane)!.push({rank,row});
  }
 }
 const out={...root,personal:Object.fromEntries(profiles)} as Store;
 for(const lane of directoryLanes){
  if(lane==='personal'||lane.startsWith('archived')&&!groups.has(lane))continue;
  const list=groups.get(lane)??[];
  Reflect.set(out,lane,list.sort((a,b)=>a.rank-b.rank).map(item=>item.row));
 }
 if(state)Object.assign(out,{[directoryScope]:state});
 return out;
}
