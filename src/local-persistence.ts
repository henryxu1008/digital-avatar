import {randomId} from './random-id.ts';
import {STORE_KEY,decodeStoredData,initialStore,migrateStoredData,type Store} from './identity.ts';
import {assemble,changes,coldChanged,project} from './learning-records.ts';
import {StoreConflict,applyPatch,discardRecords,patchFor,previewJournal,readChanges,readRecords,seedRecords,upgradeRecords,transact,values,expandProject,
 type Cell,type Patch,type Pointer} from './learning-database.ts';

type Reader=Pick<Storage,'getItem'>;
type Issue='invalid'|'unavailable'|'write'|'conflict';
type LocalSnapshot={raw:string|null;store:Store;issue:Issue|null;loginOnly?:boolean};

export function validStoredData(raw:string|null,storage?:Reader){
 if(raw===null)return true;
 try{decodeStoredData(raw,storage);return true}catch{return false}
}
// Read once so the recovery flag and the write baseline describe the very
// same record. The temporary fallback must stay blocked until user recovery.
export function readLocalSnapshot(storage?:Reader):LocalSnapshot{
 let raw:string|null;
 try{storage??=window.localStorage;raw=storage.getItem(STORE_KEY)}
 catch{return {raw:null,store:initialStore(),issue:'unavailable'}}
 if(raw===null)return {raw,store:initialStore(),issue:null};
 try{return {raw,store:decodeStoredData(raw,storage),issue:null}}
 catch{return {raw,store:initialStore(),issue:'invalid'}}
}
export function inspectLocalStorage(storage:Reader){
 return readLocalSnapshot(storage).issue;
}
export function persistStore(storage:Pick<Storage,'setItem'>,store:Store){
 try{storage.setItem(STORE_KEY,JSON.stringify(store));return true}catch{return false}
}


type Notice={space:string;sequence:number;keys:string[]};
type Session={
 raw:string;space:string;view:Store;cells:Map<string,Cell>;sequence:number;
 queued:Patch[];journal?:string;failure?:unknown;tail:Promise<void>;needsRead?:boolean;
};
let session:Session|undefined;
let failedRoot:string|null|undefined;
let onFailure:((issue:Issue)=>void)|undefined;
let onRefresh:((store:Store)=>void)|undefined;
let channel:BroadcastChannel|undefined;
const topic='digital-avatar-learning-v1';
function check(raw:string|null){
 if(localStorage.getItem(STORE_KEY)!==raw)throw new StoreConflict();
}
function encode(store:Store,space:string,pending?:Patch[]){
 const pointer:Pointer={space,version:2,...(pending?.length?{pending}:{})};
 return JSON.stringify({...project(store),__learning:pointer});
}
function pointer(data:{__learning?:Pointer}){
 const p=data.__learning;
 if(!p||(p.version!==1&&p.version!==2)||!p.space||typeof p.space!=='string'||p.pending&&!Array.isArray(p.pending))throw new StoreConflict();
 return p;
}
function publish(raw:string|null,next:string){
 check(raw);
 localStorage.setItem(STORE_KEY,next);
}
function lock<T>(action:()=>Promise<T>,mode:LockMode='exclusive'):Promise<T>{
 return navigator.locks?navigator.locks.request(topic+':migration',{mode},action):action();
}
function open(raw:string,space:string,view:Store,entries:Awaited<ReturnType<typeof readRecords>>):Session{
 return {raw,space,view,cells:entries.cells,sequence:entries.head.sequence,queued:[],tail:Promise.resolve()};
}

// Import into a fresh generation. A failed transaction, full LocalStorage or
// another tab replacing the root must leave the previous generation readable.
async function install(raw:string|null,store:Store){
 const space=randomId(),next=encode(store,space);
 const entries=await seedRecords(space,store);
 let indexed:Store;
 try{
  indexed=assemble(project(store),values(entries.cells));
  publish(raw,next);
 }catch(error){await discardRecords(space).catch(()=>{});throw error}
 if(raw){
  try{const old=pointer(JSON.parse(raw));void discardRecords(old.space).catch(()=>{})}catch{/* legacy or damaged backup */}
 }
 return open(next,space,indexed,entries);
}

