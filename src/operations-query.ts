import {promisifyRequest as read} from 'idb-keyval';
import {activeUser,isFull,SESSION_KEY,type Store} from './identity.ts';
import {accountRoleEnabled,canManageAdminPage} from './admin-roles.ts';
import {historyContext} from './local-persistence.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import {entryKey,useTable,StoreConflict,type Entry} from './history-storage.ts';
import {add,clockRange,dayIndex,dayMS,empty,ops,timeline,type Bucket,type Period,type UsageReference} from './operations-projection.ts';
import type {Cell} from './learning-database.ts';
import type {ServiceUsage} from './service-policy.ts';

type Key=IDBValidKey[];
export const allTime={start:-Infinity,end:Infinity};
type Access='author'|'admin'|'operations';
export async function readOperations<T>(store:Store,principal:string,role:Access,signal:AbortSignal|undefined,
 readRows:(table:IDBObjectStore,space:string,check:()=>void)=>Promise<T>){
 const ctx=historyContext(store),actor=activeUser(store,principal);
 if(!ctx||ctx.actor!==principal||!actor||!accountRoleEnabled(store,actor)||
  (role==='author'?actor.role==='管理端':role==='admin'?!canManageAdminPage(store,actor,'服务结算'):!isFull(actor)))throw new StoreConflict();
 const check=()=>{
  signal?.throwIfAborted();ctx.check();
  if(sessionStorage.getItem(SESSION_KEY)!==principal)throw new StoreConflict();
 };
 check();
 return useTable('readonly',async table=>{
  const head=await read<{sequence:number}|undefined>(table.get([ctx.space]));
  if(!head||head.sequence!==ctx.sequence)throw new StoreConflict();
  const result=await readRows(table,ctx.space,check);
  check();return result;
 });
}

export async function seek(table:IDBObjectStore,range:IDBKeyRange,offset:number){
 if(!Number.isSafeInteger(offset)||offset<0)throw new StoreConflict();
 if(!offset)return range;
 const request=table.openKeyCursor(range);
 const first=await read<IDBCursor|null>(request);
 if(!first)return;
 first.advance(offset);
 const found=await read<IDBCursor|null>(request);
 if(found)return IDBKeyRange.bound(found.key,range.upper,false,range.upperOpen);
}
export async function batches<T>(table:IDBObjectStore,range:IDBKeyRange,check:()=>void,
 fn:(rows:T[],keys:IDBValidKey[][])=>Promise<void|false>|void|false,offset=0,limit=32){
 let next=await seek(table,range,offset);
 while(next){
  check();
  const [rows,keys]=await Promise.all([read<T[]>(table.getAll(next,limit)),read(table.getAllKeys(next,limit)) as Promise<Key[]>]);
  if(!rows.length||await fn(rows,keys)===false||rows.length<limit)return;
  next=IDBKeyRange.bound(keys.at(-1)!,range.upper,true,range.upperOpen);
 }
}
export async function summary(table:IDBObjectStore,prefix:Key,range:Period,check:()=>void){
 const result=empty();
 if(range.end<=range.start)return result;
 if(range.start===-Infinity&&range.end===Infinity)return await read<Bucket|undefined>(table.get([...prefix,'sum']))??result;
 const days=IDBKeyRange.bound([...prefix,'day',dayIndex(range.start)],[...prefix,'day',dayIndex(range.end)]);
 await batches<Bucket>(table,days,check,async(rows,keys)=>{
  for(const [i,row] of rows.entries()){
   if(row.last<range.start||row.first>=range.end)continue;
   if(row.first>=range.start&&row.last<range.end){add(result,row);continue}
   // A rolling window can clip a UTC day. Only read serialized counters
   // for that edge. No calls, attachment bodies or account lists are loaded.
   const day=Number(keys[i].at(-1))*dayMS;
   const boundary=clockRange(prefix,{start:Math.max(day,range.start),end:Math.min(day+dayMS,range.end)});
   await batches<{summary:Bucket}>(table,boundary,check,part=>{for(const row of part)add(result,row.summary)});
  }
 });
 return result;
}

