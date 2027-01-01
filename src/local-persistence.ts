import {productKey} from './product-index.ts';
import {guestEntry,guestRoot} from './visitor-store.ts';
import type {ProductWindow} from './product-records.ts';
import {activityRoot,activityLanes,shapeKey} from './activity-records.ts';
import {ensureActivities} from './activity-index.ts';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {automationTurn} from './directory-automation.ts';
import type {DirectoryMode} from './directory-state.ts';
import {directoryLanes} from './directory-records.ts';
import {dirKey,directoryEntry,directoryPage} from './directory-index.ts';
import {hydrateSkillAssets,mountSkillAssets} from './skill-asset-storage.ts';
import {useTable} from './history-storage.ts';
import {promisifyRequest} from 'idb-keyval';
import {validateStore,type User} from './identity.ts';
import {collectAssets} from './resource-assets.ts';
import {migrateVisitorAccounts} from './demo-account-cleanup.ts';
import type {Legacy} from './legacy-history.ts';
import {commerceOwners} from './commerce-index.ts';
import {randomId} from './random-id.ts';
import {STORE_KEY,SESSION_KEY,activeUser,isFull,decodeStoredData,initialStore,migrateStoredData,type Store} from './identity.ts';
import {assemble,coldChanged} from './learning-records.ts';
import {accessFor,currentVisitor,catalogIncomplete,sameAccess,accountChanges,accountRoot,sharedRoot,accountView,permitted,source,totals,tokenOwners,type Access} from './account-records.ts';
import {StoreConflict,applyPatch,discardRecords,patchFor,previewJournal,readChanges,readRecords,seedRecords,upgradeEntities,upgradeAccounts,upgradeRecords,legacyCatalog,cleanStages,finishStage,transact,values,expandProject,expandHistory,expandBodies,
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
 assets:Map<string,string>;
 raw:string;space:string;view:Store;cells:Map<string,Cell>;sequence:number;
 scope:Access;compact?:boolean;editingRoot?:string;queued:Patch[];journal?:string;failure?:unknown;tail:Promise<void>;needsRead?:boolean;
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
 const pointer={space,version:8,...(pending?.length?{pending:pending.map(({id})=>({id}))}:{})};
 return JSON.stringify({...sharedRoot(store),__learning:pointer});
}
function pointer(data:{__learning?:Pointer}){
 const p=data.__learning;
 if(!p||(p.version!==1&&p.version!==2&&p.version!==3&&p.version!==4&&p.version!==5&&p.version!==6&&p.version!==7&&p.version!==8)||!p.space||typeof p.space!=='string'||p.pending&&!Array.isArray(p.pending))throw new StoreConflict();
 if(p.version>=4&&p.pending)p.pending=p.pending.map(patch=>{
  if(patch.items)return patch;
  const raw=localStorage.getItem(journalKey(p.space,patch.id));
  const record=raw&&JSON.parse(raw);
  if(!record||record.id!==patch.id||!Array.isArray(record.items))throw new StoreConflict();
  return record as Patch;
 });
 return p;
}
// Synchronous mixed editors require a durable intent before clearing their
// forms. Keep payloads outside the shared root. It carries only ordered IDs.
// Normal chat, usage and settlement writes use IndexedDB directly.
function journalKey(space:string,id:string){return topic+':journal:'+JSON.stringify([space,id])}
function clearJournal(p:Pointer){
 for(const patch of p.pending??[])try{localStorage.removeItem(journalKey(p.space,patch.id))}catch{/* best effort */}
}
// A peer can replay this journal before its author obtains the write lock.
// Both paths must remove only the pending field from the same serialized
// pointer. Rebuilding it with reordered keys breaks the bytewise guard.
function retireJournal(raw:string){
 const cold=JSON.parse(raw),previous=cold.__learning as Pointer;
 const {pending,...pointer}=previous;
 if(!pending?.length)throw new StoreConflict();
 cold.__learning=pointer;
 const clean=JSON.stringify(cold);
 if(localStorage.getItem(STORE_KEY)!==clean)publish(raw,clean);
 clearJournal(previous);
 return clean;
}
function stage(raw:string,store:Store,space:string,pending:Patch[]){
 const next=encode(store,space,pending);
 if(raw===next)return next;
 const created:string[]=[];
 try{
  for(const patch of pending){
   const k=journalKey(space,patch.id);
   if(localStorage.getItem(k)!==null)continue;
   localStorage.setItem(k,JSON.stringify(patch));created.push(k);
  }
  publish(raw,next);
  const old=JSON.parse(raw).__learning as Pointer;
  clearJournal({...old,pending:old.pending?.filter(p=>!pending.some(q=>q.id===p.id))});
  return next;
 }catch(error){
  for(const k of created)try{localStorage.removeItem(k)}catch{/* best effort */}
  throw error;
 }
}
function publish(raw:string|null,next:string){
 check(raw);
 localStorage.setItem(STORE_KEY,next);
}
function lock<T>(action:()=>Promise<T>,mode:LockMode='exclusive'):Promise<T>{
 return navigator.locks?navigator.locks.request(topic+':migration',{mode},action):action();
}
function open(raw:string,space:string,view:Store,scope:Access,entries:Awaited<ReturnType<typeof readRecords>>,assets:Map<string,string>):Session{
 return {raw,space,view,scope,assets,cells:entries.cells,sequence:entries.head.sequence,queued:[],tail:Promise.resolve()};
}

