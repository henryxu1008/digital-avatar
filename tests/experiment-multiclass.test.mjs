import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {clearLegacyOfficialExperiments,saveExperimentTemplate,experimentClassOptions,experimentMultiScheduleIssue,assignMultiExperiment,experimentRunsFor,experimentAssignmentsFor,studentExperimentAction,reviewExperiment,finalizeExperimentReview,experimentRosterIssue} from '../src/experiments.ts';

function fixture(){
 let s=clearLegacyOfficialExperiments(seedStore());
 const teacher=activeUser(s,'T001'), student=activeUser(s,'S001');
 const original=s.courses.find(c=>c.id===1), cls=s.classes.find(c=>c.id===original.classId);
 s={...s,users:[...s.users,{...student,id:'S999',name:'第二班学生',studentNumber:'S999'}],
  classes:[...s.classes,{...cls,id:'C999',name:'第二班',studentIds:['S999']}],
  courses:[...s.courses,{...original,id:999,classId:'C999'}]};
 s=saveExperimentTemplate(s,teacher,{title:'多班实验',references:'教材',guide:'操作',acceptance:'成果',enabled:true,rewardPoints:0});
 return {s,teacher,student,template:s.experimentTemplates.find(t=>t.title==='多班实验')};
}

test('grouped course selects separate class rosters and preserves per-class course IDs',()=>{
 const {s,teacher,student,template}=fixture();
 const groups=experimentClassOptions(s,teacher,1);
 assert.ok(groups.some(g=>g.id==='C999'&&g.courseId===999&&g.students[0].id==='S999'));
 assert.ok(experimentMultiScheduleIssue(s,teacher,1,template.id,'2099-01-31',['C01','C999'],['S001']));
 assert.ok(experimentMultiScheduleIssue(s,teacher,1,template.id,'2099-01-31',['C01'],['S999']));
 const next=assignMultiExperiment(s,teacher,1,template.id,'2099-01-31',['C01','C999'],['S001','S999']);
 assert.notEqual(next,s);
 const assignment=next.experimentAssignments[0];
 assert.deepEqual(new Set(assignment.courseIds),new Set([1,999]));
 assert.equal(next.experimentRuns.find(r=>r.assignmentId===assignment.id&&r.studentId==='S999').courseId,999);
 assert.equal(experimentRunsFor(next,student).filter(r=>r.assignmentId===assignment.id).length,1);
 assert.ok(experimentAssignmentsFor(next,activeUser(next,'S999')).some(a=>a.id===assignment.id));
 const run=next.experimentRuns.find(r=>r.assignmentId===assignment.id&&r.studentId==='S999');
 let submitted=studentExperimentAction(next,activeUser(next,'S999'),run.id,'start');
 submitted=studentExperimentAction(submitted,activeUser(submitted,'S999'),run.id,'submit','成果');
 submitted=reviewExperiment(submitted,teacher,run.id,true,'通过');
 submitted=finalizeExperimentReview(submitted,activeUser(submitted,'A001'),run.id,true,'通过');
 assert.equal(submitted.experimentRuns.find(r=>r.id===run.id).status,'已验收');
 assert.ok(experimentRosterIssue(submitted,teacher,assignment.id,['S001']));
});
