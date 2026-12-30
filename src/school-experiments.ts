import {useEffect,useMemo,useState} from 'react';
import {experimentsSchema,experimentRunSchema,experimentInputs,type ExperimentCommand,type ExperimentRun as Detail,
 type ExperimentRunSummary,type ExperimentAssignment as Job,type ExperimentTemplate as Project} from '../shared/experiment-api.ts';
import type {Store} from './identity.ts';
import type {Me} from '../shared/teaching-api.ts';
import type {ExperimentRun,ExperimentAssignment,ExperimentTemplate} from './experiments.ts';
import {experimentsPath,experimentRunPath,request,TeachingError} from './remote-teaching/client.ts';
import {commitSchoolAssignment} from './school-assignments.ts';
import {commitSchoolSelf,openProjectChange,readSchoolSelf} from './school-self-experiments.ts';
import {accountBalance} from './account-credits-client.ts';
import {experimentBytes} from './experiment-attachments.ts';

type RemoteProject=ExperimentTemplate&{remote:Project;source:number};
type RemoteRun=ExperimentRun&{remote:ExperimentRunSummary;detail?:Detail};
type RemoteJob=ExperimentAssignment&{remote:Job};
const stale=()=>new TeachingError(409,'实验已更新，请刷新后核对。');
const day=(date:string)=>{const d=new Date(date);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const deadline=(value:string)=>new Date(value+'T23:59:59.999').toISOString();
const empty=()=>({schoolRewardBalance:undefined as number|undefined,experimentTemplates:[] as ExperimentTemplate[],selfExperimentRuns:[] as NonNullable<Store['selfExperimentRuns']>,experimentRuns:[] as RemoteRun[],experimentAssignments:[] as RemoteJob[]});
export function schoolRun(r:ExperimentRunSummary,detail?:Detail):RemoteRun{
 if(detail&&(r.id!==detail.id||r.courseId!==detail.courseId||r.studentId!==detail.studentId||r.revision!==detail.revision))throw stale();
 const last=detail?.submissions.at(-1),review=detail?.reviews.at(-1);
 return {...r,remote:r,detail,result:last?.result,attachments:last?.attachments,evidence:last?.evidence,
  submissions:detail?.submissions,questions:detail?.questions,feedback:review?.feedback,reviewedAt:review?.reviewedAt,
  reviews:detail?.reviews.map(v=>({...v,submissionAt:detail.submissions.find(s=>s.version===v.submissionVersion)?.submittedAt}))};
}
export async function readExperiments(me:Me,signal:AbortSignal){
 const entries=empty(),seen=new Set<string>(),ids=new Set<string>();
 for(const course of me.courses){
  let page=1,loaded=0,total:number|undefined;
  for(;;){
   const res=await request(experimentsPath(course.id,page),experimentsSchema,me,signal);
   if(res.courseId!==course.id||res.page!==page||total!==undefined&&total!==res.total)throw stale();
   total=res.total;
   if(page===1){
    for(const t of res.templates){
     if(ids.has(t.id))continue;
     ids.add(t.id);
     const mapped:RemoteProject={...t,source:course.id,remote:t,ownerId:t.official?undefined:t.ownerId,
      teacherOnly:t.official,lifecycle:t.official?t.lifecycle??(t.enabled?'已发布':'已下架'):undefined};
     entries.experimentTemplates.push(mapped);
    }
    for(const a of res.assignments){
     if(a.courseId!==course.id)throw stale();
     entries.experimentAssignments.push({...a,remote:a,dueDate:day(a.dueAt),platformRewards:a.official});
    }
   }
   for(const r of res.items){
    if(seen.has(r.id)||r.courseId!==course.id||me.role==='学生端'&&r.studentId!==me.userId)throw stale();
    seen.add(r.id);entries.experimentRuns.push(schoolRun(r));
   }
   loaded+=res.items.length;
   if(loaded===total)break;
   if(loaded>total||!res.items.length)throw stale();
   page++;
  }
 }
 if(me.role==='教师端'&&entries.experimentTemplates.some(p=>p.ownerId===me.userId&&p.rewardPoints)){
  const wallet=await accountBalance(me.userId).catch(()=>undefined);
  if(wallet&&!wallet.pending)entries.schoolRewardBalance=wallet.balance;
 }
 const open=await readSchoolSelf(me,signal);
 entries.experimentTemplates.push(...open.experimentTemplates);
 entries.selfExperimentRuns=open.selfExperimentRuns;
 return entries;
}

// Read the full evidence and review history only for the selected run.
// Keep the snapshot that an editor opened until its write is confirmed.
export function useSchoolExperiments(base:Store,selected?:string){
 const me=base.school;
 const [data,change]=useState<ReturnType<typeof empty>>();
 const [error,fail]=useState(''),[epoch,tick]=useState(0);
 const retry=()=>tick(n=>n+1);
 useEffect(()=>{
  if(!me)return;
  const controller=new AbortController();
  window.addEventListener('online',retry);
  window.addEventListener('school-experiments',retry);
  fail('');change(undefined);
  readExperiments(me,controller.signal).then(v=>{if(!controller.signal.aborted)change(v)},e=>{
   if(!controller.signal.aborted)fail(e instanceof TeachingError?e.message:'连接中断或响应无效，请重新连接后核对。');
  });
  return ()=>{controller.abort();window.removeEventListener('online',retry);window.removeEventListener('school-experiments',retry)};
 },[me,epoch]);
 const row=selected?data?.experimentRuns.find(r=>r.id===selected):undefined;
 useEffect(()=>{
  if(!me||!row||row.detail)return;
  const controller=new AbortController();
  request(experimentRunPath(row.remote.courseId,row.id),experimentRunSchema,me,controller.signal).then(detail=>{
   const next=schoolRun(row.remote,detail);
   if(!controller.signal.aborted)change(old=>old&&({...old,experimentRuns:old.experimentRuns.map(r=>r===row?next:r)}));
  }).catch(e=>{if(!controller.signal.aborted){change(undefined);fail(e instanceof TeachingError?e.message:'连接中断或响应无效，请重新连接后核对。')}});
  return ()=>controller.abort();
 },[me,row]);
 const store=useMemo(()=>me?{...base,...(data??empty())}:base,[base,data,me]);
 return {store,retry,error,loaded:!!data,loading:!!me&&!error&&(!data||!!row&&!row.detail),
  full:(id:string)=>!!data?.experimentRuns.find(r=>r.id===id)?.detail};
}

export function scheduleCommand(me:Me,project:RemoteProject,job:ExperimentAssignment,runs:ExperimentRun[]):ExperimentCommand{
 const groups=new Map<number,string[]>(),seen=new Set<string>();
 for(const run of runs){
  if(!run.courseId||seen.has(run.studentId))throw stale();
  seen.add(run.studentId);
  const ids=groups.get(run.courseId)??[];ids.push(run.studentId);groups.set(run.courseId,ids);
 }
 const parts=Array.from(groups,([courseId,studentIds])=>{
  const course=me.courses.find(c=>c.id===courseId);
  if(!course||studentIds.some(id=>!course.students?.some(s=>s.id===id)))throw stale();
  return {courseId,studentIds,rosterVersion:course.rosterVersion,assignmentId:courseId===job.courseId?job.id:crypto.randomUUID()};
 });
 const first=parts.find(p=>p.courseId===job.courseId);
 if(!first||project.remote.ownerId&&first.courseId!==project.source)throw stale();
 const {courseId,...primary}=first;
 return {kind:'expAssign',courseId,body:experimentInputs.expAssign.parse({...primary,templateId:project.id,
  templateVersion:project.remote.version,dueAt:deadline(job.dueDate),
  additional:parts.length>1?parts.filter(p=>p!==first):undefined})};
}

export async function experimentChange(before:Store,after:Store,chosen?:number):Promise<ExperimentCommand>{
 const me=before.school!;
 const template=after.experimentTemplates?.find(t=>!before.experimentTemplates?.includes(t));
 if(template){
  const prev=before.experimentTemplates?.find(t=>t.id===template.id) as RemoteProject|undefined;
  const courseId=prev?.source??chosen??(me.courses.length===1?me.courses[0].id:undefined);
  if(!courseId)throw Error('请先选择一门课程。');
  if(me.role==='管理端'&&!template.teacherOnly||prev&&!prev.remote.ownerId)throw Error('此操作尚未接入学校服务，未保存。');
  const {title,references,guide,acceptance}=template;
  return {kind:'expTemplate',courseId,body:experimentInputs.expTemplate.parse({title,references,guide,acceptance,
   templateId:template.id.replace(/^EXP-/,''),expectedRevision:prev?.remote.version??0,
   ...(me.role==='管理端'?{claimLimit:template.claimLimit,studentsPerTeacher:template.studentsPerTeacher,lifecycle:template.lifecycle}:{}),
   enabled:template.enabled&&!template.archived,rewardPoints:template.rewardPoints??0,teacherRewardPoints:template.teacherRewardPoints??0})};
 }
 const job=after.experimentAssignments?.find(a=>!before.experimentAssignments?.includes(a));
 if(job){
  const prev=before.experimentAssignments?.find(a=>a.id===job.id) as RemoteJob|undefined;
  if(prev){
   if(prev.dueDate===job.dueDate)throw Error('此操作尚未接入学校服务，未保存。');
   return {kind:'expExtend',courseId:prev.remote.courseId,body:{assignmentId:job.id,
    expectedRevision:prev.remote.revision,dueAt:deadline(job.dueDate)}};
  }
  const project=before.experimentTemplates?.find(t=>t.id===job.templateId) as RemoteProject|undefined;
  if(!project||!job.courseId)throw Error('请先选择一门课程。');
  return scheduleCommand(me,project,job,after.experimentRuns?.filter(r=>r.assignmentId===job.id)??[]);
 }
 const run=after.experimentRuns?.find(r=>!before.experimentRuns?.includes(r));
 const old=before.experimentRuns?.find(r=>r.id===run?.id) as RemoteRun|undefined;
 if(!run||!old?.detail)throw stale();
 const {courseId,revision,submissionVersion}=old.remote;
 const step={runId:run.id,expectedRevision:revision};
 if(old.status==='待开始'&&run.status==='进行中')return {kind:'expStart',courseId,body:step};
 if(run.status==='待验收'&&old.status!==run.status){
  const attachments=await Promise.all((run.attachments??[]).map(async item=>{
   const bytes=await experimentBytes(before,old,item);
   let s='';
   for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
   return {name:item.name,type:item.type,base64:btoa(s)};
  }));
  return {kind:'expSubmit',courseId,body:experimentInputs.expSubmit.parse({...step,result:run.result??'',
   evidence:(run.evidence??[]).map(({kind,title,content})=>({kind,title,content})),attachments})};
 }
 if((run.reviews?.length??0)>(old.reviews?.length??0)){
  const {stage,passed,feedback}=run.reviews!.at(-1)!;
  return {kind:stage==='platform'?'expFinalize':'expReview',courseId,body:{...step,submissionVersion,passed,feedback}};
 }
 const ask=run.questions?.find(q=>!old.questions?.some(x=>x.id===q.id));
 if(ask)return {kind:'expAsk',courseId,body:{...step,questionId:crypto.randomUUID(),question:ask.question}};
 const answer=run.questions?.find(q=>q.answer&&old.questions?.some(x=>x.id===q.id&&!x.answer));
 if(answer)return {kind:'expAnswer',courseId,body:{...step,questionId:answer.id,answer:answer.answer!}};
 throw stale();
}

export async function commitExperiment(before:Store,after:Store,chosen?:number){
 const open=openProjectChange(before,after);
 if(open)return commitSchoolSelf(before.school!,open);
 const command=await experimentChange(before,after,chosen);
 try{
  return await commitSchoolAssignment(before.school!,command,{courseId:command.courseId});
 }finally{window.dispatchEvent(new Event('school-experiments'))}
}
