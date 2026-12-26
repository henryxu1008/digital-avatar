import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {contend} from './teaching-postgres.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

test('teacher interventions, student evidence and follow-ups through HTTP and PostgreSQL',async t=>{
 const {request,restart,pool,courseId,otherCourseId}=await teachingTestServer(t,{browser:false});
 const teacher='T001',colleague='T002',student='S001',peer='S002',other='S003';
 const course='/courses/'+courseId,base=course+'/interventions',elsewhere='/courses/'+otherCourseId+'/interventions';
 const receive=base+'/receive',learn=base+'/study',retest=base+'/retest',feedback=base+'/feedback';
 const practice=course+'/quiz-attempts',progress=course+'/resource-progress',history=course+'/quiz-history';
 const old=teachingSnapshot().courses[0];
 const quiz={id:'p1',version:1},resource={id:'r1',version:1};
 const batch={interventionId:randomUUID(),rosterVersion:1,wholeClass:true,kind:'复习资料',
  message:'阅读资料后完成指定复测',quiz,resource};
 const direct=(studentId,fields={})=>({
  interventionId:randomUUID(),rosterVersion:1,studentId,kind:'定向答疑',message:'请说明判断依据',...fields,
 });
 const publication='LOCK TABLE teaching.intervention_batches IN SHARE MODE';
 const steps='LOCK TABLE teaching.interventions IN SHARE MODE';
 const competing='LOCK TABLE teaching.quiz_attempts IN SHARE MODE';
 const action=(user,path,body)=>({user,path,body,key:randomUUID()});
 const send=job=>request(job.user,job.path,{body:job.body,key:job.key});
 async function expect(status,user,path,options){
  const response=await request(user,path,options);
  assert.equal(response.status,status,user+' '+path+' '+JSON.stringify(response.data).slice(0,300));
  assert.equal(response.cache,'no-store');
  return response.data;
 }
 const get=(user,path)=>expect(200,user,path);
 const post=(user,path,body)=>expect(200,user,path,{body});
 const reject=(status,user,path,body)=>expect(status,user,path,{body});
 const item=(user,id)=>get(user,base+'/'+id);
 const list=(user,id=batch.interventionId)=>get(user,base+'?interventionId='+id);
 const pending=async user=>(await get(user,'/me')).courses.find(c=>c.id===courseId).pendingInterventions;
 const currentResource=async user=>(await get(user,course+'/learning')).resources[0];
 const ordinary=(expectedRevision,selected,version=1)=>({questionId:quiz.id,version,selected,expectedRevision});
 const recorded=async(key,count)=>{
  const {rows}=await pool.query(`SELECT
   (SELECT count(*)::int FROM teaching.events WHERE request_id=$1) AS events,
   (SELECT count(*)::int FROM teaching.receipts WHERE request_id=$1) AS receipts`,[key]);
  assert.deepEqual(rows[0],{events:count,receipts:count});
 };
 const replay=[];
 function remember(job,receipt){
  const {itemId,interventionId,expectedRevision=0}=job.body;
  assert.equal(receipt.requestId,job.key);
  assert.deepEqual(receipt.targets,[{courseId,learningId:itemId??interventionId,revision:expectedRevision+1}]);
  replay.push({...job,receipt});
 }
 async function save(job){
  const receipt=await expect(200,job.user,job.path,{body:job.body,key:job.key});
  remember(job,receipt);
 }
 async function race(lock,a,b){
  const jobs=[a,b];
  const results=await contend(pool,lock,jobs.map(job=>()=>send(job)));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results.findIndex(r=>r.status===200);
  await recorded(jobs[winner].key,1);
  await recorded(jobs[1-winner].key,0);
  if(jobs[winner].path!==practice)remember(jobs[winner],results[winner].data);
  return jobs[winner];
 }
 const original=action(teacher,base,batch);
 let first,second,priorCompletion,followUp;

 await t.test('explicit audiences, roster, resource and practice versions are validated before delivery',async()=>{
  const menu=await get(teacher,base);
  assert.equal(menu.total,0);
  assert.deepEqual(menu.students.map(s=>s.id),[student,peer]);
  assert.deepEqual(menu.quizzes.map(q=>q.id),[quiz.id]);
  assert.deepEqual(menu.resources.map(r=>r.id),[resource.id]);
  await reject(404,student,base,batch);
  await reject(404,colleague,elsewhere,batch);
  await reject(404,teacher,base,direct(other));
  for(const patch of [{wholeClass:undefined},{studentId:student},{parentId:randomUUID()},
   {message:' '},{message:'字'.repeat(1001)}])
   await reject(400,teacher,base,{...batch,...patch});
  for(const patch of [{rosterVersion:2},{resource:{...resource,version:2}},
   {quiz:{...quiz,version:2}},{quiz:{id:'q1',version:1}}])
   await reject(409,teacher,base,{...batch,...patch});
  assert.equal((await get(teacher,base)).total,0);
  assert.equal((await pool.query('SELECT id FROM teaching.intervention_batches')).rowCount,0);
  assert.equal(await pending(student),0);
 });

 await t.test('one atomic publication captures the latest prior attempt for each current recipient',async()=>{
  await post(student,practice,ordinary(0,0));
  await post(student,practice,ordinary(1,1));
  await post(student,progress,{resourceId:resource.id,version:1,percent:100,expectedRevision:0});
  await post(peer,progress,{resourceId:resource.id,version:1,percent:25,expectedRevision:0});
  priorCompletion=await currentResource(student);
  const results=await contend(pool,publication,[()=>send(original),()=>send(original)]);
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  assert.deepEqual(results[0].data,results[1].data);
  assert.doesNotMatch(JSON.stringify(results[0].data),/S001|S002|studentId|message/);
  remember(original,results[0].data);
  await recorded(original.key,1);
  await reject(409,teacher,base,batch);
  await expect(409,teacher,base,{key:original.key,body:{...batch,message:'不同内容'}});
  const group=await list(colleague);
  assert.equal(group.total,2);
  assert.equal(group.effect.sent,2);
  assert.equal(group.effect.assignedRetests,2);
  assert.equal(group.effect.comparable,0);
  first=group.items.find(i=>i.studentId===student).id;
  second=group.items.find(i=>i.studentId===peer).id;
  assert.notEqual(first,second);
  const summary=await list(student);
  assert.equal(summary.total,1);
  assert.deepEqual(summary.students,[]);
  assert.equal(summary.items[0].id,first);
  assert.equal(summary.items[0].wholeClass,true);
  assert.equal((await item(teacher,first)).baselineCorrect,false);
  assert.equal((await item(teacher,second)).baselineCorrect,undefined);
  assert.equal((await item(student,first)).quiz,undefined);
  assert.equal(await pending(student),1);
  assert.equal((await get(teacher,elsewhere)).total,0);
  await expect(404,peer,base+'/'+first);
  await expect(404,teacher,elsewhere+'/'+first);
  await expect(404,colleague,'/receipts/'+original.key);
 });

 await t.test('receipt and learning must be confirmed even when the resource was already completed',async()=>{
  const start={itemId:first,expectedRevision:1};
  await reject(404,teacher,receive,start);
  await reject(404,peer,receive,start);
  await reject(404,student,elsewhere+'/receive',start);
  await reject(409,student,learn,start);
  await reject(409,student,retest,{...start,selected:0,expectedAttemptRevision:2});
  await reject(409,student,feedback,{...start,feedback:'提前反馈'});
  await reject(409,teacher,base,direct(student,{parentId:first}));
  await race(steps,action(student,receive,start),action(student,receive,start));
  const accepted=await item(student,first);
  assert.ok(accepted.receivedAt);
  assert.equal(accepted.learnedAt,undefined);
  assert.equal(accepted.quiz,undefined);
  await reject(409,student,receive,{...start,expectedRevision:2});
  await reject(409,student,learn,start);
  await post(student,practice,ordinary(2,0));
  await save(action(student,learn,{itemId:first,expectedRevision:2}));
  assert.deepEqual(await currentResource(student),priorCompletion);
  const learned=await item(student,first);
  assert.ok(learned.learnedAt);
  assert.equal(learned.quiz.attemptRevision,3);
  assert.equal(learned.quiz.result,undefined);
  assert.equal(learned.retestedAt,undefined);
  assert.equal(learned.baselineCorrect,false);
  assert.doesNotMatch(JSON.stringify(learned.quiz),/correct|explanation/);
  await reject(409,student,feedback,{itemId:first,expectedRevision:3,feedback:'仅完成普通练习'});
  await reject(400,student,retest,{itemId:first,expectedRevision:3,selected:2,expectedAttemptRevision:3});
  await reject(400,student,retest,{itemId:first,expectedRevision:3,selected:0,expectedAttemptRevision:3,attemptId:randomUUID()});
  assert.equal((await get(student,history)).total,3);
 });

 await t.test('ordinary practice and retesting compete for one revision, and later attempts cannot replace evidence',async()=>{
  const retake={itemId:first,expectedRevision:3,selected:0,expectedAttemptRevision:3};
  const winner=await race(competing,action(student,practice,ordinary(3,1)),action(student,retest,retake));
  const fresh=await item(student,first);
  assert.equal(fresh.quiz.attemptRevision,4);
  assert.equal((await get(student,history)).total,4);
  if(winner.path===practice){
   assert.equal(fresh.revision,3);
   assert.equal(fresh.retestedAt,undefined);
   await save(action(student,retest,{...retake,expectedAttemptRevision:fresh.quiz.attemptRevision}));
  }
  const linked=await item(student,first);
  assert.equal(linked.revision,4);
  assert.equal(linked.retestCorrect,true);
  assert.equal(linked.quiz.result.selected,0);
  assert.equal(linked.quiz.result.correct,0);
  await post(student,practice,ordinary(linked.quiz.attemptRevision,1));
  await reject(409,student,retest,{...retake,expectedRevision:4,expectedAttemptRevision:linked.quiz.attemptRevision+1});
  const after=await item(student,first);
  assert.deepEqual(after.quiz.result,linked.quiz.result);
  assert.equal(after.quiz.attemptRevision,linked.quiz.attemptRevision);
  assert.equal(after.retestedAt,linked.retestedAt);
  assert.equal((await get(student,course+'/study')).quizCorrect,0);
  assert.equal((await list(teacher)).effect.improved,1);
  await reject(409,teacher,base,direct(student,{parentId:first}));
  await reject(400,student,feedback,{itemId:first,expectedRevision:4,feedback:' '});
  await race(steps,action(student,feedback,{itemId:first,expectedRevision:4,feedback:'已复习'}),
   action(student,feedback,{itemId:first,expectedRevision:4,feedback:'已掌握'}));
  assert.equal(await pending(student),0);
  assert.equal((await item(teacher,first)).revision,5);
  await reject(409,student,feedback,{itemId:first,expectedRevision:5,feedback:'覆盖'});
 });

 const next=teachingSnapshot(2);
 Object.assign(next.courses[0].resources[0],{version:2,content:'新资料'});
 Object.assign(next.courses[0].questions[1],{version:2,question:'新版试题',options:['新一','新二'],correct:1,explanation:'新版解析'});
 await t.test('an untested student completes the original versions after rollover without inventing a baseline',async()=>{
  await save(action(peer,receive,{itemId:second,expectedRevision:1}));
  await replaceRoster(pool,next);
  await post(peer,practice,ordinary(0,1,2));
  await save(action(peer,learn,{itemId:second,expectedRevision:2}));
  const pinned=await item(peer,second);
  assert.equal(pinned.resource.content,old.resources[0].content);
  assert.equal(pinned.resource.version,1);
  assert.equal(pinned.quiz.version,1);
  assert.deepEqual(pinned.quiz.options,old.questions[1].options);
  assert.equal(pinned.quiz.attemptRevision,0);
  assert.equal(pinned.baselineCorrect,undefined);
  assert.equal((await currentResource(peer)).percent,0);
  assert.equal((await get(peer,course+'/study')).resourcesCompleted,1);
  const retry={itemId:second,expectedRevision:3,selected:0,expectedAttemptRevision:0};
  await race(steps,action(peer,retest,retry),action(peer,retest,retry));
  assert.equal((await item(peer,second)).quiz.result.explanation,old.questions[1].explanation);
  const records=await get(peer,history);
  assert.deepEqual(records.items.map(i=>[i.version,i.correct]),[[1,0],[2,1]]);
  await save(action(peer,feedback,{itemId:second,expectedRevision:4,feedback:'完成原版本'}));
  const effect=(await list(teacher)).effect;
  assert.deepEqual(effect,{sent:2,received:2,learned:2,assignedRetests:2,retested:2,feedbackCount:2,
   comparable:1,beforeCorrect:0,afterCorrect:1,improved:1});
  assert.deepEqual((await get(teacher,course+'/study')).interventionEffect,effect);
  assert.equal((await list(peer)).effect.comparable,0);
  assert.equal((await list(peer)).effect.retested,1);
 });

 await t.test('follow-ups stay with the original student and two teachers can create only one',async()=>{
  await reject(409,teacher,base,direct(peer,{parentId:first}));
  await reject(404,teacher,elsewhere,direct(other,{parentId:first}));
  const one=direct(student,{parentId:first}),two=direct(student,{parentId:first});
  followUp=await race(publication,action(teacher,base,one),action(colleague,base,two));
  const parent=await item(teacher,first);
  const child=await item(student,parent.followUpId);
  assert.equal(child.parentId,first);
  assert.equal(child.teacherId,followUp.user);
  assert.equal(child.wholeClass,false);
  assert.equal(child.interventionId,followUp.body.interventionId);
  assert.equal((await pool.query('SELECT id FROM teaching.intervention_batches')).rowCount,2);
  await expect(404,peer,base+'?interventionId='+child.interventionId);
  await post(student,receive,{itemId:child.id,expectedRevision:1});
  await post(student,learn,{itemId:child.id,expectedRevision:2});
  await reject(409,student,retest,{itemId:child.id,expectedRevision:3,selected:0,expectedAttemptRevision:0});
  await post(student,feedback,{itemId:child.id,expectedRevision:3,feedback:'答疑已解决'});
  assert.equal((await item(teacher,child.id)).revision,4);
  assert.equal((await list(teacher)).effect.sent,2);
  assert.equal((await get(teacher,base)).total,3);
 });

 await t.test('a concurrent ordinary completion and learning confirmation share one resource completion',async()=>{
  const personal=direct(peer,{parentId:second,resource:{id:resource.id,version:2}});
  await post(colleague,base,personal);
  const [{id}]=(await list(peer,personal.interventionId)).items;
  await post(peer,receive,{itemId:id,expectedRevision:1});
  const confirm=action(peer,learn,{itemId:id,expectedRevision:2});
  const reading=action(peer,progress,{resourceId:resource.id,version:2,percent:100,expectedRevision:0});
  const [confirmed,read]=await contend(pool,'LOCK TABLE teaching.resource_progress IN SHARE MODE',
   [()=>send(confirm),()=>send(reading)]);
  assert.equal(confirmed.status,200);
  assert.ok([200,409].includes(read.status));
  assert.equal((await item(peer,id)).revision,3);
  const latest=await currentResource(peer);
  assert.equal(latest.percent,100);
  assert.equal(latest.revision,1);
  assert.equal((await get(peer,course+'/study')).resourcesCompleted,2);
 });

 await t.test('restart and same-key retries recover each stage without duplicating effects',async()=>{
  const before=await get(teacher,base);
  const attempts=await get(student,history);
  await restart();
  for(const job of replay){
   assert.deepEqual(await get(job.user,'/receipts/'+job.key),job.receipt);
   assert.deepEqual(await expect(200,job.user,job.path,{key:job.key,body:job.body}),job.receipt);
   await expect(404,job.user,'/receipts/'+job.key,{overrides:{courseIds:[otherCourseId]}});
   await recorded(job.key,1);
  }
  assert.deepEqual(await get(teacher,base),before);
  assert.deepEqual(await get(student,history),attempts);
 });

 await t.test('a revoked teacher, moved student or unlinked course cannot read or replay old interventions',async()=>{
  let revision=next.revision;
  const replace=mutate=>{
   const data=structuredClone(next);
   data.revision=++revision;
   mutate(data);
   return replaceRoster(pool,data);
  };
  const denied=async job=>{
   await expect(404,job.user,'/receipts/'+job.key);
   await expect(404,job.user,job.path,{key:job.key,body:job.body});
  };
  await replace(s=>{s.courses[0].phase='已结束'});
  assert.deepEqual((await send(original)).data,replay[0].receipt);
  await reject(409,teacher,base,direct(student));
  await replace(s=>{s.courses[0].teacherIds=[colleague]});
  await denied(original);
  await expect(404,teacher,base+'/'+first);
  await replace(s=>{s.classes[0].studentIds=[peer];s.classes[1].studentIds.push(student)});
  for(const job of replay.filter(j=>j.user===student))await denied(job);
  await denied(followUp);
  await expect(404,teacher,base+'/'+first);
  assert.equal((await list(teacher)).total,1);
  assert.equal((await list(teacher)).effect.comparable,0);
  assert.deepEqual(await get(teacher,'/receipts/'+original.key),replay[0].receipt);
  assert.equal((await get(student,elsewhere)).total,0);
  await replace(s=>{s.classes[0].studentIds=[other]});
  await denied(original);
  assert.equal((await get(teacher,base)).total,0);
  assert.equal(await pending(other),0);
  await replace(s=>{s.courses[0].linked=false});
  for(const job of replay)await denied(job);
 });
});