type Lane='service'|'seller'|'issue'|'media'|'token'|'model';
function prefixFor(space:string,lane:Lane,principal:string){
 return timeline(space,lane,lane==='seller'?principal:'');
}
export async function settlementTotals(store:Store,principal:string,admin:boolean,range:Period,signal:AbortSignal){
 return readOperations(store,principal,admin?'admin':'author',signal,async(table,space,check)=>{
  const b=await summary(table,prefixFor(space,admin?'service':'seller',principal),range,check);
  const counts=await Promise.all((['token','media','model','issue'] as const).map(lane=>
   admin?read(table.count(clockRange(timeline(space,lane),range))):0));
  return {calls:b.count,paid:b.paid,points:b.units/10000,share:b.share/10000,retained:b.retained/10000,
   issue:b.issues>0,token:counts[0],media:counts[1],model:counts[2],issues:counts[3]};
 });
}

export async function namesFor(table:IDBObjectStore,space:string,ids:Set<string>){
 const names=new Map<string,string>();
 await Promise.all([...ids].map(async id=>{
  if(!id||id==='platform'||id.startsWith('visitor:'))return;
  const cell=await read<Cell|undefined>(table.get([space,dirKey('users',id)]));
  if(cell)names.set(id,String(directoryEntry(cell).row.name));
 }));
 return names;
}
type Input=[store:Store,principal:string,lane:Lane,range:Period,signal:AbortSignal|undefined,offset:number];
type MediaPreview=Omit<import('./media-billing.ts').MediaUsage,'attachment'>;
type Row=Entry|{kind:'media';owner:string;data:MediaPreview};
type Visitor=(entry:Entry)=>void|false;
type Preview=(entry:Row,names?:Map<string,string>)=>void|false;

export function scanOperations(...args:[...Input,Visitor]){
 return scanRows(...args);
}
export function scanSettlements(...[store,id,lane,range,signal,offset,preview]:[...Input,Preview]){
 return scanRows(store,id,lane,range,signal,offset,undefined,preview);
}
async function scanRows(store:Store,principal:string,lane:Lane,range:Period,signal:AbortSignal|undefined,offset:number,
 visit?:Visitor,preview?:Preview){
 const seller=lane==='seller';
 if(range.end<=range.start)return;
 return readOperations(store,principal,seller?'author':'admin',signal,async(table,space,check)=>{
  const bounds=clockRange(prefixFor(space,lane,principal),range);
  await batches<UsageReference>(table,bounds,check,async refs=>{
   const entries=await Promise.all(refs.map(async ref=>{
    if(ref.key[0]!==space||ref.key[1]!==1)throw new StoreConflict();
    if(preview&&ref.key[2]==='media'){
     if(lane!=='media'&&lane!=='model')throw new StoreConflict();
     const data=await read<MediaPreview|undefined>(table.get([space,ops,'media-preview',...ref.key.slice(3)]));
     if(!data||data.userId!==ref.key[3])throw new StoreConflict();
     return {kind:'media' as const,owner:data.userId,data};
    }
    const e=await read<Entry|undefined>(table.get(ref.key));
    if(!e||JSON.stringify(entryKey(space,e))!==JSON.stringify(ref.key)||
     (seller||lane==='issue'?e.kind!=='service':lane==='model'?e.kind!=='token'&&e.kind!=='media':e.kind!==lane)||
     seller&&((e.data as ServiceUsage).ownerId!==principal||e.owner===principal))throw new StoreConflict();
    return e;
   }));
   const ids=preview?new Set(entries.flatMap(e=>e.kind==='service'?[e.owner,(e.data as ServiceUsage).ownerId]:[e.owner])):undefined;
   const names=ids?await namesFor(table,space,ids):undefined;
   check();
   for(const e of entries){
    if(preview){if(preview(e,names)===false)return false}
    else if(visit&&'sequence' in e&&visit(e)===false)return false;
   }
  },offset,15);
 });
}
