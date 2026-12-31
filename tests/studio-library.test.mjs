import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createPostgresBackend,withBackend} from 'bullmq';
import {studioJudge} from '../server/studio-review.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {contend} from './teaching-postgres.mjs';
import {reviewFixture} from './studio-review-fixture.mjs';
import {documentCase} from './studio-document-cases.mjs';
import {live,passages,sources} from './studio-live-cases.mjs';

const {Queue,QueueEvents}=withBackend(createPostgresBackend);
const examples=live.openai.calls.filter(c=>c.batch==='quiz1'&&c.item).slice(0,2);

// Use two frozen OpenAI responses and hold the worker independently at
// each request. No device has to stay connected to finish generating.
function replay(failSecond){
 const gates=examples.map(()=>({started:Promise.withResolvers(),release:Promise.withResolvers()}));
 const calls=[],reviews=[];
 async function fetcher(url,options){
  const input=JSON.parse(options.body);
  if(url==='https://api.openai.com/v1/responses'){
   reviews.push(input.model);
   const {question,options}=JSON.parse(input.input[1].content).candidate;
   const {item}=examples.find(c=>c.item.question===question);
   const choice='option_'+(options.indexOf(item.answer)+1);
   return Response.json({status:'completed',model:studioJudge,service_tier:'default',
    usage:{input_tokens:100,output_tokens:10},
    output:[{type:'function_call',name:'select_choice',arguments:JSON.stringify({choice})}]});
  }
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  const step=JSON.parse(input.messages.at(-1).content),index=step.previous.length;
  calls.push(step.previous);
  gates[index].started.resolve();
  await gates[index].release.promise;
  if(failSecond&&calls.length===2)return Response.json({error:'unavailable'},{status:503});
  const {item,usage}=examples[index];
  const {ref}=step.sources.flatMap(s=>s.excerpts).find(e=>e.text===passages[item.ref]);
  const {question,answer,explanation}=item,distractors=item.options.filter(o=>o!==answer);
  const content=JSON.stringify({questions:[{ref,question,answer,explanation,distractors}]});
  return Response.json({model:live.openai.model,service_tier:'default',choices:[{message:{content}}],
   usage:{prompt_tokens:usage.input,completion_tokens:usage.output,prompt_tokens_details:{cached_tokens:usage.cached}}});
 }
 return {fetcher,calls,reviews,release:i=>gates[i].release.resolve(),
  started:i=>Promise.race([gates[i].started.promise,
   delay(30000,null,{ref:false}).then(()=>assert.fail('Worker did not start step '+(i+1)))])};
}

async function request(post,op,task,options={},status=200){
 const response=await post(task,{op,signal:AbortSignal.timeout(30000),...options});
 const result=await response.json();
 assert.equal(response.status,status,result.error);
 if(status!==200)assert.deepEqual(Object.keys(result),['error']);
 return result;
}

async function libraryFixture(t,{failSecond=false}={}){
 const model=replay(failSecond);
 let queue,events;
 t.after(async()=>{
  model.release(0);model.release(1);
  await Promise.all([queue?.close(),events?.close()]);
 });
 const f=await reviewFixture(t,{course:'模型评估',sources,credential:'fixture-only',fetcher:model.fetcher});
 const task=f.plan({count:2,goal:'关键术语'});
 const name='studio-v1-'+createHash('sha256').update(f.issuer).digest('hex').slice(0,24);
 const connection={connectionString:f.pool.options.connectionString,max:2,connectionTimeoutMillis:5000};
 assert.ok(connection.connectionString);
 queue=new Queue(name,{connection});
 events=new QueueEvents(name,{connection});
 return {f,model,task,queue,events};
}

async function assertTwoCharges(f,model,attempts,confirmed=2){
 assert.deepEqual(model.reviews,[studioJudge,studioJudge]);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),2);
 assert.equal(await f.redis(['EXISTS','skill:hold:S001']),0);
 assert.equal(Number(await f.redis(['GET','wallet:units:S001'])),1000000-examples[0].units-examples[1].units);
 const generation=(await f.report()).find(row=>row.model===live.openai.model);
 assert.deepEqual([generation.attempts,generation.confirmed_items],[attempts,confirmed]);
}

