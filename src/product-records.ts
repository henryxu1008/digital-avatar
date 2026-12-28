import {promisifyRequest as read} from 'idb-keyval';
import {activeUser,courseIds,type Store,type User} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {directoryState} from './directory-state.ts';
import {directoryView} from './directory-records.ts';
import {dirKey,directoryEntry} from './directory-index.ts';
import {StoreConflict} from './history-storage.ts';
import {seek,batches} from './index-pages.ts';
import {serviceCategoryPath,serviceCategorySettings} from './service-policy.ts';
import {productEntry,productIndex,productKey,productRange,publicProduct,type ProductBrief} from './product-index.ts';
import type {TrainingProduct} from './training-commerce.ts';
import type {Cell} from './learning-database.ts';
import type {Change} from './learning-records.ts';
export {productEntry,projectProducts,splitProducts,productKey} from './product-index.ts';

export type ProductWindow={
 kind:'owner'|'business'|'review'|'market'|'service'|'avatar'|'public-avatar'|'revision';
 page?:number;size?:number;query?:string;status?:string;source?:string;path?:string[];category?:string;courseId?:number;
 owner?:string;avatarId?:number;id?:string;keys?:string[];revisionPage?:number;revisionQuery?:string;
};
export type ProductPage={
 total:number;keys:string[];counts:Record<string,number>;refs:Map<string,number>;revisionTotal:number;revisionKeys?:string[];
};
type Row=ReturnType<typeof productEntry>;
const statuses=['草稿','待审核','已发布','审核未通过','已下架'];
const serviceKey=(p:{owner:string;id:string})=>'service:'+p.owner+':'+p.id;
export function* productChanges(before:Store,next:Store,cells:Map<string,Cell>):Generator<Change>{
 if(before.personal===next.personal)return;
 for(const owner of new Set([...Object.keys(before.personal),...Object.keys(next.personal)])){
  const old=before.personal[owner]?.trainingProducts,current=next.personal[owner]?.trainingProducts;
  if(old===current)continue;
  const prev=new Map(old?.map(p=>[p.id,p])),seen=new Set<string>();
  let rank=-Date.now()*1000;
  for(const row of current??[]){
   if(seen.has(row.id))throw new StoreConflict();
   seen.add(row.id);
   const prior=prev.get(row.id);prev.delete(row.id);
   if(prior===row)continue;
   const key=productKey(owner,row.id),existing=cells.get(key);
   if(!!prior!==!!existing)throw new StoreConflict();
   yield {key,value:{rank:existing?productEntry(existing).rank:rank++,row}};
  }
  // Missing pages have no before image. They never produce removals.
  for(const id of prev.keys())yield {key:productKey(owner,id)};
 }
}

export function productView(s:Store,cells:Map<string,Cell>):Store{
 const groups=new Map<string,Row[]>();
 for(const cell of cells.values()){
  if(!cell.key.startsWith('prod:'))continue;
  const item=productEntry(cell);
  if(!groups.has(item.owner))groups.set(item.owner,[]);
  groups.get(item.owner)!.push(item);
 }
 const personal={...s.personal};
 for(const [owner,items] of groups){
  const profile=personal[owner];
  if(!profile)throw new StoreConflict();
  const products=items.sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id)).map(x=>x.row);
  personal[owner]={...profile,trainingProducts:products};
 }
 return {...s,personal};
}

async function references(table:IDBObjectStore,space:string,data:Store,user:User|undefined,page:ProductPage){
 const paths:(string|number)[][]=[];
 if(user&&user.role!=='管理端'){
  const profile=data.personal[user.id];
  for(const avatar of profile?.avatars??[]){
   paths.push(['avatar',user.id,avatar.id]);
   for(const status of statuses)paths.push(['avatar-status',user.id,avatar.id,status]);
  }
  for(const skill of profile?.skills??[]){
   paths.push(['skill',user.id,skill.id],['active-skill',user.id,skill.id]);
   for(const id of skill.avatarIds)paths.push(['binding',user.id,skill.id,id]);
  }
  for(const [skill,ids] of Object.entries(profile?.skillBindings??{}))for(const id of ids)paths.push(['binding',user.id,skill,id]);
 }
 if(user?.role==='管理端'){
  for(const skill of data.platformSkills??[])paths.push(['platform',skill.id]);
  for(const knowledge of data.officialKnowledge??[])paths.push(['knowledge','official:'+knowledge.id]);
 }
 for(const {name} of serviceCategorySettings(data))paths.push(['public-category',name],['category',name]);
 for(let i=0;i<paths.length;i+=64)await Promise.all(paths.slice(i,i+64).map(async path=>{
  const n=await read<number|undefined>(table.get([space,productIndex,'count',...path]));
  if(n)page.refs.set(JSON.stringify(path),n);
 }));
}

