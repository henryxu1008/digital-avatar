import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {classStudyReport} from '../src/class-study-analysis.ts';
import {courseKnowledgeGraph} from '../src/course-knowledge-graph.ts';
import {buildQuizIndex,quizView,validAnswer,needsQuizRebuild} from '../src/quiz-index.ts';
import {quizTypes,quizIsAutoGradable,quizAttemptIsCorrect,quizSummary,saveQuestion,studentQuestions,submitQuiz} from '../src/course-quiz.ts';
import {reviewRows} from '../src/study-review.ts';
import {publishAssignment} from '../src/identity.ts';
import {snapshotQuestions,studentWork} from '../src/assignment-items.ts';

const base={courseId:1,version:1,enabled:true,selfTestEnabled:true,assignmentEnabled:true,explanation:'解析',correct:0};
const types=[
 ['多选题',{options:['甲','乙','丙'],correctAnswers:[0,1]},'[2]','[0,1]','["甲","乙"]','丙','乙'],
 ['排序题',{options:['先','后'],correctAnswers:[0,1]},'[1,0]','[0,1]','["先","后"]','后','先'],
 ['连线题',{matchingLeft:['左','右'],matchingRight:['东','西'],correctAnswers:[0,1]},'[1,0]','[0,1]','["东","西"]','西','东'],
 ['填空题',{blankAnswers:[['原文','别名'],['第二空']]},'["错字","第二空"]','["别名","第二空"]','["别名","第二空"]','错字','原文'],
 ['计算题',{answer:'0.3',tolerance:0.1},'0.8','0.2','0.2','0.8','0.3'],
];
const questions=types.map(([type,fields])=>({...base,id:type,question:type,point:'知识点'+type,type,...fields}));
function fixture(){
 const s={...legacySeedStore(),quizQuestions:structuredClone(questions),quizAttempts:[],works:[]};
 return {s,teacher:s.users.find(u=>u.id==='T001'),student:s.users.find(u=>u.id==='S001'),course:s.courses.find(c=>c.id===1)};
}
const input=q=>({question:'忽略的题面',sourceQuestion:{id:q.id,version:q.version},max:100});
test('local bank references retain the actual upstream question type and reject disabled assignment use',()=>{
 const {s,course,teacher}=fixture();
 for(const q of s.quizQuestions){
  const items=snapshotQuestions(s,course,[input(q)]);
  assert.equal(items?.[0]?.type,q.type);
  assert.ok(items[0].referenceAnswer);
  assert.equal(studentWork({items,status:'待提交'}).items[0].referenceAnswer,undefined);
  q.assignmentEnabled=false;
  assert.equal(snapshotQuestions(s,course,[input(q)]),undefined);
  assert.equal(publishAssignment(s,teacher,1,'练习','题面',{sourceQuestion:input(q).sourceQuestion}),s);
 }
});
test('new and re-enabled assignment-only questions remain absent from practice, retest and both graphs',()=>{
 const {s,student,teacher}=fixture();
 const input={point:'不公开的知识点',question:'作业专用',enabled:true,selfTestEnabled:false,assignmentEnabled:true,options:['甲','乙'],correct:0,explanation:'解析'};
 let current=saveQuestion(s,teacher,1,input);
 assert.notEqual(current,s);
 const question=current.quizQuestions.find(q=>q.question===input.question);
 assert.equal(question.selfTestEnabled,false);
 current=saveQuestion(current,teacher,1,{...question,enabled:false});
 current=saveQuestion(current,teacher,1,{...question,enabled:true});
 assert.equal(current.quizQuestions.find(q=>q.id===question.id).enabled,true);
 assert.ok(!studentQuestions(current,student,1).some(q=>q.id===question.id));
 assert.equal(submitQuiz(current,student,1,question.id,1,0,'blocked'),current);
 for(const user of [student,teacher]){
  const graph=courseKnowledgeGraph(current,user,1);
  assert.ok(!graph.nodes.some(n=>n.label===question.point));
  assert.ok(graph.nodes.some(n=>n.label===questions[0].point));
 }
});
test('five upstream response shapes preserve the latest result and prior mistake after index reload',()=>{
 const {s,teacher,student,course}=fixture(),now=new Date();
 for(const [i,q] of questions.entries())for(const isCorrect of [false,true]){
  const {id,answer,...face}=q;
  s.quizAttempts.unshift({...face,id:id+isCorrect,questionId:id,expectedAnswer:answer,
   studentId:student.id,options:q.options??[],selected:-1,submittedAnswer:types[i][isCorrect?3:2],
   isCorrect,createdAt:new Date(+now-(isCorrect?1000:2000)).toISOString()});
 }
 assert.ok(s.quizAttempts.every(validAnswer));
 assert.ok(!validAnswer({...s.quizAttempts.at(-1),submittedAnswer:'[300]'}));
 assert.ok(!validAnswer({...s.quizAttempts.at(-1),isCorrect:undefined}));
 s.quizAttempts=quizView(structuredClone(buildQuizIndex(s.quizAttempts)));
 assert.equal(s.quizAttempts.length,10);
 assert.equal(quizSummary(s.quizAttempts).correct,5);
 const report=classStudyReport(s,teacher,course.classId,1,7,now);
 assert.equal(report.quiz.answered,5);
 assert.equal(report.quiz.correct,5);
 assert.equal(report.trend.reduce((n,d)=>n+d.quizzes,0),10);
 const rows=reviewRows(s,student,student.id,[1]);
 assert.equal(rows.length,5);
 for(const [type,,,,,wrong,right] of types){
  const row=rows.find(r=>r.quizId===type);
  assert.equal(row.status,'已通过自测');
  assert.ok(row.answer.includes(wrong),row.answer);
  assert.ok(row.reference.includes(right),row.reference);
 }
});
test('retaking imported exercises uses shared answers, private keys stay out of the student catalog',()=>{
 const {s,student}=fixture();
 const catalog=studentQuestions(s,student,1);
 assert.equal(catalog.length,5);
 for(const item of catalog)for(const field of ['answer','correct','correctAnswers','blankAnswers','tolerance','explanation'])assert.ok(!(field in item));
 for(const [type,,,,submission] of types){
  const next=submitQuiz(s,student,1,type,1,submission,'retry-'+type);
  assert.notEqual(next,s);
  assert.ok(validAnswer(next.quizAttempts[0]));
  assert.ok(next.quizAttempts[0].isCorrect);
 }
});

