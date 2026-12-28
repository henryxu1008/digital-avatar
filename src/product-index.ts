import {promisifyRequest as read} from 'idb-keyval';
import {directoryEntry,dirKey} from './directory-index.ts';
import {StoreConflict} from './history-storage.ts';
import type {Cell} from './learning-database.ts';
import type {Personal,User} from './identity.ts';
import type {TrainingProduct} from './training-commerce.ts';

type Delta={cell:Cell;old?:Cell};
type Path=(string|number)[];
export const productIndex=18;
export const productKey=(owner:string,id:string)=>'prod:'+JSON.stringify([owner,id]);
export const productRange=(space:string,...path:Path)=>{
 const prefix=[space,productIndex,...path];
 return IDBKeyRange.bound(prefix,[...prefix,[]],true,true);
};
export const everPublished=(p:TrainingProduct)=>!!p.policy&&p.policy.courseId===undefined&&
 (p.status==='已发布'||p.status==='已下架'||p.versions?.some(v=>v.status==='已发布'));
const text=(v:unknown):v is string=>typeof v==='string'&&v.length>0;
const statuses=['草稿','待审核','审核未通过','已发布','已下架'];
export function productEntry(cell:Cell){
 let parsed;
 try{parsed=JSON.parse(cell.key.slice(5))}catch{throw new StoreConflict()}
 if(!Array.isArray(parsed)||!text(cell.tag)||!cell.value)throw new StoreConflict();
 const [owner,id]=parsed,{rank,row}=cell.value as {rank:number;row:TrainingProduct};
 if(!text(owner)||!text(id)||cell.key!==productKey(owner,id)||!Number.isFinite(rank)||row?.id!==id||
  !text(row.name)||!statuses.includes(row.status)||row.versions!==undefined&&!Array.isArray(row.versions))throw new StoreConflict();
 return {owner,id,rank,row};
}
export function* splitProducts(cell:Cell):Generator<Cell>{
 const {lane,rank,row,id}=directoryEntry(cell);
 if(lane!=='personal'||!Object.hasOwn(row,'trainingProducts')){yield cell;return}
 const {trainingProducts,...profile}=row as Personal;
 if(trainingProducts!==undefined&&!Array.isArray(trainingProducts))throw new StoreConflict();
 yield {...cell,value:{rank,row:profile}};
 // Do not collect a second array of product objects or keys. Duplicate
 // identifiers fail the generation's primary-key add inside the transaction.
 let position=0;
 for(const p of trainingProducts??[]){
  const item={key:productKey(String(id),p?.id),tag:cell.tag,value:{rank:position++,row:p}};
  productEntry(item);
  yield item;
 }
}

export type ProductBrief=Pick<TrainingProduct,'id'|'name'|'avatarId'|'status'>&{owner:string;category?:string;description?:string};
const active=(p:TrainingProduct)=>p.status==='待审核'||p.status==='已发布';
export function publicProduct(p:TrainingProduct){return p.status==='已发布'&&!!p.policy&&p.policy.courseId===undefined}

