import {seek} from './index-pages.ts';
import {promisifyRequest} from 'idb-keyval';
import type {Cell} from './learning-database.ts';
import type {Change} from './learning-records.ts';
import {StoreConflict} from './history-storage.ts';
import {distributionCounts,type DistributionJob,type DistributionRecipient} from './credit-distribution-jobs.ts';
import type {AllocationBatch} from './credit-allocation.ts';

const jobs='creditDistributionJobs',batches='creditAllocationBatches';
type Lane=typeof jobs|typeof batches;
type Status=DistributionRecipient['status'];
type Recipient=AllocationBatch['recipients'][number];
type Counts=ReturnType<typeof distributionCounts>;
export type Roster={counts:Counts;retryAfter?:number};
type Header={rank:number;row:DistributionJob|AllocationBatch;roster?:Roster};
const prefix='roster-member:';
const laneOf=(cell:Cell)=>cell.key.startsWith('act-'+jobs+':')?jobs:batches;
const list=(lane:Lane,id:string)=>prefix+JSON.stringify([lane,id]).slice(0,-1)+',';
// Fixed width keeps the primary index in source order across digit boundaries.
const memberKey=(lane:Lane,id:string,ordinal:number)=>list(lane,id)+JSON.stringify(String(ordinal).padStart(16,'0'))+']';
export const rosterIndex=(space:string,...path:IDBValidKey[])=>[space,20,...path];
// Prefix by owner for reverse joins. The complete tuple is unique within a
// job or batch and supports exact set comparison without reading the roster.
const ownerKey=(space:string,lane:Lane,id:string,owner:string)=>rosterIndex(space,'owner',lane,owner,id);
const statusKey=(space:string,id:string,status:Status)=>rosterIndex(space,'status',id,status);