async function load(raw:string|null,beforeInstall?:(store:Store)=>void){
 check(raw);
 const data=raw===null?null:JSON.parse(raw);
 if(raw===null||!data||!Object.hasOwn(data,'__learning')){
  const legacy=raw===null?initialStore():migrateStoredData(data,localStorage);
  beforeInstall?.(legacy);
  return install(raw,legacy);
 }
 const original=pointer(data),{pending}=original;
 delete data.__learning;
 const upgrade=original.version===1,space=upgrade?randomId():original.space;
 let published=false;
 try{
  let entries=upgrade?await upgradeRecords(original.space,space):await readRecords(space);
  if(entries.head.layout!==2)throw new StoreConflict();
  if(pending?.length){
   previewJournal(entries.cells,entries.head,pending);
   migrateStoredData(assemble(data,values(entries.cells)),localStorage);
   await transact(space,pending,()=>check(raw));
   entries=await readRecords(space);
  }
  const joined=assemble(data,values(entries.cells));
  const store=migrateStoredData(joined,localStorage);
  check(raw);
  if(changes(joined,store).length){
   const installed=await install(raw,await expandProject(store));
   if(upgrade)void discardRecords(space).catch(()=>{});
   return installed;
  }
  if(upgrade||pending?.length){
   const next=JSON.stringify({...data,__learning:{version:2,space}});
   publish(raw,next);published=true;raw=next;
   if(upgrade)void discardRecords(original.space).catch(()=>{});
  }
  return open(raw,space,store,entries);
 }catch(error){
  if(upgrade&&!published)await discardRecords(space).catch(()=>{});
  throw error;
 }
}

// No balance, ledger or learning catalog is needed to display a signed-out
// entry screen. Do not create a writable session for this projection. A
// pending migration, replay or scheduler always goes through normal startup.
export function loginProjection(raw:string|null):LocalSnapshot|undefined{
 if(!raw||session)return;
 try{
  const data=JSON.parse(raw),p=pointer(data);
  if(p.version!==2||p.pending?.length||data.creditAutomationRule?.enabled||
     !Array.isArray(data.users)||!data.users.every((u:unknown)=>!!u&&typeof u==='object')||
     !data.personal||!Array.isArray(data.courses)||!Array.isArray(data.classes))return;
  delete data.__learning;
  return {raw,store:data,issue:null,loginOnly:true};
 }catch{return}
}

export async function openLocalProject():Promise<LocalSnapshot>{
 let raw:string|null=null,legacy:Store|undefined,read=false;
 try{
  session=await lock(async()=>{
   raw=localStorage.getItem(STORE_KEY);
   read=true;
   return load(raw,value=>{legacy=value});
  });
  return {raw:session.raw,store:session.view,issue:null};
 }catch(e){
  session=undefined;failedRoot=raw;
  return {raw,store:legacy??initialStore(),issue:!read?'unavailable':legacy?'write':'invalid'};
 }
}

export function currentProject(){
 if(!session||session.failure)throw new StoreConflict();
 check(session.raw);
 return session.view;
}
export function isCurrentStore(store:Store){
 return !!session&&!session.failure&&session.view===store&&localStorage.getItem(STORE_KEY)===session.raw;
}
async function waitForWrites(s:Session){
 let tail;
 do{tail=s.tail;await tail}while(tail!==s.tail);
 if(s.failure)throw s.failure;
 if(session!==s)throw new StoreConflict();
 check(s.raw);
}

// A tab waiting for the Studio lock may have missed a notification while
// suspended. Recheck the durable sequence before letting it resume billing.
export async function flushLearningWrites(){
 const s=session;
 if(!s)throw new StoreConflict();
 for(;;){
  await waitForWrites(s);
  const tail=s.tail;
  const {head}=await readChanges(s.space,[]);
  if(tail!==s.tail)continue;
  if(s.needsRead||head.sequence!==s.sequence)await refresh(s);
  if(tail!==s.tail)continue;
  if(session!==s||s.failure)throw s.failure??new StoreConflict();
  check(s.raw);
  return;
 }
}

function fail(s:Session,error:unknown){
 if(session!==s||s.failure)return;
 // IDBTransaction.error is null for an explicit abort. Never let a falsy
 // rejection authorize a request whose checkpoint failed to commit.
 s.failure=error??new DOMException('学习记录事务已中止。','AbortError');
 onFailure?.(error instanceof StoreConflict?'conflict':'write');
}
function notify(message:Notice){
 try{
  if(channel)channel.postMessage(message);
  else localStorage.setItem(topic,JSON.stringify(message));
 }catch{/* The committed transaction remains authoritative on focus/reload. */}
}

