import {promisifyRequest as read} from 'idb-keyval';
import type {Store} from './identity.ts';
import type {Cell} from './learning-database.ts';
import type {Change} from './learning-records.ts';
import type {VisitorAccount} from './market-conversations.ts';
import {StoreConflict} from './history-storage.ts';
import {commerceView} from './commerce-index.ts';
import {pointsRange} from './points-projection.ts';
import {batches} from './index-pages.ts';

type Profile=Omit<VisitorAccount,'points'|'ledger'>;
type Saved={rank:number;row:Profile};
type Checkpoint={points:number;units:number;opening?:string};
type Totals={count:number;active:number;units:number};
export type GuestSummary={id:string;name:string;status:'启用'|'停用';createdAt?:string;points:number};
export type GuestListing=Omit<GuestSummary,'points'>&{contact?:string;tag:string};
type Label=GuestListing&{rank:number;points:number;different:boolean};
const partial=Symbol('partial visitors');
type Project=Store&{[partial]?:boolean;absentGuests?:true};
const subsets=new WeakSet<Map<string,Cell>>();
const normalize=(s:string)=>s.trim().toLowerCase();
const units=(n:number)=>Math.round(n*10000);
const guestKey=(id:string)=>'guest:'+JSON.stringify([id]);
const walletKey=(id:string)=>'commerce-visitor:'+JSON.stringify([id]);
export const guestIndex=(space:string,...path:IDBValidKey[])=>[space,19,...path];
const byId=(space:string,id:string)=>guestIndex(space,'id',normalize(id));
const byContact=(space:string,email:string)=>guestIndex(space,'contact',normalize(email));
export const guestPartial=(store:Store)=>!!(store as Project)[partial];

export function guestRoot(store:Store):Store{
 const {visitorAccounts,[partial]:_,absentGuests:__,...cold}=store as Project;
 return visitorAccounts?cold:{...cold,absentGuests:true} as Project;
}
function profile({points:_,ledger:__,...row}:Partial<VisitorAccount>&Profile){return row}
export function guestCell(value:Profile,rank:number,tag:string):Cell{
 const row=profile(value);
 const cell={key:guestKey(row.id),tag,value:{rank,row}};
 unpack(cell);
 return cell;
}
function unpack(cell:Cell){
 const {row,rank}=cell.value as Saved;
 if(!Number.isSafeInteger(rank)||!row||typeof row.id!=='string'||!normalize(row.id)||cell.key!==guestKey(row.id)||
  typeof row.name!=='string'||row.status!==undefined&&row.status!=='启用'&&row.status!=='停用'||
  row.credential&&!normalize(row.credential.email)||Object.hasOwn(row,'points')||Object.hasOwn(row,'ledger'))throw new StoreConflict();
 return {row,rank};
}
export function guestChanges(before:Store,next:Store,cells:Map<string,Cell>):Change[]{
 if(before.visitorAccounts===next.visitorAccounts)return [];
 const changes:Change[]=[],old=new Map(before.visitorAccounts?.map(v=>[v.id,v])),seen=new Set<string>();
 let rank=Date.now()*1000;
 for(const v of next.visitorAccounts??[]){
  if(seen.has(v.id))throw new StoreConflict();
  seen.add(v.id);
  const previous=old.get(v.id);
  old.delete(v.id);
  if(previous===v)continue;
  if(previous&&previous.name===v.name&&previous.profilePhoto===v.profilePhoto&&previous.status===v.status&&
   previous.createdAt===v.createdAt&&previous.credential===v.credential)continue;
  const key=guestKey(v.id),saved=cells.get(key);
  if(!!saved!==!!previous)throw new StoreConflict();
  changes.push({key,value:guestCell(v,saved?unpack(saved).rank:rank++,'').value});
 }
 for(const id of old.keys())changes.push({key:guestKey(id)});
 return changes;
}