export function rosterOf(cell:Cell):Roster|undefined{
 return (cell.value as Header).roster;
}
export function rosterSize(cell:Cell){
 const {row,roster}=cell.value as Header;
 return roster?.counts.total??row.recipients.length;
}
export function jobCounts(cell:Cell){
 return rosterOf(cell)?.counts??distributionCounts((cell.value as Header).row as DistributionJob);
}
function verifyHeader({row,roster}:Header,lane:Lane){
 if(!Array.isArray(row.recipients))throw new StoreConflict();
 if(!roster)return;
 const {counts:c,retryAfter}=roster;
 if(!c||row.recipients.length||![c.total,c.pending,c.failed,c.success].every(n=>Number.isSafeInteger(n)&&n>=0)||
  c.total<=64||c.total!==c.pending+c.failed+c.success||lane===batches&&c.total!==c.success||
  retryAfter!==undefined&&(!Number.isSafeInteger(retryAfter)||retryAfter<0||retryAfter>=c.total||!c.pending))throw new StoreConflict();
}
export function* splitRoster(cell:Cell):Generator<Cell>{
 if(!cell.key.startsWith('act-'+jobs+':')&&!cell.key.startsWith('act-'+batches+':')||cell.value===undefined){yield cell;return}
 const head=cell.value as Header,lane=laneOf(cell);
 verifyHeader(head,lane);
 const {row}=head,total=row.recipients.length;
 if(total<=64){yield cell;return}
 const counts=lane===jobs?distributionCounts(row as DistributionJob):{total,pending:0,success:total,failed:0};
 yield {...cell,value:{...head,row:{...row,recipients:[]},roster:{counts}}};
 for(const [i,value] of row.recipients.entries()){
  yield {key:memberKey(lane,row.id,i),tag:cell.tag,value};
 }
}
export function* splitRosterChange(change:Change):Generator<Change>{
 for(const {key,value} of splitRoster({key:change.key,tag:'',value:change.value}))yield {key,value};
}
function effective(cell:Cell,ordinal:number,value:DistributionRecipient):DistributionRecipient{
 const after=rosterOf(cell)?.retryAfter;
 return after!==undefined&&value.status==='failed'&&ordinal>after?{id:value.id,name:value.name,status:'pending'}:value;
}
// Only the explicit, full project export reconstructs arrays.
export function hydrateRosters(cells:Map<string,Cell>){
 for(const [key,cell] of cells){
  if(!key.startsWith('act-credit')||!rosterOf(cell))continue;
  const {row,rank,roster}=cell.value as Header;
  const recipients:Recipient[]=[];
  for(let i=0;i<roster!.counts.total;i++){
   const member=cells.get(memberKey(laneOf(cell),row.id,i));
   if(!member)throw new StoreConflict();
   recipients.push(effective(cell,i,member.value as DistributionRecipient));
  }
  cells.set(key,{...cell,value:{rank,row:{...row,recipients}}});
 }
}
function position(key:string){
 let tuple:[Lane,string,string];
 try{tuple=JSON.parse(key.slice(prefix.length))}catch{throw new StoreConflict()}
 if(!Array.isArray(tuple)||tuple.length!==3)throw new StoreConflict();
 const [lane,id,index]=tuple,ordinal=Number(index);
 if(lane!==jobs&&lane!==batches||!id||typeof id!=='string'||!Number.isSafeInteger(ordinal)||ordinal<0||
  key!==memberKey(lane,id,ordinal))throw new StoreConflict();
 return {lane,id,ordinal};
}
function indexMember(table:IDBObjectStore,space:string,cell:Cell,old?:Cell){
 const {lane,id,ordinal}=position(cell.key);
 const member=cell.value as DistributionRecipient|undefined,prior=old?.value as DistributionRecipient|undefined;
 if(member!==undefined&&(!member?.id||typeof member.id!=='string'||typeof member.name!=='string'||
  lane===jobs&&!['pending','success','failed'].includes(member.status)))throw new StoreConflict();
 if(prior&&prior.id!==member?.id)table.delete(ownerKey(space,lane,id,prior.id));
 if(member&&member.id!==prior?.id)table.add(ordinal,ownerKey(space,lane,id,member.id));
 if(lane===jobs&&member?.status!==prior?.status){
  if(prior)table.delete([...statusKey(space,id,prior.status),ordinal]);
  if(member)table.add(ordinal,[...statusKey(space,id,member.status),ordinal]);
 }
}
export function addPendingMember(table:IDBObjectStore,space:string,id:string,ordinal:number,tag:string,recipient:Recipient){
 const key=memberKey(jobs,id,ordinal);
 const cell={key,value:{id:recipient.id,name:recipient.name,status:'pending'},tag};
 table.add(cell,[space,key]);
 indexMember(table,space,cell);
}
export async function projectRosters(table:IDBObjectStore,space:string,changes:{cell:Cell;old?:Cell}[],_initial:boolean){
 for(const {cell,old} of changes){
  if(cell.key.startsWith(prefix))indexMember(table,space,cell,old);
  if(!cell.key.startsWith('act-'+jobs+':')&&!cell.key.startsWith('act-'+batches+':'))continue;
  const lane=laneOf(cell),prior=old?.value as Header|undefined,head=cell.value as Header|undefined;
  if(head)verifyHeader(head,lane);
  // Inline jobs use exactly the same membership index as split jobs. Their
  // lists are bounded and typically only a status changes.
  const before=prior?.row.recipients??[],after=head?.row.recipients??[];
  if(before.length===after.length&&before.every((r,i)=>r.id===after[i].id))continue;
  if(prior)for(const r of before)table.delete(ownerKey(space,lane,prior.row.id,r.id));
  if(head)for(const [i,r] of after.entries())table.add(i,ownerKey(space,lane,head.row.id,r.id));
 }
}
function byStatus(space:string,cell:Cell,status:Status){
 const {row,roster}=cell.value as Header;
 // Retry advances through the failed index once. Failures at or before the
 // cursor belong to this pass, failures beyond it are logically pending.
 const after=roster?.retryAfter;
 const key=statusKey(space,row.id,after!==undefined&&status==='pending'?'failed':status);
 const start=after!==undefined&&status==='pending'?[...key,after]:key;
 const end=after!==undefined&&status==='failed'?[...key,after+1]:[...key,[]];
 return IDBKeyRange.bound(start,end,true,true);
}
export async function validateRosters(table:IDBObjectStore,space:string){
 let expected=0;
 for(const lane of [jobs,batches] as const){
  const p='act-'+lane+':';
  let after=p;
  for(;;){
   const rows=await promisifyRequest<Cell[]>(table.getAll(IDBKeyRange.bound([space,after],[space,p+'\uffff'],true,true),64));
   for(const cell of rows){
    const head=cell.value as Header;
    verifyHeader(head,lane);
    const {row,roster}=head;
    if(!roster){
     if(row.recipients.length>64)throw new StoreConflict();
     continue;
    }
    const {counts}=roster;
    expected+=counts.total;
    const range=IDBKeyRange.bound([space,list(lane,row.id)],[space,memberKey(lane,row.id,counts.total)],true,true);
    if(await promisifyRequest(table.count(range))!==counts.total)throw new StoreConflict();
    if(lane===jobs)for(const status of ['success','failed','pending'] as const){
     if(await promisifyRequest(table.count(byStatus(space,cell,status)))!==counts[status])throw new StoreConflict();
    }
   }
   if(rows.length<64)break;
   after=rows.at(-1)!.key;
  }
 }
 if(expected!==await promisifyRequest(table.count(IDBKeyRange.bound([space,prefix],[space,prefix+'\uffff']))))throw new StoreConflict();
}