// Import into a fresh generation. A failed transaction, full LocalStorage or
// another tab replacing the root must leave the previous generation readable.
function currentActor(){
 try{return sessionStorage.getItem(SESSION_KEY)}catch{return null}
}
async function hydrateProfiles(cells:Map<string,Cell>){
 const assets=new Map<string,string>();
 for(const [key,cell] of cells)if(key.startsWith('dir-personal:')){
  const profile=directoryEntry(cell).row;
  if(profile.skills||profile.trainingProducts)await hydrateSkillAssets(JSON.stringify([profile.skills,profile.trainingProducts]),assets);
 }else if(key.startsWith('prod:'))await hydrateSkillAssets(JSON.stringify(cell.value),assets);
 return assets;
}
async function mount(raw:string,space:string,data:Store,actor:string|null,mode:DirectoryMode='',products?:ProductWindow){
 const entries=await readRecords(space,undefined,{root:data,actor,mode,products}),scope=entries.scope!;
 const view=accountView(data,entries.cells,scope,space,entries.head.sequence);
 // A v6 projection is already migrated. Legacy demo migrations treat absent
 // rows as deleted and must never run on a partial directory.
 validateStore(view);
 if(catalogIncomplete(view,entries.cells,scope))throw new StoreConflict();
 return open(raw,space,view,scope,entries,await hydrateProfiles(entries.cells));
}
function collect(space:string,sweep?:boolean){
 if(!navigator.locks)return;
 // Defer cleanup until after publication. Readers from older spaces can
 // never authorize deletion, and a pending journal may still add a link.
 void lock(()=>collectAssets(space,()=>{
  const p=JSON.parse(localStorage.getItem(STORE_KEY)??'null')?.__learning;
  return p?.space===space&&!p.pending;
 },sweep)).catch(()=>{ /* persistent queue is retried on open */ });
}
function activate(raw:string|null,next:Session){
 publish(raw,next.raw);
 collect(next.space,!!raw);
 void finishStage(next.space).catch(()=>{});
 if(raw){
  try{
   const old=pointer(JSON.parse(raw));
   if(old.space!==next.space){
    void discardRecords(old.space).catch(()=>{});
    // Older versions could leak payloads after clearing the pointer.
    // Reclaim only a retired generation, strictly after a successful switch.
    const prefix=topic+':journal:['+JSON.stringify(old.space)+',';
    for(const k of Object.keys(localStorage))if(k.startsWith(prefix))localStorage.removeItem(k);
   }
   clearJournal(old);
  }catch{/* legacy or damaged backup */}
 }
 return next;
}
async function install(raw:string|null,store:Store,actor=currentActor(),legacy?:Legacy,upgrade?:Pointer){
 const space=randomId(),next=encode(store,space);
 try{
  if(upgrade)await upgradeAccounts(upgrade.space,space,store,upgrade.pending??[],()=>check(raw),upgrade.version);
  else await seedRecords(space,store,legacy);
  const mounted=await mount(next,space,sharedRoot(store) as Store,actor);
  return activate(raw,mounted);
 }catch(error){await discardRecords(space).catch(()=>{});throw error}
}

async function load(raw:string|null,beforeInstall?:(store:Store)=>void,actor=currentActor(),mode:DirectoryMode='',products?:ProductWindow){
 check(raw);
 const data=raw===null?null:JSON.parse(raw);
 if(raw===null||!data||!Object.hasOwn(data,'__learning')){
  const legacy=raw===null?initialStore():migrateStoredData(data,localStorage);
  beforeInstall?.(legacy);
  await cleanStages();
  return install(raw,legacy,actor);
 }
 const original=pointer(data),{pending}=original;
 delete data.__learning;
 await cleanStages(original.space,original.version===6||original.version===7);
 if(original.version===5||original.version===4)return install(raw,data,actor,undefined,original);
 if(original.version===3){
  // Upgrade the visitor roster while its original account histories still
  // exist. Registration timestamps can depend on the opening transaction.
  data.visitorAccounts=migrateVisitorAccounts(data);
  return install(raw,data,actor,undefined,original);
 }
 if(original.version<3){
  const tmp=original.version===1?randomId():undefined;
  try{
   if(tmp)await upgradeRecords(original.space,tmp);
   const legacy=await legacyCatalog(tmp??original.space,pending??[]);
   const previous=assemble(data,values(legacy.cells),()=>[]);
   if(legacy.cells.get('usage:[]')?.value!==null)previous.tokenUsage=[];
   check(raw);
   return await install(raw,migrateStoredData(previous,localStorage),actor,legacy);
  }finally{if(tmp)void discardRecords(tmp).catch(()=>{})}
 }
 const {space}=original;
 if(original.version>=7&&activityLanes.some(k=>Object.hasOwn(data,k)))throw new StoreConflict();
 if(original.version<8){
  // A v6 tab can still update its JSON while a suspended migration is
  // awaiting a restart. Resume only the exact root and sequence we read.
  const hash=sha256.create(),encoder=new TextEncoder();
  for(let i=0;i<raw.length;){
   let end=Math.min(i+65536,raw.length);
   if(end<raw.length&&/[\uD800-\uDBFF]/.test(raw[end-1]))end--;
   hash.update(encoder.encode(raw.slice(i,end)));i=end;
  }
  const staged=await upgradeEntities(original,data,bytesToHex(hash.digest()),()=>check(raw));
  const next=encode(data,staged.space);
  const mounted=await mount(next,staged.space,guestRoot(activityRoot(data)),actor,mode,products);
  if((await readChanges(space,[])).head.sequence!==staged.sequence)throw new StoreConflict();
  return activate(raw,mounted);
 }
 if(Object.hasOwn(data,'visitorAccounts'))throw new StoreConflict();
 await ensureActivities(space,undefined,()=>check(raw));
 const active=raw;
 if(pending?.length){
  // A journal may belong to a different actor. Resolve version anchors
  // transactionally before selecting the post-replay memberships.
  await mount(active,space,data,actor,mode,products);
  await transact(space,pending,()=>check(active),data);
 }
 const mounted=await mount(raw,space,data,actor,mode,products);
 check(raw);
 if(pending?.length)mounted.raw=retireJournal(raw);
 return mounted;
}