test('legacy editor rows keep up to twenty nonempty choices even on mixed papers',()=>{
 const {s,course}=fixture(),q=questions[0];
 for(const count of [2,7,20]){
  const options=Array.from({length:count},(_,i)=>String(i));
  const manual={type:'单选题',options:['',...options,'  '],question:'手工题',max:100};
  assert.deepEqual(snapshotQuestions(s,course,[manual])?.[0].options,options);
  const mixed=snapshotQuestions(s,course,[{...manual,max:50},{...input(q),max:50}]);
  assert.deepEqual(mixed?.[0].options,options);
  assert.equal(mixed?.[1].type,'多选题');
 }
});
test('single-choice caches never trigger a structured history rebuild',()=>{
 const classic={...base,questionId:'id',options:['A','B'],selected:0,createdAt:new Date().toISOString()};
 const index=buildQuizIndex([classic]);
 delete index.format;
 assert.equal(needsQuizRebuild(index),false);
 const typed=buildQuizIndex([{...classic,type:'多选题',selected:-1,isCorrect:true,submittedAnswer:'[0]',correctAnswers:[0]}]);
 assert.equal(needsQuizRebuild(typed),false);
 delete typed.format;
 assert.equal(needsQuizRebuild(typed),true);
});

test('another section cannot override locally disabled uses of the same source',()=>{
 const {s,course,student}=fixture();
 course.courseGroupId='shared';
 const q=s.quizQuestions[0],sibling={...q,courseGroupId:'shared',courseId:200};
 q.selfTestEnabled=false;
 q.assignmentEnabled=false;
 s.quizQuestions.unshift(sibling);
 assert.equal(snapshotQuestions(s,course,[input(q)]),undefined);
 assert.ok(!studentQuestions(s,student,1).some(item=>item.id===q.id));
});

