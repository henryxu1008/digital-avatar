import {promisifyRequest as read} from 'idb-keyval';
import {directoryEntry,dirKey} from './directory-index.ts';
import {entryKey,StoreConflict,type Entry} from './history-storage.ts';
import type {Access} from './account-records.ts';
import type {Cell} from './learning-database.ts';
import type {Store,Lead,PageVisit,Personal,User} from './identity.ts';
import {distributionCounts} from './credit-distribution-jobs.ts';
import type {ServiceUsage} from './service-policy.ts';
import type {TrainingProduct} from './training-commerce.ts';

export const ops=17;
type Key=IDBValidKey[];
type Change={cell:Cell;old?:Cell};
export type Period={start:number;end:number};
export type Bucket={count:number;units:number;share:number;retained:number;paid:number;issues:number;shared:number;first:number;last:number};
export type JobSummary={id:string;updatedAt:string;counts:{success:number;failed:number;pending:number;total:number}};
export type UsageReference={key:Key;buyer?:string;summary?:Bucket};
export type CommerceMeta={media:number;token:number;all:Bucket;sellers:Map<string,Bucket>;sales:Set<string>;consulted:Set<string>;courses:Set<number>};
export const metaKey='operations-meta:[]';
export const span=(prefix:Key)=>IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
export const timeline=(space:string,lane:string,owner='',product='')=>[space,ops,'time',lane,owner,product];
export const dayMS=86400000;
export const dayIndex=(time:number)=>Math.floor(time/dayMS);
export const clockRange=(prefix:Key,{start,end}:Period)=>IDBKeyRange.bound(
 end===Infinity?[...prefix,-Number.MAX_VALUE]:[...prefix,-end,[]],start===-Infinity?[...prefix,Number.MAX_VALUE,[]]:[...prefix,-start,[]],false,true);
export const published=(p:TrainingProduct)=>!!p.policy&&p.policy.courseId===undefined&&
 (p.status==='已发布'||p.status==='已下架'||p.versions?.some(v=>v.status==='已发布'));
export const empty=():Bucket=>({count:0,units:0,share:0,retained:0,paid:0,issues:0,shared:0,first:Infinity,last:-Infinity});
export function add(total:Bucket,value:Bucket,sign=1){
 for(const field of ['count','units','share','retained','paid','issues','shared'] as const)total[field]+=sign*value[field];
 // On removal the bounds may become conservative. A cut through either
 // bound always resolves the exact edge from its compact chronological rows.
 total.first=Math.min(total.first,value.first);
 total.last=Math.max(total.last,value.last);
 return total;
}
function event(stamp:number):Bucket{return {...empty(),count:1,first:stamp,last:stamp}}
function serviceValue(row:ServiceUsage,time:number){
 const b=event(time);
 b.units=Math.round((row.points||0)*10000);
 b.share=Math.round((row.authorShare??0)*10000);
 b.retained=Math.round((row.platformRetained??0)*10000);
 b.paid=Number((row.authorShare??0)>0);
 b.issues=Number(row.authorShare===undefined||row.platformRetained===undefined||
  Math.abs(Math.round((row.authorShare+row.platformRetained)*10000)/10000-row.points)>0.0001);
 return b;
}
export function weekAnchor(time:number){
 const date=new Date(time);
 date.setHours(0,0,0,0);
 date.setDate(date.getDate()-(date.getDay()+6)%7);
 return String(date.getTime());
}

