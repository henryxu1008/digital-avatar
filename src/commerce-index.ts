import {metaKey,saleId,type CommerceMeta} from './operations-projection.ts';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import type {Store} from './identity.ts';
import type {VisitorAccount} from './market-conversations.ts';
import type {ServiceUsage} from './service-policy.ts';
import type {MediaUsage} from './media-billing.ts';
import type {Change} from './learning-records.ts';
import type {Cell} from './learning-database.ts';
import {localDay} from './course-lifecycle.ts';
import {studyTime} from './study-time.ts';
import {StoreConflict,type HistoryChange,type Entry} from './history-storage.ts';

export type CommerceKind='media'|'service'|'visitor';
type Receipt=VisitorAccount['ledger'][number];
type VisitorIndex={points:number;count:number;units:number;fingerprint:string;opening?:string};
type MediaIndex={count:number;units:number;courses:Record<number,number>;library:Record<string,number>};
type Totals={count:number;units:number;share:number;retained:number};
export type ServiceBucket=Totals&{first:number;last:number;paid:number;issue:boolean;ownerId:string;buyerId:string;productId:string;course:boolean};
type ServiceIndex=Totals&{buckets:Record<string,ServiceBucket>;products:Record<string,Totals>;courses:Record<number,Record<string,{count:number;time:string}>>};
type Indexes={meta?:CommerceMeta;service:Map<string,ServiceIndex>;media:Map<string,MediaIndex>;visitor:Map<string,VisitorIndex>};
const indexes=Symbol('commerce');
type Indexed=Store&{[indexes]?:Indexes};
const key=(kind:CommerceKind,id:string)=>'commerce-'+kind+':'+JSON.stringify([id]);
const shapeKey='commerce-presence:[]';
const units=(n?:number)=>Math.round((n??0)*10000);
const encoder=new TextEncoder();

export function commerceSearchText(kind:CommerceKind,data:unknown){
 if(kind==='service'){
  const r=data as ServiceUsage;
  return [r.productName,r.productId,r.sessionId,r.id,r.buyerId,r.ownerId,r.modelName,'service:'+r.id].join(' ');
 }
 if(kind==='media'){
  const r=data as MediaUsage;
  return [r.modelName,r.provider,r.userId,r.id,r.task,r.sessionId,'media:'+r.id].join(' ');
 }
 return (data as Receipt).orderId;
}
export function commerceRoot(store:Store):Store{
 const {serviceUsage,mediaUsage,visitorAccounts,[indexes]:_,...root}=store as Indexed;
 return {...root,...(visitorAccounts?{visitorAccounts:visitorAccounts.map(({points,ledger,...profile})=>profile)}:{})} as Store;
}
function media(old:MediaIndex|undefined,rows:MediaUsage[]){
 const next={count:old?.count??0,units:old?.units??0,courses:{...old?.courses},library:{...old?.library}};
 for(const r of rows){
  next.count++;next.units+=units(r.points);
  if(r.courseId!==undefined)next.courses[r.courseId]=(next.courses[r.courseId]||0)+1;
  if(!r.productId){
   const id=String(r.courseId);
   next.library[id]=(next.library[id]||0)+1;
  }
 }
 return next;
}
const emptyTotals=():Totals=>({count:0,units:0,share:0,retained:0});
function accumulate(t:Totals,r:ServiceUsage){
 t.count++;t.units+=units(r.points);t.share+=units(r.authorShare);t.retained+=units(r.platformRetained);
}
export function addServiceBucket(buckets:Record<string,ServiceBucket>,r:ServiceUsage,old?:Record<string,ServiceBucket>){
 const stamp=Date.parse(r.time);
 if(!Number.isFinite(stamp))return;
 const {buyerId,ownerId,productId}=r,course=r.courseId!==undefined;
 const id=JSON.stringify([ownerId,productId,course,localDay(new Date(stamp))]);
 let bucket=buckets[id];
 if(!bucket)bucket=buckets[id]={...emptyTotals(),first:stamp,last:stamp,paid:0,issue:false,buyerId,ownerId,productId,course};
 else if(bucket===old?.[id])bucket=buckets[id]={...bucket};
 bucket.first=Math.min(bucket.first,stamp);bucket.last=Math.max(bucket.last,stamp);
 accumulate(bucket,r);
 if((r.authorShare??0)>0)bucket.paid++;
 bucket.issue||=r.authorShare===undefined||r.platformRetained===undefined||
  Math.abs(units(r.authorShare+r.platformRetained)/10000-r.points)>0.0001;
}
function service(old:ServiceIndex|undefined,rows:ServiceUsage[],compact:boolean){
 const next:ServiceIndex={...old??emptyTotals(),buckets:compact?{}:{...old?.buckets},products:{...old?.products},courses:{...old?.courses}};
 const now=Date.now();
 for(const r of rows){
  accumulate(next,r);
  if(!compact)addServiceBucket(next.buckets,r,old?.buckets);
  const id=JSON.stringify([r.ownerId,r.productId]);
  let p=next.products[id];
  if(!p)p=next.products[id]=emptyTotals();
  else if(p===old?.products[id])p=next.products[id]={...p};
  accumulate(p,r);
  if(r.courseId===undefined)continue;
  let days=next.courses[r.courseId];
  if(!days||days===old?.courses[r.courseId])days=next.courses[r.courseId]={...days};
  const stamp=studyTime(r.time);
  if(!r.id?.trim()||!Number.isFinite(stamp))continue;
  const day=stamp>now?r.time:localDay(new Date(stamp)),previous=days[day];
  days[day]={count:(previous?.count??0)+1,time:previous&&Date.parse(previous.time)>stamp?previous.time:r.time};
 }
 return next;
}
function extendStamp(stamp:string,id:string,amount:number,time:string){
 return bytesToHex(sha256(encoder.encode(JSON.stringify([stamp,id,amount,time]))));
}
function visitor(id:string,old:VisitorIndex|undefined,points:number,rows:Receipt[]){
 if(!Number.isFinite(points))throw new StoreConflict();
 const next={points,count:old?.count??0,units:old?.units??0,fingerprint:old?.fingerprint??'',opening:old?.opening};
 for(let i=rows.length-1;i>=0;i--){
  const r=rows[i];
  if(!r.orderId||!Number.isFinite(r.amount))throw new StoreConflict();
  next.count++;next.units+=units(r.amount);next.fingerprint=extendStamp(next.fingerprint,r.orderId,r.amount,r.time);
  if(r.orderId==='opening:'+id&&Number.isFinite(Date.parse(r.time)))next.opening=r.time;
 }
 return next;
}
function prefix<T>(prior:T[]=[],next:T[]=[]){
 const count=next.length-prior.length;
 if(count<0||!prior.every((r,i)=>next[count+i]===r))throw new StoreConflict();
 return next.slice(0,count);
}
function groups<T>(rows:T[],owner:(row:T)=>string){
 const byId=new Map<string,{rows:T[];positions:number[]}>();
 rows.forEach((row,position)=>{
  const id=owner(row);
  if(!id)throw new StoreConflict();
  if(!byId.has(id))byId.set(id,{rows:[],positions:[]});
  const group=byId.get(id)!;
  group.rows.push(row);group.positions.push(position);
 });
 return byId;
}

