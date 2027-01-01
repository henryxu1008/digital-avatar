import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {legacySeedStore} from './legacy-demo-store.ts';
import {assignmentCourseKey,assignmentReferenceIssue,snapshotQuestions} from '../src/assignment-items.ts';
import {assignmentAction,assignmentBatch,commitSchoolAssignment,loadSchoolAssignments,readSchoolWork,
 refreshedWorks,schoolAssignmentBank} from '../src/school-assignments.ts';
import {studioAttempt,studioAnswered,studioCorrect} from '../src/student-quiz-ai.ts';
import {validAnswer,quizAttemptAnswer,quizAttemptExpectedAnswer} from '../src/quiz-attempt.ts';
import {quizSummary} from '../src/course-quiz.ts';
import {reviewRows} from '../src/study-review.ts';
import {checkExamSelection,examKey,readSchoolPractice,schoolQuizInput,readPracticeHistory} from '../src/school-practice.ts';
import {courseQuizValidationIssue,quizPrompt,studioItem,studioPlanInput,studioStep} from '../shared/studio-batch.mjs';
import {env,token,memory,config,request} from './managed-skill-fixture.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';

const quiz={id:'Q',version:1,type:'单选题',question:'例题'};
const courses=[11,12].map(id=>({id,name:'编程',className:'班级'+id,groupId:'G',term:'2026',phase:'进行中',
 rosterVersion:7,bankVersion:8,questions:[quiz]}));
const me={school:'campus',userId:'T001',role:'教师端',name:'教师',courses};
const input={question:quiz.question,type:quiz.type,sourceQuestion:{id:'Q',version:1},max:100};
const makeBatch=(identity=me)=>assignmentBatch(identity,11,[11,12],{title:'作业'},[input]);

test('unlinked courses with the same title do not share class selection or publication, even after a teacher selected both',()=>{
 const [a,b]=courses;
 assert.notEqual(assignmentCourseKey(a),assignmentCourseKey(b));
 assert.notEqual(assignmentCourseKey({...a,courseGroupId:'course:12'}),assignmentCourseKey(b));
 assert.equal(assignmentCourseKey({...a,courseGroupId:'G'}),assignmentCourseKey({...b,courseGroupId:'G'}));
 assert.throws(()=>makeBatch({...me,courses:[a,{...b,groupId:'new'}]}),/课程分组/);
 assert.throws(()=>makeBatch({...me,courses:[a,{...b,term:'2027'}]}),/课程分组/);
 assert.throws(()=>makeBatch({...me,courses:[a]}),/授课范围/);
 assert.throws(()=>makeBatch({...me,courses:[a,{...b,phase:'已结束'}]}),/授课范围/);
});

test('the same source, point and version survive cross-class snapshots and mismatches fail closed',()=>{
 const s=legacySeedStore();
 const [a,b]=courses.map(c=>({...c,courseGroupId:'G',materials:['讲义']}));
 s.courses=[a,b];
 const bank={...quiz,courseId:a.id,point:'知识点',material:'讲义',options:['甲','乙'],correct:0,
  enabled:true,assignmentEnabled:true,explanation:'教师解释',selfTestEnabled:true};
 s.quizQuestions=[bank];
 for(const course of s.courses){
  const result=snapshotQuestions(s,course,[input])[0];
  assert.deepEqual(result.sourceQuestion,input.sourceQuestion);
  assert.equal(result.point,bank.point);
  assert.equal(result.material,'讲义');
 }
 assert.match(assignmentReferenceIssue(s,{...b,materials:[]},[input]),/第 1 题关联的资料/);
 assert.match(assignmentReferenceIssue(s,b,[{...input,sourceQuestion:undefined,material:'缺失'}]),/资料/);
 s.quizQuestions.push({...bank,courseId:b.id,enabled:false});
 assert.match(assignmentReferenceIssue(s,b,[input]),/第 1 题已变更/);
 assert.equal(snapshotQuestions(s,b,[input]),undefined);
 const sourceOnly=assignmentBatch(me,11,[12],{title:'作业'},[input]);
 assert.deepEqual(sourceOnly.sourceCourse,{courseId:11,rosterVersion:7,bankVersion:8});
 assert.deepEqual(sourceOnly.targets,[{courseId:12,rosterVersion:7,bankVersion:8}]);
 const batch=makeBatch();
 assert.deepEqual(batch.targets,courses.map(c=>({courseId:c.id,rosterVersion:7,bankVersion:8})));
 assert.deepEqual(batch.questions,[{question:'',sourceQuestion:input.sourceQuestion,max:100}]);
 for(const questions of [[],[{...quiz,version:2}],[{...quiz,question:'已修改'}],[{...quiz,disclosure:'practice'}]]){
  const changed={...me,courses:[courses[0],{...courses[1],questions}]};
  assert.throws(()=>makeBatch(changed),/班级12第 1 题/);
  if(questions[0]?.disclosure)assert.deepEqual(schoolAssignmentBank(changed,12),[]);
 }
});