export function guestView(store:Store,cells:Map<string,Cell>):Store{
 const {absentGuests,[partial]:_,...root}=store as Project;
 const rows:Saved[]=[];
 for(const cell of cells.values())if(cell.key.startsWith('guest:'))rows.push(unpack(cell));
 const paged=subsets.has(cells);
 // Older archives still carry inline profiles. The wallet layer supplies
 // points and the opening checkpoint after this projection is assembled.
 if(!paged&&!rows.length&&(absentGuests||root.visitorAccounts))return root;
 rows.sort((a,b)=>a.rank-b.rank||a.row.id.localeCompare(b.row.id));
 return {...root,[partial]:paged,visitorAccounts:rows.map(({row})=>row)} as Project;
}
export async function guestTotals(table:IDBObjectStore,space:string):Promise<Totals>{
 return await read(table.get(guestIndex(space,'totals')))??{count:0,active:0,units:0};
}
function summary({id,name,status,createdAt,points}:Label):GuestSummary{return {id,name,status,createdAt,points}}
const labelFor=(table:IDBObjectStore,space:string,id:string)=>read<Label|undefined>(table.get(byId(space,id)));
export async function guestLabel(table:IDBObjectStore,space:string,id:string){
 const row=await labelFor(table,space,id);
 return row?.id===id?summary(row):undefined;
}
export async function guestLogin(table:IDBObjectStore,space:string,identifier:string,byAccount:boolean){
 const id=await read<string|undefined>(table.get(byContact(space,identifier)))??
  (byAccount?(await labelFor(table,space,identifier))?.id:undefined);
 if(!id)return;
 const cell=await read<Cell|undefined>(table.get([space,guestKey(id)]));
 if(!cell)throw new StoreConflict();
 const {row}=unpack(cell);
 if(row.id!==id||!(byAccount&&normalize(id)===identifier||row.credential&&normalize(row.credential.email)===identifier))throw new StoreConflict();
 return {id,status:row.status,credential:row.credential,tag:cell.tag};
}
async function loadOne(table:IDBObjectStore,space:string,cells:Map<string,Cell>,id:string){
 const [account,wallet]=await Promise.all([guestKey(id),walletKey(id)].map(k=>read<Cell|undefined>(table.get([space,k]))));
 if(!account&&!wallet)return;
 if(account?.key!==guestKey(id)||wallet?.key!==walletKey(id))throw new StoreConflict();
 cells.set(account.key,account);
 cells.set(wallet.key,wallet);
}
export async function loadGuests(table:IDBObjectStore,space:string,cells:Map<string,Cell>,root:Store){
 const {count}=await guestTotals(table,space);
 if(count>64){
  subsets.add(cells);
  const id=typeof sessionStorage!=='undefined'&&sessionStorage.getItem('digital-avatar-visitor');
  if(id&&(await guestLabel(table,space,id))?.status==='启用')await loadOne(table,space,cells,id);
 }else if(count){
  for(const name of ['guest:','commerce-visitor:']){
   const rows=await read<Cell[]>(table.getAll(IDBKeyRange.bound([space,name],[space,name+'\uffff'],true,true),64));
   if(rows.length!==count)throw new StoreConflict();
   for(const row of rows)cells.set(row.key,row);
  }
 }
 return guestView(root,cells);
}
export async function guestRead(table:IDBObjectStore,space:string,store:Store,ids:string[]){
 const cells=new Map<string,Cell>();
 for(let i=0;i<ids.length;i+=64)await Promise.all(ids.slice(i,i+64).map(id=>loadOne(table,space,cells,id)));
 const view=commerceView(guestView({...store,visitorAccounts:[]},cells),cells);
 return {view,cells};
}
export function guestScan(table:IDBObjectStore,space:string,offset:number,enabledOnly:boolean,
 visit:(rows:GuestSummary[])=>Promise<void|false>|void|false){
 const prefix=enabledOnly?guestIndex(space,'status',0):guestIndex(space,'list');
 return batches<Label>(table,pointsRange(prefix),()=>{},rows=>visit(rows.map(summary)),offset,64);
}