type Context={table:IDBObjectStore;space:string;check:()=>void};
export type RecipientFilter=Status|'all';
export function memberOrdinal(ctx:Context,id:string,owner:string){
 return promisifyRequest<number|undefined>(ctx.table.get(ownerKey(ctx.space,jobs,id,owner)));
}
export async function visitRoster(ctx:Context,cell:Cell,status:RecipientFilter,offset:number,limit:number,
 visit:(rows:DistributionRecipient[],cells:Cell[],ordinals:number[])=>void|false|Promise<void|false>){
 const {table,space}=ctx;
 const {row,roster}=cell.value as Header;
 const lane=laneOf(cell);
 if(!roster){
  const items=row.recipients as DistributionRecipient[];
  const rows=status==='all'?items:items.filter(r=>r.status===status);
  if(rows.length>offset)await visit(rows.slice(offset,offset+limit),[],[]);
  return;
 }
 const p=list(lane,row.id);
 const bounds=status==='all'?IDBKeyRange.bound([space,p],[space,p+'\uffff']):byStatus(space,cell,status);
 let range=await seek(table,bounds,offset);
 if(!range)return;
 while(limit>0){
  ctx.check();
  const size=Math.min(limit,64);
  let cells:Cell[],ordinals:number[];
  if(status==='all'){
   cells=await promisifyRequest<Cell[]>(table.getAll(range,size));
   ordinals=cells.map(c=>position(c.key).ordinal);
  }else{
   ordinals=await promisifyRequest<number[]>(table.getAll(range,size));
   cells=await Promise.all(ordinals.map(i=>promisifyRequest<Cell>(table.get([space,memberKey(lane,row.id,i)]))));
  }
  if(!cells.length)return;
  const rows=cells.map((c,i)=>effective(cell,ordinals[i],c.value as DistributionRecipient));
  if(await visit(rows,cells,ordinals)===false||cells.length<size)return;
  limit-=cells.length;
  const last=status==='all'?[space,cells.at(-1)!.key]:[...(range.lower as IDBValidKey[]).slice(0,5),ordinals.at(-1)!];
  range=IDBKeyRange.bound(last,range.upper,true,true);
 }
}
