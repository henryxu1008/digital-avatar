import {activeUser,audit,isFull} from './identity.ts';
import type {Store,User} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {distributionCounts} from './credit-distribution-jobs.ts';
import type {JobSummary} from './operations-projection.ts';
import type {SupportTicket} from './service-linkage.ts';

export type RequestEvent={id:string;time:number;name:string;code:number;ms:number;model:boolean;probe?:string};
export type Resource={time:number;cpu:number|null;memory:number|null;disk:number|null};
export type Bucket={time:number;count:number;models:number;errors:number;duration:number};
export type Metrics={
 started:number;time:number;events:RequestEvent[];samples:Resource[];buckets:Bucket[];configured:Record<string,boolean>;
 rows:{name:string;last:RequestEvent|null;total:number;failures:number}[];
};
export type RecordRow={id:string;time:number;type:string;name:string;status:string;ms?:number;detail?:string;http?:number;probe?:string};
export function jobRecord({id,updatedAt,counts:{pending,failed,total}}:JobSummary):RecordRow{
 return {id,time:Date.parse(updatedAt),type:'积分发放',name:'批量发放',status:pending?'待处理':failed?'失败':'成功',detail:'共 '+total+' 人，待处理 '+pending+' 人，失败 '+failed+' 人'};
}
export function jobs(s:Store,user:User,events:RequestEvent[]):RecordRow[]{
 const records:RecordRow[]=events.map(e=>({id:e.id,time:e.time,probe:e.probe,type:e.probe?'连接检测':e.model?'模型请求':'API',name:e.name,
  status:e.code>=400?'失败':'成功',ms:e.ms,http:e.code}));
 // Personal outputs, prompts, attachments and ledger entries stay with the source workflows.
 const actor=activeUser(s,user.id);
 if(!actor||!isFull(actor))return records;
 for(const r of s.mcpCallRecords||[])records.push({id:r.id,time:Date.parse(r.time),type:'MCP',name:r.ref.toolName,status:r.status,ms:r.durationMs});
 for(const r of s.skillCreationUsage||[])records.push({id:r.id,time:Date.parse(r.time),type:'技能创建',name:r.provider+' · '+r.modelName,status:'已计费'});
 for(const r of s.teachingUsage||[])records.push({id:r.id,time:Date.parse(r.time),type:'教学智能',name:r.model,status:'已记录'});
 for(const r of s.creditDistributionJobs||[])records.push(jobRecord({...r,counts:distributionCounts(r)}));
 for(const person of Object.values(s.personal))for(const t of person.studioTasks||[]){
  const ms=t.finishedAt&&t.startedAt?Date.parse(t.finishedAt)-Date.parse(t.startedAt):undefined;
  records.push({id:t.id,time:Date.parse(t.createdAt),type:'学习工作台',name:t.kind,ms,status:t.status==='已完成'?'成功':t.status,detail:'批次 '+t.batchId+' · 已尝试 '+t.attempts+' 次'});
 }
 return records.sort((a,b)=>b.time-a.time);
}
export function saveTicket(s:Store,user:User,t:SupportTicket|undefined,subject:string,body:string,priority:string,handlerId:string,trace:string,status:SupportTicket['status']):Store{
 const actor=activeUser(s,user.id),handler=activeUser(s,handlerId);
 if(!actor||!canManageAdminPage(s,actor,'人工受理台')||!handler||!canManageAdminPage(s,handler,'人工受理台')||
 !subject.trim()||subject.length>100||!body.trim()||body.length>2000||!['紧急','普通','低'].includes(priority))return s;
 const rows=s.supportTickets||[];
 if(t&&(!rows.includes(t)||!({
  '待受理':['处理中'],'处理中':['处理中','已解决'],'已解决':['处理中','已关闭'],'已关闭':['处理中']
 }[t.status]).includes(status)))return s;
 const time=new Date().toISOString(),id=t?.id||crypto.randomUUID();
 const next:SupportTicket=t?{...t,handlerId,priority,status,updates:[...t.updates,{actorId:actor.id,time,status,message:body.trim()}]}:
 {id,requestId:id,subject:subject.trim(),description:body.trim(),ownerId:actor.id,kind:'预约报修',createdAt:time,handlerId,priority,trace,status:'待受理',updates:[]};
 return audit({...s,supportTickets:t?rows.map(x=>x===t?next:x):[next,...rows]},actor,'工单 '+id+' '+next.status+' · 指派 '+handlerId);
}
export function requestTrend(data:Metrics,hours:number){
 const step=hours*3600000/12,end=Math.floor(data.time/60000)*60000+60000;
 return Array.from({length:12},(_,i)=>{
  const start=end-(12-i)*step;
  const entries=data.buckets.filter(b=>b.time+60000>start&&b.time+60000<=start+step);

  const live=start+step>data.started;
  return {time:Math.min(data.time,start+step),api:live?entries.reduce((n,v)=>n+v.count,0):null,models:live?entries.reduce((n,v)=>n+v.models,0):null};
 });
}