test('Cloud summaries distinguish an overview and its volumes without revealing source passages or changing old rows',async t=>{
 const {f,queue,model}=await libraryFixture(t);
 await queue.pause();
 const sections=Array.from({length:13},(_,i)=>({material:sources[0].material,section:'专题 '+i,
  text:'用相同的观测指标比较不同的实验条件。实验数据记录于该专题的附录 '+i+' 中。'}));
 const tasks=[];
 for(const part of [undefined,0,1,2]){
  const plan=f.plan(documentCase('book','课件PPT',undefined,{goal:'复习实验设计',sampling:{part},
   sources:part===undefined?sections.slice(0,1):sections}));
  await request(f.post,'submit',plan);
  tasks.push(plan);
 }
 const {rows}=await request(f.post,'list');
 assert.equal(rows.length,tasks.length);
 for(const task of tasks){
  const {createdAt,updatedAt,...row}=rows.find(row=>row.id===task.id);
  const {id,courseId,kind,goal,count,document:{coverage:{selection}}}=task;
  assert.deepEqual(row,{id,courseId,kind,goal,count,state:'waiting',saved:0,...(selection?{selection}:{})});
 }
 assert.deepEqual(rows.filter(row=>row.selection).map(row=>row.selection.part).sort(),[0,1,2]);
 assert.equal(model.calls.length,0);
});