// Combine all deltas for a key before reading its previous value. Concurrent
// writers serialize in the same IDB transaction as the source and receipt.
class Changes{
 sums=new Map<string,{key:Key;value:Bucket}>();
 adjust(key:Key,b:Bucket,n:number){
  const id=JSON.stringify(key);
  let item=this.sums.get(id);
  if(!item){item={key,value:empty()};this.sums.set(id,item)}
  add(item.value,b,n);
 }
 bucket(prefix:Key,b:Bucket,n:number){
  this.adjust([...prefix,'sum'],b,n);
  this.adjust([...prefix,'day',dayIndex(b.first)],b,n);
 }
 async apply(table:IDBObjectStore){
  const rows=[...this.sums.values()];
  for(let i=0;i<rows.length;i+=64)await Promise.all(rows.slice(i,i+64).map(async({key,value})=>{
   const total=add(await read<Bucket|undefined>(table.get(key))??empty(),value);
   if(total.count<0)throw new StoreConflict();
   if(total.count)table.put(total,key);else table.delete(key);
  }));
 }
}
function write(table:IDBObjectStore,key:Key,data:unknown,n:number){
 if(n>0)table.put(data,key);else table.delete(key);
}
export function saleId(owner:string,product:string){return JSON.stringify([owner,product])}
export function sourceOf(l:Lead){return l.productId?'service:'+l.productId:'avatar:'+l.avatarId}
export function requestKey(space:string,l:Pick<Lead,'ownerId'|'productId'|'avatarId'|'requestId'>){
 return [space,ops,'receipt',l.ownerId,l.productId?'service:'+l.productId:'avatar:'+l.avatarId,l.requestId];
}
export function leadRange(space:string,owner:string,source='',status=''){return [space,ops,'leads',owner,source,status]}
export function audience(space:string,owner:string,product:string,anchor=''){return [space,ops,'audience',owner,product,anchor]}

function projectHistory(table:IDBObjectStore,space:string,e:Entry,n:1|-1,changes:Changes,ids:Set<string>){
 if(e.kind!=='token'&&e.kind!=='media'&&e.kind!=='service')return;
 const order=[-e.time,-e.sequence,e.position,e.kind,e.owner],key=entryKey(space,e);
 const time=Date.parse((e.data as {time:string}).time);
 if(e.kind!=='service'){
  changes.adjust([space,ops,'calls',e.kind],event(e.time),n);
  if(e.kind==='media'){
   const {attachment,...brief}=e.data as import('./media-billing.ts').MediaUsage;
   write(table,[space,ops,'media-preview',...key.slice(3)],brief,n);
  }
  // One merged cursor covers all accounts, including deleted users.
  for(const lane of [e.kind,'model'])write(table,[...timeline(space,lane),...order],{key},n);
  return;
 }
 const r=e.data as ServiceUsage,owner=r.ownerId||'',product=r.productId||'';
 const b=serviceValue(r,e.time);
 // Historical course calls can have a buyer but no selling account.
 // They still contribute to service totals and the buyer's timeline.
 if(owner){
  changes.adjust([space,ops,'gross',owner],b,n);
  if(product)changes.adjust([space,ops,'sold',owner,product],b,n);
 }
 if(!Number.isFinite(time))return;
 const ref:UsageReference={key,summary:b,buyer:e.owner};
 for(const prefix of [timeline(space,'service'),...(owner&&e.owner!==owner?[timeline(space,'seller',owner)]:[])]){
  write(table,[...prefix,...order],ref,n);
  changes.bucket(prefix,b,n);
 }
 if(b.issues)write(table,[...timeline(space,'issue'),...order],ref,n);
 if(!owner||!product||r.courseId!==undefined||owner===e.owner)return;
 marketEvent(table,space,owner,product,'market',order,ref as MarketRow,n,changes);
 if(ids.has(saleId(owner,product)))marketEvent(table,space,owner,'','market',order,ref as MarketRow,n,changes);
}

type MarketRow={summary:Bucket;buyer?:string;id?:string;product?:string;time?:number;source?:string;status?:string};
function marketEvent(table:IDBObjectStore,space:string,owner:string,product:string,lane:string,order:Key,
 row:MarketRow,n:1|-1,changes:Changes,enabled=false){
 const prefix=timeline(space,lane,owner,product),b=row.summary;
 write(table,[...prefix,...order],row,n);
 changes.bucket(prefix,b,n);
 const week=weekAnchor(b.first);
 if(lane==='market'){
  const buyer=row.buyer!;
  for(const anchor of ['',week])changes.adjust([...audience(space,owner,product,anchor),buyer],b,n);
  write(table,[space,ops,'user-time',owner,product,buyer,...order],true,n);
 }else if(!product){
  changes.adjust(portalKey(space,owner,week,lane),b,n);
  if(enabled)changes.adjust(portalKey(space,'',week,lane),b,n);
 }
}