const sources=[{id:'D1',material:'课本',section:'第一节',text:'乙和丙是正确答案。'}];
const question={question:'请选择两项',options:['甲','乙','丙','丁'],correctAnswers:[2,1],explanation:'乙和丙',source:'D1',evidence:sources[0].text};

test('studio, gateway, persisted progress and study analysis use the same multi-select keys',()=>{
 const plan={id:randomUUID(),courseId:11,modelId:1,revision:1,kind:'自测题',count:1,goal:'',avoidQuestion:'',sources};
 for(const type of ['多选题','判断题']){
  const example=JSON.parse(quizPrompt(type).split('仅输出 JSON 对象 ')[1]);
  assert.equal(courseQuizValidationIssue(example,1,[{...sources[0],text:'原文摘录'}],undefined,type),null);
 }
 const typed={...plan,quizType:'多选题'};
 assert.notEqual(studioPlanInput(plan),studioPlanInput(typed));
 const step=studioStep(typed,[]);
 assert.equal(step.type,'多选题');
 for(const keys of [['1','2'],[1],[0,4],[0,0],[-1,0],[1.25,2],undefined,[]]){
  const data={questions:[{...question,correctAnswers:keys}]};
  assert.equal(courseQuizValidationIssue(data,1,sources,undefined,'多选题'),'correct-index');
  assert.equal(studioItem(step,JSON.stringify(data)),undefined);
 }
 const item=studioItem(step,JSON.stringify({questions:[question]}));
 assert.deepEqual(item.correctAnswers,['乙','丙']);
 assert.ok(studioCorrect(item,'["丙","乙"]'));
 assert.equal(studioCorrect(item,'["甲","乙"]'),false);
 assert.equal(studioAnswered(item,'["丙","丙"]'),false);
 assert.equal(studioAnswered(item,'["乙"]'),false);
 const attempt=studioAttempt(item,'["丙","乙"]');
 assert.deepEqual(attempt.correctAnswers,[1,2]);
 assert.equal(attempt.isCorrect,true);
 assert.ok(validAnswer({...attempt,questionId:'test',options:item.options}));
 const tf={...question,options:['正确','错误'],correctAnswers:undefined,correct:0};
 const accepted=studioItem(studioStep({...plan,quizType:'判断题'},[]),JSON.stringify({questions:[tf]}));
 assert.equal(accepted.answer,'正确');
 assert.ok(studioCorrect(accepted,'正确'));
 const single=studioItem(studioStep(plan,[]),JSON.stringify({questions:[{...question,correctAnswers:undefined,correct:1}]}));
 assert.equal(single.answer,'乙');assert.ok(studioCorrect(single,'乙'));
});

test('a malformed multi-select result is repaired once, charged once, and a modified paper is rejected',async()=>{
 const {db,data}=memory();
 let calls=0,mutate=false;
 const handle=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  calls++;
  const system=JSON.parse(options.body).messages[0].content;
  assert.match(system,/correctAnswers/);
  const row=calls%2?{...question,correctAnswers:['1','2']}:mutate?{...question,question:'替换的题干'}:question;
  return Response.json({choices:[{message:{content:JSON.stringify({questions:[row]})}}],usage:{prompt_tokens:100,completion_tokens:40}});
 }});
 const setup={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'fixture'};
 assert.equal((await handle(request('管理端','A001',setup,['models:manage']))).status,200);
 data.set('wallet:units:S001','2000000');
 const body={action:'course-ai-quiz',modelId:9,revision:1,courseId:1,id:randomUUID(),input:JSON.stringify({question:'生成自测题',type:'多选题',count:1,sources})};
 const send=(payload,ids=[1])=>handle({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],ids)},body:payload});
 const result=await send(body);
 assert.equal(result.status,200,JSON.stringify(result).slice(0,200));assert.equal(calls,2);
 const balance=data.get('wallet:units:S001');
 assert.ok(Number(balance)<2000000);
 assert.equal((await send(body)).status,200);
 assert.equal((await send(body,[])).status,403);
 assert.equal(calls,2);assert.equal(data.get('wallet:units:S001'),balance);
 mutate=true;
 assert.equal((await send({...body,id:randomUUID()})).status,502);
 assert.equal(calls,4);assert.equal(data.get('wallet:units:S001'),balance);
});