test('A fresh device discovers and restores a Studio batch after disconnect and queue expiry without billing twice',async t=>{
 const {f,model,task,queue,events}=await libraryFixture(t);
 const context={batchId:'quiz1',mode:'课后复习',difficulty:'综合'};
 const submitted=await request(f.post,'submit',task,{fields:{context}});
 await model.started(0);
 const tab=await f.post(task,{headers:{Accept:'text/event-stream'},signal:AbortSignal.timeout(30000)});
 assert.match(tab.headers.get('content-type'),/^text\/event-stream/);
 await tab.body.cancel();
 model.release(0);
 await model.started(1);

 // The second HTTP instance has no reference to the submitting device's
 // plan, digest, batch ID, or event cursor. Discover the ID by course.
 const peer=await f.peer();
 const listed=await request(peer,'list');
 assert.equal(listed.rows.length,1);
 const [{id,createdAt,updatedAt,...summary}]=listed.rows;
 assert.equal(id,task.id);
 assert.ok(Date.parse(updatedAt)>=Date.parse(createdAt));
 assert.deepEqual(summary,{courseId:f.courseId,kind:task.kind,goal:task.goal,count:2,saved:1,state:'running'});
 const partial=await request(peer,'restore',{id});
 assert.deepEqual(partial.plan,task);
 assert.deepEqual(partial.context,context);
 assert.equal(partial.digest,submitted.digest);
 assert.equal(partial.state,'running');
 assert.equal(partial.steps.length,1);
 assert.equal(partial.artifact,undefined);
 assert.deepEqual(await request(peer,'restore',{id}),partial);
 const again=await request(peer,'submit',partial.plan);
 assert.equal(again.attempt,partial.attempt);
 assert.deepEqual(again.steps,partial.steps);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),1);

 // No subscribers remain. Observe completion through BullMQ itself, so
 // reading the finished record cannot be what created the artifact.
 const [job]=await queue.getActive();
 assert.equal(job.data.plan.id,id);
 const finished=job.waitUntilFinished(events,45000);
 model.release(1);
 await finished;
 const {rows:[stored]}=await f.pool.query('SELECT state,output FROM teaching.studio_batches WHERE batch_key=$1',[job.id]);
 assert.equal(stored.state,'completed');
 assert.equal(stored.output.quiz.length,2);
 const complete=await request(peer,'list');
 assert.equal(complete.rows.length,1);
 assert.ok(Date.parse(complete.rows[0].updatedAt)>=Date.parse(updatedAt));
 assert.deepEqual(complete.rows[0],{...listed.rows[0],state:'completed',saved:2,updatedAt:complete.rows[0].updatedAt});
 assert.deepEqual(await request(peer,'list',null,{fields:{before:id}}),{rows:[]});
 const record=await request(peer,'restore',{id});
 assert.equal(record.state,'completed');
 assert.equal(record.createdAt,createdAt);
 assert.deepEqual(record.context,context);
 assert.deepEqual(record.steps.slice(0,1),partial.steps);
 assert.equal(record.steps.length,2);
 assert.equal(record.artifact.id,id);
 assert.deepEqual(record.artifact.output,stored.output);
 assert.equal(record.artifact.output.focus,task.goal);
 assert.deepEqual(record.artifact.output.quiz.map(q=>[q.question,q.answer,q.evidence,q.review]),
  examples.map(({item})=>[item.question,item.answer,passages[item.ref],'pass']));
 assert.doesNotMatch(JSON.stringify(record),/studioInvocation|fixture-only|estimated_usd|"owner"/);
 assert.deepEqual(await f.request({id},'restore'),record);
 const view=await f.request(task);
 assert.deepEqual(await request(peer,'submit',task),view);

 // Expire both temporary copies. A late retry must not even enqueue work.
 assert.equal(await queue.remove(job.id),1);
 assert.equal(await f.redis(['DEL',...examples.map(c=>'course-ai:receipt:S001:'+id+'-step-'+c.step)]),2);
 assert.deepEqual(await request(peer,'list'),complete);
 assert.deepEqual(await request(peer,'restore',{id}),record);
 const retries=await Promise.all([f.request(task,'submit'),request(peer,'submit',task)]);
 assert.deepEqual(retries,[view,view]);
 await request(peer,'submit',{...task,goal:'其他知识点'},{},409);
 assert.ok(!await queue.getJob(job.id));
 assert.deepEqual(await f.request({id},'restore'),record);

 assert.deepEqual((await request(peer,'list',null,{user:'S002'})).rows,[]);
 await request(peer,'restore',{id},{user:'S002'},404);
 await request(peer,'list',null,{user:'S002',fields:{ownerId:'S001'}},403);
 await request(peer,'restore',{id},{fields:{courseId:999999}},403);
 // Two independent servers compete for one attempt. A lost response can
 // be replayed without duplicating the attempt, even after a later retry.
 const [q0,q1]=stored.output.quiz;
 const answers={0:q0.answer,1:q1.answer};
 const submit={requestId:randomUUID(),expectedRevision:0,answers};
 const other={...submit,requestId:randomUUID(),answers:{...answers,0:q0.options.find(x=>x!==q0.answer)}};
 const study=(change,post=peer,status=200)=>request(post,'study',task,{fields:{change}},status);
 assert.equal((await study()).studyProgress.revision,0);
 await study({...submit,answers:{0:'不是原题选项',1:q1.answer}},peer,400);
 await study({...submit,answers:{0:q0.answer},partial:true},peer,400);
 const results=await Promise.all([f.post(task,{op:'study',fields:{change:submit}}),peer(task,{op:'study',fields:{change:other}})]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const winner=results[0].ok?submit:other;
 const first=await study(winner);
 assert.deepEqual(first.studyProgress.answers,winner.answers);
 assert.equal(first.studyProgress.quizHistory.length,1);
 await study({...winner,answers:{0:'改写原回执'}},peer,409);
 const retry={requestId:randomUUID(),expectedRevision:1,answers:{1:q1.options.find(x=>x!==q1.answer)},partial:true};
 const latest=await study(retry,f.post);
 assert.equal(latest.studyProgress.revision,2);
 assert.deepEqual(latest.studyProgress.answers,{...winner.answers,...retry.answers});
 assert.deepEqual(latest.studyProgress.quizHistory.map(x=>x.answers),[winner.answers,retry.answers]);
 assert.deepEqual((await study(winner)).studyProgress,latest.studyProgress);
 assert.deepEqual((await request(peer,'restore',{id})).studyProgress,latest.studyProgress);
 await request(peer,'study',task,{user:'S002'},404);
 await request(peer,'study',task,{fields:{digest:'0'.repeat(64)}},409);
 // The server must recheck the current roster even with an unexpired
 // login. First remove the sources, then revoke enrollment altogether.
 await replaceRoster(f.pool,teachingSnapshot(3));
 assert.deepEqual((await request(peer,'list')).rows,[]);
 await request(peer,'restore',{id},{},404);
 await study(winner,peer,404);
 const revoked=teachingSnapshot(4);
 revoked.classes[0].studentIds=['S002'];
 await replaceRoster(f.pool,revoked);
 await request(peer,'list',null,{},404);
 await request(peer,'restore',{id},{},404);

 await study(undefined,f.post,404);
 assert.deepEqual(model.calls,[[],[examples[0].item.question]]);
 await assertTwoCharges(f,model,2);
});