// Per-product rows also cover old, unpublished imports. Crossing the public
// catalogue boundary updates just that product's contribution to the seller.
// Unpublishing a previously sold service keeps it in historical reports.
async function reconcileProduct(table:IDBObjectStore,space:string,owner:string,product:string,n:1|-1){
 const enabled=!!await read(table.getKey([space,ops,'author',owner]));
 for(const lane of ['market','lead','visit']){
  const prefix=timeline(space,lane,owner,product),bounds=clockRange(prefix,{start:-Infinity,end:Infinity});
  let range=bounds;
  for(;;){
   const [rows,keys]=await Promise.all([read<MarketRow[]>(table.getAll(range,64)),read(table.getAllKeys(range,64)) as Promise<Key[]>]);
   if(!rows.length)break;
   const deltas=new Changes();
   for(const [i,row] of rows.entries())marketEvent(table,space,owner,'',lane,keys[i].slice(prefix.length),row,n,deltas,enabled);
   await deltas.apply(table);
   if(rows.length<64)break;
   range=IDBKeyRange.bound(keys.at(-1)!,bounds.upper,true,true);
  }
 }
}

export async function projectOperationsHistory(table:IDBObjectStore,space:string,entries:Entry[],_initial:boolean,_store?:Store){
 const changes=new Changes();
 const {ids}=await eligible(table,space,entries.filter(e=>e.kind==='service').map(e=>e.data as ServiceUsage));
 for(const row of entries)projectHistory(table,space,row,1,changes,ids);
 await changes.apply(table);
}
export async function dropOperationsEntry(table:IDBObjectStore,space:string,e:Entry){
 const changes=new Changes();
 const {ids}=await eligible(table,space,e.kind==='service'?[e.data as ServiceUsage]:[]);
 projectHistory(table,space,e,-1,changes,ids);
 await changes.apply(table);
}

async function eligible(table:IDBObjectStore,space:string,refs:{ownerId?:string;productId?:string}[]){
 const products=new Map<string,Key>(),owners=new Set<string>();
 for(const {ownerId,productId} of refs)if(ownerId&&productId){
  products.set(saleId(ownerId,productId),[space,ops,'published',ownerId,productId]);
  owners.add(ownerId);
 }
 const ids=new Set<string>(),active=new Set<string>();
 await Promise.all([...Array.from(products,async([id,key])=>{if(await read(table.getKey(key)))ids.add(id)}),
  ...Array.from(owners,async owner=>{if(await read(table.getKey([space,ops,'author',owner])))active.add(owner)})]);
 return {ids,active};
}

export function portalKey(space:string,owner:string,week:string,lane:string){return [space,ops,'portal',owner,week,lane]}

async function publishIndexes(table:IDBObjectStore,space:string,items:Change[],initial:boolean,changes:Changes){
 const owners=new Set<string>(),transitions:{owner:string;id:string;n:1|-1}[]=[];
 for(const {cell,old} of items){
  if(!initial&&cell.key.startsWith('dir-users:'))owners.add(String(directoryEntry(cell.value===undefined?old!:cell).id));
  if(!cell.key.startsWith('dir-personal:'))continue;
  const owner=String(directoryEntry(cell.value===undefined?old!:cell).id);
  const products=(c?:Cell)=>c?.value?(directoryEntry(c).row as Personal).trainingProducts??[]:[];
  const prior=products(old),next=products(cell);
  const before=new Set(prior.filter(published).map(p=>p.id)),now=new Set(next.filter(published).map(p=>p.id));
  if(!initial){
   // The form may have opened before another tab recorded a sale or inquiry.
   const remaining=new Set(next.map(p=>p.id));
   for(const {id} of prior)if(!remaining.has(id)){
    for(const field of ['sold','consulted'])if(await read(table.getKey([space,ops,field,owner,id])))throw new StoreConflict();
   }
  }
  if(!before.size&&!now.size)continue;
  owners.add(owner);
  for(const id of before)if(!now.has(id)){
   table.delete([space,ops,'published',owner,id]);
   transitions.push({owner,id,n:-1});
  }
  for(const id of now)if(!before.has(id)){
   table.put(true,[space,ops,'published',owner,id]);
   if(!initial)transitions.push({owner,id,n:1});
  }
 }
 // An account's enabled state changes which sellers the dashboard includes.
 // Reconcile only this author's compact weeks, never all visits or inquiries.
 await Promise.all(Array.from(owners,async owner=>{
  const key=[space,ops,'author',owner];
  const count=await read(table.count(span([space,ops,'published',owner])));
  const old=!initial&&await read(table.getKey(key));
  if(!old&&!count)return;
  const userCell=await read<Cell|undefined>(table.get([space,dirKey('users',owner)]));
  const user=userCell&&directoryEntry(userCell).row as User|undefined;
  const enabled=!!count&&user&&user.status==='启用'&&user.role!=='管理端';
  if(enabled)table.put(count,key);else table.delete(key);
  if(initial||!!old===!!enabled)return;
  const all=span([space,ops,'portal',owner]);
  let range=all;
  for(;;){
   const [rows,keys]=await Promise.all([read<Bucket[]>(table.getAll(range,64)),read(table.getAllKeys(range,64)) as Promise<Key[]>]);
   for(const [i,k] of keys.entries())changes.adjust(portalKey(space,'',String(k[4]),String(k[5])),rows[i],enabled?1:-1);
   if(rows.length<64)break;
   range=IDBKeyRange.bound(keys.at(-1)!,all.upper,true,true);
  }
 }));
 await changes.apply(table);
 changes.sums.clear();
 for(const {owner,id,n} of transitions)await reconcileProduct(table,space,owner,id,n);
}

