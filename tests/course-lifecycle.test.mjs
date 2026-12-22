import {officialExperiments as assignmentFixtureTemplates} from '../src/experiments.ts';
// These legacy fixtures exercise teacher-assigned experiments.
for(const t of assignmentFixtureTemplates)t.teacherOnly=true;
import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,addCourse,setCourseTeachingStatus,updateCourseInformation,publishAssignment,updateScoped} from '../src/identity.ts';
import {coursePhase,submissionIssue,validTeachingDates,courseReminder,pendingCourseWork,studentWorkStatus,actionableWork,experimentSubmissionIssue} from '../src/course-lifecycle.ts';
import {submitAssignmentItems,gradeAssignmentItems} from '../src/assignment-items.ts';
import {assignExperiment,studentExperimentAction,reviewExperiment,finalizeExperimentReview} from '../src/experiments.ts';

test('course transitions are authorized, sequential and audited',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const created=addCourse(s,teacher,'C01','生命周期课程'),id=created.courses.at(-1).id;
 assert.equal(coursePhase(created.courses.at(-1)),'未开始');
 assert.equal(setCourseTeachingStatus(created,student,id,'进行中'),created);
 assert.equal(setCourseTeachingStatus(created,teacher,id,'已结束'),created);
 const active=setCourseTeachingStatus(created,teacher,id,'进行中');
 const ended=setCourseTeachingStatus(active,teacher,id,'已结束');
 const reopened=setCourseTeachingStatus(ended,teacher,id,'进行中');
 assert.equal(reopened.courses.at(-1).teachingHistory.length,3);
 assert.equal(reopened.courses.at(-1).teachingHistory[2].actorId,teacher.id);
 assert.equal(setCourseTeachingStatus(ended,teacher,id,'未开始'),ended);
});

test('planned dates are validated and remind without changing status',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),c=s.courses.find(c=>c.id===3);
 const input={name:c.name,academicYear:c.academicYear,semester:c.semester,courseIntro:'介绍',teachingStatus:'未开始'};
 assert.equal(validTeachingDates('2026-02-30',''),false);
 assert.equal(validTeachingDates('2027-02-01','2027-01-01'),false);
 assert.equal(updateCourseInformation(s,teacher,c.id,{...input,teachingStatus:'已结束'}),s);
 assert.equal(updateCourseInformation(s,teacher,c.id,{...input,teachingStartDate:'2027-02-01',teachingEndDate:'2027-01-01'}),s);
 const next=updateCourseInformation(s,teacher,c.id,{...input,teachingStartDate:'2026-01-01'});
 const updated=next.courses.find(x=>x.id===c.id);
 assert.match(courseReminder(updated,'2026-12-20'),/开课/);
 assert.equal(coursePhase(updated),'未开始');
 assert.match(submissionIssue(updated),/尚未开课/);
 assert.match(submissionIssue(s.courses[0],'2000-01-01T00:00:00Z'),/截止/);
});

test('publishing and submitting follow course phase while grading remains available',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const id=3,prepared=publishAssignment(s,teacher,id,'预备作业','题目',{questions:[{question:'题目',max:100}]});
 assert.notEqual(prepared,s);
 const work=prepared.works.find(w=>w.courseId===id&&w.title==='预备作业'&&w.studentId===student.id);
 assert.ok(work);
 const answers={[work.items[0].id]:'答案'};
 assert.equal(submitAssignmentItems(prepared,student,work.id,answers),prepared);
 const active=setCourseTeachingStatus(prepared,teacher,id,'进行中');
 const submitted=submitAssignmentItems(active,student,work.id,answers);
 assert.notEqual(submitted,active);
 const ended=setCourseTeachingStatus(submitted,teacher,id,'已结束');
 assert.equal(publishAssignment(ended,teacher,id,'新作业','题目'),ended);
 const graded=gradeAssignmentItems(ended,teacher,work.id,{[work.items[0].id]:{awarded:100,comment:'',releaseAnswer:false}},'');
 assert.equal(graded.works.find(w=>w.id===work.id).status,'待发布');
 assert.ok(pendingCourseWork(graded.works,graded.experimentRuns||[],id).unpublished);
});

test('experiment submissions stop at closure and teacher can still review',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const arranged=assignExperiment(s,teacher,1,'E02','2099-12-31');
 assert.notEqual(arranged,s);
 const assignment=arranged.experimentAssignments.find(a=>a.courseId===1&&a.templateId==='E02');
 const run=arranged.experimentRuns.find(r=>r.assignmentId===assignment.id&&r.studentId===student.id);
 const started=studentExperimentAction(arranged,student,run.id,'start');
 const submitted=studentExperimentAction(started,student,run.id,'submit','成果');
 const ended=setCourseTeachingStatus(submitted,teacher,1,'已结束');
 assert.equal(assignExperiment(s,teacher,1,'E03','2000-01-01'),s);
 assert.equal(assignExperiment(ended,teacher,1,'E03','2099-12-31'),ended);
 assert.equal(studentExperimentAction(ended,student,run.id,'submit','修改'),ended);
 const reviewed=finalizeExperimentReview(reviewExperiment(ended,teacher,run.id,true,'合格'),activeUser(ended,'A001'),run.id,true,'终验合格');
 assert.equal(reviewed.experimentRuns.find(r=>r.id===run.id).status,'已验收');
});

test('student pending indicators exclude unavailable and expired work',()=>{
 const s=seedStore(),active=s.courses.find(c=>c.id===1),planned=s.courses.find(c=>c.id===3);
 const work={status:'待提交'},ended={...active,teachingStatus:'已结束'};
 assert.equal(studentWorkStatus(work,planned),'待开课');
 assert.equal(studentWorkStatus(work,ended),'已关闭');
 assert.equal(studentWorkStatus({...work,dueAt:'2000-01-01T00:00:00Z'},active),'已截止');
 assert.equal(actionableWork(work,active),true);
 assert.equal(actionableWork(work,ended),false);
 assert.equal(studentWorkStatus({status:'待发布'},active),'待出成绩');
 assert.match(experimentSubmissionIssue(active,'2000-01-01'),/截止/);
});