test('Restoring a failed batch after queue expiry is read-only until the user retries the missing item',async t=>{
 const {f,model,task,queue,events}=await libraryFixture(t,{failSecond:true});
 model.release(0);
 await f.request(task,'submit');
 await model.started(1);
 const [job]=await queue.getActive();
 const finished=job.waitUntilFinished(events,45000);
 model.release(1);
 await assert.rejects(finished);
 assert.equal(await job.getState(),'failed');
 assert.equal(await queue.remove(job.id),1);
 assert.equal(await f.redis(['DEL','course-ai:receipt:S001:'+task.id+'-step-1']),1);

 const peer=await f.peer();
 const {rows:[{id,state,saved}]}=await request(peer,'list');
 assert.deepEqual([id,state,saved],[task.id,'failed',1]);
 const failed=await request(peer,'restore',{id});
 assert.equal(failed.state,'failed');
 assert.ok(failed.error);
 assert.equal(failed.artifact,undefined);
 assert.equal(failed.steps.length,1);
 assert.equal((await request(peer,'submit',failed.plan)).state,'failed');
 assert.deepEqual(await f.request({id},'restore'),failed);
 assert.equal(model.calls.length,2);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),1);

 const done=await f.run(failed.plan,'S001',failed.attempt);
 assert.equal(done.state,'completed',done.error);
 assert.equal(done.attempt,failed.attempt+1);
 assert.deepEqual(done.steps[0],failed.steps[0]);
 assert.equal((await request(peer,'restore',{id})).artifact.output.quiz.length,2);
 assert.deepEqual(await request(peer,'resume',failed.plan,{attempt:failed.attempt}),done);
 const previous=[examples[0].item.question];
 assert.deepEqual(model.calls,[[],previous,previous]);
 await assertTwoCharges(f,model,3);
});

test('Concurrent retries cannot repurchase a validated item after losing both its SQL confirmation and Redis receipt',async t=>{
 const {f,model,task}=await libraryFixture(t);
 // Interrupt only the second confirmation, after the real Redis transaction
 // has debited the wallet but before the worker can checkpoint its receipt.
 await f.pool.query(`ALTER TABLE teaching.studio_provider_calls
  ADD CONSTRAINT interrupt_confirmation CHECK (step<>2 OR NOT receipt_confirmed)`);
 model.release(0);model.release(1);
 const failed=await f.run(task);
 assert.equal(failed.state,'failed');
 assert.equal(failed.steps.length,1);
 await assertTwoCharges(f,model,2,1);
 const {rows}=await f.pool.query(`SELECT outcome,receipt_confirmed FROM teaching.studio_provider_calls
  WHERE step=2 AND phase='generation'`);
 assert.deepEqual(rows,[{outcome:'validated',receipt_confirmed:false}]);
 await f.pool.query('ALTER TABLE teaching.studio_provider_calls DROP CONSTRAINT interrupt_confirmation');
 assert.equal(await f.redis(['DEL','course-ai:receipt:S001:'+task.id+'-step-2']),1);

 const peer=await f.peer();
 const [retry]=await Promise.all([
  f.run(task,'S001',failed.attempt),request(peer,'resume',task,{attempt:failed.attempt})
 ]);
 assert.equal(retry.state,'failed');
 assert.equal(retry.attempt,failed.attempt+1);
 assert.match(retry.error,/无法排除已结算/);
 assert.deepEqual(retry.steps,failed.steps);
 assert.equal((await request(peer,'restore',task)).artifact,undefined);
 assert.deepEqual(model.calls,[[],[examples[0].item.question]]);
 await assertTwoCharges(f,model,2,1);
});

