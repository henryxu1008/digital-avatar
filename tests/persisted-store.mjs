import {setTimeout as delay} from 'node:timers/promises';
import {STORE_KEY} from '../src/identity.ts';
import {joinResource} from '../src/resource-body.ts';
import {assemble} from '../src/learning-records.ts';
import {accountView,restoreHistory} from '../src/account-records.ts';
import {learningDB} from '../src/learning-database.ts';

// Simulate a page closing after a form acknowledged the change but before
// IndexedDB could run its transaction. A reload discards this page and lock
// shim. No timing threshold determines whether recovery is exercised.
export async function blockNextDirectoryCommit(page){
 await page.evaluate(async()=>{
  const repo=await import('/src/local-persistence.ts');
  await repo.flushLearningWrites();
  const locks=navigator.locks,request=locks.request.bind(locks);
  window.directoryCommitBlocked=new Promise(resolve=>{
   locks.request=(name,options,...args)=>{
    if(name==='digital-avatar-learning-v1:migration'&&options?.mode==='shared'){
     locks.request=request;
     resolve(true);
     return new Promise(()=>{});
    }
    return request(name,options,...args);
   };
  });
 });
}
export async function reloadBeforeCommit(page){
 await page.waitForFunction(()=>window.directoryCommitBlocked);
 await page.reload();
}

// Read actual browser storage, including production preview (no Vite imports,
// React state or application debug endpoint). Retry if the root changed while
// the read transaction was in flight.
export async function readPersistedStore(page){
 const {data,records}=await page.evaluate(async({key,name})=>{
  for(let attempt=0;attempt<20;attempt++){
   const raw=localStorage.getItem(key),data=JSON.parse(raw);
   const pointer=data?.__learning;
   if(!pointer)return {data};
   if(pointer.version>=4&&pointer.pending)pointer.pending=pointer.pending.map(p=>p.items?p:
    JSON.parse(localStorage.getItem(name+':journal:'+JSON.stringify([pointer.space,p.id]))));
   const records=await new Promise((resolve,reject)=>{
    const req=indexedDB.open(name);
    req.onupgradeneeded=()=>req.transaction.abort();
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
     const db=req.result,tx=db.transaction('records');
     const t=tx.objectStore('records');
     const rows=t.getAll(IDBKeyRange.bound([pointer.space],[pointer.space,2],false,true));
     const catalog=t.getAll(IDBKeyRange.bound([pointer.space,''],[pointer.space,[]]));
     tx.oncomplete=()=>resolve(rows.result.concat(catalog.result));
     tx.onabort=()=>reject(tx.error);
     db.close();
    };
   });
   if(localStorage.getItem(key)===raw)return {data,records};
  }
  throw Error('project changed during every read');
 },{key:STORE_KEY,name:learningDB});
 if(!records)return data;
 const {pending=[],space:pointerSpace,version}=data.__learning;
 delete data.__learning;
 const [head,...rows]=records;
 if(!Number.isInteger(head?.sequence))throw Error('missing learning record generation');
 // Numeric keys sort before catalog rows. Verify that every projection
 // resolves to the matching body, without reading React's in-memory state.
 const map=new Map(),entries=[];
 for(const row of rows){
  if(version>=3){
   if(row===true||Array.isArray(row))continue; // batch reservation or identity lookup key
   if(row.kind){entries.push(row);continue}
  }
  const ref=row.value?.__learningRef;
  if(ref){
   if(map.get(row.key)?.tag!==ref.tag||!ref.key&&row.tag!==ref.tag||ref.space!==pointerSpace)throw Error('missing or stale body '+row.key);
   if(ref.key)map.set(row.key,{...row,value:{...joinResource(row.value,map.get(row.key)),__resourceRank:row.value.__resourceRank}});
  }else map.set(row.key,row);
 }
 if(version>=3){
  const additions=[];
  for(const patch of pending.slice(pending.findIndex(p=>p.id===head.last)+1)){
   for(const {key,value,history} of patch.items){
    if(value===undefined)map.delete(key);else map.set(key,{value,key,tag:patch.id});
    if(history)additions.push(history);
   }
  }
  return restoreHistory(accountView(data,map,null,pointerSpace,head.sequence,version===3),map,entries,additions,version===3);
 }
 for(const [key,row] of map)map.set(key,row.value);
 for(const patch of pending.slice(pending.findIndex(p=>p.id===head.last)+1)){
  for(const {key,value} of patch.items)if(value===undefined)map.delete(key);else map.set(key,value);
 }
 return assemble(data,map);
}
export async function waitForStored(page,predicate,timeout=30000){
 const deadline=Date.now()+timeout;
 do{
  const store=await readPersistedStore(page);
  if(store&&predicate(store))return store;
  await delay(40);
 }while(Date.now()<deadline);
 throw Error('No persisted update matching '+predicate);
}
export async function seedPersistedStore(page,store,{notify=false}={}){
 if(store.__learning)throw Error('seed must be a self-contained snapshot');
 await page.evaluate(({key,store,notify})=>{
  const oldValue=localStorage.getItem(key),newValue=JSON.stringify(store);
  localStorage.setItem(key,newValue);
  if(notify)window.dispatchEvent(new StorageEvent('storage',{key,oldValue,newValue}));
 },{key:STORE_KEY,store,notify});
}

// Simulate a full snapshot replacement by another editor, including when
// the UI has not received its StorageEvent yet. Keep the original IndexedDB
// records in the replacement so a reload cannot silently lose other owners.
export async function editPersistedStore(page,edit,options){
 const store=await readPersistedStore(page);
 await edit(store);
 await seedPersistedStore(page,store,options);
}