test('editor saves all eleven types through the shared bank and seven objective types through indexed practice',()=>{
 const {s,teacher,student,course}=fixture();
 const examples=new Map([
  ['单选题',[{options:['甲','乙'],correct:1},1]],
  ['判断题',[{options:['正确','错误'],correct:0},0]],
  ['多选题',[{options:['甲','乙','丙'],correctAnswers:[2,0]},[0,2]]],
  ['排序题',[{options:['后','先'],correctAnswers:[1,0]},[1,0]]],
  ['连线题',[{matchingLeft:['上','下'],matchingRight:['南','北'],correctAnswers:[1,0]},[1,0]]],
  ['填空题',[{blankAnswers:[['人民币','元'],['美元']]},['元','美元']]],
  ['计算题',[{answer:'0.3',tolerance:0.1},'0.2']],
  ['材料分析题',[{answer:'分析要点',material:course.materials[0],materialText:'随卷保存的材料'}]],
 ]);
 let current={...s,quizQuestions:[]};
 for(const type of quizTypes){
  const [fields,response]=examples.get(type)??[{answer:'教师评分要点'}];
  const objective=quizIsAutoGradable(type);
  const draft={question:type,point:'知识点',type,options:[],correct:0,answer:'',correctAnswers:[],blankAnswers:[],
   matchingLeft:['','',''],matchingRight:['','',''],tolerance:0,enabled:true,selfTestEnabled:objective,
   assignmentEnabled:true,explanation:'解析',...fields};
  const next=saveQuestion(current,teacher,1,draft);
  assert.notEqual(next,current,type);
  const q=next.quizQuestions.find(row=>row.question===type);
  const paper=snapshotQuestions(next,course,[input(q)]);
  assert.equal(paper?.[0].type,type);
  if(type==='材料分析题')assert.equal(paper[0].materialText,fields.materialText);
  assert.equal(studentQuestions(next,student,1).some(row=>row.id===q.id),objective,type);
  current=submitQuiz(next,student,1,q.id,q.version,response??'文字','editor-'+type);
  if(objective){
   const attempt=current.quizAttempts[0];
   assert.equal(attempt.questionId,q.id,type);
   assert.ok(validAnswer(attempt),type);
   assert.ok(quizAttemptIsCorrect(attempt),type);
  }else assert.equal(current,next);
  const disabled=saveQuestion(current,teacher,1,{...q,enabled:false});
  assert.equal(disabled.quizQuestions.find(row=>row.id===q.id).version,1,type);
  const revised=saveQuestion(current,teacher,1,{...q,assignmentEnabled:false});
  assert.equal(revised.quizQuestions.find(row=>row.id===q.id).version,2,type);
  assert.equal(snapshotQuestions(revised,course,[input(q)]),undefined);
 }
 const multi=current.quizQuestions.find(row=>row.type==='多选题');
 const upstreamResponse=submitQuiz(current,student,1,multi.id,multi.version,'[0,2]','upstream-encoded');
 assert.equal(upstreamResponse.quizAttempts[0].id,'upstream-encoded');
 assert.ok(quizAttemptIsCorrect(upstreamResponse.quizAttempts[0]));
 assert.equal(current.quizAttempts.length,7);
 assert.equal(quizSummary(quizView(structuredClone(buildQuizIndex(current.quizAttempts)))).correct,7);
});

test('invalid teacher answers and disabled use flags are never promoted by re-enabling the question',()=>{
 const {s,teacher,student}=fixture();
 const draft={point:'教师设置',question:'数值误差',type:'计算题',answer:'0.3',tolerance:0.1,explanation:'解析',
  enabled:false,assignmentEnabled:false,selfTestEnabled:false};
 assert.equal(saveQuestion(s,teacher,1,{...draft,answer:'计算过程和答案'}),s);
 const saved=saveQuestion(s,teacher,1,draft),q=saved.quizQuestions.find(row=>row.question===draft.question);
 const enabled=saveQuestion(saved,teacher,1,{...q,enabled:true});
 assert.equal(enabled.quizQuestions.find(row=>row.id===q.id).assignmentEnabled,false);
 assert.ok(!studentQuestions(enabled,student,1).some(row=>row.id===q.id));
 assert.equal(submitQuiz(enabled,student,1,q.id,1,'0.3','blocked'),enabled);
});
