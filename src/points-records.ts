import {visitRoster} from './roster-records.ts';
import {guestLabel} from './visitor-store.ts';
import {promisifyRequest} from 'idb-keyval';
import {type Store} from './identity.ts';
import {activityKey,activityRow} from './activity-records.ts';
import {pointKey,type CreditRecord} from './points-projection.ts';
import {namesForRecords,withPoints,pointPage,scanPoints,type PointsRead} from './points-query.ts';
import {readHistoryPage,type HistorySource} from './history-page.ts';
import type {AutomationAward} from './credit-automation-engine.ts';
import type {AllocationBatch} from './credit-allocation.ts';
import type {Cell} from './learning-database.ts';

export type RecordBatch=AllocationBatch&{automatic?:AutomationAward;actorName?:string;summary?:CreditRecord};
type Filter={query:string;role:string;source:string;from:string;to:string};
const pageName='额度与兑换码';
function matches(r:CreditRecord,{role,source,from,to}:Filter){
 if(role&&r.role!==role||source&&(source==='auto')!==(r.source==='award'))return false;
 if(!from&&!to)return true;
 const stamp=Date.parse(r.time);
 if(!Number.isFinite(stamp))return false;
 const day=new Date(stamp+8*3600000).toISOString().slice(0,10);
 return (!from||day>=from)&&(!to||day<=to);
}
async function expand(ctx:PointsRead,row:CreditRecord,visit:(record:RecordBatch)=>void|false,start=0,limit=row.count){
 const read=(lane:'creditDistributionJobs'|'creditAutomationAwards'|'creditAllocationBatches')=>
  promisifyRequest<Cell>(ctx.table.get([ctx.space,activityKey(lane,row.id)]));
 const actorName=row.actorId?await namesForRecords(ctx,row.actorId):undefined;
 if(row.source==='batch'||row.source==='job'){
  const cell=await read(row.source==='batch'?'creditAllocationBatches':'creditDistributionJobs');
  return visitRoster(ctx,cell,row.source==='batch'?'all':'success',start,limit,rows=>
   visit({...row,actorName,summary:row,recipients:rows.map(({id,name})=>({id,name}))}));
 }
 const automatic=row.source==='award'?activityRow<'creditAutomationAwards'>(await read('creditAutomationAwards')).row:undefined;
 const id=row.owner!;
 const name=row.role==='访客端'?(await guestLabel(ctx.table,ctx.space,id))?.name:await namesForRecords(ctx,id);
 visit({...row,automatic,summary:row,recipients:[{id,name:name||id}]});
}
function contains(row:RecordBatch,term:string){
 return [row.id,row.note,row.actorName,...row.automatic?.lines.map(l=>l.label)??[],...row.recipients.flatMap(r=>[r.id,r.name])].join(' ').toLowerCase().includes(term);
}

async function includes(ctx:PointsRead,row:CreditRecord,term:string){
 let matched=false;
 await expand(ctx,row,batch=>{
  if(contains(batch,term)){matched=true;return false}
 });
 return matched;
}

function schoolRecords(store:Store,filter?:Filter){
 const names=new Map(store.users.map(u=>[u.id,u.name]));
 for(const visitor of store.visitorAccounts??[])names.set(visitor.id,visitor.name);
 const rows:RecordBatch[]=[],term=filter?.query.trim().toLowerCase();
 function add(batch:AllocationBatch,automatic?:AutomationAward){
  const {recipients,...rest}=batch;
  const summary:CreditRecord={...rest,source:automatic?'award':'batch',count:recipients.length};
  if(filter&&!matches(summary,filter))return;
  const row={...batch,summary,automatic,actorName:names.get(batch.actorId)??batch.actorId};
  if(!term||contains(row,term))rows.push(row);
 }
 for(const batch of store.creditAllocationBatches??[])add(batch);
 for(const award of store.creditAutomationAwards??[]){
  const {accountId:id,role,amount,createdAt:time}=award;
  add({id:award.id,role,amount,total:amount,time,actorId:'wallet-automation',
   recipients:[{id,name:names.get(id)??id}]},award);
 }
 return rows.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
}
export function allocationRecordsPage(store:Store,filter:Filter,page:number,signal:AbortSignal){
 if(store.school)return readHistoryPage(exportAllocations(store,filter),page,undefined,signal,10);
 const term=filter.query.trim().toLowerCase();
 return withPoints(store,pageName,async ctx=>pointPage<CreditRecord,RecordBatch>(ctx,pointKey(ctx.space,'records'),page,10,signal,async row=>{
  if(!matches(row,filter))return;
  if(!term||await includes(ctx,row,term))return {...row,recipients:[],summary:row};
 },Object.values(filter).some(Boolean)),signal);
}
export function allocationRecordDetail(store:Store,row:CreditRecord,signal:AbortSignal,page=0){
 if(store.school){
  signal.throwIfAborted();
  const detail=schoolRecords(store).find(r=>r.id===row.id&&r.summary?.source===row.source);
  const offset=Math.min(page,Math.max(0,Math.ceil(row.count/20)-1))*20;
  return Promise.resolve(detail&&{...detail,recipients:detail.recipients.slice(offset,offset+20)});
 }
 return withPoints(store,pageName,async ctx=>{
  let detail:RecordBatch|undefined;
  await expand(ctx,row,batch=>{detail=batch},Math.min(page,Math.max(0,Math.ceil(row.count/20)-1))*20,20);
  return detail as RecordBatch|undefined;
 },signal);
}
export function exportAllocations(store:Store,filter:Filter):HistorySource<RecordBatch>{
 if(store.school)return async(visit,signal,offset)=>{
  signal.throwIfAborted();
  for(const row of schoolRecords(store,filter).slice(offset))if(visit(row)===false)break;
 };
 const term=filter.query.trim().toLowerCase();
 return (visit,signal,offset)=>withPoints(store,pageName,ctx=>scanPoints<CreditRecord>(ctx,pointKey(ctx.space,'records'),0,async rows=>{
  for(const row of rows){
   if(!matches(row,filter))continue;
   if(term&&!await includes(ctx,row,term))continue;
   if(offset>0){offset--;continue}
   let stopped=false;
   await expand(ctx,row,detail=>{if(visit(detail)===false){stopped=true;return false}});
   if(stopped)return false;
  }
 }),signal);
}