export function commerceChanges(before:Store|null,next:Store,cells:Map<string,Cell>,compact=cells.has(metaKey)):Change[]{
 const out:Change[]=[];
 if(!before)out.push({key:shapeKey,value:{media:!!next.mediaUsage,service:!!next.serviceUsage}});
 if(before?.serviceUsage!==next.serviceUsage){
  for(const [owner,g] of groups(prefix(before?.serviceUsage,next.serviceUsage),r=>r.buyerId)){
   const k=key('service',owner);
   out.push({key:k,value:service(cells.get(k)?.value as ServiceIndex|undefined,g.rows,compact),history:{kind:'service',owner,...g}});
  }
 }
 if(before?.mediaUsage!==next.mediaUsage){
  for(const [owner,g] of groups(prefix(before?.mediaUsage,next.mediaUsage),r=>r.userId)){
   const k=key('media',owner);
   out.push({key:k,value:media(cells.get(k)?.value as MediaIndex|undefined,g.rows),history:{kind:'media',owner,...g}});
  }
 }
 if(before?.visitorAccounts!==next.visitorAccounts){
  const previous=new Map(before?.visitorAccounts?.map(v=>[v.id,v])),seen=new Set<string>();
  for(const v of next.visitorAccounts??[]){
   const owner=v.id,old=previous.get(owner),k=key('visitor',owner);
   if(!owner||seen.has(owner))throw new StoreConflict();
   seen.add(owner);
   if(old?.points===v.points&&old.ledger===v.ledger)continue;
   const index=cells.get(k)?.value as VisitorIndex|undefined;
   if(old&&!index)throw new StoreConflict();
   const rows=prefix(old?.ledger,v.ledger);
   if(rows.length||old?.points!==v.points)out.push({key:k,value:visitor(v.id,index,v.points,rows),history:{kind:'visitor',owner,rows}});
  }
  for(const owner of previous.keys())if(!seen.has(owner))out.push({key:key('visitor',owner),history:{kind:'visitor',owner,rows:[],clear:true}});
 }
 return out;
}
export function commerceOwners(cells:Map<string,Cell>,kind:CommerceKind){
 const prefix='commerce-'+kind+':',owners:string[]=[];
 for(const k of cells.keys())if(k.startsWith(prefix))owners.push(JSON.parse(k.slice(prefix.length))[0]);
 return owners;
}
export function commerceView(view:Store,cells:Map<string,Cell>):Store{
 const maps:Indexes={meta:cells.get(metaKey)?.value as CommerceMeta|undefined,visitor:new Map(),media:new Map(),service:new Map()};
 for(const kind of ['visitor','media','service'] as const)for(const owner of commerceOwners(cells,kind)){
  const index=cells.get(key(kind,owner))!.value as VisitorIndex&MediaIndex&ServiceIndex;
  if(!Number.isSafeInteger(index?.count)||index.count<0)throw new StoreConflict();
  maps[kind].set(owner,index);
 }
 const next:Indexed={...view,mediaUsage:[],serviceUsage:[],[indexes]:maps};
 if(view.visitorAccounts)next.visitorAccounts=view.visitorAccounts.map(v=>{
  const index=maps.visitor.get(v.id);
  if(!index||!Number.isFinite(index.points))throw new StoreConflict();
  const ledger:Receipt[]=[];
  if(index.opening)openings.set(ledger,index.opening);
  return {...v,points:index.points,ledger};
 });
 return next;
}
export function commerceRestore(view:Store,cells:Map<string,Cell>,records:Entry[],pending:HistoryChange[]=[]):Store{
 const shape=cells.get(shapeKey)?.value as {service:boolean;media:boolean};
 if(!shape)throw new StoreConflict();
 const {[indexes]:_,...full}=view as Indexed;
 const ledgers=new Map<string,Receipt[]>(),counts=new Map<string,number>();
 const services:ServiceUsage[]=[],mediaRows:MediaUsage[]=[];
 function append(kind:string,owner:string,data:unknown){
  if(kind==='visitor'){
   if(!ledgers.has(owner))ledgers.set(owner,[]);
   ledgers.get(owner)!.push(data as Receipt);
  }else if(kind==='media'&&(data as MediaUsage).userId===owner)mediaRows.push(data as MediaUsage);
  else if(kind==='service'&&(data as ServiceUsage).buyerId===owner)services.push(data as ServiceUsage);
  else throw new StoreConflict();
  const k=key(kind,owner);counts.set(k,(counts.get(k)??0)+1);
 }
 // position is global across owners in each transaction, independent of timestamps.
 const cleared=new Set<string>();
 for(let i=pending.length-1;i>=0;){
  const p=pending[i--];
  if(p.kind==='visitor'){
   if(!cleared.has(p.owner))for(const r of p.rows)append('visitor',p.owner,r);
   if(p.clear)cleared.add(p.owner);
  }else if(p.kind==='media'||p.kind==='service'){
   const batch=[p];
   while(i>=0&&pending[i].kind===p.kind&&batch.at(-1)!.positions?.[0]!==0)batch.push(pending[i--]);
   const rows=batch.flatMap(x=>x.rows.map((r,n)=>({r,owner:x.owner,pos:x.positions?.[n]??n})));
   for(const x of rows.sort((a,b)=>a.pos-b.pos))append(p.kind,x.owner,x.r);
  }
 }
 for(const e of records.sort((a,b)=>b.sequence-a.sequence||a.position-b.position)){
  if(e.kind==='media'||e.kind==='service'||e.kind==='visitor'&&!cleared.has(e.owner))append(e.kind,e.owner,e.data);
 }
 for(const kind of ['service','media','visitor'] as const)for(const owner of commerceOwners(cells,kind)){
  const k=key(kind,owner);
  if((counts.get(k)??0)!==(cells.get(k)!.value as Totals).count)throw new StoreConflict();
  counts.delete(k);
 }
 if(counts.size)throw new StoreConflict();
 if(services.length||shape.service)full.serviceUsage=services;else delete full.serviceUsage;
 if(mediaRows.length||shape.media)full.mediaUsage=mediaRows;else delete full.mediaUsage;
 if(full.visitorAccounts)full.visitorAccounts=full.visitorAccounts.map(v=>({...v,ledger:ledgers.get(v.id)??[]}));
 return full;
}

