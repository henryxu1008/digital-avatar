import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import {templatesFor} from './experiments.ts';
import type {ExperimentTemplate} from './experiments.ts';

export type SelfExperimentRun={
 id:string;studentId:string;templateId:string;title:string;references:string;guide:string;acceptance:string;
 startedAt:string;updatedAt:string;status:'进行中'|'已完成';result:string;completedAt?:string;
};
export function selfExperimentRuns(s:Store,u:User){
 const actor=activeUser(s,u.id);
 return actor?.role==='学生端'?(s.selfExperimentRuns||[]).filter(r=>r.studentId===actor.id):[];
}
export function selfExperimentCatalog(s:Store,u:User):ExperimentTemplate[]{
 const actor=activeUser(s,u.id);
 return actor?.role==='学生端'?templatesFor(s,actor).filter(t=>t.enabled&&!t.teacherOnly&&!t.ownerId&&t.courseId===undefined):[];
}
export function startSelfExperiment(s:Store,u:User,templateId:string):Store{
 const actor=activeUser(s,u.id),template=selfExperimentCatalog(s,u).find(t=>t.id===templateId);
 if(actor?.role!=='学生端'||!template||selfExperimentRuns(s,actor).some(r=>r.templateId===templateId&&r.status==='进行中'))return s;
 const now=new Date().toISOString();
 const run:SelfExperimentRun={id:crypto.randomUUID(),studentId:actor.id,templateId,title:template.title,references:template.references,guide:template.guide,acceptance:template.acceptance,startedAt:now,updatedAt:now,status:'进行中',result:''};
 return {...s,selfExperimentRuns:[run,...(s.selfExperimentRuns||[])]};
}
export function saveSelfExperiment(s:Store,u:User,id:string,result:string,complete=false):Store{
 const run=selfExperimentRuns(s,u).find(r=>r.id===id&&r.status==='进行中');
 if(!run||result.length>10000||complete&&!result.trim())return s;
 const now=new Date().toISOString();
 return {...s,selfExperimentRuns:(s.selfExperimentRuns||[]).map(r=>r.id===id?{...r,result:result.trim(),updatedAt:now,status:complete?'已完成':'进行中',...(complete?{completedAt:now}:{})}:r)};
}

export function discardSelfExperiment(s:Store,u:User,id:string):Store{
 const run=selfExperimentRuns(s,u).find(r=>r.id===id&&r.status==='进行中');
 if(!run)return s;
 return {...s,selfExperimentRuns:(s.selfExperimentRuns||[]).filter(r=>r.id!==id)};
}
