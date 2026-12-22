import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {clearLegacyOfficialExperiments,saveExperimentTemplate,templatesFor,assignExperiment,archiveCourseExperimentTemplate,studentExperimentAction,reviewExperiment,finalizeExperimentReview,experimentClaimInfo} from '../src/experiments.ts';
import {selfExperimentCatalog,selfExperimentRuns,startSelfExperiment,saveSelfExperiment,discardSelfExperiment,selfExperimentReviewQueue,finalizeSelfExperiment} from '../src/self-experiments.ts';

const fields={title:'独立实验',references:'教材',guide:'操作步骤',acceptance:'提交结果',enabled:true};
test('teacher owns independent templates and can reuse them across authorized courses',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const teacher=activeUser(s,'T001'),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 const second={...teacher,id:'T002',name:'教师乙'};s={...s,users:[...s.users,second]};
 assert.equal(saveExperimentTemplate(s,student,fields),s);
 const created=saveExperimentTemplate(s,teacher,fields),personal=created.experimentTemplates.find(t=>t.title===fields.title);
 assert.equal(personal.ownerId,teacher.id);assert.equal(personal.courseId,undefined);
 assert.ok(templatesFor(created,teacher).some(t=>t.id===personal.id));
 assert.ok(!templatesFor(created,second).some(t=>t.id===personal.id));
 assert.ok(!templatesFor(created,admin).some(t=>t.id===personal.id));
 assert.equal(saveExperimentTemplate(created,second,{...personal,title:'篡改'}),created);
 assert.equal(saveExperimentTemplate(created,admin,{...personal,title:'篡改'}),created);
 assert.equal(archiveCourseExperimentTemplate(created,second,personal.id),created);
 const assigned=assignExperiment(created,teacher,1,personal.id,'2099-01-31');
 assert.notEqual(assigned,created);
 assert.equal(assigned.experimentAssignments[0].templateId,personal.id);
 assert.equal(assigned.experimentAssignments[0].courseId,1);
 const reused=assignExperiment(assigned,teacher,3,personal.id,'2099-02-01');assert.notEqual(reused,assigned);assert.equal(reused.experimentAssignments[0].courseId,3);
 assert.equal(clearLegacyOfficialExperiments({...created,officialExperimentsCleared:false}).experimentTemplates.some(t=>t.id===personal.id),true);
 const archived=archiveCourseExperimentTemplate(assigned,teacher,personal.id);
 assert.ok(!templatesFor(archived,teacher).some(t=>t.id===personal.id));
 assert.equal(archived.experimentAssignments[0].title,fields.title);
});
test('self practice uses only enabled official projects and stays private without points',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=saveExperimentTemplate(s,admin,{...fields,title:'官方实验'});
 const official=s.experimentTemplates.find(t=>t.title==='官方实验');
 s=saveExperimentTemplate(s,teacher,fields);
 const personal=s.experimentTemplates.find(t=>t.ownerId===teacher.id);
 const other={...student,id:'S002',name:'学生乙'};s={...s,users:[...s.users,other]};
 assert.deepEqual(selfExperimentCatalog(s,student).map(t=>t.id),[official.id]);
 assert.equal(startSelfExperiment(s,student,personal.id),s);
 assert.notEqual(startSelfExperiment(s,teacher,official.id),s);
 const started=startSelfExperiment(s,student,official.id),run=selfExperimentRuns(started,student)[0];
 assert.equal(startSelfExperiment(started,student,official.id),started);
 assert.equal(selfExperimentRuns(started,other).length,0);
 assert.equal(saveSelfExperiment(started,other,run.id,'越权'),started);
 assert.equal(saveSelfExperiment(started,student,run.id,'',true),started);
 const saved=saveSelfExperiment(started,student,run.id,'操作记录');
 assert.equal(discardSelfExperiment(saved,other,run.id),saved);
 const discarded=discardSelfExperiment(saved,student,run.id);assert.equal(selfExperimentRuns(discarded,student)[0].status,'已放弃');assert.equal(startSelfExperiment(discarded,student,official.id),discarded);
 const completed=saveSelfExperiment(saved,student,run.id,'完成记录',true);
 assert.equal(selfExperimentRuns(completed,student)[0].status,'已完成');
 assert.equal(saveSelfExperiment(completed,student,run.id,'修改'),completed);
 assert.equal(discardSelfExperiment(completed,student,run.id),completed);
 assert.deepEqual(completed.personal,s.personal);
});

