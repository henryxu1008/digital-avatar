import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {replaceRoster} from '../server/teaching/roster.ts';
import {courseUsageUnits} from '../shared/studio-batch.mjs';
import {lessonMap} from '../shared/studio-lesson.mjs';
import {planId,publicationPlan} from '../src/remote-teaching/published-record.ts';
import {checkStudioRecord} from '../src/studio-record.ts';
import recording from './fixtures/studio-lesson.json' with {type:'json'};
import {layeredTexts} from './studio-layered-cases.mjs';
import {lessonClassroom} from './studio-lesson-http.mjs';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {config} from './studio-revision-cases.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';

const available=existsSync('local-data/studio-semantic-books/paired.json');
const units=(input,output)=>courseUsageUnits(config,input,output);

// Only the model transport is simulated. A fresh HTTP worker, Redis wallet,
// PostgreSQL ledger and BullMQ queue exercise the real resume path.
test('a rejected chapter stops at the last good receipt, resumes once across devices and only repairs the failed step',
 {skip:available?false:'Requires the local studio-semantic-books/paired.json cache'},async t=>{
 const {book}=reviewedMaterials(),requests=[],script=[];
 async function fetcher(url,{body}){
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  const request=JSON.parse(body),action=script[requests.length];
  requests.push(request);
  assert.ok(action,'Unexpected provider dispatch');
  assert.equal(request.response_format.json_schema.strict,true);
  assert.doesNotMatch(body,/内部复核|教师甲|教师乙|T001|T002|S001|S002|fileDigest|studio-review:/u);
  if(action.beforeReply)await action.beforeReply();
  const {input,output,text}=action;
  return Response.json({model:config.model,service_tier:'default',
   usage:{prompt_tokens:input,completion_tokens:output,total_tokens:input+output,prompt_tokens_details:{cached_tokens:0}},
   choices:[{finish_reason:'stop',message:{content:text}}]});
 }
 const {f,plan,source,sample,me,model,graph}=await lessonClassroom(t,book,fetcher,'分层讲解');
 const peer=await f.peer();
 const {id,count}=plan;
 const texts=layeredTexts(plan,recording.response);
 assert.equal(texts.length,count);
 assert.equal(count,14);
 const legacy=planId(me,source,sample,'教学讲解');
 assert.notEqual(id,legacy);
 assert.equal((await peer({...plan,count:1},{op:'submit'})).status,400);
 assert.equal((await peer({...plan,id:legacy},{op:'submit'})).status,409);
 assert.equal((await peer(plan,{op:'submit',user:'S002'})).status,409);
 assert.equal(requests.length,0);

 // Locate the chapter in prerequisite order rather than assuming that
 // source number D5 maps to the fifth generation or the fifth receipt.
 const chapter=id=>texts.findIndex(s=>JSON.parse(s).heading===recording.response.lessons[id].heading);
 const rejected=chapter('D5'),repaired=chapter('D6');
 assert.ok(rejected>1&&repaired>rejected&&repaired<count-1);
 function dispatch(i,text,beforeReply){
  const n=script.length;
  script.push({step:i+1,input:200+n,output:40+2*n,text,beforeReply});
 }
 for(const [i,text] of texts.entries()){
  if(i===rejected){
   const wrong=JSON.parse(text);
   wrong.derivation.result='召回率为TP/(TP+FP)，精确率为TP/(TP+FP)。';
   dispatch(i,JSON.stringify(wrong));
   dispatch(i,JSON.stringify(wrong));
  }
  if(i===repaired){
   const missing=JSON.parse(text);
   missing.derivation.step='省略';
   dispatch(i,JSON.stringify(missing));
  }
  // Also lose the settlement response for the automatically repaired
  // chapter. The recovered debit covers both calls under one invocation.
  dispatch(i,text,i===repaired?f.drop:undefined);
 }
 const balance=async()=>Number(await f.redis(['GET','wallet:units:S001']));
 const initial=await balance();
 const receiptKey=step=>'course-ai:receipt:S001:'+id+'-step-'+step;
 const restore=async()=>{
  const reply=await peer({id},{op:'restore'});
  assert.equal(reply.status,200);
  return checkStudioRecord(await reply.json(),id,f.courseId);
 };
 f.drop();
 const [failed,duplicate]=await Promise.all([f.run(plan),peer(plan,{op:'submit'})]);
 assert.equal(duplicate.status,200);
 assert.equal(failed.state,'failed');
 assert.match(failed.error,/分母.*不扣平台积分/u);
 assert.equal(failed.steps.length,rejected,failed.error);
 assert.equal(requests.length,rejected+2,'One failed chapter may buy at most one repair per attempt');
 assert.deepEqual(failed.events.filter(e=>e.type==='recovered').map(e=>e.step),[1]);
 assert.deepEqual(failed.steps.map(s=>JSON.parse(s.text)),texts.slice(0,rejected).map(s=>JSON.parse(s)));
 const prefix=script.slice(0,rejected).reduce((sum,c)=>sum+units(c.input,c.output),0);
 assert.equal(await balance(),initial-prefix);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),rejected);
 assert.equal(await f.redis(['EXISTS','skill:hold:S001',receiptKey(rejected+1)]),0);
 assert.equal(await f.redis(['DEL',receiptKey(1)]),1);
 const partial=await restore();
 assert.equal(partial.artifact,undefined);
 assert.deepEqual(partial.steps,failed.steps);
 assert.deepEqual(await f.request(plan,'submit'),failed);
 assert.equal((await peer({id},{op:'restore',user:'S002'})).status,404);
 assert.equal(requests.length,rejected+2);
 const [first]=await f.report(true);
 assert.deepEqual([first.attempts,first.confirmed_items,first.rejected,first.repairs],[rejected+2,rejected,2,1]);

 const [done,retry]=await Promise.all([f.run(plan,'S001',failed.attempt),peer(plan,{op:'resume',attempt:failed.attempt})]);
 assert.equal(retry.status,200);
 assert.equal(done.state,'completed',done.error);
 assert.equal(done.attempt,failed.attempt+1);
 assert.deepEqual(done.events.filter(e=>e.type==='recovered').map(e=>e.step),[1,repaired+1]);
 assert.deepEqual(done.steps.slice(0,rejected),failed.steps);
 assert.deepEqual(done.steps.map(s=>JSON.parse(s.text)),texts.map(s=>JSON.parse(s)));
 assert.equal(requests.length,count+3);
 assert.deepEqual((await f.request(plan,'resume','S001',failed.attempt)),done);
 const complete=await restore();
 assert.deepEqual(complete.steps,done.steps);
 const {output}=complete.artifact;
 assert.equal(output.teaching.lessons.length,plan.sources.length);
 assert.equal(output.teaching.comparisons.length,2);
 assert.equal(output.slides.length,18);
 assert.equal(lessonMap(output).nodes.length,16);
 const order=output.teaching.lessons.map(l=>output.outline.find(t=>t.id===l.topic).source);
 assert.ok(order.indexOf('D6')<order.indexOf('D3')&&order.indexOf('D3')<order.indexOf('D7'));

 const [summary]=await f.report(true);
 assert.deepEqual([summary.attempts,summary.repairs,summary.rejected,summary.confirmed_items,summary.unconfirmed_items],
  [count+3,2,3,count,0]);
 const calls=await f.details(summary.batch_key);
 assert.deepEqual(calls.map(c=>c.step),script.map(c=>c.step));
 const payload=i=>JSON.parse(requests[i].messages.find(m=>m.role==='user').content);
 for(const [i,call] of calls.entries()){
  if(call.phase!=='repair')continue;
  const {feedback,...chapter}=payload(i);
  assert.deepEqual(chapter,payload(i-1));
  assert.equal(chapter.chapter.id,call.step===rejected+1?'D5':'D6');
  assert.match(feedback,call.step===rejected+1?/分母/u:/推导/u);
  assert.deepEqual(calls[i-1].issues,[feedback]);
 }
 assert.deepEqual(payload(rejected+2),payload(rejected),'Explicit resume starts with the original chapter request');
 const settlements=await f.pool.query(`SELECT step,invocation_id,state,units::integer AS units
  FROM teaching.ai_settlements WHERE iss=$1 AND request_key=$2 ORDER BY step`,[f.issuer,summary.batch_key]);
 assert.equal(settlements.rowCount,count);
 let debit=0;
 for(const [i,receipt] of complete.steps.entries()){
  const at=calls.filter(c=>c.step===i+1);
  const expected=i===rejected?['generation','repair','generation']:i===repaired?['generation','repair']:['generation'];
  assert.deepEqual(at.map(c=>c.phase),expected);
  assert.equal(at.at(-1).outcome,'validated');
  assert.ok(at.slice(0,-1).every(c=>c.outcome==='rejected'));
  const confirmed=at.filter(c=>c.receipt_confirmed);
  assert.equal(confirmed.length,i===repaired?2:1);
  assert.equal(new Set(confirmed.map(c=>c.invocation_id)).size,1);
  if(i===rejected)assert.notEqual(at[0].invocation_id,at.at(-1).invocation_id);
  const charged=script.filter(c=>c.step===i+1).slice(-confirmed.length);
  const input=charged.reduce((n,c)=>n+c.input,0),output=charged.reduce((n,c)=>n+c.output,0);
  assert.deepEqual([receipt.inputTokens,receipt.outputTokens,receipt.points],[input,output,units(input,output)/10000]);
  assert.deepEqual(settlements.rows[i],{step:i+1,invocation_id:confirmed[0].invocation_id,state:'confirmed',units:units(input,output)});
  debit+=units(input,output);
 }
 assert.equal(await balance(),initial-debit);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),count);
 assert.equal(await f.redis(['EXISTS','skill:hold:S001']),0);
 assert.equal(requests.length,count+3);

 // A withdrawal or edition change during the first call must not leave
 // an automatic repair authorized against an older publication.
 const stale=publicationPlan({...me,userId:'S002'},source,sample,'分层讲解',model,undefined,book.goal);
 const empty=JSON.parse(texts[0]);
 for(const key of Object.keys(empty.themes))empty.themes[key]='A';
 dispatch(0,JSON.stringify(empty),async()=>{
  const {revision,entities,relations}=source.model;
  await graph('T001',{expectedRevision:revision,entities,relations,questionVersions:[]});
 });
 const stopped=await f.run(stale,'S002');
 assert.equal(stopped.state,'failed');
 assert.deepEqual(stopped.steps,[]);
 assert.equal((await graph('S002')).model.revision,source.model.revision+1);
 assert.equal((await peer(stale,{op:'resume',attempt:stopped.attempt,user:'S002'})).status,409);
 assert.equal(await f.redis(['LLEN','skill:usage:S002']),0);
 assert.equal(requests.length,count+4,'A stale publication must not dispatch a repair');
 assert.deepEqual(await restore(),complete);

 // A material withdrawal hides both the output and the partial receipts,
 // even when a later import restores the same titles to the course.
 await replaceRoster(f.pool,teachingSnapshot(3));
 const next=teachingSnapshot(4);
 next.courses[0].materials.push(...new Set(plan.sources.map(s=>s.material)));
 await replaceRoster(f.pool,next);
 for(const [task,user] of [[plan,'S001'],[stale,'S002']]){
  assert.deepEqual((await f.request(task,'list',user)).rows,[]);
  for(const op of ['read','restore'])assert.equal((await peer(task,{op,user})).status,404);
 }
 assert.equal(await balance(),initial-debit);
 assert.equal(requests.length,count+4);
});
