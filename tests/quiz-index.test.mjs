import test from 'node:test';
import assert from 'node:assert/strict';
import {activityFixture,now} from './teacher-activity-fixture.mjs';
import {accountChanges} from '../src/account-records.ts';
import {activeUser} from '../src/identity.ts';
import {buildQuizIndex,extendQuizIndex,quizView,quizAttemptCount,quizActivity,compactProgress,portableProgress,studioRunCount} from '../src/quiz-index.ts';
import {visibleQuizAttempts,submitQuiz,quizSummary} from '../src/course-quiz.ts';
import {classStudyReport,teacherCourseActivity} from '../src/class-study-analysis.ts';
import {materialReferenceCount} from '../src/course-materials.ts';
import {courseResetSummary,resetCourseTestData} from '../src/course-test-reset.ts';
import {courseReferenceLabels} from '../src/course-deletion.ts';
import {buildQuizReferences,extendQuizReferences,attachQuizReferences,quizReferenceCount,withoutQuizReferences} from '../src/quiz-index.ts';
import {reviewRows} from '../src/study-review.ts';
import {studyEvidence,studentLearningSummary} from '../src/study-evidence.ts';
import {updateStudioProgress} from '../src/studio-tasks.ts';
import {artifactSources} from '../src/learning-artifacts.ts';

const day=n=>new Date(2026,11,24-n,12).toISOString();
const sum=rows=>rows.reduce((total,row)=>total+(row.count??1),0);
const countQuizzes=e=>sum(e.events.filter(row=>row.kind==='自测'));

test('100000 course attempts retain exact daily totals and review counts without mounting earlier submissions',()=>{
 const {store,teacher}=activityFixture(),student=activeUser(store,'S101');
 const base=store.quizAttempts[0],days=[day(0),day(1)];
 const rows=Array.from({length:100000},(_,i)=>({...base,id:'q'+i,createdAt:days[i%2],selected:i%3===0?0:1}));
 const index=buildQuizIndex(rows),view=quizView(index);
 assert.equal(view.length,2);
 assert.equal(index.count,rows.length);
 assert.ok(JSON.stringify(index).length<5000);
 assert.equal(view.reduce((n,row)=>n+quizAttemptCount(row),0),rows.length);
 assert.equal(sum(view.flatMap(quizActivity)),rows.length);
 const s={...store,quizAttempts:structuredClone(view)};
 assert.equal(courseResetSummary(s).attempts,rows.length);
 assert.equal(materialReferenceCount(s,1,base.material),materialReferenceCount({...s,quizAttempts:[]},1,base.material)+rows.length);
 const report=classStudyReport(s,teacher,'C01',1,7,now);
 assert.equal(report.trend.reduce((n,d)=>n+d.quizzes,0),rows.length);
 assert.equal(report.quiz.answered,1);
 assert.equal(report.quiz.correct,1);
 assert.equal(countQuizzes(studentLearningSummary(s,student,[1])),rows.length);
 assert.equal(reviewRows(s,student,student.id,[1]).find(a=>a.quizId===base.questionId).status,'已通过自测');
 assert.equal(visibleQuizAttempts(s,activeUser(s,'S001'),1).length,0);
});

test('immutable prepends preserve timestamp order, stable ties and current versus historical question versions',()=>{
 const {store,teacher}=activityFixture(),student=activeUser(store,'S101');
 const [base,...other]=store.quizAttempts;
 const old=[{...base,id:'past',createdAt:day(2)},...other];
 const fresh=[
  {...base,id:'first',selected:1,createdAt:day(0)},
  {...base,id:'second',selected:0,createdAt:day(0)},
  {...base,id:'latest-clock',selected:0,version:2,material:'v2',createdAt:now.toISOString()},
  {...base,id:'invalid',createdAt:'2026-12-33T00:00:00Z'},
  {...base,id:'future',createdAt:'2099-01-01T00:00:00Z'},
  {...base,id:'bad-option',selected:5,createdAt:day(0)},
 ];
 const prior=buildQuizIndex(old),snapshot=structuredClone(prior);
 const updated=extendQuizIndex(prior,fresh);
 assert.deepEqual(prior,snapshot);
 assert.deepEqual(updated,buildQuizIndex([...fresh,...old]));
 const full={...store,quizAttempts:[...fresh,...old]},s={...store,quizAttempts:quizView(updated)};
 assert.equal(s.quizAttempts[0].id,'first');
 const reports=value=>({
  report:classStudyReport(value,teacher,'C01',1,7,now),
  wrong:reviewRows(value,student,student.id,[1]),
  snapshot:artifactSources(value,student).filter(a=>a.kind==='自测报告'),
  knowledge:studentLearningSummary(value,student,[1]).knowledge
 });
 assert.deepEqual(reports(s),reports(full));
 const next=submitQuiz(s,student,1,base.questionId,base.version,0,'prepend');
 assert.equal(next.quizAttempts[0].id,'prepend');
 assert.ok(s.quizAttempts.every((a,i)=>a===next.quizAttempts[i+1]));
 assert.equal(submitQuiz(next,student,1,base.questionId,base.version,0,'prepend'),next);
});