function activityProjection(table:IDBObjectStore,space:string,cell:Cell,n:1|-1,changes:Changes,initial:boolean,market:Awaited<ReturnType<typeof eligible>>){
 const visit=cell.key.startsWith('act-pageVisits:');
 if(!visit&&!cell.key.startsWith('act-leads:'))return;
 const {rank,row}=cell.value as {rank:number;row:Lead|PageVisit};
 const owner=row.ownerId,product=row.productId,id=row.id;
 const stamp=Date.parse('time' in row?row.time:row.createdAt);
 const b=event(Number.isFinite(stamp)?stamp:0);
 if(!visit){
  const l=row as Lead,src=sourceOf(l);
  const brief={...l,need:'',followups:[]};
  for(const status of ['',l.status])for(const source of ['',src])
   write(table,[...leadRange(space,owner,source,status),rank,id],brief,n);
  if(l.requestId){
   if(n<0)table.delete(requestKey(space,l));
   else if(initial)table.put(id,requestKey(space,l));
   else table.add(id,requestKey(space,l));
  }
  changes.adjust([space,ops,'source',owner,src],b,n);
  if(n>0)table.put(l.productName||l.avatarName,[space,ops,'source-name',owner,src]);
 }
 if(!product)return;
 changes.adjust([space,ops,'consulted',owner,product],b,n);
 if(!Number.isFinite(stamp))return;
 if(row.source==='分享链接')b.shared=1;
 const lane=visit?'visit':'lead',order=[-stamp,rank,id];
 const ref={id,product,time:stamp,source:row.source,status:'status' in row?row.status:undefined,summary:b};
 marketEvent(table,space,owner,product,lane,order,ref,n,changes);
 if(market.ids.has(saleId(owner,product)))marketEvent(table,space,owner,'',lane,order,ref,n,changes,market.active.has(owner));
}
function distribution(table:IDBObjectStore,space:string,cell:Cell,n:1|-1){
 if(!cell.key.startsWith('act-creditDistributionJobs:'))return;
 const {rank,row}=cell.value as {rank:number;row:NonNullable<Store['creditDistributionJobs']>[number]};
 const time=Date.parse(row.updatedAt)||0;
 const counts=distributionCounts(row),status=counts.pending?'待处理':counts.failed?'失败':'成功';
 for(const lane of ['job','job-'+status])
  write(table,[...timeline(space,lane),-time,rank,row.id],{id:row.id,updatedAt:row.updatedAt,counts},n);
}

