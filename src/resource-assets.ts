import {promisifyRequest} from 'idb-keyval';
import type {MaterialAsset} from './course-file-meta.ts';
import {collectCourseFile,sweepCourseFiles} from './course-file-store.ts';
import {useTable,StoreConflict} from './history-storage.ts';

export function resourceAsset(key:string,value:unknown){
 if(!/^doc-(entry|official|material|archive):/.test(key))return;
 const asset=(value as {asset?:MaterialAsset}|undefined)?.asset;
 if(asset?.id&&!asset.demo)return asset;
}

// A reference is one edge, not a cached number. Replay is idempotent and
// removing one link can never release an asset that another account owns.
export function linkAsset(table:IDBObjectStore,space:string,key:string,value:unknown,prior?:unknown){
 const old=resourceAsset(key,prior),asset=resourceAsset(key,value);
 if(old?.id===asset?.id)return;
 if(old){
  table.delete([space,6,old.id,key]);
  table.put(true,[space,7,old.id]);
 }
 if(asset){
  table.put(true,[space,6,asset.id,key]);
  table.delete([space,7,asset.id]);
 }
}

const range=(prefix:IDBValidKey[])=>IDBKeyRange.bound(prefix,[...prefix,[]]);
// Called only while excluding other writers and generation switches.
// A failed unlink leaves its durable work item for a subsequent open.
export async function collectAssets(space:string,current:()=>boolean,sweep?:boolean){
 if(!navigator.locks||!current())return;
 const referenced=async(id:string)=>{
  if(!current())throw new StoreConflict();
  const found=await useTable('readonly',async t=>!!await promisifyRequest(t.getKey(range([space,6,id]))));
  if(!current())throw new StoreConflict();
  return found;
 };
 if(sweep!==undefined)await sweepCourseFiles(referenced,sweep);
 let after:IDBValidKey=[space,7];
 while(current()){
  const page=await useTable('readonly',t=>promisifyRequest(t.getAllKeys(IDBKeyRange.bound(after,[space,7,[]],true,true),32))) as IDBValidKey[][];
  for(const key of page){
   const id=key[2] as string;
   if(!current())return;
   if(!await referenced(id)){
    // A stale editor can still propose a new link after the final file
    // was removed. Reserve this immutable ID before crossing databases.
    await useTable('readwrite',t=>promisifyRequest(t.put(true,[space,8,id])));
    if(!current()||!await collectCourseFile(id))continue;
   }
   await useTable('readwrite',t=>promisifyRequest(t.delete(key)));
  }
  if(page.length<32)return;
  after=page.at(-1)!;
 }
}
