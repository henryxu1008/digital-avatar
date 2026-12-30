import {marketRequest} from './service-market-client.ts';
import {productKey,productEntry} from './product-index.ts';
import {directoryState} from './directory-state.ts';
import type {Cell} from './learning-database.ts';
import {promisifyRequest as read} from 'idb-keyval';
import {batches,namesFor,readOperations,seek,summary} from './operations-query.ts';
import {audience,clockRange,ops,portalKey,published,span,timeline,weekAnchor,type Bucket,type Period,type UsageReference} from './operations-projection.ts';
import {StoreConflict,type Entry} from './history-storage.ts';
import type {Store,User} from './identity.ts';
import {productsFor} from './training-commerce.ts';
import type {ServiceUsage} from './service-policy.ts';
export type Detail='访问'|'使用人数'|'对话'|'收益'|'咨询';
type DetailRow={id:string;time?:number;product?:string;name?:string;source?:string;status?:string;share?:number;count?:number};
type Audience={total:number;rows:DetailRow[]};
type ReadContext={table:IDBObjectStore;space:string;owner:string;check:()=>void;period:Period};
const size=10;
export const productPageSize=20;
export function selectedProducts(store:Store,user:User){return productsFor(store,user).filter(published)}
function anchorFor(range:Period){
 if(range.start===-Infinity&&range.end===Infinity)return '';
 if(!Number.isFinite(range.start)||weekAnchor(range.start)!==String(range.start))return;
 const date=new Date(range.start);
 date.setDate(date.getDate()+7);
 if(date.getTime()===range.end)return String(range.start);
}
// Whole local weeks and all-time counts use a unique buyer index. Rolling
// windows resolve only buyers who cross an edge; a buyer who uses several
// products in that week still contributes exactly once to the seller total.
async function customers({table,space,owner,period,check}:ReadContext,product:string,page?:number):Promise<Audience>{
 const anchor=anchorFor(period),bounds=span(audience(space,owner,product,anchor??''));
 const offset=((page??1)-1)*size,rows:DetailRow[]=[];
 if(anchor!==undefined){
  const total=await read(table.count(bounds));
  if(page){
   const keys=await seek(table,bounds,offset);
   if(keys)for(const b of await read<Bucket[]>(table.getAll(keys,size)))rows.push({id:String(offset+rows.length),count:b.count});
  }
  return {total,rows};
 }
 let total=0;
 await batches<Bucket>(table,bounds,check,async(values,keys)=>{
  const counts=await Promise.all(values.map(async(b,i)=>{
   if(b.first>=period.end||b.last<period.start)return 0;
   if(b.first>=period.start&&b.last<period.end)return b.count;
   const prefix=[space,ops,'user-time',owner,product,keys[i].at(-1)!];
   return read(table.count(clockRange(prefix,period)));
  }));
  for(const count of counts)if(count){
   if(page&&offset<=total&&rows.length<size)rows.push({id:String(total),count});
   total++;
  }
 });
 return {total,rows};
}
async function metrics(ctx:ReadContext,id:string){
 const {table,space,owner,period,check}=ctx;
 const sum=(lane:string)=>summary(table,timeline(space,lane,owner,id),period,check);
 const [visits,usage,leads,users]=await Promise.all([sum('visit'),sum('market'),sum('lead'),customers(ctx,id)]);
 return {visits:visits.count,shared:visits.shared,users:users.total,calls:usage.count,revenue:usage.share/10000,leads:leads.count};
}
function rangeQuery(user:User,period:Period,product:string,page:number){
 const time=(value:number)=>Number.isFinite(value)?new Date(value).toISOString():undefined;
 return {action:'ops-business',actorId:user.id,page,productId:product||undefined,start:time(period.start),end:time(period.end)};
}
type Metrics={visits:number;shared:number;users:number;calls:number;revenue:number;leads:number};
type Summary={rows:(Metrics&{product:{id:string;name:string;status:string}})[];totals:Metrics;options?:{id:string;name:string}[]};
export function productSummary(store:Store,user:User,period:Period,product:string,page:number,signal:AbortSignal):Promise<Summary>{
 if(store.school)return marketRequest(rangeQuery(user,period,product,page),undefined,signal);
 const all=selectedProducts(store,user).filter(p=>!product||p.id===product);
 const paged=directoryState(store)?.products?.kind==='business';
 const products=paged?all:all.slice((page-1)*productPageSize,page*productPageSize);
 return readOperations(store,user.id,'author',signal,async(table,space,check)=>{
  const ctx={table,space,owner:user.id,period,check};
  if(product&&!products.length)throw new StoreConflict();
  const rows=await Promise.all(products.map(async product=>({product,...await metrics(ctx,product.id)})));
  const totals=product?rows[0]:await metrics(ctx,'');
  return {rows,totals};
 });
}
export function productDetail(store:Store,user:User,period:Period,product:string,kind:Detail,page:number,signal:AbortSignal):Promise<Audience>{
 if(store.school)return marketRequest({...rangeQuery(user,period,product,page),detail:kind},undefined,signal);
 const ids=new Set(selectedProducts(store,user).map(p=>p.id));
 if(product&&!ids.has(product))throw new StoreConflict();
 return readOperations(store,user.id,'author',signal,async(table,space,check):Promise<Audience>=>{
  const labeled=async(rows:DetailRow[])=>{
   const names=new Map<string,string>();
   const missing=new Set(rows.flatMap(r=>r.product?[r.product]:[]));
   await Promise.all([...missing].map(async id=>{
    const cell=await read<Cell|undefined>(table.get([space,productKey(user.id,id)]));
    if(!cell)return;
    const {row}=productEntry(cell);
    if(published(row))names.set(id,row.name);
   }));
   return rows.flatMap(r=>r.product&&names.has(r.product)?[{...r,name:names.get(r.product)}]:[]);
  };
  if(kind==='使用人数')return customers({table,space,owner:user.id,period,check},product,page);
  const lane=kind==='访问'?'visit':kind==='咨询'?'lead':'market';
  const bounds=clockRange(timeline(space,lane,user.id,product),period);
  const total=await read(table.count(bounds)),next=await seek(table,bounds,(page-1)*size);
  if(!next)return {total,rows:[]};
  if(lane!=='market'){
   const rows=await read<DetailRow[]>(table.getAll(next,size));
   return {total,rows:await labeled(rows)};
  }
  const refs=await read<UsageReference[]>(table.getAll(next,size));
  const rows=await Promise.all(refs.map(async ref=>{
   const e=await read<Entry>(table.get(ref.key)),r=e?.data as ServiceUsage;
   if(!e||e.kind!=='service'||r.ownerId!==user.id||r.buyerId===user.id||r.courseId!==undefined)throw new StoreConflict();
   return {id:r.id,time:e.time,product:r.productId,share:r.authorShare};
  }));
  return {total,rows:await labeled(rows)};
 });
}

