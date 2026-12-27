import test from 'node:test';
import assert from 'node:assert/strict';
import {EventSourceParserStream} from 'eventsource-parser/stream';
import {studioJudge} from '../server/studio-review.mjs';
import {reviewFixture} from './studio-review-fixture.mjs';
import {live,passages,sources,savedOutput} from './studio-live-cases.mjs';

const headers={Accept:'text/event-stream'};
const cards=live.openai.calls.filter(c=>c.batch==='cards1'&&c.item).slice(0,2);

// Keep the same HTTP response open across worker checkpoints. The client
// only issues a second read when the test deliberately drops the first one.
async function subscribe(post,task,from=0){
 const response=await post(task,{fields:{from},headers,signal:AbortSignal.timeout(45000)});
 assert.equal(response.status,200);
 assert.match(response.headers.get('content-type'),/^text\/event-stream/);
 assert.equal(response.headers.get('x-accel-buffering'),'no');
 assert.match(response.headers.get('cache-control'),/no-store/);
 const reader=response.body.pipeThrough(new TextDecoderStream())
  .pipeThrough(new EventSourceParserStream({onError:'terminate'})).getReader();
 let cursor=from;
 return {
  close:()=>reader.cancel(),
  async next(until=()=>true){
   for(;;){
    const {done,value}=await reader.read();
    assert.equal(done,false,'unexpected end of Studio subscription');
    const view=JSON.parse(value.data);
    assert.ok(['progress','done'].includes(value.event),view.error||value.event);
    assert.equal(view.id,task.id);
    assert.equal(view.from,cursor);
    assert.doesNotMatch(value.data,/studioInvocation|fixture-only|estimated_usd|"plan"|"owner"/);
    cursor+=view.steps.length;
    assert.ok(cursor<=task.count);
    const terminal=['completed','failed'].includes(view.state);
    assert.equal(value.event,terminal?'done':'progress');
    if(terminal){
     assert.equal((await reader.read()).done,true);
     assert.ok(until(view),view.error||'missing intermediate progress');
     return view;
    }
    if(until(view))return view;
   }
  }
 };
}