// The common path (progress, settlement, wallet refresh) writes only the
// affected rows. Legacy synchronous editors still learn about quota failures
// before they clear a form or a recovery ID.
function save(s:Session,next:Store,synchronous:boolean){
 if(s.failure)throw s.failure;
 if(next===s.view)return;
 check(s.raw);
 const delta=changes(s.view,next);
 const patch=delta.length?patchFor(delta,s.cells):undefined;
 const before=s.raw;
 if(synchronous||coldChanged(s.view,next)){
  const pending=patch?[...s.queued,patch]:s.queued;
  const raw=encode(next,s.space,pending);
  if(raw!==s.raw)publish(s.raw,raw);
  s.raw=raw;s.journal=pending.at(-1)?.id;
 }
 s.view=next;
 if(!patch)return;
 s.queued.push(patch);
 applyPatch(s.cells,patch);
 s.tail=s.tail.then(async()=>{
  if(s.failure||session!==s)return;
  // A restore owns the exclusive migration lock from checking the old
  // sequence through publishing the new generation.
  const {head,merged,summaries}=await lock(()=>transact(s.space,[patch],()=>check(s.raw)),'shared');
  const missed=head.sequence!==s.sequence+1;
  s.sequence=head.sequence;
  s.queued.shift();
  if(s.journal===patch.id){
   // Remove only our own journal. Never serialize an uncommitted edit here.
   const cold=JSON.parse(s.raw);
   delete cold.__learning.pending;
   const clean=JSON.stringify(cold);
   if(localStorage.getItem(STORE_KEY)!==clean)publish(s.raw,clean);
   s.raw=clean;s.journal=undefined;
  }
  // A subsequent optimistic edit may already own the same key. Do not
  // discard that edit or retain the committed body in either memory cache.
  let compact=false;
  for(const row of summaries){
   if(s.cells.get(row.key)?.tag!==row.tag)continue;
   s.cells.set(row.key,row);compact=true;
  }
  if(compact&&session===s){
   s.view=assemble(project(s.view),values(s.cells));
   onRefresh?.(s.view);
  }
  notify({space:s.space,sequence:s.sequence,keys:patch.items.map(i=>i.key)});
  if(merged.length||missed){s.needsRead=true;void refresh(s)}
 }).catch(error=>{
  // An editor can publish a synchronous journal before learning that an
  // unobserved transaction won the wallet revision. Undo only this root
  // write, never a newer root, and keep the user's draft for recovery.
  // Later editor saves may already have included this failing patch
  // in a longer journal. Its entire dependent suffix must be withdrawn.
  if(error instanceof StoreConflict&&session===s&&s.journal&&s.queued.includes(patch)&&before!==s.raw){
   try{publish(s.raw,before);s.raw=before;s.journal=undefined}catch{/* another tab owns it */}
  }
  fail(s,error);
 });
}

export function saveProject(store:Store){
 if(!session)throw new StoreConflict();
 // The UI keeps its unsaved draft on a synchronous quota error. Freeze
 // its revision too, so a peer update cannot silently authorize a retry.
 try{save(session,store,false)}catch(error){fail(session,error);throw error}
}
export function persistEditorStore(store:Store,previous:Store){
 if(session){
  if(!isCurrentStore(previous))throw new StoreConflict();
  save(session,store,true);
  return;
 }
 if(failedRoot!==undefined)throw new StoreConflict();
 // Standalone editors without a mounted project only support legacy records.
 const current=localStorage.getItem(STORE_KEY);
 if(current!==null&&current!==JSON.stringify(previous))throw new StoreConflict();
 localStorage.setItem(STORE_KEY,JSON.stringify(store));
}

async function refresh(s:Session,notice?:Notice){
 try{
  if(s!==session||s.failure||notice&&notice.space!==s.space)return;
  await waitForWrites(s);
  if(!s.needsRead&&notice&&notice.sequence<=s.sequence)return;
  const tail=s.tail,previous=s.view;
  if(!s.needsRead&&notice&&notice.sequence===s.sequence+1){
   const {head,entries}=await readChanges(s.space,notice.keys);
   if(s!==session||s.tail!==tail||s.view!==previous||head.sequence!==notice.sequence)return refresh(s);
   if(s.sequence>=head.sequence)return;
   notice.keys.forEach((key,i)=>{const cell=entries[i];if(cell)s.cells.set(key,cell);else s.cells.delete(key)});
   s.sequence=head.sequence;
  }else{
   const {head,cells}=await readRecords(s.space);
   if(s!==session||s.tail!==tail||s.view!==previous)return refresh(s);
   if(head.sequence<s.sequence||!s.needsRead&&head.sequence===s.sequence)return;
   s.cells=cells;s.sequence=head.sequence;s.needsRead=false;
  }
  check(s.raw);
  s.view=assemble(project(previous),values(s.cells));
  onRefresh?.(s.view);
 }catch(error){if(session===s&&localStorage.getItem(STORE_KEY)===s.raw)fail(s,error)}
}

