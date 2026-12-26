import assert from 'node:assert/strict';
import test from 'node:test';
import {activeUser,unlinkCourseTeachingPlan} from '../src/identity.ts';
import {teacherQuestions,saveQuestion,removeQuestion} from '../src/course-quiz.ts';
import {classStudyReport,teacherCourseActivity,teacherQuizSummary} from '../src/class-study-analysis.ts';
import {teacherAIStudyInsightPrompt} from '../src/teacher-ai-study-insight.ts';
import {activityFixture,matchingLabelsFixture,now} from './teacher-activity-fixture.mjs';

test('single-class and shared teachers identify the same versioned point without sharing editing rights or private labels',()=>{
 const {store,teacher,shared,q}=activityFixture();
 const report=user=>classStudyReport(store,user,'C01',1,7,now);
 const single=report(teacher),both=report(shared);
 assert.deepEqual(single.knowledge,both.knowledge);
 assert.equal(single.knowledge.length,2);
 assert.equal(single.knowledge[0].point,'跨班知识点');
 assert.equal(single.knowledge[0].answered,1);
 assert.equal(single.knowledge[1].recognized,false);
 assert.doesNotMatch(JSON.stringify(single.knowledge),/PRIVATE_|COURSE_QUESTION|TEACHER_EXPLANATION/);
 const prompt=user=>teacherAIStudyInsightPrompt(store,user,store.courses[0],7,now).prompt;
 assert.equal(prompt(teacher),prompt(shared));
 assert.doesNotMatch(prompt(teacher),/跨班知识点|PRIVATE_|COURSE_QUESTION|TEACHER_EXPLANATION|S101/);
 assert.equal(classStudyReport(store,teacher,'C02',2,7,now),null);
 assert.equal(report(activeUser(store,'S101')),null);
 assert.deepEqual(teacherQuestions(store,teacher,1),[]);
 const original=teacherQuestions(store,shared,1).find(x=>x.id===q.id);
 assert.ok(original);
 assert.equal(saveQuestion(store,teacher,1,{...original,point:'修改知识点'}),store);
 assert.equal(removeQuestion(store,teacher,1,q.id),store);
 const revised=saveQuestion(store,shared,1,{...original,point:'新版知识点'});
 const oldVersion=classStudyReport(revised,teacher,'C01',1,7,now);
 assert.equal(oldVersion.knowledge.length,1);
 assert.equal(oldVersion.knowledge[0].recognized,false);
});

test('ungraded, undated and unsubmitted assignments have separate activity and historical semantics',()=>{
 const {store,teacher}=activityFixture();
 const rows=teacherCourseActivity(store,teacher,1,store.works,now);
 assert.equal(rows.get('S001').last,Date.parse(store.works[0].submittedAt));
 assert.equal(rows.get('S001').hasRecord,true);
 assert.equal(rows.get('S102').last,null);
 assert.equal(rows.get('S102').hasRecord,true);
 assert.equal(rows.get('S103').last,null);
 assert.equal(rows.get('S103').hasRecord,false);
 assert.equal(rows.get('S103').latest.length,0);
 assert.doesNotMatch(JSON.stringify([...rows.values()]),/PRIVATE_|COURSE_QUESTION|TEACHER_EXPLANATION/);
 assert.equal(rows.get('S101').last,Date.parse(store.quizAttempts[0].createdAt));
 assert.equal(rows.has('S104'),false);
 const report=classStudyReport(store,teacher,'C01',1,7,now);
 assert.equal(report.active,2);
 assert.equal(report.trend.at(-2).quizzes,2);
 assert.equal(report.trend.at(-1).submissions,1);
 assert.equal(report.submission.submitted,2);
 assert.equal(report.grades.published,0);
 assert.equal(teacherCourseActivity(store,teacher,2,store.works,now).size,0);
 assert.equal(teacherCourseActivity(store,activeUser(store,'S101'),1,store.works,now).size,0);
 assert.equal(teacherCourseActivity(unlinkCourseTeachingPlan(store,teacher,1),teacher,1,store.works,now).size,0);
});

test('same-named course labels stay separated by material and do not merge with the private bucket',()=>{
 const {store,teacher,first,second,unknown}=matchingLabelsFixture();
 const rows=teacherCourseActivity(store,teacher,1,store.works,now);
 const {points}=teacherQuizSummary(rows.get('S101').latest);
 assert.deepEqual(points,classStudyReport(store,teacher,'C01',1,7,now).knowledge);
 assert.equal(points.length,4);
 assert.equal(points.find(p=>p.material===first).accuracy,0);
 assert.equal(points.find(p=>p.material===second).accuracy,100);
 assert.equal(points.find(p=>p.point===unknown&&p.recognized).accuracy,100);
 assert.equal(points.find(p=>p.point===unknown&&!p.recognized).accuracy,0);
});

test('invalid, missing and future timestamps never manufacture activities, including normalized impossible dates',()=>{
 const {store,teacher}=activityFixture();
 const stamp=new Date(2026,2,3,12),future=new Date(stamp.getTime()+1000).toISOString();
 for(const time of [undefined,'',future,'2026-02-30T12:00:00Z','invalid','0']){
  const changed={...store,works:[{...store.works[0],submittedAt:time}],quizAttempts:[{...store.quizAttempts[0],createdAt:time}],
   serviceUsage:[{id:'service',buyerId:'S103',courseId:1,time}]};
  const r=classStudyReport(changed,teacher,'C01',1,7,stamp);
  assert.equal(r.active,0,String(time));
  assert.equal(r.quiz.answered,0,String(time));
  assert.equal(r.submission.submitted,1);
  const rows=teacherCourseActivity(changed,teacher,1,changed.works,stamp);
  assert.ok([...rows.values()].every(x=>x.last===null&&x.questions===0));
 }
});

test('course activity uses local calendar boundaries and orders attempts by instant across offsets',()=>{
 const {store,teacher}=activityFixture();
 const a=store.quizAttempts[0];
 store.quizAttempts=[
  {...a,createdAt:'2026-12-24T00:10:00+08:00',selected:1},
  {...a,id:'later',createdAt:'2026-12-23T23:30:00Z',selected:0},
 ];
 const work=store.works[0],start=new Date(2026,11,19);
 store.works=[{...work,submittedAt:start.toISOString()},{...work,id:104,submittedAt:new Date(start.getTime()-1).toISOString()}];
 const r=classStudyReport(store,teacher,'C01',1,7,now);
 assert.equal(r.quiz.correct,1);
 assert.equal(r.pending,0);
 assert.equal(r.trend[0].submissions,1);
 assert.equal(r.trend.reduce((n,d)=>n+d.submissions,0),1);
 assert.equal(r.submission.submitted,2);
 const rows=teacherCourseActivity(store,teacher,1,store.works,now);
 assert.equal(rows.get('S001').last,start.getTime());
 assert.equal(rows.get('S101').last,Date.parse(store.quizAttempts[1].createdAt));
});