// Unfiltered pages seek over keys; text filters read only bounded batches
// of searchable fields. Never scan products, skill snapshots or histories.
async function pageRows(table:IDBObjectStore,space:string,data:Store,user:User|undefined,request:ProductWindow,page:ProductPage){
 const {kind,courseId,avatarId,source,path,status}=request,owner=user?.id;
 const size=request.size??20,offset=((request.page??1)-1)*size,query=request.query?.trim().toLowerCase();
 if(!Number.isSafeInteger(size)||size<1||size>48||!Number.isSafeInteger(offset)||offset<0||offset>0xffffffff)throw new StoreConflict();
 const bounds=(...parts:(string|number)[])=>productRange(space,...parts);
 let range:IDBKeyRange;
 const filter=status&&status!=='全部'?status:'';
 if(kind==='market'){
  if(source==='官方')return [];
  range=bounds('market');
 }else if(kind==='public-avatar'&&request.owner&&Number.isSafeInteger(avatarId)){
  range=bounds('public-avatar',request.owner,avatarId!);
 }else if(kind==='review'||kind==='revision'){
  if(!user||!canManageAdminPage(data,user,'商品管理'))throw new StoreConflict();
  range=kind==='revision'?bounds('revision'):filter?bounds('review-status',filter):bounds('review');
  page.counts['待审核']=await read(table.count(bounds('review-status','待审核')));
 }else if(kind==='service')return [];
 else{
  if(!owner||user?.role==='管理端')throw new StoreConflict();
  if(kind==='avatar'&&Number.isSafeInteger(avatarId))range=bounds('avatar',owner,avatarId!);
  else if(kind==='business')range=bounds('business',owner);
  else if(kind==='owner'&&courseId!==undefined)range=bounds('course',owner,courseId);
  else if(kind==='owner')range=filter?bounds('status',owner,filter):bounds('owner',owner);
  else throw new StoreConflict();
  if(kind==='owner'&&courseId===undefined)await Promise.all(statuses.map(async status=>{
   page.counts[status]=await read(table.count(bounds('status',owner,status)));
  }));
 }
 const rows:ProductBrief[]=[];
 const countCourse=kind==='owner'&&courseId!==undefined;
 const search=query||countCourse||kind==='avatar'&&filter||kind==='market'&&(source&&source!=='全部来源'||path?.length||request.category);
 if(!search){
  page.total=await read(table.count(range));
  const next=offset<page.total&&await seek(table,range,offset);
  return next?read<ProductBrief[]>(table.getAll(next,size)):[];
 }
 const sellers=new Map<string,User>(),categories=new Map<string,string[]>();
 await batches<ProductBrief>(table,range,()=>{},async batch=>{
  if(kind==='review'||kind==='revision'||kind==='market'){
   if(sellers.size>256)sellers.clear();
   const missing=new Set(batch.map(p=>p.owner).filter(id=>!sellers.has(id)));
   await Promise.all(Array.from(missing,async id=>sellers.set(id,await read<User>(table.get([space,productIndex,'seller',id])))));
  }
  for(const p of batch){
   if(countCourse)page.counts[p.status]=(page.counts[p.status]??0)+1;
   if(filter&&p.status!==filter)continue;
   let haystack:(string|undefined)[]=[];
   if(kind==='market'){
    const seller=sellers.get(p.owner);
    if(!seller||seller.status!=='启用'||source&&source!=='全部来源'&&seller.role!==source+'端')continue;
    const category=p.category??'';
    if(!categories.has(category))categories.set(category,serviceCategoryPath(data,category));
    const parts=categories.get(category)!;
    if(path?.some((v,i)=>parts[i]!==v)||request.category&&category!==request.category)continue;
    haystack=[p.name,p.description,seller.name,p.name,...parts];
   }else if(kind==='revision')haystack=[sellers.get(p.owner)?.name,p.owner,p.name];
   else if(kind==='review')haystack=[p.name,sellers.get(p.owner)?.name];
   else if(kind==='avatar')haystack=[p.name,p.description,p.category];
   else haystack=[p.name,p.id,data.personal[p.owner]?.avatars.find(a=>a.id===p.avatarId)?.name];
   if(query&&!haystack.join(' ').toLowerCase().includes(query)&&!(kind==='market'&&[p.name,sellers.get(p.owner)?.name,p.description,p.category].join(' ').toLowerCase().includes(query)))continue;
   if(page.total++>=offset&&rows.length<size)rows.push(p);
  }
 },0,128);
 return rows;
}

