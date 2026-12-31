import {experimentContext} from './experiment-context.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {templatesFor,canFinalizeExperiment,platformRewardIssue,creditPlatformReward,openExperimentReward} from './experiments.ts';
import type {ExperimentTemplate} from './experiments.ts';

export type SelfExperimentRun={
 revision?:number;participantName?:string;
 id:string;studentId:string;participantRole?:'学生端'|'教师端';templateId:string;title:string;references:string;guide:string;acceptance:string;
 startedAt:string;updatedAt:string;status:'进行中'|'待平台终验'|'需补充'|'已完成'|'已放弃';result:string;completedAt?:string;
 rewardPoints?:number;feedback?:string;reviews?:{reviewerId:string;passed:boolean;feedback:string;time:string}[];
};
export function selfExperimentRuns(s:Store,u:User){
 const actor=activeUser(s,u.id);
 return actor&&(actor.role==='学生端'||actor.role==='教师端')?(s.selfExperimentRuns||[]).filter(r=>r.studentId===actor.id):[];
}
export function selfExperimentCatalog(s:Store,u:User):ExperimentTemplate[]{
 const actor=activeUser(s,u.id);
 return actor&&(actor.role==='学生端'||actor.role==='教师端')?templatesFor(s,actor).filter(t=>t.enabled&&!t.teacherOnly&&!t.ownerId&&t.courseId===undefined):[];
}
export function openExperimentClaimInfo(s:Store,t:ExperimentTemplate,userId:string){
 const records=(s.selfExperimentRuns||[]).filter(r=>r.templateId===t.id);
 const used=(s.school?s.experimentTemplates?.find(row=>row.id===t.id)?.schoolOpen?.used:undefined)??experimentContext(s)?.claims.get(t.id)?.open??new Set(records.map(r=>r.studentId)).size,limit=t.openClaimLimit||undefined;
 return {used,limit,full:!!limit&&used>=limit,own:records.find(r=>r.studentId===userId)};
}
export function startSelfExperiment(s:Store,u:User,templateId:string):Store{
 const actor=activeUser(s,u.id),template=selfExperimentCatalog(s,u).find(t=>t.id===templateId);
 if(!actor||(actor.role!=='学生端'&&actor.role!=='教师端')||!template)return s;
 const rewardPoints=openExperimentReward(template);
 const prior=selfExperimentRuns(s,actor).filter(r=>r.templateId===templateId);
 if(prior.length||openExperimentClaimInfo(s,template,actor.id).full)return s;
 const now=new Date().toISOString();
 const run:SelfExperimentRun={id:crypto.randomUUID(),studentId:actor.id,participantRole:actor.role,templateId,title:template.title,references:template.references,guide:template.guide,acceptance:template.acceptance,rewardPoints,startedAt:now,updatedAt:now,status:'进行中',result:''};
 return {...s,selfExperimentRuns:[run,...(s.selfExperimentRuns||[])]};
}
export function saveSelfExperiment(s:Store,u:User,id:string,result:string,complete=false):Store{
 const run=selfExperimentRuns(s,u).find(r=>r.id===id&&(r.status==='进行中'||r.status==='需补充'));
 if(!run||result.length>10000||complete&&!result.trim())return s;
 const now=new Date().toISOString(),status=complete?(run.rewardPoints?'待平台终验':'已完成'):'进行中';
 return {...s,selfExperimentRuns:(s.selfExperimentRuns||[]).map(r=>r.id===id?{...r,result:result.trim(),updatedAt:now,status,...(status==='已完成'?{completedAt:now}:{})}:r)};
}
export function selfExperimentReviewQueue(s:Store,u:User){
 return canFinalizeExperiment(s,u)?(s.selfExperimentRuns||[]).filter(r=>r.status==='待平台终验'):[];
}
export function finalizeSelfExperiment(s:Store,u:User,id:string,passed:boolean,feedback:string):Store{
 const actor=activeUser(s,u.id),run=selfExperimentReviewQueue(s,u).find(r=>r.id===id);
 if(!actor||!run||!feedback.trim()||feedback.length>2000)return s;
 const now=new Date().toISOString();let next=s;
 if(passed&&run.rewardPoints){
  const owner=activeUser(s,run.studentId),role=run.participantRole||'学生端';
  const grantId='exp-self-reward:'+run.templateId+':'+run.studentId;
  if(owner?.role!==role||platformRewardIssue(s,run.studentId,run.rewardPoints,grantId))return s;
  next=creditPlatformReward(s,run.studentId,run.rewardPoints,grantId,'自主实验验收奖励 · '+run.title);
  if(next===s)return s;
 }
 return audit({...next,selfExperimentRuns:(next.selfExperimentRuns||[]).map(r=>r.id===id?{...r,status:passed?'已完成':'需补充',updatedAt:now,feedback:feedback.trim(),...(passed?{completedAt:now}:{}),reviews:[...(r.reviews||[]),{reviewerId:actor.id,passed,feedback:feedback.trim(),time:now}]}:r)},actor,passed?'自主实验平台终验通过':'自主实验平台退回');
}
export function discardSelfExperiment(s:Store,u:User,id:string):Store{
 const run=selfExperimentRuns(s,u).find(r=>r.id===id&&r.status==='进行中'&&!r.reviews?.length);
 if(!run)return s;
 return {...s,selfExperimentRuns:(s.selfExperimentRuns||[]).map(r=>r.id===id?{...r,status:'已放弃',updatedAt:new Date().toISOString()}:r)};
}
