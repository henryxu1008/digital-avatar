
import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {saveExperimentTemplate,assignExperiment,independentExperimentStudents,experimentAssignmentsFor,experimentRunsFor,experimentScheduleIssue,studentExperimentAction,reviewExperiment,finalizeExperimentReview,updateExperimentRoster,updateExperimentDeadline,experimentRewardReceipt} from '../src/experiments.ts';
import {buildPracticeGroups} from '../src/practice-statistics-data.ts';
function setup(){
 let s=seedStore();const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 const extra={...student,id:'S999',studentNumber:'S999'},outsider={...student,id:'S998',orgId:'O02'};
 s={...s,users:[...s.users,extra,outsider],personal:{...s.personal,S999:{...s.personal.S001,points:0,ledger:[]},S998:{...s.personal.S001,points:0,ledger:[]}}};
 s=saveExperimentTemplate(s,teacher,{title:'独立实验测试',references:'资料',guide:'操作',acceptance:'结果',enabled:true,rewardPoints:12.5});
 const template=s.experimentTemplates.find(t=>t.title==='独立实验测试');
 return {s,teacher,student,admin,extra,outsider,template};
}
test('teacher can assign directly outside a course, with scoped access and independent rewards',()=>{
 const f=setup();let {s,teacher,student,admin,extra,outsider,template}=f;
 assert.ok(independentExperimentStudents(s,teacher).some(u=>u.id===extra.id));
 assert.ok(!independentExperimentStudents(s,teacher).some(u=>u.id===outsider.id));
 assert.ok(experimentScheduleIssue(s,teacher,undefined,template.id,'2099-01-31',[outsider.id]));
 assert.equal(assignExperiment(s,teacher,undefined,template.id,'2099-01-31',[outsider.id]),s);
 s=assignExperiment(s,teacher,undefined,template.id,'2099-01-31',[extra.id]);
 const assignment=s.experimentAssignments[0],run=s.experimentRuns[0];
 assert.equal(assignment.courseId,undefined);assert.equal(run.courseId,undefined);
 assert.equal(experimentRunsFor(s,student).length,0);assert.equal(experimentRunsFor(s,extra).length,1);
 assert.equal(experimentAssignmentsFor(s,outsider).length,0);
 assert.ok(experimentScheduleIssue(s,teacher,undefined,template.id,'2099-01-31',[extra.id]));
 const groups=buildPracticeGroups(s.courses,s.classes,s.experimentAssignments,s.experimentRuns);
 assert.equal(groups.find(g=>g.key==='__independent').counts.assignments,1);
 s=updateExperimentDeadline(s,teacher,assignment.id,'2099-02-01');
 s=studentExperimentAction(s,extra,run.id,'start');
 s=studentExperimentAction(s,extra,run.id,'submit','实验成果');
 assert.equal(s.experimentRuns.find(r=>r.id===run.id).status,'待验收');
 const initial=reviewExperiment(s,teacher,run.id,true,'通过');
 const finished=finalizeExperimentReview(initial,admin,run.id,true,'确认');
 assert.equal(finished.experimentRuns.find(r=>r.id===run.id).status,'已验收');
 assert.equal(finished.personal[teacher.id].points,s.personal[teacher.id].points-12.5);
 assert.equal(finished.personal[extra.id].points,12.5);
 assert.equal(experimentRewardReceipt(finished,run).amount,12.5);
 assert.equal(finalizeExperimentReview(finished,admin,run.id,true,'重复'),finished);
});
test('independent roster changes are limited to the publisher before work starts',()=>{
 const f=setup();let s=assignExperiment(f.s,f.teacher,undefined,f.template.id,'2099-01-31',[f.student.id]);
 const a=s.experimentAssignments[0],r=s.experimentRuns[0];
 assert.equal(updateExperimentRoster(s,f.student,a.id,[f.extra.id]),s);
 assert.equal(updateExperimentRoster(s,f.teacher,a.id,[f.outsider.id]),s);
 s=updateExperimentRoster(s,f.teacher,a.id,[f.student.id,f.extra.id]);
 assert.equal(s.experimentRuns.length,2);
 s=studentExperimentAction(s,f.student,r.id,'start');
 assert.equal(updateExperimentRoster(s,f.teacher,a.id,[f.student.id]),s);
});
