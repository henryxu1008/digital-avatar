import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classStudyReport,teacherCourseActivity} from '../src/class-study-analysis.ts';
import {studentLearningSummary} from '../src/study-evidence.ts';
import {reviewRows} from '../src/study-review.ts';
import {activeUser} from '../src/identity.ts';
import {activityFixture,now} from './teacher-activity-fixture.mjs';

test('a report reads the attempt and service history once for the whole roster',()=>{
 const {store,teacher}=activityFixture();
 const reads={quizAttempts:0,serviceUsage:0};
 const observed=new Proxy(store,{get(target,key){
  if(Object.hasOwn(reads,key))reads[key]++;
  return target[key];
 }});
 const report=classStudyReport(observed,teacher,'C01',1,7,now);
 assert.equal(report.total,4);
 assert.equal(report.quiz.answered,2);
 assert.equal(report.pending,1);
 assert.deepEqual(reads,{quizAttempts:1,serviceUsage:1});
});

test('the latest valid attempt agrees across student, teacher and review views with different offsets',()=>{
 const {store,teacher}=activityFixture(),student=activeUser(store,'S101');
 const a=store.quizAttempts[0];
 const wrong={...a,id:'earlier',createdAt:'2026-12-24T00:10:00+08:00',selected:1};
 const corrected={...a,id:'later',createdAt:'2026-12-23T23:30:00Z',selected:0};
 for(const attempts of [[wrong,corrected],[corrected,wrong]]){
  store.quizAttempts=[{...wrong,id:'missing',createdAt:''},...attempts,{...wrong,id:'invalid',createdAt:'2026-12-32T00:00:00Z'}];
  const result=studentLearningSummary(store,student,[1]);
  assert.equal(result.quiz.answered,1);
  assert.equal(result.quiz.correct,1);
  const rows=reviewRows(store,student,student.id,[1]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].status,'已通过自测');
  const summary=teacherCourseActivity(store,teacher,1,store.works,now).get(student.id);
  assert.deepEqual(summary.reviews,[{status:'已通过自测'}]);
  const report=classStudyReport(store,teacher,'C01',1,7,now);
  assert.equal(report.quiz.correct,1);
  assert.equal(report.pending,0);
 }
});