export function commerceSnapshot(store:Store){return (store as Indexed)[indexes]?.meta}
export function productConsulted(store:Store,ownerId:string,productId:string){
 return !!commerceSnapshot(store)?.consulted.has(saleId(ownerId,productId));
}
export function commerceCourseReferenced(store:Store,courseId:number,kind?:'service'|'media'){
 const projected=(store as Indexed)[indexes];
 if(!projected)return false;
 if(!kind&&projected.meta?.courses.has(courseId))return true;
 return (!kind||kind==='service')&&[...projected.service.values()].some(s=>!!s.courses[courseId])||
  (!kind||kind==='media')&&[...projected.media.values()].some(s=>!!s.courses[courseId]);
}
export function serviceProductUsed(store:Store,ownerId:string,productId:string,buyerId?:string){
 const k=JSON.stringify([ownerId,productId]);
 if(!buyerId&&commerceSnapshot(store)?.sales.has(k))return true;
 const map=(store as Indexed)[indexes]?.service;
 if(map)for(const [buyer,v] of map)if((!buyerId||buyer===buyerId)&&v.products[k])return true;
 return !!store.serviceUsage?.some(x=>x.ownerId===ownerId&&x.productId===productId&&(!buyerId||x.buyerId===buyerId));
}
export function serviceActivity(store:Store,studentId:string,courseId:number){
 return Object.values((store as Indexed)[indexes]?.service.get(studentId)?.courses[courseId]??{});
}
export function serviceTotals(store:Store,id:string,mode:'seller'|'buyer'|'admin'='buyer'){
 const result=emptyTotals(),map=(store as Indexed)[indexes]?.service;
 const meta=commerceSnapshot(store),indexed=mode==='admin'?meta?.all:mode==='seller'?meta?.sellers.get(id):undefined;
 if(indexed){result.count=indexed.count;result.units=indexed.units;result.share=indexed.share;result.retained=indexed.retained}
 else if(map)for(const [buyer,index] of map){
  if(mode==='buyer'&&buyer!==id)continue;
  const values=mode==='seller'?Object.entries(index.products).filter(([k])=>JSON.parse(k)[0]===id).map(([,v])=>v):[index];
  for(const t of values){
   result.count+=t.count;result.units+=t.units;result.share+=t.share;result.retained+=t.retained;
  }
 }
 for(const row of store.serviceUsage??[])if(mode==='admin'||(mode==='buyer'?row.buyerId:row.ownerId)===id)accumulate(result,row);
 return result;
}
export function mediaTotal(store:Store,id?:string,courseId?:number,library?:Set<number>){
 const meta=!id&&courseId===undefined&&!library?commerceSnapshot(store):undefined;
 let count=meta?.media??0;
 if(!meta)for(const [owner,m] of (store as Indexed)[indexes]?.media??[]){
  if(id&&owner!==id)continue;
  if(library){
   count+=m.library.undefined||0;
   for(const cid of library)count+=m.library[cid]||0;
  }else count+=courseId===undefined?m.count:m.courses[courseId]||0;
 }
 for(const r of store.mediaUsage??[])if((!id||id===r.userId)&&(courseId===undefined||r.courseId===courseId)&&
  (!library||!r.productId&&(r.courseId===undefined||library.has(r.courseId))))count++;
 return count;
}
const openings=new WeakMap<Receipt[],string>();
export function visitorOpening(rows:Receipt[]){return openings.get(rows)}
export function visitorTotals(store:Store,v:VisitorAccount){
 const index=(store as Indexed)[indexes]?.visitor.get(v.id);
 return visitor(v.id,index,v.points,v.ledger);
}
export function visitorReviewMatches(stored:string,index:VisitorIndex){
 try{
  const [points,rows]=JSON.parse(stored);
  if(points!==index.points||!Array.isArray(rows)||rows.length!==index.count)return false;
  let stamp='';
  for(let i=rows.length-1;i>=0;i--){
   const [id,amount,time]=rows[i];
   stamp=extendStamp(stamp,id,amount,time);
  }
  return stamp===index.fingerprint;
 }catch{return false}
}

// Exact for whole days, including imported out-of-order usage. If a range
// cuts through a bucket the caller must resolve it with the history cursor.
export function serviceBuckets(store:Store,start=-Infinity,end=Infinity,ownerId?:string){
 const rows:ServiceBucket[]=[];
 const projected=(store as Indexed)[indexes]?.service;
 if(projected)for(const index of projected.values())for(const bucket of Object.values(index.buckets)){
  if(ownerId&&bucket.ownerId!==ownerId||bucket.last<start||bucket.first>=end)continue;
  if(bucket.first<start||bucket.last>=end)return;
  rows.push(bucket);
 }
 const added=new Map<string,Record<string,ServiceBucket>>();
 for(const r of store.serviceUsage??[]){
  const time=Date.parse(r.time);
  if(ownerId&&r.ownerId!==ownerId||time<start||time>=end)continue;
  if(!added.has(r.buyerId))added.set(r.buyerId,{});
  addServiceBucket(added.get(r.buyerId)!,r);
 }
 for(const buckets of added.values())for(const row of Object.values(buckets))rows.push(row);
 return rows;
}