// Minimal IDB request fixture for idb-keyval's optional customStore argument.
// This exercises the same atomic read/modify/write operations used by the page.
function journal(){
 const map=new Map();let queue=Promise.resolve();
 return (_,fn)=>{
  const task=queue.then(()=>fn({
   transaction:{},get(key){
    const req={result:map.get(key)};queueMicrotask(()=>req.onsuccess());return req;
   },
   put(value,key){map.set(key,value);queueMicrotask(()=>this.transaction.oncomplete())},
  }));
  queue=task.catch(()=>{});return task;
 };
}

test('original assignment actions survive lost replies across reloads, concurrent tabs and revoked access',async t=>{
 const id=randomUUID(),store=journal(),scope={courseId:11};
 const command={kind:'batch',body:makeBatch()};
 const receipt={kind:'batch',requestId:id,committedAt:new Date().toISOString(),targets:courses.map(c=>({courseId:c.id,revision:1,assignmentId:randomUUID()}))};
 let posted=0,denied=false;
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  if(denied)return Response.json({error:'已失去权限。'},{status:403});
  if(options.method==='POST'){
   posted++;
   assert.equal(options.headers['Idempotency-Key'],id);
   assert.deepEqual(JSON.parse(options.body),command.body);
   throw new TypeError('响应丢失');
  }
  assert.equal(url,'/api/teaching/v1/receipts/'+id);
  return Response.json(receipt);
 });
 await assert.rejects(commitSchoolAssignment(me,command,scope,id,store),/响应丢失/);
 denied=true;
 await assert.rejects(commitSchoolAssignment(me,command,scope,randomUUID(),store),/已失去权限/);
 denied=false;
 const copies=await Promise.all([1,2].map(()=>commitSchoolAssignment(me,command,scope,randomUUID(),store)));
 assert.deepEqual(copies,[receipt,receipt]);assert.equal(posted,1);
});

test('another device sees assignments through paged summaries and reads details only on demand',async t=>{
 const signal=new AbortController().signal,student={...me,userId:'S001',role:'学生端',courses:[courses[0]]};
 const summary={id:42,courseId:11,assignmentId:randomUUID(),assignmentRevision:1,studentId:'S001',studentName:'小李',
  title:'作业',status:'待提交',revision:1,paperVersion:2};
 const item={id:randomUUID(),type:'简答题',question:'例题',max:100};
 const detail={...summary,items:[item]};
 let revoked=false,detailReads=0;
 t.mock.method(globalThis,'fetch',async url=>{
  if(revoked)return Response.json({error:'没有授权'},{status:403});
  if(url.endsWith('/works/42')){detailReads++;return Response.json(detail)}
  return Response.json({page:1,pageSize:100,total:1,items:[summary]});
 });
 const snapshot=await loadSchoolAssignments(student,{works:[]},signal);
 assert.equal(detailReads,0);
 const w=await readSchoolWork(student,snapshot.works[0],signal);
 assert.equal(w.items[0].id,item.id);
 assert.equal(refreshedWorks([w],snapshot.works)[0],w);
 assert.equal(refreshedWorks([w],[{...snapshot.works[0],revision:2}])[0].items,undefined);
 assert.deepEqual(refreshedWorks([w],[]),[]);
 assert.deepEqual(assignmentAction(w,'submit',{['answer:'+item.id]:'作答'}).body,
  {paperVersion:2,expectedRevision:1,answers:{[item.id]:'作答'}});
 assert.equal(assignmentAction({...w,revision:2},'grade',{['grade:'+item.id]:'81'}).body.grades[item.id].awarded,81);
 assert.equal(assignmentAction({...w,revision:3},'publish').body.expectedRevision,3);
 revoked=true;
 await assert.rejects(readSchoolWork(student,w,signal),/没有授权/);
 await assert.rejects(loadSchoolAssignments(student,snapshot,signal),/没有授权/);
});

