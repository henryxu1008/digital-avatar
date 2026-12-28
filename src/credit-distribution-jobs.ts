import type {Store,User} from './identity.ts';
import {activeUser,roundPoints} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {allocationRecipients,allocateCreditBatch,type AllocationRole} from './credit-allocation.ts';
import {organizationPathItems} from './organization-tree.ts';
import {classTeacherIds} from './class-teachers.ts';

export const DISTRIBUTION_BATCH_SIZE=1000;
export type DistributionScope={kind:'all'|'org'|'class';id?:string};
export type DistributionRecipient={id:string;name:string;status:'pending'|'success'|'failed';error?:string};
export type DistributionJob={id:string;role:AllocationRole;amount:number;note?:string;scopeLabel:string;actorId:string;createdAt:string;updatedAt:string;sequence:number;batchIds:string[];recipients:DistributionRecipient[]};
export type DistributionRequest={id:string;role:AllocationRole;amount:number;note?:string;scopeLabel:string;recipientIds:string[]};

/** Surface recent identical requests so an operator can confirm an intentional repeat. */
export function recentMatchingDistribution(s:Store,r:DistributionRequest,now=Date.now()):DistributionJob|undefined{
 const ids=new Set(r.recipientIds);
 return (s.creditDistributionJobs||[]).find(j=>{
  const age=now-Date.parse(j.createdAt);
  return age>=0&&age<=24*60*60*1000&&j.role===r.role&&j.amount===r.amount&&
   j.recipients.length===ids.size&&j.recipients.every(x=>ids.has(x.id));
 });
}

export function scopedDistributionRecipients(s:Store,role:AllocationRole,scope:DistributionScope){
 const recipients=allocationRecipients(s,role);
 if(scope.kind==='all')return recipients;
 if(!scope.id||role==='访客端')return [];
 if(scope.kind==='org'){
  if(!s.orgs.some(o=>o.id===scope.id))return [];
  const matches=new Map<string,boolean>();
  return recipients.filter(r=>{
   if(!matches.has(r.orgId))matches.set(r.orgId,organizationPathItems(s,r.orgId).some(o=>o.id===scope.id));
   return matches.get(r.orgId);
  });
 }
 const cls=s.classes.find(c=>c.id===scope.id);
 if(!cls)return [];
 const ids=new Set(role==='教师端'?classTeacherIds(cls):cls.studentIds);
 return recipients.filter(r=>ids.has(r.id));
}

function authorized(s:Store,u:User){
 const actor=activeUser(s,u.id);
 return !!actor&&canManageAdminPage(s,actor,'额度与兑换码');
}
export function distributionCounts(job:DistributionJob){
 let success=0,failed=0,pending=0;
 for(const r of job.recipients){if(r.status==='success')success++;else if(r.status==='failed')failed++;else pending++;}
 return {success,failed,pending,total:job.recipients.length};
}
export function distributionHeader(s:Store,u:User,r:DistributionRequest,count:number):DistributionJob{
 if(!authorized(s,u))throw new Error('当前账号没有积分分配权限。');
 if(!r.id||r.id.length>60||(s.creditDistributionJobs||[]).some(j=>j.id===r.id))throw new Error('发放编号已存在或无效，请核对发放记录。');
 if(!['教师端','学生端','访客端'].includes(r.role))throw new Error('账户类型无效。');
 if(!Number.isFinite(r.amount)||r.amount<=0||r.amount>1000000||roundPoints(r.amount)!==r.amount)throw new Error('每人积分须大于零、不超过 1000000，最多四位小数。');
 if((r.note||'').length>200||!r.scopeLabel||r.scopeLabel.length>300)throw new Error('发放范围或备注无效。');
 if(!Number.isSafeInteger(count)||count<1)throw new Error('请选择不重复的账户。');
 if(!Number.isSafeInteger(Math.round(r.amount*count*10000)))throw new Error('发放总额超出安全范围。');
 const time=new Date().toISOString();
 return {id:r.id,role:r.role,amount:r.amount,...(r.note?.trim()?{note:r.note.trim()}:{}),scopeLabel:r.scopeLabel,actorId:u.id,createdAt:time,updatedAt:time,sequence:0,batchIds:[],recipients:[]};
}
export function createDistributionJob(s:Store,u:User,r:DistributionRequest):Store{
 const job=distributionHeader(s,u,r,r.recipientIds.length);
 if(!r.recipientIds.length||new Set(r.recipientIds).size!==r.recipientIds.length)throw new Error('请选择不重复的账户。');
 const targets=new Map(allocationRecipients(s,r.role).map(t=>[t.id,t]));
 if(r.recipientIds.some(id=>!targets.has(id)))throw new Error('部分账户已停用或不存在，请重新核对范围。');
 job.recipients=r.recipientIds.map(id=>({id,name:targets.get(id)!.name,status:'pending'}));
 return {...s,creditDistributionJobs:[job,...(s.creditDistributionJobs||[])]};
}

// A chunk and its progress are saved together. Successful recipients are never retried.
export function processDistributionBatch(s:Store,u:User,id:string):Store{
 if(!authorized(s,u))throw new Error('当前账号没有积分分配权限。');
 const job=(s.creditDistributionJobs||[]).find(j=>j.id===id);
 if(!job)throw new Error('发放任务不存在。');
 const pending=job.recipients.filter(r=>r.status==='pending').slice(0,DISTRIBUTION_BATCH_SIZE);
 if(!pending.length)return s;
 const targets=new Map(allocationRecipients(s,job.role).map(t=>[t.id,t]));
 const errors=new Map<string,string>(),valid:string[]=[];
 for(const r of pending){
  const target=targets.get(r.id);
  if(!target)errors.set(r.id,'账户已停用或不存在');
  else if(!Number.isFinite(target.balance)||target.balance<0||roundPoints(target.balance+job.amount)>Number.MAX_SAFE_INTEGER/10000)errors.set(r.id,'账户余额异常或超出上限');
  else valid.push(r.id);
 }
 const sequence=job.sequence+1,batchId=job.id+':'+sequence;
 let next=s;
 if(valid.length){
  next=allocateCreditBatch(s,u,{id:batchId,role:job.role,recipientIds:valid,amount:job.amount,note:job.note});
  if(next===s)throw new Error('批次校验失败，请核对发放记录后重试。');
 }
 const handled=new Set(pending.map(r=>r.id));
 const updated:DistributionJob={...job,sequence,updatedAt:new Date().toISOString(),batchIds:valid.length?[...job.batchIds,batchId]:job.batchIds,
  recipients:job.recipients.map(r=>!handled.has(r.id)?r:errors.has(r.id)?{...r,status:'failed',error:errors.get(r.id)}:{id:r.id,name:r.name,status:'success'})};
 return {...next,creditDistributionJobs:(next.creditDistributionJobs||[]).map(j=>j.id===id?updated:j)};
}
export function retryDistributionFailures(s:Store,u:User,id:string):Store{
 if(!authorized(s,u))throw new Error('当前账号没有积分分配权限。');
 const job=(s.creditDistributionJobs||[]).find(j=>j.id===id);
 if(!job||!job.recipients.some(r=>r.status==='failed'))return s;
 return {...s,creditDistributionJobs:(s.creditDistributionJobs||[]).map(j=>j.id!==id?j:{...j,updatedAt:new Date().toISOString(),recipients:j.recipients.map(r=>r.status==='failed'?{id:r.id,name:r.name,status:'pending'}:r)})};
}