// No balance, ledger or learning catalog is needed to display a signed-out
// entry screen. Do not create a writable session for this projection. A
// pending migration, replay or scheduler always goes through normal startup.
export function loginProjection(raw:string|null):LocalSnapshot|undefined{
 if(!raw||session)return;
 try{
  const data=JSON.parse(raw),p=pointer(data);
  if(p.version!==8||p.pending?.length||data.creditAutomationRule?.enabled||
    ['visitorAccounts',...directoryLanes,...activityLanes].some(k=>Object.hasOwn(data,k)))return;
  delete data.__learning;
  Object.assign(data,{users:[],orgs:[],classes:[],courses:[],personal:{},audits:[]});
  validateStore(data);
  return {raw,store:data,issue:null,loginOnly:true};
 }catch{return}
}

// Authentication reads a single indexed candidate. Always re-check the
// enabled actor when mounting the selected account.
export async function loginDirectory(store:Store,by:'id'|'phone',value:string){
 if(!value)return store;
 const raw=localStorage.getItem(STORE_KEY);
 const p=raw&&JSON.parse(raw).__learning as Pointer|undefined;
 if(!p||p.version!==8)return store;
 const candidate=await useTable('readonly',async table=>{
  const cell=by==='id'?await promisifyRequest<Cell|undefined>(table.get([p.space,dirKey('users',value)])):
   (await directoryPage(table,p.space,'users',{by,value,limit:1})).cells[0];
  if(cell)return directoryEntry(cell).row as User;
 });
 check(raw);
 return {...store,users:candidate?[candidate]:[]};
}