export function watchProject(receive:(store:Store)=>void,issue:(kind:Issue)=>void,hydrate:(raw:string)=>Promise<void>){
 onRefresh=receive;onFailure=issue;
 if(typeof BroadcastChannel!=='undefined'){
  channel=new BroadcastChannel(topic);
  channel.onmessage=event=>{if(session)void refresh(session,event.data)};
 }
 const changed=async(e:StorageEvent)=>{
  if(e.storageArea&&e.storageArea!==localStorage)return;
  if(e.key===topic&&session&&e.newValue){
   try{void refresh(session,JSON.parse(e.newValue))}catch{/* malformed notification */}
   return;
  }
  if(e.key!==STORE_KEY&&e.key!==null)return;
  const before=session;
  try{
   if(localStorage.getItem(STORE_KEY)!==e.newValue||before?.raw===e.newValue)return;
   if(!before||before.failure||!e.newValue)throw new StoreConflict();
   const raw=e.newValue;
   await before.tail;
   if(before.failure)throw new StoreConflict();
   await hydrate(raw);
   await lock(async()=>{
    if(session!==before||localStorage.getItem(STORE_KEY)!==raw)return;
    const fresh=await load(raw);
    if(session!==before||before.failure)return;
    session=fresh;receive(fresh.view);
   });
  }catch(error){
   if(session!==before||localStorage.getItem(STORE_KEY)!==e.newValue)return;
   if(before)fail(before,new StoreConflict());else issue('conflict');
  }
 };
 const reconcile=()=>{
  try{
   const raw=localStorage.getItem(STORE_KEY);
   if(session&&raw!==session.raw)void changed(new StorageEvent('storage',{key:STORE_KEY,newValue:raw}));
   else if(session&&!session.failure){
    const active=session;
    void flushLearningWrites().catch(error=>{if(session===active&&localStorage.getItem(STORE_KEY)===active.raw)fail(active,error)});
   }
  }catch{issue('unavailable')}
 };
 // A progress-only update has no synchronous journal. Warn only while
 // the tab still owns an edit that a reload would lose.
 const warn=(e:BeforeUnloadEvent)=>{
  const last=session?.queued.at(-1);
  if(last&&!session?.failure&&session?.journal!==last.id){
   e.preventDefault();e.returnValue='';
  }
 };
 window.addEventListener('beforeunload',warn);
 window.addEventListener('storage',changed);
 window.addEventListener('pageshow',reconcile);
 window.addEventListener('focus',reconcile);
 reconcile();
 return ()=>{
  onRefresh=undefined;onFailure=undefined;
  window.removeEventListener('beforeunload',warn);
  window.removeEventListener('storage',changed);
  window.removeEventListener('pageshow',reconcile);
  window.removeEventListener('focus',reconcile);
  channel?.close();channel=undefined;
 };
}

// Portable backups contain complete records, never pointers to this origin.
// Preserve the exact damaged input when even the original cannot be decoded.
export async function storedBackup(){
 const raw=localStorage.getItem(STORE_KEY);
 if(raw===null)return;
 let joined:Store;
 try{
  const data=JSON.parse(raw);
  if(!Object.hasOwn(data,'__learning'))return raw;
  const {space,pending}=pointer(data);
  delete data.__learning;
  const {head,cells}=await readRecords(space);
  if(pending)previewJournal(cells,head,pending);
  joined=assemble(data,values(cells));
  migrateStoredData(joined,localStorage);
 }catch{check(raw);return raw}
 // Once the catalog is valid, a missing or concurrently replaced body
 // must fail the export. A pointer alone is not a portable backup.
 const full=await expandProject(joined);
 check(raw);
 return JSON.stringify(full);
}
// Freeze BOTH revisions before asking for confirmation. A wallet change
// during attachment import leaves the root unchanged and can also advance
// the live session through BroadcastChannel before the import finishes.
export async function replacementBaseline(){
 await session?.tail;
 const raw=localStorage.getItem(STORE_KEY);
 let space:string|undefined;
 try{if(raw)space=pointer(JSON.parse(raw)).space}catch{/* damaged or legacy root */}
 if(!space)return {raw};
 const {head}=await readChanges(space,[]).catch(error=>{
  if(error instanceof StoreConflict)return {head:undefined}; // missing generation
  throw error;
 });
 check(raw);
 return {raw,space,sequence:head?.sequence};
}

export async function replaceProject(before:Awaited<ReturnType<typeof replacementBaseline>>,store:Store,guarded=false){
 await session?.tail;
 session=await lock(async()=>{
  check(before.raw);
  if(before.space&&before.sequence!==undefined){
   const {head}=await readChanges(before.space,[]);
   if(head.sequence!==before.sequence)throw new StoreConflict();
  }
  if(guarded&&!session&&failedRoot!==before.raw)throw new StoreConflict();
  if(guarded&&session){
   check(session.raw);
   if(before.space!==session.space||before.sequence!==session.sequence)throw new StoreConflict();
  }
  const portable=store===session?.view||guarded?await expandProject(store):store;
  return install(before.raw,migrateStoredData(portable,localStorage));
 });
 return session.view;
}