test('Studio streams committed receipts across HTTP instances and reconnects without another purchase',async t=>{
 // Replay two frozen OpenAI flashcards. Separate gates make the intermediate
 // state observable even on a slow CI host. No network model client is used.
 const gates=Array.from({length:3},()=>Promise.withResolvers());
 const calls=[],reviews=[];
 const fetcher=async(url,options)=>{
  const input=JSON.parse(options.body);
  if(url==='https://api.openai.com/v1/responses'){
   reviews.push(input.model);
   return Response.json({status:'completed',model:studioJudge,service_tier:'default',
    usage:{input_tokens:100,output_tokens:10},
    output:[{type:'function_call',name:'select_choice',arguments:JSON.stringify({choice:'pass'})}]});
  }
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  const index=calls.length;
  const step=JSON.parse(input.messages.at(-1).content);
  calls.push(step.previous);
  await gates[index].promise;
  if(index===2)return Response.json({error:'offline'},{status:503});
  const {item,usage}=cards[index];
  // The frozen corpus only keeps cited paragraphs. Use the current
  // excerpt number for the same text instead of the original document ID.
  const {ref}=step.sources.flatMap(s=>s.excerpts).find(e=>e.text===passages[item.ref]);
  return Response.json({model:live.openai.model,service_tier:'default',
   choices:[{message:{content:JSON.stringify({cards:[{...item,ref}]})}}],
   usage:{prompt_tokens:usage.input,completion_tokens:usage.output,prompt_tokens_details:{cached_tokens:usage.cached}}});
 };
 const f=await reviewFixture(t,{course:'模型评估',sources,credential:'fixture-only',fetcher});
 const task=f.plan({kind:'记忆闪卡',count:2});
 const wallet=async()=>Number(await f.redis(['GET','wallet:units:S001']));
 const paid=async()=>f.redis(['LLEN','skill:usage:S001']);
 try{
  const initial=await f.request(task,'submit');
  assert.equal(initial.steps.length,0);
  // Wait for the original worker to own the job before starting the peer.
  // Closing its subscriber during generation must leave that worker running.
  const owner=await subscribe(f.post,task);
  await owner.next(view=>view.events.some(e=>e.type==='dispatched'));
  await owner.close();
  const peer=await f.peer();
  for(const [user,fields,status] of [
   ['S002',{ownerId:'S001'},403],['S002',{},404],['S001',{digest:'0'.repeat(64)},409],['S001',{from:1},409]
  ]){
   const denied=await peer(task,{user,headers,fields,signal:AbortSignal.timeout(15000)});
   assert.equal(denied.status,status);
   assert.deepEqual(Object.keys(await denied.json()),['error']);
  }
  const first=await subscribe(peer,task);
  const running=await first.next(view=>view.events.some(e=>e.type==='dispatched'));
  assert.equal(running.digest,initial.digest);
  assert.equal(running.state,'running');
  assert.equal(running.steps.length,0);
  f.drop(); // Redis commits the debit but the worker loses its acknowledgement.
  const released=performance.now();
  gates[0].resolve();
  const saved=await first.next(view=>view.steps.length>0);
  assert.ok(performance.now()-released<14000,'cross-instance progress should precede the 15 second idle refresh');
  assert.equal(saved.state,'running');
  assert.ok(saved.events.some(e=>e.type==='recovered'&&e.step===1));
  assert.deepEqual(JSON.parse(saved.steps[0].text),savedOutput(cards[0]));
  await first.close();
  assert.equal(await paid(),1);

  // The persisted tab resumes after the first item. A second observer that
  // refreshed just before saving the first receipt must receive it again.
  const restored=await subscribe(f.post,task,1);
  const pending=await restored.next();
  assert.equal(pending.steps.length,0);
  const replay=await subscribe(peer,task);
  assert.deepEqual((await replay.next()).steps,saved.steps);
  await replay.close();
  gates[1].resolve();
  const second=await restored.next(view=>view.steps.length>0);
  assert.deepEqual(JSON.parse(second.steps[0].text),savedOutput(cards[1]));
  const done=second.state==='completed'?second:await restored.next(view=>view.state==='completed');
  assert.equal(done.state,'completed');
  assert.deepEqual(done.events.filter(e=>e.type==='saved').map(e=>e.step),[1,2]);
  const original=await f.request(task);
  assert.deepEqual(original.steps,[...saved.steps,...second.steps]);
  assert.deepEqual(await f.request(task,'submit'),original);
  // A tab that missed the final event can recover the outstanding receipt
  // directly as JSON without opening another long-lived response.
  const final=await peer(task,{headers,fields:{from:1},signal:AbortSignal.timeout(15000)});
  assert.match(final.headers.get('content-type'),/^application\/json/);
  assert.deepEqual(await final.json(),{...original,from:1,steps:second.steps});
  assert.deepEqual(calls,[[],[cards[0].item.heading]]);
  assert.deepEqual(reviews,[studioJudge,studioJudge]);
  const generation=(await f.report()).find(row=>row.model===live.openai.model);
  assert.deepEqual([generation.attempts,generation.confirmed_items],[2,2]);
  const balance=1000000-cards[0].units-cards[1].units;
  assert.equal(await wallet(),balance);
  assert.equal(await paid(),2);
  assert.equal(await f.redis(['EXISTS','skill:hold:S001']),0);

  // A failed attempt is a terminal view. Reading it must never retry it.
  const failedTask=f.plan({kind:'记忆闪卡'});
  await f.request(failedTask,'submit');
  const failure=await subscribe(peer,failedTask);
  await failure.next(view=>view.events.some(e=>e.type==='dispatched'));
  gates[2].resolve();
  const failed=await failure.next(view=>view.state==='failed');
  assert.ok(failed.error);
  assert.deepEqual(failed.steps,[]);
  const reread=await f.post(failedTask,{headers,signal:AbortSignal.timeout(15000)});
  assert.deepEqual(await reread.json(),failed);
  assert.equal(calls.length,3);
  assert.equal(await wallet(),balance);
  assert.equal(await paid(),2);
  assert.equal(await f.redis(['EXISTS','skill:hold:S001']),0);
 }finally{for(const gate of gates)gate.resolve()}
});