export async function openLocalProject(actor=currentActor()):Promise<LocalSnapshot>{
 let raw:string|null=null,legacy:Store|undefined,read=false;
 try{
  session=await lock(async()=>{
   raw=localStorage.getItem(STORE_KEY);
   read=true;
   return load(raw,value=>{legacy=value},actor);
  });
  mountSkillAssets(session.assets);
  if(session.raw===raw)collect(session.space,false);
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

// Scope transitions are serialized with pending settlement. An older
// activation must never publish after a second login or a storage refresh.
let switching=0;
export function selectProductWindow(products?:ProductWindow){
 if(!session)throw new StoreConflict();
 return selectProjectAccount(session.scope.actor,session.scope.directory?.mode,{products});
}
function visitorSession(){
 try{return sessionStorage.getItem('digital-avatar-visitor')}catch{return null}
}
export async function selectProjectAccount(id:string|null,mode:DirectoryMode='',window?:{products?:ProductWindow}){
 const ticket=++switching;
 const previous=session;
 if(!previous||previous.failure)throw new StoreConflict();
 await flushLearningWrites();
 if(session!==previous||switching!==ticket)throw new StoreConflict();
 const same=previous.scope.actor===id&&previous.scope.visitor===visitorSession();
 if(!window&&same&&previous.scope.visitor===currentVisitor(previous.view)&&
  (previous.scope.directory?.mode??'')===mode)return previous.view;
 const tail=previous.tail,raw=previous.raw;
 return lock(async()=>{
  const next=await load(raw,undefined,id,mode,window?window.products:same?previous.scope.directory?.products:undefined);
  if(id&&!activeUser(next.view,id))throw new StoreConflict();
  if(switching!==ticket||session!==previous||tail!==previous.tail||raw!==previous.raw)throw new StoreConflict();
  session=next;
  mountSkillAssets(next.assets);
  onRefresh?.(next.view);
  return next.view;
 });
}
export function historyContext(store:Store){
 const ref=source(store);
 if(!ref)return;
 const s=session;
 if(!s||s.view!==store||ref.space!==s.space||ref.actor!==s.scope.actor)throw new StoreConflict();
 const sequence=s.sequence;
 return {space:s.space,sequence,actor:s.scope.actor,visitor:s.scope.visitor,
  commerceOwners:(kind:'media'|'service'|'visitor')=>commerceOwners(s.cells,kind),
  get tokenOwners(){return tokenOwners(s.cells)},
  total:(kind:string,id:string,personal=false)=>totals(s.cells,kind,id,personal),
  check(){
   if(session!==s||s.view!==store||s.failure||sequence!==s.sequence||s.scope.actor!==currentActor()||s.scope.visitor!==currentVisitor(store))throw new StoreConflict();
   check(s.raw);
  }};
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
function save(s:Session,next:Store,mode:'journal'|'screen'|'direct',ownsLock=false,automation?:Awaited<ReturnType<typeof automationTurn>>){
 if(s.failure)throw s.failure;
 if(next===s.view)return;
 if(s.editingRoot)throw new StoreConflict();
 check(s.raw);
 const projection=source(next);
 // An async editor may finish after the same actor refreshed and discarded
 // its old compact ledger. Empty arrays alone cannot identify a stale edit.
 if(projection!==source(s.view))throw new StoreConflict();
 const delta=accountChanges(s.view,next,s.cells);
 // A stale request can finish after logout but before the next projection
 // mounts. An object identity check alone still passes in that interval.
 if(delta.some(d=>/^(guest:|prod:|roster-member:|commerce-visitor:|act-)/.test(d.key)||d.key.startsWith('chat-')||d.key.startsWith('doc-')||d.key.startsWith('dir-')))historyContext(s.view)?.check();
 for(const {key,value} of delta){
  if(/^doc-(note|entry|base|memory|settings):/.test(key)){
   // A public work or product grants a reader access to a source, never
   // write access to its author's copy. Only audited governance is writable.
   const [owner,id]=JSON.parse(key.slice(key.indexOf(':')+1));
   if(owner!==s.scope.actor&&Object.hasOwn(s.view.personal,owner)&&Object.hasOwn(next.personal,owner)){
    const audit=next.audits[0],action=value===undefined?'delete':'edit';
    if(!key.startsWith('doc-memory:')||!permitted(s.scope,key)||!audit||audit===s.view.audits[0]||
       audit.actorId!==s.scope.actor||!audit.action.startsWith('记忆治理 '+action+' / '+owner+' / '+id+' / '))throw new StoreConflict();
   }
  }
  if(!key.startsWith('chat-'))continue;
  const [owner,kind]=JSON.parse(key.slice(key.indexOf(':')+1));
  if(!owner&&key.startsWith('chat-empty:')&&kind==='market')continue;
  const market=key.startsWith('chat-market:')||key.startsWith('chat-body:')&&kind==='market';
  if(!owner||owner!==s.scope.actor&&!(market&&s.scope.visitor&&owner==='visitor:'+s.scope.visitor))throw new StoreConflict();
 }
 const patch=delta.length?patchFor(delta,s.cells):undefined;
 // A changed membership can revoke editing rights without changing the
 // course row itself. Bind authorization to the original transaction too.
 const adminEdit=s.scope.actor&&activeUser(s.view,s.scope.actor)?.role==='管理端';
 if(patch){
  // Pin the identities and listing used to make this decision. A suspended
  // checkout must not settle against a disabled account or a delisted item.
  const anchors=new Map(patch.anchors);
  const pin=(key:string)=>{
   const cell=s.cells.get(key);
   if(cell)anchors.set(key,cell.tag);
  };
  const listing=({ownerId,productId}:{ownerId?:string;productId?:string})=>{
   if(!ownerId||!productId||!s.cells.has(productKey(ownerId,productId)))return;
   pin(productKey(ownerId,productId));
   pin(dirKey('users',ownerId));
  };
  for(const item of delta){
   if(item.key.startsWith('commerce-visitor:'))pin('guest:'+item.key.slice('commerce-visitor:'.length));
   if(item.key.startsWith('prod:')){
    const [owner]=JSON.parse(item.key.slice(5));
    pin(dirKey('users',owner));pin(dirKey('personal',owner));
   }
   if(item.history?.kind==='service')for(const row of item.history.rows)listing(row as Parameters<typeof listing>[0]);
   if(item.value&&/^act-(pageVisits|leads):/.test(item.key))listing((item.value as {row:Parameters<typeof listing>[0]}).row);
  }
  if(anchors.size)patch.anchors=[...anchors];
 }
 if(patch&&s.scope.actor&&(adminEdit||delta.some(d=>/^(act-|prod:|guest:)/.test(d.key)||/^dir-(users|classes|courses|orgs):/.test(d.key)))){
  const checks=new Map<string,string>(patch.anchors);
  const anchor=(key:string)=>{
   const row=s.cells.get(key);
   if(row)checks.set(key,row.tag);
  };
  anchor(dirKey('users',s.scope.actor));
  if(adminEdit)for(const change of delta){
   if(change.key.startsWith('wallet:')||change.key.startsWith('bank:')){
    anchor('dir-users:'+change.key.slice(change.key.indexOf(':')+1));
   }
  }
  if(s.scope.courses)for(const change of delta)if(change.key.startsWith('dir-courses:')){
   const old=s.cells.get(change.key);
   const classId=old?directoryEntry(old).row.classId:(change.value as {row:{classId:string}})?.row.classId;
   if(typeof classId==='string')anchor(dirKey('classes',classId));
  }
  patch.anchors=[...checks];
 }
 // A review can depend on another learner's status even when no wallet
 // or run key overlaps. Protect the snapshot used for roster limits and
 // the final teacher payout, including our own earlier queued edits.
 if(patch&&delta.some(d=>/^act-(experiment|selfExperiment)/.test(d.key))){
  patch.sequence=s.sequence+s.queued.length;
 }
 if(automation&&patch){
  patch.sequence=s.sequence;
  if(automation.changes.length)patch.items.push(...patchFor(automation.changes,automation.extra).items);
 }
 const before=s.raw;
 // Synchronous forms may already have closed when the user navigates.
 // v6 no longer changes the shared JSON for directory edits, so preserve
 // their intent explicitly before paint. Awaited transactions and progress
 // updates keep their direct IndexedDB path.
 const editingDirectory=mode==='screen'&&delta.some(d=>/^(act-|prod:|guest:)/.test(d.key)||/^dir-(users|orgs|classes|courses|archivedCourses|archivedDemoCourses):/.test(d.key));
 if(mode==='journal'||editingDirectory||coldChanged(s.view,next,true)){
  const pending=patch?[...s.queued,patch]:s.queued;
  const raw=stage(s.raw,next,s.space,pending);
  s.raw=raw;s.journal=pending.at(-1)?.id;
 }
 // Roster, role and publication edits can change what the current account
 // should mount even when there is no ledger or catalog mutation.
 const scopeChanged=(next.visitorAccounts!==s.view.visitorAccounts||next.classes!==s.view.classes||next.users!==s.view.users||next.courses!==s.view.courses||
  next.communityWorks!==s.view.communityWorks||next.adminRoles!==s.view.adminRoles||next.personal!==s.view.personal)&&!sameAccess(s.scope,accessFor(next,s.scope.actor));
 const roomsChanged=s.scope.directory?.partial&&next.discussionRooms!==s.view.discussionRooms&&
  (next.discussionRooms?.length!==s.view.discussionRooms?.length||next.discussionRooms?.some((r,i)=>{
   const old=s.view.discussionRooms?.[i];
   return r.ownerId!==old?.ownerId||r.studentIds!==old.studentIds;
  }));
 const rebuild=roomsChanged||delta.some(d=>/^(guest:|prod:|roster-member:|act-|commerce-)/.test(d.key)||
  d.key.startsWith('tokens:')&&adminEdit||d.key.startsWith('bank:')&&(adminEdit||d.history?.rows.some(row=>(row as {redeemCode?:string}).redeemCode)||d.history?.clear)||
  d.key==='doc-policy:[]'||s.scope.links.has(d.key)||
  s.scope.directory?.partial&&d.key.startsWith('dir-'));
 s.view=next;
 if(scopeChanged||rebuild)s.needsRead=true;
 if(!patch){
  if(scopeChanged||rebuild)void refresh(s);
  return;
 }
 s.queued.push(patch);
 applyPatch(s.cells,patch);
 if(automation)for(const k of automation.extra.keys())s.cells.delete(k);
 s.tail=s.tail.then(async()=>{
  // An earlier turn may already have confirmed the whole replayed batch.
  if(s.failure||session!==s||s.queued[0]!==patch)return;
  // A restore owns the exclusive migration lock from checking the old
  // sequence through publishing the new generation.
  const commit=async()=>{
   if(s.journal&&localStorage.getItem(STORE_KEY)!==s.raw){
    // A recovering tab replays the pending prefix in one transaction.
    // Confirm both its final receipt and the exact cleaned project before
    // retiring that prefix. Later non-journaled edits still need to run.
    const {head}=await readChanges(s.space,[]);
    const last=s.queued.findIndex(item=>item.id===s.journal);
    if(last<0||head.last!==s.journal)throw new StoreConflict();
    s.raw=retireJournal(s.raw);
    s.journal=undefined;
    s.queued.splice(0,last+1);
    s.needsRead=true;
    return {head,merged:[],summaries:[]};
   }
   const result=await transact(s.space,[patch],()=>check(s.raw),next);
   // Keep the lock through publication. A recovery reader may otherwise
   // acquire it between the durable commit and journal retirement.
   s.queued.shift();
   if(s.journal===patch.id){
    s.raw=retireJournal(s.raw);
    s.journal=undefined;
   }
   return result;
  };
  const {head,merged,summaries}=await (ownsLock?commit():lock(commit,'shared'));
  const missed=head.sequence!==s.sequence+1;
  s.sequence=head.sequence;
  // A subsequent optimistic edit may already own the same key. Do not
  // discard that edit or retain the committed body in either memory cache.
  let compact=false;
  for(const row of summaries){
   if(s.cells.get(row.key)?.tag!==row.tag)continue;
   s.cells.set(row.key,row);compact=true;
  }
  for(const item of patch.items){
   if(item.key.startsWith('chat-body:')&&s.cells.get(item.key)?.tag===patch.id)s.cells.delete(item.key);
  }
  if(compact||patch.items.some(i=>i.history||i.key.startsWith('chat-')||i.key.startsWith('commerce-')||i.key.startsWith('doc-')))s.compact=true;
  if(s.compact&&session===s&&!s.queued.length){
   s.compact=false;
   // Rebuilds replace the view once from a single revision. Publishing
   // the compacted cells first would expose yesterday's counts alongside
   // today's activity and invalidate queries twice for the same write.
   if(!s.needsRead&&!missed&&!merged.length){
    s.view=accountView(accountRoot(s.view),s.cells,s.scope,s.space,s.sequence);
    onRefresh?.(s.view);
   }
  }
  else if(!s.queued.length&&source(s.view))source(s.view)!.sequence=s.sequence;
  if(patch.items.some(i=>/^doc-(material|archive|entry|official):/.test(i.key)))collect(s.space);
  notify({space:s.space,sequence:s.sequence,keys:patch.items.map(i=>i.key)});
  if(merged.length||missed||s.needsRead){s.needsRead=true;void refresh(s)}
 }).catch(error=>{
  // An editor can publish a synchronous journal before learning that an
  // unobserved transaction won the wallet revision. Undo only this root
  // write, never a newer root, and keep the user's draft for recovery.
  // Later editor saves may already have included this failing patch
  // in a longer journal. Its entire dependent suffix must be withdrawn.
  if(error instanceof StoreConflict&&session===s&&s.journal&&s.queued.includes(patch)&&before!==s.raw){
   try{
    const failed=JSON.parse(s.raw).__learning as Pointer;
    publish(s.raw,before);s.raw=before;
    const keep=(JSON.parse(before).__learning as Pointer).pending??[];
    clearJournal({...failed,pending:failed.pending?.filter(p=>!keep.some(k=>k.id===p.id))});
    s.journal=undefined}catch{/* another tab owns it */}
  }
  fail(s,error);
 });
}

// A paged editor owns only its target rows. Never publish the temporary
// reducer input as a project, or diff it against an unrelated mounted page.
type DirectoryRootEdit=Partial<Pick<Store,'adminCredentials'|'accountCredentials'|'classImports'>>;
export function commitDirectory(store:Store,patch:Patch,edit?:DirectoryRootEdit){
 return commitScoped(store,patch,edit);
}
export async function commitActivity(store:Store,patch:Patch){
 const ctx=historyContext(store);
 if(!ctx?.actor||patch.batchDraft||!patch.items.length)throw new StoreConflict();
 ctx.check();
 await commitScoped(store,patch,undefined,true);
}
async function commitScoped(store:Store,patch:Patch,edit?:DirectoryRootEdit,activity=false){
 const s=session,ref=source(store);
 if(!s||!ref||ref.space!==s.space||!ref.actor||ref.actor!==s.scope.actor)throw new StoreConflict();
 const actor=activeUser(store,ref.actor),key=dirKey('users',ref.actor),anchor=s.cells.get(key);
 if(!actor||!activity&&actor.role!=='管理端'||!anchor||actor!==activeUser(s.view,ref.actor)||
  store.adminRoles!==s.view.adminRoles||patch.batchDraft&&(!isFull(actor)||patch.batchDraft.actor!==actor.id))throw new StoreConflict();
 const command={...patch,anchors:[...patch.anchors??[],[key,anchor.tag] as [string,string]]};
 await writeScoped(s,command,()=>{if(s.scope.actor!==actor.id)throw new StoreConflict()},edit);
}

// Visitor registration and profile changes are available without a campus
// account. They must never provide a general purpose unauthenticated patch.
export async function commitGuest(store:Store,patch:Patch){
 const s=session,ctx=historyContext(store),prior=visitorSession();
 if(!s||!ctx||s.view!==store||patch.batchDraft||patch.rosterDraft||patch.classCourses)throw new StoreConflict();
 ctx.check();
 const profile=patch.items.find(i=>i.key.startsWith('guest:'));
 if(!profile||profile.history||!profile.value)throw new StoreConflict();
 const {row,rank}=guestEntry({key:profile.key,tag:patch.id,value:profile.value});
 if(profile.expected===null){
  const wallet=patch.items.find(i=>i.key==='commerce-visitor:'+JSON.stringify([row.id]));
  const v=wallet?.value as {points:number;count:number;units:number;fingerprint:string;opening?:string}|undefined;
  if(patch.items.length!==2||wallet?.expected!==null||!row.credential||row.status!=='启用'||
   v?.points!==0||v.units!==0||v.count!==0||v.fingerprint!==''||v.opening!==undefined||
   wallet.history&&(wallet.history.kind!=='visitor'||wallet.history.owner!==row.id||wallet.history.clear||wallet.history.rows.length))throw new StoreConflict();
 }else{
  const old=s.cells.get(profile.key);
  if(patch.items.length!==1||!old||profile.expected!==old.tag||row.id!==ctx.visitor||row.id!==prior)throw new StoreConflict();
  const before=guestEntry(old);
  if(before.rank!==rank||before.row.status!==row.status||before.row.createdAt!==row.createdAt)throw new StoreConflict();
 }
 await writeScoped(s,patch,()=>{
  if(visitorSession()!==prior||s.view!==store)throw new StoreConflict();
 });
}
async function writeScoped(s:Session,command:Patch,authorize:()=>void,edit?:DirectoryRootEdit){
 const initial=s.raw;
 await waitForWrites(s);
 const guard=()=>{
  if(session!==s||s.failure||s.queued.length||s.scope.actor!==currentActor())throw new StoreConflict();
  authorize();
  check(s.raw);
 };
 // Queue through the same tail as ordinary writes. Rejected commands are
 // reported to the editor without poisoning unrelated subsequent writes.
 const task=lock(async()=>{
  guard();
  if(s.raw!==initial)throw new StoreConflict();
  const next=edit?{...s.view,...edit}:s.view;
  // A synchronous form using the old view must not replace a staged
  // credential or import decision while the entity transaction is open.
  if(edit)s.editingRoot=s.raw=stage(initial,next,s.space,[command]);
  const staged=s.raw;
  let result:Awaited<ReturnType<typeof transact>>;
  try{
   result=await transact(s.space,[command],()=>{
    if(s.raw!==staged)throw new StoreConflict();
    guard();
   },next);
  }catch(error){
   if(edit&&s.raw===staged){
    publish(staged,initial);s.raw=initial;
    clearJournal(JSON.parse(staged).__learning);
   }
   throw error;
  }finally{
   if(edit)s.editingRoot=undefined;
  }
  if(edit){
   s.raw=retireJournal(staged);
   s.view=next;
  }
  s.needsRead=true;
  notify({space:s.space,sequence:result.head.sequence,keys:command.items.map(i=>i.key)});
 },edit?'exclusive':'shared');
 s.tail=task.then(()=>{},()=>{});
 await task;
 await refresh(s);
}

export function saveProject(store:Store,mode:'screen'|'direct'='direct'){
 if(!session||session.editingRoot&&session.view!==store)throw new StoreConflict();
 // The UI keeps its unsaved draft on a synchronous quota error. Freeze
 // its revision too, so a peer update cannot silently authorize a retry.
 try{save(session,store,mode)}catch(error){fail(session,error);throw error}
}
export function persistEditorStore(store:Store,previous:Store){
 if(previous.school||store.school)throw Error('学校数据不能写入本机演示项目。');
 if(session){
  if(!isCurrentStore(previous))throw new StoreConflict();
  save(session,store,'journal');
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
  if(!s.needsRead&&notice&&notice.sequence===s.sequence+1&&!notice.keys.some(k=>/^(dir-|act-|guest:|prod:|roster-member:|commerce-|tokens:|bank:|wallet:)/.test(k)||s.scope.courses&&s.scope.directory?.partial&&k.startsWith('catalog:')||s.scope.links.has(k)||k==='doc-policy:[]')){
   const keys=notice.keys.filter(k=>permitted(s.scope,k));
   const {head,entries}=await readChanges(s.space,keys);
   if(s!==session||s.tail!==tail||s.view!==previous||head.sequence!==notice.sequence)return refresh(s);
   if(s.sequence>=head.sequence)return;
   keys.forEach((key,i)=>{const cell=entries[i];if(cell)s.cells.set(key,cell);else s.cells.delete(key)});
   s.sequence=head.sequence;
  }else{
   const root=sharedRoot(previous) as Store;
   const {head,cells,scope}=await readRecords(s.space,undefined,{root,actor:s.scope.actor,mode:s.scope.directory?.mode,products:s.scope.directory?.products});
   const assets=await hydrateProfiles(cells);
   if(s!==session||s.tail!==tail||s.view!==previous)return refresh(s);
   if(head.sequence<s.sequence||!s.needsRead&&head.sequence===s.sequence)return;
   s.assets=assets;mountSkillAssets(assets);
   s.scope=scope!;s.cells=cells;s.sequence=head.sequence;s.needsRead=false;
  }
  check(s.raw);
  s.view=accountView(sharedRoot(previous),s.cells,s.scope,s.space,s.sequence);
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
   // A peer may have cleaned our journal while our write was waiting.
   // Once the receipt is acknowledged, this event describes our current
   // view. Reloading it would invalidate the writer's in-flight flush.
   const obsolete=()=>session!==before||before.raw===raw||localStorage.getItem(STORE_KEY)!==raw;
   await before.tail;
   if(obsolete())return;
   if(before.failure)throw new StoreConflict();
   await hydrate(raw);
   await lock(async()=>{
    if(obsolete())return;
    const fresh=await load(raw,undefined,before.scope.actor,before.scope.directory?.mode,before.scope.directory?.products);
    if(session!==before||before.failure)return;
    session=fresh;mountSkillAssets(fresh.assets);receive(fresh.view);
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

// A failed transaction may still own both a debit and an uncommitted
// receipt. Overlay its entire journal when the user backs up or retries.
export async function portableProject(store:Store){
 const s=session;
 if(!s||!source(store))return expandProject(store);
 const mounted=s.view===store;
 await s.tail;
 if(session!==s)throw new StoreConflict();
 if(!mounted&&s.view!==store&&(!s.failure||source(store)!==source(s.view)))throw new StoreConflict();
 const view=mounted?s.view:store;
 const edits=view===s.view?[]:accountChanges(s.view,view,s.cells);
 const pending=edits.length?[...s.queued,patchFor(edits,s.cells)]:s.queued.slice();
 return expandProject(view,pending,s.sequence);
}

// Portable backups contain complete records, never pointers to this origin.
// Preserve the exact damaged input when even the original cannot be decoded.
export async function storedBackup(){
 const raw=localStorage.getItem(STORE_KEY);
 if(raw===null)return;
 let joined:Store;
 let records:Awaited<ReturnType<typeof readRecords>>|undefined,from:Pointer|undefined;
 let pending:Patch[]=[];
 try{
  const data=JSON.parse(raw);
  if(!Object.hasOwn(data,'__learning'))return raw;
  from=pointer(data);
  delete data.__learning;
  records=await readRecords(from.space);
  const {head,cells}=records;
  if(from.version<7)cells.delete(shapeKey);
  if(from.pending){
   pending=from.pending.slice(from.pending.findIndex(p=>p.id===head.last)+1);
   previewJournal(cells,head,from.pending);
  }
  joined=from.version>=3?accountView(data,cells,null,from.space,head.sequence,from.version===3):assemble(data,values(cells));
  migrateStoredData(joined,localStorage);
 }catch{check(raw);return raw}
 if(from.version>=3)joined=await expandHistory(joined,records.cells,from.space,records.head.sequence,pending,from.version===3);
 const full=await expandBodies(joined);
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
  const portable=source(store)?await portableProject(store):store;
  return install(before.raw,migrateStoredData(portable,localStorage));
 });
 mountSkillAssets(session.assets);
 return session.view;
}

export async function prepareLocalAutomation(current:Store){
 const s=session;
 if(!s||!isCurrentStore(current))return;
 await waitForWrites(s);
 const sequence=s.sequence;
 const plan=await automationTurn(current,s.space,sequence);
 if(!plan||!isCurrentStore(current)||sequence!==s.sequence)return;
 return {next:plan.next,more:!!('more' in plan&&plan.more),commit(){
  if(!isCurrentStore(current)||sequence!==s.sequence||s.queued.length)throw new StoreConflict();
  save(s,plan.next,'journal',false,plan);
 }};
}

export async function persistPrivateTurn(next:Store,previous:Store){
 if(!isCurrentStore(previous))throw new StoreConflict();
 historyContext(previous)?.check();
 if(navigator.locks&&coldChanged(previous,next)){
  // A mixed turn (e.g. a role edit plus its audit) can change two
  // databases. Compare the root, publish the intent, commit the rows
  // and retire that intent under a single cross-tab lock. Await only
  // this turn's tail inside it: later saves may require a shared lock.
  const s=session!;
  await waitForWrites(s);
  await lock(async()=>{
   if(s.queued.length||!isCurrentStore(previous))throw new StoreConflict();
   historyContext(previous)?.check();
   try{save(s,next,'direct',true)}catch(error){fail(s,error);throw error}
   await s.tail;
   if(s.failure)throw s.failure;
  });
 }else saveProject(next);
 await flushLearningWrites();
 return currentProject();
}
// A mounted editor must wait for the durable, compact view before closing
// its draft. Standalone legacy editors have no IndexedDB session to flush.
export async function persistResourceEdit(next:Store,previous:Store){
 if(source(previous))return persistPrivateTurn(next,previous);
 persistEditorStore(next,previous);
 return next;
}
export function selectProjectVisitor(){
 if(!session)throw new StoreConflict();
 return selectProjectAccount(session.scope.actor);
}
export async function archiveSnapshot(store:Store){
 const s=session;
 if(!s||store!==s.view)throw new StoreConflict();
 const generation=s.space;
 await waitForWrites(s);
 if(s.space!==generation||s.queued.length||s.journal||s.needsRead)throw new StoreConflict();
 const {raw,space,sequence}=s;
 const {head}=await readChanges(space,[]);
 if(head.sequence!==sequence||session!==s||raw!==s.raw||s.queued.length||sequence!==s.sequence)throw new StoreConflict();
 check(raw);
 return {raw,space,sequence};
}
export async function commitArchive(before:Awaited<ReturnType<typeof replacementBaseline>>,raw:string,space:string){
 await session?.tail;
 return lock(async()=>{
  check(before.raw);
  const data=JSON.parse(raw),p=pointer(data),previous=session;
  if((p.version!==6&&p.version!==7&&p.version!==8)||p.space!==space||p.pending||space===before.space)throw new StoreConflict();
  delete data.__learning;
  await ensureActivities(space,p.version===6?data:undefined,()=>check(before.raw),undefined,p.version<8?data:undefined);
  const next=await mount(p.version<8?encode(data,space):raw,space,p.version<8?guestRoot(activityRoot(data)):data,currentActor());
  if(before.space&&before.sequence!==undefined){
   const {head}=await readChanges(before.space,[]);
   if(head.sequence!==before.sequence)throw new StoreConflict();
  }
  if(session!==previous||previous?.queued.length&&!previous.failure)throw new StoreConflict();
  session=activate(before.raw,next);
  mountSkillAssets(next.assets);
  return next.view;
 });
}