function studioFixture(){
 const {store,teacher}=activityFixture(),student=activeUser(store,'S101');
 const source=store.courses[0].materials[0];
 const quiz=[0,1].map(i=>({question:'问题'+i,options:['A','B','C'],answer:'A',source,label:'第 1 页'}));
 const article={id:'quiz',kind:'自测题',courseId:1,content:'quiz',materials:[source],studio:{kind:'自测题',cards:[],quiz}};
 store.quizAttempts=[];
 const withProgress=progress=>({...store,personal:{...store.personal,S101:{...store.personal.S101,learningArtifacts:[{...article,studyProgress:progress}]}}});
 return {student,teacher,withProgress};
}

test('Studio compacts partial retries by question, reconstructs wrong answers and never double-counts a pending retry',()=>{
 const {student,teacher,withProgress}=studioFixture();
 const quizHistory=[
  {id:'1',answers:{0:'B',1:'A'},createdAt:day(2)},
  {id:'2',answers:{0:'C'},createdAt:day(1)},
  {id:'3',answers:{0:'C',1:'B'},createdAt:day(0)},
  {id:'4',answers:{0:'A'},createdAt:day(0)}
 ];
 const p={answers:{0:'A',1:'B'},mastered:[],updatedAt:day(0),quizHistory};
 const compact=compactProgress(p);
 assert.equal(studioRunCount(compact),4);
 assert.ok(compact.quizHistory.length<quizHistory.length);
 const reports=value=>{
  const s=withProgress(value),e=studyEvidence(s,student,student.id,1);
  return {review:reviewRows(s,student,student.id,[1]),events:countQuizzes(e),answers:quizSummary(e.attempts).answered,
   study:classStudyReport(s,teacher,'C01',1,7,now),last:teacherCourseActivity(s,teacher,1,s.works,now).get(student.id).last};
 };
 assert.equal(reports(compact).events,6);
 assert.deepEqual(reports(compact),reports(p));
 const next=updateStudioProgress(withProgress(compact),student,'quiz',{partial:true,answers:{1:'A'}});
 const pending=next.personal.S101.learningArtifacts[0].studyProgress;
 assert.ok(compact.quizHistory.every((r,i)=>pending.quizHistory[i]===r));
 const added=pending.quizHistory.at(-1);
 assert.deepEqual(added.answers,{1:'A'});
 assert.deepEqual(pending.answers,{0:'A',1:'A'});
 assert.equal(studioRunCount(pending),5);
 const rebuilt=compactProgress(pending,[added]);
 assert.equal(countQuizzes(studyEvidence(next,student,student.id,1)),7);
 assert.equal(countQuizzes(studyEvidence(withProgress(rebuilt),student,student.id,1)),7);
 assert.equal(studioRunCount(rebuilt),5);
 const portable=portableProgress({...rebuilt,quizHistory:[...quizHistory,added]});
 assert.deepEqual(compactProgress(portable),rebuilt);
 assert.ok(!Object.hasOwn(portable,'__studioStats'));
 assert.equal(portable.quizHistory.length,5);
});

test('Studio preserves the first legacy answers once and indexes 100000 retries with a bounded number of representatives',()=>{
 const {student,withProgress}=studioFixture();
 const old={answers:{0:'B'},updatedAt:day(0),mastered:[]};
 const next=updateStudioProgress(withProgress(old),student,'quiz',{partial:true,answers:{0:'A'}});
 const p=next.personal.S101.learningArtifacts[0].studyProgress;
 assert.equal(p.quizHistory.length,2);
 assert.deepEqual(p.quizHistory[0].answers,{0:'B'});
 const date=day(0);
 const quizHistory=Array.from({length:100000},(_,i)=>({id:'trial-'+i,answers:{0:i%2?'A':'B'},createdAt:date}));
 const compact=compactProgress({...p,quizHistory});
 assert.equal(compact.quizHistory.length,2);
 assert.ok(JSON.stringify(compact).length<5000);
 assert.equal(studioRunCount(compact),quizHistory.length);
 assert.equal(countQuizzes(studyEvidence(withProgress(compact),student,student.id,1)),quizHistory.length);
});