test('official archive requires management permission and preserves published snapshots',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:true});
 const template=s.experimentTemplates.find(t=>t.title===fields.title);
 assert.equal(archiveCourseExperimentTemplate(s,teacher,template.id),s);
 const assigned=assignExperiment(s,teacher,1,template.id,'2099-01-31');
 assert.notEqual(assigned,s);
 const archived=archiveCourseExperimentTemplate(assigned,admin,template.id);
 assert.ok(!templatesFor(archived,admin).some(t=>t.id===template.id));
 assert.equal(archived.experimentAssignments[0].title,fields.title);
});
test('teacher-only official projects can be assigned but cannot be started independently',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:true});
 const project=s.experimentTemplates.find(t=>t.title===fields.title);
 assert.equal(project.teacherOnly,true);
 assert.ok(templatesFor(s,teacher).some(t=>t.id===project.id));
 assert.ok(!selfExperimentCatalog(s,student).some(t=>t.id===project.id));
 assert.equal(startSelfExperiment(s,student,project.id),s);
 const assigned=assignExperiment(s,teacher,1,project.id,'2099-01-31');
 assert.notEqual(assigned,s);
 const shared=saveExperimentTemplate(assigned,admin,{...project,teacherOnly:false});
 assert.ok(selfExperimentCatalog(shared,student).some(t=>t.id===project.id));
 const started=startSelfExperiment(shared,student,project.id),run=selfExperimentRuns(started,student)[0];
 assert.notEqual(started,shared);
 const restricted=saveExperimentTemplate(started,admin,{...project,teacherOnly:true});
 assert.ok(!templatesFor(restricted,student).some(t=>t.id===project.id));
 assert.equal(startSelfExperiment(restricted,student,project.id),restricted);
 assert.notEqual(saveSelfExperiment(restricted,student,run.id,'继续已有练习',true),restricted);
 const revised=saveExperimentTemplate(restricted,admin,{...fields,id:project.id});
 assert.equal(revised.experimentTemplates.find(t=>t.id===project.id).teacherOnly,true);
 const stopped=saveExperimentTemplate(shared,admin,{...project,enabled:false,teacherOnly:false});
 assert.ok(!selfExperimentCatalog(stopped,student).some(t=>t.id===project.id));
 assert.equal(assignExperiment(stopped,teacher,1,project.id,'2099-02-01'),stopped);
 assert.equal(stopped.experimentAssignments[0].title,fields.title);
});

test('teacher assigns only selected authorized students and cannot claim twice',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const second={...student,id:'S002',name:'学生乙',studentNumber:'2026010999'};
 const course=s.courses.find(c=>c.id===1);
 s={...s,users:[...s.users,second],classes:s.classes.map(c=>c.id===course.classId?{...c,studentIds:[...c.studentIds,second.id]}:c)};
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:true});
 const t=s.experimentTemplates.find(t=>t.title===fields.title);
 assert.equal(assignExperiment(s,teacher,1,t.id,'2099-03-01',[]),s);
 assert.equal(assignExperiment(s,teacher,1,t.id,'2099-03-01',['outside']),s);
 const first=assignExperiment(s,teacher,1,t.id,'2099-03-01',[student.id]);
 assert.deepEqual(first.experimentRuns.filter(r=>r.assignmentId===first.experimentAssignments[0].id).map(r=>r.studentId),[student.id]);
 assert.equal(assignExperiment(first,teacher,1,t.id,'2099-03-01',[student.id]),first);
 const next=assignExperiment(first,teacher,1,t.id,'2099-03-01',[second.id]);
 assert.equal(next,first);
});

