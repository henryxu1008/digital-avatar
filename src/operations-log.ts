import {promisifyRequest as read} from 'idb-keyval';
import {allTime,batches,readOperations} from './operations-query.ts';
import {timeline,clockRange,type JobSummary} from './operations-projection.ts';
import {mergeHistory,readHistoryPage,type HistorySource} from './history-page.ts';
import {jobRecord,type RecordRow} from './operations-data.ts';
import type {Store} from './identity.ts';

type Filter={type:string;status:string;day:string;q:string};
export function logMatch(r:RecordRow,{day,q,type,status}:Filter){
 return (!day||new Date(r.time).toLocaleDateString('sv-SE')===day)&&(type==='全部'||r.type===type)&&(status==='全部'||r.status===status)&&
  [r.id,r.name,r.type,r.detail,r.http].join(' ').toLowerCase().includes(q.trim().toLowerCase());
}
function logRange(day:string){
 if(!day)return allTime;
 const d=new Date(day+'T00:00:00');
 return {start:d.getTime(),end:d.setDate(d.getDate()+1)};
}

const statuses=['成功','失败','待处理'];
export function readLog(store:Store,id:string,local:RecordRow[],filters:Filter,page:number,signal:AbortSignal,exportRow?:(row:RecordRow)=>void){
 return readOperations(store,id,'operations',signal,async(table,space,check)=>{
  const bounds=clockRange(timeline(space,filters.status==='全部'?'job':'job-'+filters.status),logRange(filters.day));
  const enabled=filters.type==='全部'||filters.type==='积分发放';
  const source:HistorySource<RecordRow>=async(visit,_signal,offset)=>{
   if(enabled)await batches<JobSummary>(table,bounds,check,rows=>{
    for(const item of rows){
     const row=jobRecord(item);
     if(logMatch(row,filters)&&visit(row)===false)return false;
    }
   },offset,15);
  };
  const merged=mergeHistory(source,local,r=>r.time);
  if(exportRow)await merged(exportRow,signal,0);
  const total=filters.q.trim()?undefined:local.length+(enabled?await read(table.count(bounds)):0);
  const list=await readHistoryPage(merged,page,total,signal);
  const available=await Promise.all(statuses.map(async s=>await read(table.getKey(clockRange(timeline(space,'job-'+s),allTime)))?s:''));
  return {list,statuses:available.filter(Boolean)};
 });
}

export function jobOverview(store:Store,id:string,now:number,closed:Set<string>,signal:AbortSignal){
 return readOperations(store,id,'operations',signal,async(table,space,check)=>{
  const today={start:new Date(now).setHours(0,0,0,0),end:Infinity};
  const [success,failed,pending]=await Promise.all(statuses.map(s=>read(table.count(clockRange(timeline(space,'job-'+s),today)))));
  const alerts:RecordRow[]=[];
  await batches<JobSummary>(table,clockRange(timeline(space,'job-失败'),{start:now-86400000,end:Infinity}),check,rows=>{
   for(const item of rows){
    if(!closed.has(item.id))alerts.push(jobRecord(item));
    if(alerts.length===10)return false;
   }
  },0,10);
  const latest=await read<JobSummary[]>(table.getAll(clockRange(timeline(space,'job'),allTime),5));
  return {success,completed:success+failed,total:success+failed+pending,alerts,latest:latest.map(jobRecord)};
 });
}