export {unpack as guestEntry};
// The only authoritative balance is commerce-visitor. Recompute its label
// and update the affected ordering keys in the same transaction as the write.
function project(table:IDBObjectStore,space:string,totals:Totals,before:Label|undefined,after:Label|undefined){
 const update=(v:Label,remove:boolean,fields:boolean)=>{
  const {rank,id,name,contact,createdAt,status,tag,points,different}=v;
  const at=Date.parse(createdAt??''),enabled=status==='启用';
  const key=(...p:IDBValidKey[])=>guestIndex(space,...p);
  const save=(k:IDBValidKey[],value:unknown)=>{if(remove)table.delete(k);else table.put(value,k)};
  if(fields){
   const listing:GuestListing={id,name,contact,createdAt,status,tag};
   save(key('name',normalize(name),id),listing);
   save(key('newest',Number.isFinite(at)?-at:Infinity,id),listing);
   save(key('oldest',Number.isFinite(at)?at:Infinity,id),listing);
   if(contact){
    const index=byContact(space,contact);
    if(remove)table.delete(index);else table.add(id,index);
   }
  }
  if(remove)table.delete(byId(space,id));else if(before)table.put(v,byId(space,id));else table.add(v,byId(space,id));
  save(key('list',rank,id),summary(v));
  save(key('status',enabled?0:1,rank,id),v);
  if(different)save(key('differences',rank,id),id);
  totals.count+=remove?-1:1;
  if(enabled)totals.active+=remove?-1:1;
  totals.units+=remove?-units(points):units(points);
 };
 const fields=before?.tag!==after?.tag||before?.createdAt!==after?.createdAt;
 if(before)update(before,true,fields);
 if(after)update(after,false,fields);
}
type Delta={cell:Cell;old?:Cell};
export async function projectGuests(table:IDBObjectStore,space:string,changes:Delta[],initial:boolean){
 const updates=new Map<string,{account?:Cell;wallet?:Cell}>();
 for(const {cell} of changes){
  const field=cell.key.startsWith('guest:')?'account':cell.key.startsWith('commerce-visitor:')&&!initial?'wallet':undefined;
  if(!field)continue;
  const [id]=JSON.parse(cell.key.slice(cell.key.indexOf(':')+1));
  if(!updates.has(id))updates.set(id,{});
  updates.get(id)![field]=cell;
 }
 if(!updates.size)return;
 const totals=await guestTotals(table,space),items=[...updates];
 for(let i=0;i<items.length;i+=64)await Promise.all(items.slice(i,i+64).map(async([id,{account,wallet}])=>{
  const [before,checkpoint]=await Promise.all([
   initial?undefined:labelFor(table,space,id),wallet??read<Cell|undefined>(table.get([space,walletKey(id)]))
  ]);
  if(before&&before.id!==id)throw new StoreConflict();
  if(account&&account.value===undefined){
   if(checkpoint?.value!==undefined)throw new StoreConflict();
   project(table,space,totals,before,undefined);
   return;
  }
  if(!account&&!before||checkpoint?.key!==walletKey(id))throw new StoreConflict();
  const {points,units:amount,opening}=checkpoint.value as Checkpoint;
  if(!Number.isFinite(points)||!Number.isFinite(amount))throw new StoreConflict();
  const different=units(points)!==amount;
  let next:Label;
  if(account){
   const {rank,row}=unpack(account);
   const createdAt=Number.isFinite(Date.parse(row.createdAt??''))?row.createdAt:opening;
   const contact=row.credential&&normalize(row.credential.email);
   if(contact&&!initial&&contact!==before?.contact&&await read(table.getKey(byContact(space,contact))))throw Error('该手机号或邮箱已注册');
   next={id,name:row.name,status:row.status??'启用',tag:account.tag,rank,contact,createdAt,points,different};
  }else{
   next={...before!,createdAt:before!.createdAt??opening,points,different};
   if(before!.points===points&&before!.different===different&&before!.createdAt===next.createdAt)return;
  }
  project(table,space,totals,before,next);
 }));
 table.put(totals,guestIndex(space,'totals'));
}