export async function projectProducts(table:IDBObjectStore,space:string,changes:Delta[],initial:boolean){
 const counters=new Map<string,{path:Path;n:number}>(),unique:Path[]=[];
 const changedOwners=new Set<string>(),removed=new Set<string>();
 const key=(...path:Path)=>[space,productIndex,...path];
 const adjust=(path:Path,n:number)=>{
  const id=JSON.stringify(path),item=counters.get(id);
  if(item)item.n+=n;else counters.set(id,{path,n});
 };
 function project(c:Cell,n:1|-1){
  const {owner,id,rank,row:p}=productEntry(c);
  const {name,status,avatarId,skillId,policy,description}=p,course=policy?.courseId;
  const brief:ProductBrief={owner,id,name,status,avatarId,category:policy?.category};
  const order=[rank,owner,id];
  const write=(path:Path,value:unknown=true)=>n===1?table.put(value,key(...path)):table.delete(key(...path));
  const list=(path:Path,value:unknown=brief)=>write([...path,...order],value);
  list(['owner',owner]);
  list(['status',owner,status]);
  write(['name',owner,name,id]);
  if(status!=='草稿'){
   list(['review']);
   list(['review-status',status]);
  }
  if(p.personalityRevision?.status==='待审核')list(['revision']);
  if(everPublished(p))list(['business',owner]);
  if(Number.isSafeInteger(course)){
   list(['course',owner,course!]);
   if(status==='已发布')write(['teaching',course!,owner,id]);
  }
  if(publicProduct(p)){
   list(['market'],{...brief,description});
   write(['service','service:'+owner+':'+id],{owner,id});
   if(policy?.category)adjust(['public-category',policy.category],n);
  }
  if(Number.isSafeInteger(avatarId)){
   if(course===undefined){
    list(['avatar',owner,avatarId],{...brief,description});
    adjust(['avatar-status',owner,avatarId,status],n);
   }
   if(publicProduct(p))list(['public-avatar',owner,avatarId]);
   if(status!=='已下架')adjust(['avatar',owner,avatarId],n);
  }
  if(skillId){
   adjust(['skill',owner,skillId],n);
   if(status!=='已下架')adjust(['platform',skillId],n);
   if(active(p)){
    adjust(['active-skill',owner,skillId],n);
    if(Number.isSafeInteger(avatarId))adjust(['binding',owner,skillId,avatarId],n);
   }
  }
  for(const category of new Set([policy?.category,...(p.versions??[]).map(v=>v.policy?.category)])){
   if(category)adjust(['category',category],n);
  }
  const bases=new Set<string>();
  if(active(p))for(const grant of p.knowledgeGrants??[]){
   write(['grant',owner,grant.baseId,grant.entryId,id]);
   bases.add(grant.baseId);
  }
  for(const base of bases){
   adjust(['granted',owner,base],n);
   if(status==='已发布'&&base.startsWith('official:'))adjust(['knowledge',base],n);
  }
 }
 for(const {cell,old} of changes){
  if(cell.key.startsWith('dir-users:')){
   const user=directoryEntry(cell.value===undefined?old!:cell).row as User;
   const k=key('seller',user.id);
   if(cell.value===undefined||user.role==='管理端')table.delete(k);
   else table.put({name:user.name,role:user.role,status:user.status},k);
  }
  if(!initial&&cell.key.startsWith('dir-personal:')&&cell.value===undefined)removed.add(String(directoryEntry(old!).id));
  if(!cell.key.startsWith('prod:'))continue;
  if(old)project(old,-1);
  if(cell.value===undefined)continue;
  project(cell,1);
  const {owner,row}=productEntry(cell),prior=old&&productEntry(old).row;
  changedOwners.add(owner);
  if(initial)continue;
  if(row.name!==prior?.name)unique.push(['name',owner,row.name]);
  const course=row.policy?.courseId;
  if(course!==undefined&&row.status==='已发布'&&(prior?.status!=='已发布'||prior.policy?.courseId!==course))unique.push(['teaching',course]);
 }
 await Promise.all(Array.from(counters.values(),async({path,n})=>{
  if(!n)return;
  const k=key('count',...path),count=(await read<number|undefined>(table.get(k))??0)+n;
  if(!Number.isSafeInteger(count)||count<0)throw new StoreConflict();
  if(count)table.put(count,k);else table.delete(k);
 }));
 // Two unmounted pages may have passed the same name or course check.
 // Validate the final transaction state so one conflict rolls back all links.
 for(const path of unique)if(await read(table.count(productRange(space,...path)))!==1)throw new StoreConflict();
 for(const id of removed)if(await read(table.getKey(productRange(space,'owner',id))))throw new StoreConflict();
 await Promise.all(Array.from(changedOwners,async id=>{
  if(!await read(table.getKey([space,dirKey('personal',id)])))throw new StoreConflict();
 }));
}