test('official claims enforce distinct teachers and per-teacher student limits',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const t2={...teacher,id:'T002',name:'教师乙'},t3={...teacher,id:'T003',name:'教师丙'},s2={...student,id:'S002',name:'学生乙'};
 const course=s.courses.find(c=>c.id===1),teachers=[teacher.id,t2.id,t3.id];
 s={...s,users:[...s.users,t2,t3,s2],courses:s.courses.map(c=>c.id===1?{...c,teacherIds:teachers}:c),
  classes:s.classes.map(c=>c.id===course.classId?{...c,teacherIds:teachers,studentIds:[...c.studentIds,s2.id]}:c),
  personal:{...s.personal,[t2.id]:{...s.personal[teacher.id]},[t3.id]:{...s.personal[teacher.id]},[s2.id]:{...s.personal[student.id]}}};
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:true,claimLimit:2,studentsPerTeacher:1,rewardPoints:20,teacherRewardPoints:50});
 const t=s.experimentTemplates.find(t=>t.title===fields.title);
 assert.equal(assignExperiment(s,teacher,1,t.id,'2099-03-01',[student.id,s2.id]),s);
 const first=assignExperiment(s,teacher,1,t.id,'2099-03-01',[student.id]);
 assert.notEqual(first,s);
 assert.equal(assignExperiment(first,teacher,1,t.id,'2099-04-01',[s2.id]),first);
 const second=assignExperiment(first,t2,1,t.id,'2099-03-01',[s2.id]);
 assert.notEqual(second,first);
 assert.equal(experimentClaimInfo(second,t,t3.id).remaining,0);
 assert.equal(saveExperimentTemplate(second,admin,{...t,claimLimit:1}),second);
 assert.equal(assignExperiment(second,t3,1,t.id,'2099-03-01',[student.id]),second);
});

test('platform pays students on approval and teacher once after all selected students pass',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const other={...student,id:'S002',name:'学生乙'},course=s.courses.find(c=>c.id===1);
 s={...s,users:[...s.users,other],personal:{...s.personal,[other.id]:{...s.personal[student.id]}},
 classes:s.classes.map(c=>c.id===course.classId?{...c,studentIds:[...c.studentIds,other.id]}:c)};
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:true,rewardPoints:20,teacherRewardPoints:50});
 const t=s.experimentTemplates.find(t=>t.title===fields.title);
 const teacherBalance=s.personal[teacher.id].points,studentBalance=s.personal[student.id].points;
 s=assignExperiment(s,teacher,1,t.id,'2099-03-01',[student.id,other.id]);
 const runs=s.experimentRuns.filter(r=>r.assignmentId===s.experimentAssignments[0].id);
 for(const run of runs){const u=run.studentId===student.id?student:other;s=studentExperimentAction(s,u,run.id,'start');s=studentExperimentAction(s,u,run.id,'submit','成果');}
 const first=finalizeExperimentReview(reviewExperiment(s,teacher,runs[0].id,true,'通过'),admin,runs[0].id,true,'终验通过');
 assert.equal(first.personal[teacher.id].points,teacherBalance);
 assert.equal(first.personal[runs[0].studentId].points,studentBalance+20);
 const returned=reviewExperiment(first,teacher,runs[1].id,false,'补充');
 assert.equal(returned.personal[teacher.id].points,teacherBalance);
 const submitted=studentExperimentAction(returned,runs[1].studentId===student.id?student:other,runs[1].id,'submit','补充成果');
 const complete=finalizeExperimentReview(reviewExperiment(submitted,teacher,runs[1].id,true,'通过'),admin,runs[1].id,true,'终验通过');
 assert.equal(complete.personal[teacher.id].points,teacherBalance+50);
 assert.equal(complete.personal[teacher.id].ledger.filter(l=>l.grantId==='exp-teacher-reward:'+s.experimentAssignments[0].id).length,1);
 assert.equal(reviewExperiment(complete,teacher,runs[1].id,true,'重复'),complete);
});import {experimentAssignmentsFor,experimentRosterIssue,updateExperimentRoster,pendingExperimentDeadline,updateExperimentDeadline} from '../src/experiments.ts';

test('official roster edits are bounded, audited and locked after work starts',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const other={...student,id:'S002',name:'学生乙'},peer={...teacher,id:'T002',name:'教师乙'},course=s.courses.find(c=>c.id===1);
 s={...s,users:[...s.users,other,peer],personal:{...s.personal,[other.id]:{...s.personal[student.id]},[peer.id]:{...s.personal[teacher.id]}},
 courses:s.courses.map(c=>c.id===1?{...c,teacherIds:[teacher.id,peer.id]}:c),
 classes:s.classes.map(c=>c.id===course.classId?{...c,teacherIds:[teacher.id,peer.id],studentIds:[...c.studentIds,other.id]}:c)};
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:true,studentsPerTeacher:1,teacherRewardPoints:50});
 const t=s.experimentTemplates.find(t=>t.title===fields.title);
 s=assignExperiment(s,teacher,1,t.id,'2099-03-01',[student.id]);
 const a=s.experimentAssignments[0],run=s.experimentRuns.find(r=>r.assignmentId===a.id);
 assert.ok(!experimentAssignmentsFor(s,peer).some(x=>x.id===a.id));
 assert.equal(pendingExperimentDeadline(s,peer,a.id),0);
 assert.equal(updateExperimentDeadline(s,peer,a.id,'2099-04-01'),s);
 assert.equal(updateExperimentRoster(s,peer,a.id,[other.id]),s);
 assert.equal(updateExperimentRoster(s,teacher,a.id,[student.id,other.id]),s);
 assert.equal(updateExperimentRoster(s,teacher,a.id,[]),s);
 const edited=updateExperimentRoster(s,teacher,a.id,[other.id]);
 assert.notEqual(edited,s);
 assert.deepEqual(edited.experimentAssignments[0].rosterHistory[0].added,[other.id]);
 assert.deepEqual(edited.experimentAssignments[0].rosterHistory[0].removed,[student.id]);
 assert.ok(!edited.experimentRuns.some(r=>r.id===run.id));
 const nextRun=edited.experimentRuns.find(r=>r.assignmentId===a.id);
 const started=studentExperimentAction(edited,other,nextRun.id,'start');
 assert.equal(updateExperimentRoster(started,teacher,a.id,[student.id]),started);
});