test('exam selections stay tied to the authorized course, question version and current wrong attempt',async t=>{
 const student={...me,role:'学生端',userId:'S001'};
 const page={courseId:11,page:1,pageSize:20,total:0};
 const face={type:'多选题',version:2,revision:1,question:'分组',options:['甲','乙','丙']};
 const latest={answer:'["乙","丙"]',expectedAnswer:'甲、乙',explanation:'解析',createdAt:new Date().toISOString(),isCorrect:false};
 const q={...face,id:'shared',point:'知识点',latest};
 let current=q,active=true;
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  assert.equal(options.headers['X-Teaching-Actor'],encodeURIComponent(JSON.stringify([student.school,'S001','学生端'])));
  if(!active)return Response.json({error:'已撤销'},{status:403});
  if(url.includes('/quiz-history?'))return Response.json({...page,total:1,items:[{...face,...latest,questionId:q.id}]});
  assert.match(url,/courses\/11\/learning\?section=quiz/);
  if(current.lastWrong)assert.match(url,/&review=1$/);
  return Response.json({...page,questions:[],resources:[],quizzes:[current]});
 });
 const data=await readSchoolPractice(student,11);
 const [question]=data.questions,[attempt]=data.attempts;
 assert.equal(validAnswer(attempt),true);
 assert.equal(attempt.studentId,'S001');
 assert.notEqual(examKey(question),examKey({...question,courseId:12}));
 assert.equal(quizSummary([attempt,{...attempt,courseId:12}]).answered,2);
 assert.equal(quizAttemptAnswer(attempt),'乙、丙');
 assert.equal(quizAttemptExpectedAnswer(attempt),'甲、乙');
 assert.equal(JSON.stringify(question).includes('甲、乙'),false);
 assert.deepEqual(schoolQuizInput(question,'["丙","甲"]'),{questionId:'shared',version:2,expectedRevision:1,format:2,answer:'["丙","甲"]'});
 checkExamSelection(data,'bank',[examKey(question)]);
 checkExamSelection(data,'quiz',[examKey(question)]);
 checkExamSelection(data,'wrong',[attempt.id]);
 current={...q,revision:2,latest:{...latest,isCorrect:true,answer:'["甲","乙"]'}};
 const retaken=await readSchoolPractice(student,11);
 assert.throws(()=>checkExamSelection(retaken,'quiz',[examKey(question)]),/更新/);
 assert.throws(()=>checkExamSelection(retaken,'wrong',[attempt.id]),/更新/);
 current={...current,lastWrong:{...latest,revision:1}};
 const summary=await readSchoolPractice(student,11,undefined,true);
 assert.equal(summary.attempts.length,2);
 assert.equal(quizAttemptAnswer(summary.attempts[1]),'乙、丙');
 const s=legacySeedStore(),learner=s.users.find(u=>u.id===student.userId);
 const source={...s.courses[0],id:11,materials:[]};
 const study={...s,school:student,classes:[{id:source.classId,studentIds:[learner.id]}],courses:[source],
  works:[],quizQuestions:summary.questions,quizAttempts:summary.attempts};
 const [review]=reviewRows(study,learner,learner.id,[11]);
 assert.equal(review.status,'已通过自测');
 assert.equal(review.answer,'乙、丙');
 assert.equal(review.quizVersion,2);
 current={...q,version:3,revision:0,latest:undefined,point:'新版本知识点'};
 const changed=await readSchoolPractice(student,11);
 assert.equal(changed.attempts.length,0);
 assert.throws(()=>checkExamSelection(changed,'quiz',[examKey(question)]),/更新/);
 assert.throws(()=>checkExamSelection(changed,'bank',[examKey(question)]),/更新/);
 const history=await readPracticeHistory(student,11,1,20,new AbortController().signal,changed.questions);
 assert.equal(history.rows[0].point,face.question);
 assert.equal(quizAttemptExpectedAnswer(history.rows[0]),'甲、乙');
 active=false;
 await assert.rejects(readSchoolPractice(student,11),/已撤销/);
 await assert.rejects(readSchoolPractice(student,88),/权限已失效/);
 await assert.rejects(readSchoolPractice(me,11),/权限已失效/);
});
