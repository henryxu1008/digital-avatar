import {promisifyRequest} from 'idb-keyval';
import {type Store} from './identity.ts';
import {activityKey,activityRow} from './activity-records.ts';
import {pointKey,type CreditRecord} from './points-projection.ts';
import {namesForRecords,withPoints,pointPage,scanPoints,type PointsRead} from './points-query.ts';
import type {HistorySource} from './history-page.ts';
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
async function expand(ctx:PointsRead,store:Store,row:CreditRecord):Promise<RecordBatch>{
 const read=(lane:'creditDistributionJobs'|'creditAutomationAwards'|'creditAllocationBatches')=>
  promisifyRequest<Cell>(ctx.table.get([ctx.space,activityKey(lane,row.id)]));
 const actorName=row.actorId?await namesForRecords(ctx,row.actorId):undefined;
 if(row.source==='batch'){
  const {row:batch}=activityRow<'creditAllocationBatches'>(await read('creditAllocationBatches'));
  return {...batch,actorName};
 }
 if(row.source==='job'){
  const {row:job}=activityRow<'creditDistributionJobs'>(await read('creditDistributionJobs'));
  return {...row,actorName,recipients:job.recipients.filter(r=>r.status==='success').map(({id,name})=>({id,name}))};
 }
 const automatic=row.source==='award'?activityRow<'creditAutomationAwards'>(await read('creditAutomationAwards')).row:undefined;
 const id=row.owner!;
 const name=row.role==='访客端'?store.visitorAccounts?.find(v=>v.id===id)?.name:await namesForRecords(ctx,id);
 return {...row,automatic,recipients:[{id,name:name||id}]};
}
function contains(row:RecordBatch,term:string){
 return [row.id,row.note,row.actorName,...row.automatic?.lines.map(l=>l.label)??[],...row.recipients.flatMap(r=>[r.id,r.name])].join(' ').toLowerCase().includes(term);
}

export function allocationRecordsPage(store:Store,filter:Filter,page:number,signal:AbortSignal){
 const term=filter.query.trim().toLowerCase();
 return withPoints(store,pageName,async ctx=>pointPage<CreditRecord,RecordBatch>(ctx,pointKey(ctx.space,'records'),page,10,signal,async row=>{
  if(!matches(row,filter))return;
  if(!term)return {...row,recipients:[],summary:row};
  const detail=await expand(ctx,store,row);
  if(contains(detail,term))return {...row,recipients:[],summary:row};
 },Object.values(filter).some(Boolean)),signal);
}
export function allocationRecordDetail(store:Store,row:CreditRecord,signal:AbortSignal){
 return withPoints(store,pageName,ctx=>expand(ctx,store,row),signal);
}
export function exportAllocations(store:Store,filter:Filter):HistorySource<RecordBatch>{
 const term=filter.query.trim().toLowerCase();
 return (visit,signal,offset)=>withPoints(store,pageName,ctx=>scanPoints<CreditRecord>(ctx,pointKey(ctx.space,'records'),0,async rows=>{
  for(const row of rows){
   if(!matches(row,filter))continue;
   const detail=await expand(ctx,store,row);
   if(term&&!contains(detail,term))continue;
   if(offset>0){offset--;continue}
   if(visit(detail)===false)return false;
  }
 }),signal);
}