export async function loadProducts(table:IDBObjectStore,space:string,cells:Map<string,Cell>,data:Store,actor:string|null,products?:ProductWindow):Promise<Store>{
 const scope=directoryState(data);
 if(!scope)throw new StoreConflict();
 const user=activeUser(data,actor),page:ProductPage={total:0,keys:[],counts:{},refs:new Map(),revisionTotal:0};
 const primary=IDBKeyRange.bound([space,'prod:'],[space,'prod:\uffff']);
 const keys=await read(table.getAllKeys(primary,64)) as IDBValidKey[][];
 const ids=new Set<string>(),explicit=new Set<string>(),sellers=new Set<string>();
 if(keys.length<64){
  for(const k of keys)ids.add(String(k[1]));
 }else{
  scope.products=products;scope.productPage=page;
  await references(table,space,data,user,page);
  if(products){
   const rows=await pageRows(table,space,data,user,products,page);
   page.keys=rows.map(serviceKey);
   if(products.kind==='review'){
    const meta={...page,total:0};
    const pending=await pageRows(table,space,data,user,{kind:'revision',page:products.revisionPage,query:products.revisionQuery},meta);
    page.revisionTotal=meta.total;page.revisionKeys=pending.map(serviceKey);
    rows.push(...pending);
   }
   for(const p of rows)ids.add(productKey(p.owner,p.id));
   if(products.id&&user&&user.role!=='管理端')ids.add(productKey(user.id,products.id));
   if((products.keys?.length??0)>32)throw new StoreConflict();
   for(const k of products.keys??[]){
    const item=await read<{owner:string;id:string}|undefined>(table.get([space,productIndex,'service',k]));
    if(!item||serviceKey(item)!==k)continue;
    const id=productKey(item.owner,item.id);
    ids.add(id);explicit.add(id);
   }
  }
  // Course chat is independent of the current storefront or seller page.
  // Resolve each authorized course's unique published assistant only.
  if(user&&user.role!=='管理端')for(const course of courseIds(data,user)){
   const key=await read(table.getKey(productRange(space,'teaching',course))) as IDBValidKey[]|undefined;
   if(key)ids.add(productKey(String(key[4]),String(key[5])));
  }
 }
 const addresses=Array.from(ids);
 for(let i=0;i<addresses.length;i+=48)await Promise.all(addresses.slice(i,i+48).map(async key=>{
  const cell=await read<Cell|undefined>(table.get([space,key]));
  if(!cell)return;
  const {owner,row}=productEntry(cell);
  if(key!==cell.key||explicit.has(key)&&!publicProduct(row))throw new StoreConflict();
  sellers.add(owner);cells.set(key,cell);
 }));
 // A shared public profile can remain accessible after its last service
 // was withdrawn. Do not require a storefront entry to open that profile.
 if(products?.kind==='public-avatar'&&products.owner&&!sellers.has(products.owner)){
  const key=dirKey('personal',products.owner);
  const profile=cells.get(key)??await read<Cell|undefined>(table.get([space,key]));
  if(profile&&(directoryEntry(profile).row.avatars as {id:number;visibility?:string}[]).some(a=>a.id===products.avatarId&&a.visibility==='公开')){
   if(profile.key!==key)throw new StoreConflict();
   cells.set(key,profile);sellers.add(products.owner);
  }
 }
 const owners=Array.from(sellers);
 for(let i=0;i<owners.length;i+=32)await Promise.all(owners.slice(i,i+32).map(async id=>{
  for(const lane of ['personal','users'] as const){
   const key=dirKey(lane,id);
   if(cells.has(key))continue;
   const cell=await read<Cell|undefined>(table.get([space,key]));
   if(!cell){if(lane==='users')continue;throw new StoreConflict()}
   if(directoryEntry(cell).id!==id||cell.key!==key)throw new StoreConflict();
   cells.set(key,cell);
  }
 }));
 return productView(directoryView(data,cells,scope),cells);
}