test('multiple Studio submissions before a durable write append only the new runs and retain every earlier count',()=>{
 const {student,withProgress}=studioFixture();
 const p=compactProgress({answers:{0:'B'},mastered:[],updatedAt:day(0),
  quizHistory:[0,1,2].map(i=>({id:String(i),answers:{0:'B'},createdAt:day(2-i)}))});
 const key='progress:["S101","quiz"]';
 const cells=new Map([[key,{key,value:p,tag:'initial'}]]);
 let view=withProgress(p),total=3;
 const events=[];
 for(const answer of ['A','B','B','A']){
  const next=updateStudioProgress(view,student,'quiz',{partial:true,answers:{0:answer}});
  const patch=accountChanges(view,next,cells).find(item=>item.key===key);
  assert.equal(patch.history.rows.length,1);
  assert.deepEqual(patch.history.rows[0].answers,{0:answer});
  events.push(patch.history.rows[0].id);
  cells.set(key,{key,tag:events.at(-1),value:patch.value});
  total++;
  assert.equal(studioRunCount(patch.value),total);
  assert.equal(countQuizzes(studyEvidence(withProgress(patch.value),student,student.id,1)),total);
  view=next;
 }
 assert.equal(new Set(events).size,events.length);
});

test('an imported projection cannot supply counts or stand in for complete course attempts',()=>{
 const {store}=activityFixture();
 const base=store.quizAttempts[0];
 const falseRow={...base,__quizStats:{count:99999,days:{}}};
 assert.throws(()=>buildQuizIndex([falseRow]));
 const index=buildQuizIndex([base]);
 assert.throws(()=>extendQuizIndex(index,[falseRow]));
 assert.equal(index.count,1);
});

test('course deletion and material references include former students without exposing or double-counting their answers',()=>{
 const {store}=activityFixture();
 const a=store.quizAttempts[0],student=activeUser(store,a.studentId),admin=activeUser(store,'A001');
 const former={...a,studentId:'former-owner',id:'private-trial',question:'private-question',questionId:'private-id',explanation:'private-explanation'};
 const visible=buildQuizReferences([a]),prior=buildQuizReferences([former]);
 const hidden=extendQuizReferences(prior,[{...former,id:'other-id'},{...former,id:'other-material',material:'elsewhere'}]);
 assert.equal(prior.count,1);
 assert.equal(hidden.count,3);
 assert.deepEqual(hidden.courses,{'1':3});
 assert.deepEqual(hidden.materials,{[JSON.stringify([1,a.material])]:2,'[1,"elsewhere"]':1});
 assert.doesNotMatch(JSON.stringify(hidden),/former-owner|private-|other-id|PRIVATE_ANSWER_SNAPSHOT/);
 const view={...store,quizAttempts:quizView(buildQuizIndex([a]))};
 const plain=JSON.stringify(view),baseline=materialReferenceCount({...view,quizAttempts:[]},1,a.material);
 attachQuizReferences(view,visible);
 attachQuizReferences(view,hidden);
 assert.equal(JSON.stringify(view),plain);
 assert.equal(quizReferenceCount(view,1),4);
 assert.equal(quizReferenceCount(view,2),0);
 assert.equal(materialReferenceCount(view,1,a.material),baseline+3);
 assert.equal(courseResetSummary(view).attempts,4);
 assert.equal(visibleQuizAttempts(view,student,1).length,1);
 assert.equal(courseReferenceLabels({...view,quizAttempts:[]},1).filter(k=>k==='作答记录').length,1);
 const next=submitQuiz(view,student,1,a.questionId,a.version,0,'next');
 assert.equal(courseResetSummary(next).attempts,5);
 assert.equal(courseResetSummary(view).attempts,4);
 const rebuilt={...view,quizAttempts:[]};
 attachQuizReferences(rebuilt,hidden);
 assert.equal(quizReferenceCount(rebuilt),3);
 assert.equal(quizReferenceCount(view),4);
 assert.equal(quizReferenceCount(withoutQuizReferences(view)),1);
 assert.equal(courseResetSummary(resetCourseTestData(view,admin,'重置课程')).attempts,0);
});