test('open projects reward independent teachers and students only after platform review once',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:false,openRewardPoints:12.5,openClaimLimit:2});
 const t=s.experimentTemplates.find(x=>x.title===fields.title);
 s=startSelfExperiment(s,student,t.id);s=startSelfExperiment(s,teacher,t.id);
 const sr=selfExperimentRuns(s,student)[0],tr=selfExperimentRuns(s,teacher)[0];
 const initial=s.personal[student.id].points,teacherPoints=s.personal[teacher.id].points;
 s=saveSelfExperiment(s,student,sr.id,'学生成果',true);s=saveSelfExperiment(s,teacher,tr.id,'教师成果',true);
 assert.equal(selfExperimentRuns(s,student)[0].status,'待平台终验');
 assert.equal(s.personal[student.id].points,initial);
 assert.equal(selfExperimentReviewQueue(s,teacher).length,0);
 assert.equal(finalizeSelfExperiment(s,teacher,sr.id,true,'通过'),s);
 s=finalizeSelfExperiment(s,admin,sr.id,false,'补充证据');
 assert.equal(selfExperimentRuns(s,student)[0].status,'需补充');
 s=saveSelfExperiment(s,student,sr.id,'补充成果',true);
 s=finalizeSelfExperiment(s,admin,sr.id,true,'通过');
 s=finalizeSelfExperiment(s,admin,tr.id,true,'通过');
 assert.equal(s.personal[student.id].points,initial+12.5);
 assert.equal(s.personal[teacher.id].points,teacherPoints+12.5);
 assert.equal(finalizeSelfExperiment(s,admin,sr.id,true,'重复'),s);
 assert.equal(startSelfExperiment(s,student,t.id),s);
 assert.equal(startSelfExperiment(s,teacher,t.id),s);
});

test('open projects share a unique-person claim limit and keep abandoned claims',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const other={...student,id:'S002',name:'学生乙'};s={...s,users:[...s.users,other]};
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:false,openRewardPoints:0,openClaimLimit:2});
 const t=s.experimentTemplates.find(x=>x.title===fields.title);
 const first=startSelfExperiment(s,student,t.id);assert.notEqual(first,s);
 const second=startSelfExperiment(first,teacher,t.id);assert.notEqual(second,first);
 assert.equal(startSelfExperiment(second,other,t.id),second);
 assert.equal(startSelfExperiment(second,student,t.id),second);
 assert.equal(saveExperimentTemplate(second,admin,{...t,openClaimLimit:1}),second);
 const run=selfExperimentRuns(second,student)[0],abandoned=discardSelfExperiment(second,student,run.id);
 assert.equal(selfExperimentRuns(abandoned,student)[0].status,'已放弃');
 assert.equal(startSelfExperiment(abandoned,student,t.id),abandoned);
 assert.equal(startSelfExperiment(abandoned,other,t.id),abandoned);
 const unlimited=saveExperimentTemplate(abandoned,admin,{...t,openClaimLimit:0});
 assert.notEqual(startSelfExperiment(unlimited,other,t.id),unlimited);
});

test('open official projects cannot be assigned by a teacher',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=saveExperimentTemplate(s,admin,{...fields,teacherOnly:false,openRewardPoints:10,openClaimLimit:3});
 const t=s.experimentTemplates.find(x=>x.title===fields.title);
 assert.equal(assignExperiment(s,teacher,1,t.id,'2099-03-01',[student.id]),s);
});