export function trainingPage(store:Store,user:User,period:Period,page:number,signal:AbortSignal){
 return readOperations(store,user.id,'admin',signal,async(table,space,check)=>{
  const bounds=span([space,ops,'author']);
  const total=await read(table.count(bounds));
  const next=await seek(table,bounds,(page-1)*productPageSize);
  const keys=next?await read(table.getAllKeys(next,productPageSize)) as IDBValidKey[][]:[];
  const labels=await namesFor(table,space,new Set(keys.map(k=>String(k.at(-1)))));
  const sum=(lane:string,id='')=>summary(table,timeline(space,lane,id),period,check);
  const count=async(lane:string)=>(await read<Bucket|undefined>(table.get(portalKey(space,'',weekAnchor(period.start),lane))))?.count??0;
  const [usage,visits,leads]=await Promise.all([sum('service'),count('visit'),count('lead')]);
  const rows=await Promise.all(keys.map(async key=>{
   const id=String(key.at(-1));
   const [products,visits,leads,calls]=await Promise.all([read<number>(table.get(key)),sum('visit',id),sum('lead',id),sum('market',id)]);
   return {id,name:labels.get(id)??id,products,visits:visits.count,leads:leads.count,calls:calls.count};
  }));
  return {total,usage,visits,leads,rows};
 });
}