test('an original Redis receipt cannot override a later proof mismatch during Studio recovery',async t=>{
 const {f,model,task}=await libraryFixture(t);
 // Interrupt SQL confirmation after the wallet has committed the debit.
 // Keep the receipt on Redis and record a conflicting reconciliation result.
 await f.pool.query(`ALTER TABLE teaching.studio_provider_calls
  ADD CONSTRAINT interrupt_confirmation CHECK (step<>2 OR NOT receipt_confirmed)`);
 model.release(0);model.release(1);
 const failed=await f.run(task);
 assert.equal(failed.state,'failed');
 assert.equal(failed.steps.length,1);
 await f.pool.query('ALTER TABLE teaching.studio_provider_calls DROP CONSTRAINT interrupt_confirmation');
 const changed=await f.pool.query(`UPDATE teaching.ai_settlements SET state='mismatch'
  WHERE iss=$1 AND step=2 AND state='pending'`,[f.issuer]);
 assert.equal(changed.rowCount,1);
 assert.equal(await f.redis(['EXISTS','course-ai:receipt:S001:'+task.id+'-step-2']),1);
 const next=await f.run(task,'S001',failed.attempt);
 assert.equal(next.state,'failed');
 assert.match(next.error,/核对积分用量/);
 assert.deepEqual(next.steps,failed.steps);
 assert.equal((await f.pool.query("SELECT state FROM teaching.ai_settlements WHERE step=2")).rows[0].state,'mismatch');
 await assertTwoCharges(f,model,2,1);
});

test('Upgrading two servers imports a retained pre-library BullMQ job once without regenerating it',async t=>{
 const {f,model,task,queue}=await libraryFixture(t);
 model.release(0);model.release(1);
 const done=await f.run(task);
 assert.equal(done.state,'completed',done.error);
 await f.stopServers();

 // Recreate the old storage layout in the throwaway database. Before the
 // migration only the completed BullMQ job held the receipts and events.
 const [job]=await queue.getCompleted();
 assert.equal(job.data.plan.id,task.id);
 await job.updateData({...job.data,steps:done.steps,events:done.events});
 const removed=await f.pool.query('DELETE FROM teaching.studio_batches WHERE batch_key=$1',[job.id]);
 assert.equal(removed.rowCount,1);

 // SHARE lets both servers discover the missing row but blocks both
 // INSERTs until PostgreSQL confirms they are competing for the same task.
 const open=async()=>{
  const post=await f.peer();
  return {post,listing:await request(post,'list')};
 };
 const [{post:left,listing:a},{post:right,listing:b}]=await contend(f.pool,
  'LOCK TABLE teaching.studio_batches IN SHARE MODE',[open,open]);
 assert.deepEqual(a,b);
 assert.deepEqual(a.rows.map(row=>row.id),[task.id]);
 const record=await request(left,'restore',{id:a.rows[0].id});
 assert.deepEqual(record.steps,done.steps);
 assert.equal(record.artifact.id,task.id);
 assert.deepEqual(record.artifact.output.quiz.map(q=>q.question),examples.map(c=>c.item.question));
 assert.deepEqual(await request(right,'read',record.plan),done);
 assert.deepEqual(await request(right,'submit',record.plan),done);
 assert.equal(model.calls.length,2);
 await assertTwoCharges(f,model,2);
});