export async function projectOperations(table:IDBObjectStore,space:string,items:Change[],initial:boolean,_store?:Store){
 const changes=new Changes();
 await publishIndexes(table,space,items,initial,changes);
 const refs=items.flatMap(({cell,old})=>[cell,old].flatMap(c=>{
  if(!c?.value||!/^act-(leads|pageVisits):/.test(c.key))return [];
  return [(c.value as {row:PageVisit|Lead}).row];
 }));
 const market=await eligible(table,space,refs);
 for(const {cell,old} of items){
  if(old){activityProjection(table,space,old,-1,changes,initial,market);distribution(table,space,old,-1)}
  if(cell.value!==undefined){activityProjection(table,space,cell,1,changes,initial,market);distribution(table,space,cell,1)}
 }
 await changes.apply(table);
}

async function visitKeys(table:IDBObjectStore,range:IDBKeyRange,visit:(k:IDBValidKey[])=>void){
 let bounds=range;
 for(;;){
  const keys=await read(table.getAllKeys(bounds,64)) as IDBValidKey[][];
  for(const k of keys)visit(k);
  if(keys.length<64)return;
  bounds=IDBKeyRange.bound(keys.at(-1)!,range.upper,true,true);
 }
}
export async function loadCommerceCells(table:IDBObjectStore,space:string,scope:Access,cells:Map<string,Cell>){
 // Visitor profiles currently live in the shared account list. Only their
 // balance/checkpoint rows accompany it, never visitor history.
 let start=[space,'commerce-visitor:'],end=[space,'commerce-visitor:\uffff'];
 for(;;){
  const page=await read<Cell[]>(table.getAll(IDBKeyRange.bound(start,end,true,true),64));
  for(const row of page)cells.set(row.key,row);
  if(page.length<64)break;
  start=[space,page.at(-1)!.key];
 }
 const owners=new Set(scope.owners);
 if(scope.visitor)owners.add('visitor:'+scope.visitor);
 const keys=['commerce-presence:[]'];
 for(const owner of owners)for(const kind of ['service','media'])keys.push('commerce-'+kind+':'+JSON.stringify([owner]));
 for(let i=0;i<keys.length;i+=64)await Promise.all(keys.slice(i,i+64).map(async k=>{
  const row=await read<Cell|undefined>(table.get([space,k]));
  if(row)cells.set(row.key,k.startsWith('commerce-service:')?{...row,value:{...row.value as object,buckets:{}}}:row);
 }));
 const sellers=new Set<string>();
 if(scope.actor&&scope.directory?.partial)sellers.add(scope.actor);
 if(!scope.directory?.partial){
  const keys=await read(table.getAllKeys(span([space,ops,'gross']),64)) as Key[];
  if(keys.length===64){
   for(const cell of cells.values())if(cell.key.startsWith('dir-users:'))sellers.add(String(directoryEntry(cell).id));
  }else for(const k of keys){
   const seller=String(k[3]);
   if(seller&&cells.has(dirKey('users',seller)))sellers.add(seller);
  }
 }
 const meta:CommerceMeta={all:empty(),media:0,token:0,sellers:new Map(),sales:new Set(),consulted:new Set(),courses:new Set()};
 await Promise.all([...sellers].map(async id=>{
  const counts=await read<Bucket|undefined>(table.get([space,ops,'gross',id]));
  if(counts)meta.sellers.set(id,counts);
 }));
 if(scope.actor){
  const raw=cells.get('dir-users:'+JSON.stringify([scope.actor]));
  const admin=raw&&(directoryEntry(raw).row as User).role==='管理端';
  const owner=admin?'platform':scope.actor;
  for(const field of ['consulted','sold'])await visitKeys(table,span([space,ops,field,owner]),k=>{
   (field==='sold'?meta.sales:meta.consulted).add(saleId(owner,String(k[4])));
  });
  if(admin){
   meta.all=await read<Bucket|undefined>(table.get([...timeline(space,'service'),'sum']))??empty();
   for(const kind of ['token','media'] as const)meta[kind]=(await read<Bucket|undefined>(table.get([space,ops,'calls',kind])))?.count??0;
  }
 }
 for(const id of scope.courses??[]){
  const range=IDBKeyRange.bound([space,11,id,'commerce-'],[space,11,id,'commerce-\uffff']);
  if(await read(table.getKey(range)))meta.courses.add(id);
 }
 cells.set(metaKey,{key:metaKey,tag:space,value:meta});
}
