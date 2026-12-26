import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

// A SHARE lock allows both requests to read the same version before either
// can INSERT or UPDATE. The database is dedicated to this test.
async function contend(pool,lock,commands){
 const client=await pool.connect();
 let running,waiting=0;
 try{
  await client.query('BEGIN');
  await client.query(lock);
  running=Promise.all(commands.map(send=>send()));
  for(let i=0;i<200;i++){
   const {rows}=await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname=current_database() AND wait_event_type='Lock' AND state='active'`);
   waiting=rows[0].n;
   if(waiting>=commands.length)break;
   await delay(25);
  }
 }finally{
  try{await client.query('ROLLBACK')}finally{client.release()}
 }
 const results=await running;
 assert.ok(waiting>=commands.length,'all contenders must have reached PostgreSQL');
 return results;
}

test('course learning across HTTP clients, PostgreSQL transactions and service restart',async t=>{
 const {request,restart,pool,courseId,otherCourseId}=await teachingTestServer(t,{browser:false});
 const S='S001',peer='S002',other='S003',T='T001',second='T002';
 const here='/courses/'+courseId,there='/courses/'+otherCourseId;
 const learning=here+'/learning',questions=here+'/questions',replies=here+'/replies';
 const attempts=here+'/quiz-attempts',history=here+'/quiz-history',progress=here+'/resource-progress';
 const questionPath=id=>learning+'?questionId='+id;
 const ask=question=>({questionId:randomUUID(),question});
 const faq=ask('什么 是 泛化能力?!'),pending=ask('如何选择验证集？'),another=ask('如何选择验证集？');
 const quiz={questionId:'p1',version:1,selected:1,expectedRevision:0};
 const reading={resourceId:'r1',version:1,percent:40,expectedRevision:0};
 const original=teachingSnapshot().courses[0];
 const [assignment,practice]=original.questions;
 async function expect(status,user,path,options){
  const result=await request(user,path,options);
  assert.equal(result.status,status,user+' '+path+' '+JSON.stringify(result.data).slice(0,240));
  assert.equal(result.cache,'no-store');
  return result.data;
 }
 const get=(user,path)=>expect(200,user,path);
 const post=(user,path,body,key)=>expect(200,user,path,{body,key});
 const one=async(user,id)=>(await get(user,questionPath(id))).questions[0];
 async function recorded(key,count){
  const {rows}=await pool.query(`SELECT
   (SELECT count(*)::int FROM teaching.receipts WHERE request_id=$1) AS receipts,
   (SELECT count(*)::int FROM teaching.events WHERE request_id=$1) AS events`,[key]);
  assert.deepEqual(rows[0],{receipts:count,events:count});
 }
 async function race(path,lock,entries){
  const jobs=entries.map(([user,body])=>({user,body,key:randomUUID()}));
  const results=await contend(pool,lock,jobs.map(({user,body,key})=>()=>request(user,path,{key,body})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results.findIndex(r=>r.status===200);
  assert.equal(results[winner].data.requestId,jobs[winner].key);
  await recorded(jobs[winner].key,1);
  await recorded(jobs[1-winner].key,0);
  return {...jobs[winner],receipt:results[winner].data};
 }

 await t.test('only the enrolled student can start learning and the bank key is hidden',async()=>{
  const initial=await get(S,learning);
  assert.equal(initial.total,0);
  assert.equal(initial.quizzes[0].revision,0);
  assert.deepEqual(initial.quizzes[0].options,practice.options);
  assert.doesNotMatch(JSON.stringify(initial),/correct|explanation|latest|标准问答/);
  assert.equal(initial.resources[0].percent,0);
  assert.equal(initial.resources[0].revision,0);
  assert.equal(initial.resources[0].content,original.resources[0].content);
  assert.equal((await get(S,history)).total,0);
  await expect(404,T,history);
  await expect(404,other,learning);
  await expect(404,S,learning,{overrides:{courseIds:[otherCourseId]}});
  await expect(404,S,there+'/quiz-attempts',{body:quiz});
  await expect(404,S,there+'/resource-progress',{body:reading});
  await expect(404,T,questions,{body:pending});
  await expect(404,T,attempts,{body:quiz});
  await expect(404,T,progress,{body:reading});
  for(const invalid of ['  ','？！','问'.repeat(301)])await expect(400,S,questions,{body:ask(invalid)});
  for(const patch of [{selected:-1},{selected:practice.options.length},{correct:1}])
   await expect(400,S,attempts,{body:{...quiz,...patch}});
  for(const percent of [0,101,1.5])await expect(400,S,progress,{body:{...reading,percent}});
  await expect(409,S,attempts,{body:{...quiz,expectedRevision:1}});
  await expect(409,S,progress,{body:{...reading,expectedRevision:1}});
  assert.deepEqual(await get(S,learning),initial);
 });

 await t.test('assignment and self-test banks stay separate while grades are private',async()=>{
  const course=(await get(T,'/me')).courses.find(c=>c.id===courseId);
  assert.deepEqual(course.questions.map(q=>q.id),[assignment.id]);
  assert.deepEqual((await get(S,learning)).quizzes.map(q=>q.id),[practice.id]);
  const batch=id=>({
   title:'独立作业题库',targets:[{courseId,rosterVersion:course.rosterVersion,bankVersion:course.bankVersion}],
   questions:[{question:'',max:100,sourceQuestion:{id,version:1}}],
  });
  await expect(409,T,'/assignment-batches',{body:batch(practice.id)});
  assert.equal((await get(S,here+'/works')).total,0);
  await post(T,'/assignment-batches',batch(assignment.id));
  const {id}=(await get(S,here+'/works')).items[0];
  const work=await get(S,'/works/'+id);
  assert.equal(work.items[0].sourceQuestion.id,assignment.id);
  assert.equal(work.items[0].question,assignment.question);
  assert.doesNotMatch(JSON.stringify(work),/referenceAnswer|explanation|correct/);
  const submitted=await post(S,'/works/'+id+'/submissions',{
   expectedRevision:work.revision,answers:{[work.items[0].id]:work.items[0].options[0]},
  });
  await post(T,'/works/'+id+'/grades',{
   expectedRevision:submitted.targets[0].revision,comment:'正在核对',
   grades:{[work.items[0].id]:{awarded:100,comment:'',releaseAnswer:true}},
  });
  const graded=await get(S,'/works/'+id);
  assert.equal(graded.status,'待发布');
  assert.doesNotMatch(JSON.stringify(graded),/referenceAnswer|explanation|correct|awarded|comment|score/);
  // Even with the ID and version shown on the student's paper, the practice
  // endpoint must not reveal the key to an assignment question.
  const key=randomUUID();
  await expect(409,S,attempts,{key,body:{...quiz,questionId:assignment.id}});
  await recorded(key,0);
  assert.equal((await get(S,history)).total,0);
  const visible=await get(S,learning+'?section=quiz');
  assert.deepEqual(visible.quizzes.map(q=>q.id),[practice.id]);
  assert.deepEqual(visible.resources,[]);
  assert.equal(JSON.stringify(visible).includes(assignment.question),false);
  assert.equal(JSON.stringify(visible).includes(assignment.explanation),false);
 });

 const faqKey=randomUUID(),askKey=randomUUID();
 let faqReceipt,reply,firstQuiz,completion;
 await t.test('questions are private to their owner and teachers, with exact FAQ matching and a scoped pending queue',async()=>{
  const submit=()=>request(S,questions,{key:faqKey,body:faq});
  const answers=await contend(pool,'LOCK TABLE teaching.discussions IN SHARE MODE',[submit,submit]);
  assert.deepEqual(answers.map(r=>r.status),[200,200]);
  faqReceipt=answers[0].data;
  assert.deepEqual(answers[1].data,faqReceipt);
  assert.equal(faqReceipt.requestId,faqKey);
  assert.deepEqual(faqReceipt.targets,[{courseId,learningId:faq.questionId,revision:1}]);
  await recorded(faqKey,1);
  const resolved=await one(S,faq.questionId);
  assert.equal(resolved.source,'标准问答');
  assert.equal(resolved.answer,original.faqs[0].answer);
  assert.ok(resolved.answeredAt);
  await expect(409,S,questions,{key:faqKey,body:pending});
  await expect(409,S,attempts,{key:faqKey,body:quiz});
  await expect(409,S,questions,{body:{...faq,question:'新内容'}});
  await expect(409,T,replies,{body:{questionId:faq.questionId,expectedRevision:1,answer:'覆盖'}});
  await post(S,questions,pending,askKey);
  await expect(409,S,questions,{body:ask(' 如何 选择验证集!')});
  await post(peer,questions,another);
  assert.equal((await get(S,learning)).total,2);
  assert.equal((await get(peer,learning)).total,1);
  const queue=await get(T,learning+'?pageSize=2');
  assert.equal(queue.total,3);
  assert.deepEqual(queue.questions.map(q=>q.id).sort(),[pending.questionId,another.questionId].sort());
  assert.ok(queue.questions.every(q=>!('answer' in q)&&!('source' in q)));
  assert.equal((await get(T,learning+'?pageSize=2&page=2')).questions[0].id,faq.questionId);
  await expect(404,peer,questionPath(pending.questionId));
  await expect(404,T,there+'/learning?questionId='+pending.questionId);
  await expect(404,peer,'/receipts/'+askKey);
  assert.equal((await get(T,there+'/learning')).total,0);
 });

 await t.test('competing teachers cannot overwrite a reply and the losing client can refresh',async()=>{
  const row=await one(T,pending.questionId);
  const body={questionId:row.id,expectedRevision:row.revision,answer:'教师甲的反馈'};
  await expect(404,S,replies,{body});
  await expect(404,T,there+'/replies',{body});
  await expect(400,T,replies,{body:{...body,answer:' '}});
  await expect(400,T,replies,{body:{...body,answer:'答'.repeat(2001)}});
  reply=await race(replies,'LOCK TABLE teaching.discussions IN SHARE MODE',[
   [T,body],[second,{...body,answer:'教师乙的反馈'}],
  ]);
  assert.deepEqual(reply.receipt.targets,[{courseId,learningId:row.id,revision:2}]);
  const student=await one(S,row.id);
  assert.equal(student.answer,reply.body.answer);
  assert.equal(student.source,'教师');
  assert.equal(student.revision,2);
  assert.deepEqual(await one(reply.user===T?second:T,row.id),student);
  await expect(409,T,replies,{body:{...body,expectedRevision:2}});
  assert.equal((await one(peer,another.questionId)).answer,undefined);
 });

 await t.test('one attempt per expected revision, then a deliberate retry with server-graded feedback',async()=>{
  firstQuiz=await race(attempts,'LOCK TABLE teaching.quiz_attempts IN SHARE MODE',[[S,quiz],[S,quiz]]);
  assert.deepEqual(firstQuiz.receipt.targets,[{courseId,learningId:quiz.questionId,version:1,revision:1}]);
  assert.doesNotMatch(JSON.stringify(firstQuiz.receipt),/selected|correct|explanation/);
  const refreshed=(await get(S,learning)).quizzes[0];
  assert.equal(refreshed.latest.selected,1);
  assert.equal(refreshed.latest.correct,0);
  assert.equal(refreshed.latest.explanation,practice.explanation);
  assert.notEqual(refreshed.latest.explanation,assignment.explanation);
  for(const user of [T,peer])assert.equal((await get(user,learning)).quizzes[0].latest,undefined);
  await expect(409,S,attempts,{key:firstQuiz.key,body:{...quiz,selected:0}});
  const retry=await post(S,attempts,{...quiz,selected:0,expectedRevision:refreshed.revision});
  assert.equal(retry.targets[0].revision,2);
  const page=await get(S,history+'?pageSize=1');
  assert.equal(page.total,2);
  assert.equal(page.items[0].selected,0);
  assert.equal(page.items[0].revision,2);
  assert.equal((await get(S,history+'?pageSize=1&page=2')).items[0].selected,1);
  assert.equal((await get(peer,history)).total,0);
  assert.equal((await get(other,there+'/quiz-history')).total,0);
 });

 await t.test('concurrent progress is monotonic and completion is counted once per version',async()=>{
  const first=await race(progress,'LOCK TABLE teaching.resource_progress IN SHARE MODE',[
   [S,reading],[S,{...reading,percent:65}],
  ]);
  const resource=(await get(S,learning)).resources[0];
  assert.equal(resource.revision,1);
  assert.equal(resource.percent,first.body.percent);
  assert.equal((await get(peer,learning)).resources[0].percent,0);
  for(const percent of [10,resource.percent])
   await expect(409,S,progress,{body:{...reading,expectedRevision:resource.revision,percent}});
  completion=await race(progress,'LOCK TABLE teaching.resource_progress IN SHARE MODE',[
   [S,{...reading,percent:100,expectedRevision:1}],[S,{...reading,percent:100,expectedRevision:1}],
  ]);
  assert.deepEqual(completion.receipt.targets,[{courseId,learningId:reading.resourceId,version:1,revision:2}]);
  const completed=(await get(S,learning)).resources[0];
  assert.equal(completed.percent,100);
  await expect(409,S,progress,{body:{...completion.body,expectedRevision:2}});
  assert.deepEqual((await get(S,learning)).resources[0],completed);
  await post(peer,progress,reading);
  await post(other,there+'/resource-progress',{...reading,percent:100});
  assert.equal((await get(other,there+'/learning')).resources[0].revision,1);
 });

 await t.test('a restart recovers every type of receipt after subsequent edits, without counting retries',async()=>{
  await restart();
  for(const [kind,path,{user,body,key,receipt}] of [
   ['ask',questions,{user:S,body:faq,key:faqKey,receipt:faqReceipt}],
   ['reply',replies,reply],['quiz',attempts,firstQuiz],['progress',progress,completion],
  ]){
   assert.equal(receipt.kind,kind);
   assert.deepEqual(await get(user,'/receipts/'+key),receipt);
   assert.deepEqual(await post(user,path,body,key),receipt);
   await recorded(key,1);
   await expect(404,peer,'/receipts/'+key);
   await expect(404,user,'/receipts/'+key,{overrides:{courseIds:[otherCourseId]}});
  }
  assert.equal((await get(S,learning)).total,2);
  assert.equal((await get(S,history)).total,2);
  assert.equal((await get(S,learning)).quizzes[0].revision,2);
  assert.equal((await get(S,learning)).resources[0].percent,100);
 });

 await t.test('class and personal reports reflect real requests and the latest answer, never a peer or another class',async()=>{
  const report=await get(T,here+'/study');
  assert.equal(report.assigned,2);
  assert.equal(report.submitted,1);
  assert.equal(report.published,0);
  assert.equal(report.average,null);
  assert.equal(report.questions,3);
  assert.equal(report.quizAttempts,2);
  assert.equal(report.quizAnswered,1);
  assert.equal(report.quizCorrect,1);
  assert.equal(report.resourcesCompleted,1);
  assert.equal(report.active,2);
  assert.equal(report.trend.reduce((n,d)=>n+d.questions,0),3);
  assert.equal(report.trend.reduce((n,d)=>n+d.quizzes,0),2);
  assert.equal(report.trend.reduce((n,d)=>n+d.resources,0),1);
  const personal=await get(S,here+'/study');
  assert.deepEqual(personal.students,[report.students.find(s=>s.studentId===S)]);
  assert.equal(personal.questions,2);
  assert.equal(personal.quizAttempts,2);
  assert.equal(personal.resourcesCompleted,1);
  const adjacent=await get(T,there+'/study');
  assert.equal(adjacent.questions,0);
  assert.equal(adjacent.quizAttempts,0);
  assert.equal(adjacent.resourcesCompleted,1);
 });

 const updated=teachingSnapshot(2);
 const section=updated.courses[0];
 Object.assign(section.questions[1],{version:2,question:'第二版试题',correct:1,explanation:'新版解析',options:['新选项甲','新选项乙']});
 Object.assign(section.resources[0],{version:2,content:'第二版资料'});
 Object.assign(section.faqs[0],{version:2,answer:'第二版标准回复'});
 await t.test('new content starts fresh, retaining old snapshots and rejecting stale writes',async()=>{
  await replaceRoster(pool,updated);
  const current=await get(S,learning);
  assert.equal(current.quizzes[0].version,2);
  assert.equal(current.quizzes[0].revision,0);
  assert.doesNotMatch(JSON.stringify(current.quizzes),/correct|explanation|latest|新版解析/);
  assert.equal(current.resources[0].version,2);
  assert.equal(current.resources[0].percent,0);
  assert.equal(current.resources[0].revision,0);
  assert.equal((await one(S,faq.questionId)).answer,original.faqs[0].answer);
  assert.deepEqual(await post(S,questions,faq,faqKey),faqReceipt);
  assert.deepEqual(await post(S,attempts,quiz,firstQuiz.key),firstQuiz.receipt);
  assert.deepEqual(await post(S,progress,completion.body,completion.key),completion.receipt);
  await expect(409,S,attempts,{body:{...quiz,expectedRevision:2}});
  await expect(409,peer,attempts,{body:quiz});
  await expect(409,peer,progress,{body:{...reading,expectedRevision:1,percent:85}});
  const latest=ask(faq.question);
  await post(S,questions,latest);
  assert.equal((await one(S,latest.questionId)).answer,section.faqs[0].answer);
  await post(S,attempts,{...quiz,version:2});
  await post(S,progress,{...reading,version:2,percent:100});
  const records=await get(S,history);
  assert.deepEqual(records.items.map(q=>[q.version,q.revision,q.correct]),[[2,1,1],[1,2,0],[1,1,0]]);
  assert.deepEqual(records.items[2].options,practice.options);
  assert.equal(records.items[2].explanation,practice.explanation);
  const oldClass=await get(other,there+'/learning');
  assert.equal(oldClass.resources[0].version,1);
  assert.equal(oldClass.resources[0].percent,100);
  assert.equal(oldClass.quizzes[0].version,1);
 });

 // Start each scope change from the same content snapshot so that only
 // that change can explain a rejection. No learning rows are seeded.
 let revision=updated.revision;
 const replace=mutate=>{
  const next=structuredClone(updated);
  next.revision=++revision;
  mutate(next);
  return replaceRoster(pool,next);
 };
 await t.test('dual enrollment keeps records separate and disabled content cannot accept new activity',async()=>{
  await replace(s=>{s.classes[0].studentIds.push(other)});
  assert.equal((await get(other,learning)).resources[0].percent,0);
  await expect(409,other,progress,{body:reading});
  await post(other,progress,{...reading,version:2});
  await post(other,attempts,{...quiz,version:2});
  assert.equal((await get(other,learning)).resources[0].percent,40);
  assert.equal((await get(other,there+'/learning')).resources[0].percent,100);
  assert.equal((await get(other,there+'/quiz-history')).total,0);
  await replace(s=>{
   s.courses[0].questions[1].enabled=false;
   s.courses[0].resources[0].enabled=false;
   s.courses[0].faqs[0].enabled=false;
  });
  const inactive=await get(peer,learning);
  assert.deepEqual(inactive.quizzes,[]);
  assert.deepEqual(inactive.resources,[]);
  await expect(409,peer,attempts,{body:{...quiz,version:2}});
  await expect(409,peer,progress,{body:{...reading,version:2}});
  const followUp=ask(faq.question);
  await post(S,questions,followUp);
  assert.equal((await one(S,followUp.questionId)).answer,undefined);
  assert.equal((await one(S,faq.questionId)).answer,original.faqs[0].answer);
  assert.equal((await get(S,history)).total,3);
 });

 await t.test('phase changes block new activity while replays recheck accounts, membership and teaching access',async()=>{
  for(const phase of ['未开始','已结束']){
   await replace(s=>{s.courses[0].phase=phase});
   await expect(409,S,questions,{body:ask('当前还可提问吗？')});
   await expect(409,T,replies,{body:{questionId:another.questionId,answer:'答复',expectedRevision:1}});
   await expect(409,peer,attempts,{body:{...quiz,version:2}});
   await expect(409,peer,progress,{body:{...reading,version:2}});
   assert.deepEqual(await post(S,questions,faq,faqKey),faqReceipt);
  }
  await replace(s=>{s.courses[0].teacherIds=s.courses[0].teacherIds.filter(id=>id!==reply.user)});
  await expect(404,reply.user,'/receipts/'+reply.key);
  await expect(404,reply.user,replies,{body:reply.body,key:reply.key});
  await replace(s=>{s.accounts.find(a=>a.id===S).enabled=false});
  await expect(404,S,'/receipts/'+firstQuiz.key);
  assert.equal((await one(reply.user,another.questionId)).studentId,peer);
  await expect(404,reply.user,questionPath(pending.questionId));
  await replace(s=>{s.classes[0].studentIds=[peer];s.classes[1].studentIds.push(S)});
  await expect(404,S,learning);
  await expect(404,S,history);
  for(const key of [askKey,firstQuiz.key,completion.key])await expect(404,S,'/receipts/'+key);
  await expect(404,S,questions,{key:askKey,body:pending});
  await expect(404,reply.user,'/receipts/'+reply.key);
  await expect(404,reply.user,replies,{key:reply.key,body:reply.body});
  await expect(404,T,questionPath(pending.questionId));
  assert.equal((await get(T,learning)).total,1);
  const moved=await get(S,there+'/learning');
  assert.equal(moved.total,0);
  assert.equal(moved.resources[0].percent,0);
  assert.equal((await get(S,there+'/quiz-history')).total,0);
  await replace(s=>{s.courses[0].linked=false});
  await expect(404,T,learning);
  await expect(404,S,'/receipts/'+faqKey);
  await expect(404,peer,progress,{body:{...reading,version:2}});
 });
});
