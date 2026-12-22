import {officialExperiments as assignmentFixtureTemplates} from '../src/experiments.ts';
// These legacy fixtures exercise teacher-assigned experiments.
for(const t of assignmentFixtureTemplates)t.teacherOnly=true;
import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,publishAssignment,setCourseTeachingStatus} from '../src/identity.ts';
import {pendingAssignmentGroup,updateAssignmentDeadline,localDateTime} from '../src/assignment-deadline.ts';
import {assignExperiment,pendingExperimentDeadline,updateExperimentDeadline} from '../src/experiments.ts';

test('deadline changes are scoped to unsubmitted records of one assignment',()=>{
 const base=seedStore(),teacher=activeUser(base,'T001'),student=activeUser(base,'S001');
 const s={...base,users:[...base.users,{...student,id:'S002'}],classes:base.classes.map(c=>c.id==='C01'?{...c,studentIds:[...c.studentIds,'S002']}:c)};
 const next=publishAssignment(s,teacher,1,'延期测试','题目',{dueAt:'2099-01-01T12:00:00Z'});
 const group=next.works.filter(w=>w.title==='延期测试'),id=group[0].id;
 assert.ok(group.length>=2);
 const mixed={...next,works:next.works.map(w=>w.id===group[1].id?{...w,status:'待批阅'}:w)};
 assert.equal(pendingAssignmentGroup(mixed,teacher,id).length,group.length-1);
 assert.equal(updateAssignmentDeadline(mixed,student,id,'2099-02-01T12:00:00Z'),mixed);
 assert.equal(updateAssignmentDeadline(mixed,teacher,id,'2000-01-01T00:00:00Z'),mixed);
 const extended=updateAssignmentDeadline(mixed,teacher,id,'2099-02-01T12:00:00Z');
 assert.equal(extended.works.find(w=>w.id===id).dueAt,'2099-02-01T12:00:00.000Z');
 assert.equal(extended.works.find(w=>w.id===group[1].id).dueAt,group[1].dueAt);
 const cleared=updateAssignmentDeadline(extended,teacher,id,'');
 assert.equal(cleared.works.find(w=>w.id===id).dueAt,undefined);
 const ended=setCourseTeachingStatus(cleared,teacher,1,'已结束');
 assert.equal(updateAssignmentDeadline(ended,teacher,id,'2099-03-01T12:00:00Z'),ended);
 assert.equal(localDateTime('invalid'),'');
});

test('experiment deadline adjustment requires an authorized teacher and unfinished runs',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const arranged=assignExperiment(s,teacher,1,'E02','2099-01-01');
 const a=arranged.experimentAssignments.find(x=>x.templateId==='E02'&&x.courseId===1);
 assert.ok(pendingExperimentDeadline(arranged,teacher,a.id)>0);
 assert.equal(updateExperimentDeadline(arranged,student,a.id,'2099-02-01'),arranged);
 assert.equal(updateExperimentDeadline(arranged,teacher,a.id,'2000-01-01'),arranged);
 const changed=updateExperimentDeadline(arranged,teacher,a.id,'2099-02-01');
 const updated=changed.experimentAssignments.find(x=>x.id===a.id);
 assert.equal(updated.dueDate,'2099-02-01');
 assert.equal(updated.deadlineHistory[0].from,'2099-01-01');
 const ended=setCourseTeachingStatus(changed,teacher,1,'已结束');
 assert.equal(updateExperimentDeadline(ended,teacher,a.id,'2099-03-01'),ended);
});
