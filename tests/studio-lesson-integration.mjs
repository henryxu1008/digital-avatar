import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import test from 'node:test';
import {createPostgresBackend,withBackend} from 'bullmq';
import {courseUsageUnits,documentOutput,documentPlanIssue,studioStep} from '../shared/studio-batch.mjs';
import {studioOutputTokens} from '../shared/studio-format.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {lessonMap} from '../shared/studio-lesson.mjs';
import {textId} from '../shared/text-id.ts';
import {planId,publicationPlan} from '../src/remote-teaching/published-record.ts';
import {checkStudioRecord} from '../src/studio-record.ts';
import capture from './fixtures/studio-published-course.json' with {type:'json'};
import online from './fixtures/studio-lesson-online.json' with {type:'json'};
import {studentMaterials} from './studio-published-materials.mjs';
import {lessonClassroom} from './studio-lesson-http.mjs';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {documentFetcher} from './studio-documents-live.mjs';
import {documentCase} from './studio-document-cases.mjs';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import {lessonOptions} from './studio-lesson-live.mjs';

test('lesson preflight never needs credentials and the live command is explicit and single-use',async()=>{
 assert.deepEqual(lessonOptions(['--preflight'],'unused'),{});
 for(const args of [[],['--preflight','out'],['--live-openai'],['--live-openai','out','again'],['--live-openai','--preflight']])
  assert.throws(()=>lessonOptions(args,'unused'),/Expected/);
 assert.throws(()=>lessonOptions(['--live-openai','out']),/REVIEW_OPENAI_ENV/);
 assert.equal(lessonOptions(['--live-openai','out'],'unused').directory,'out');
 // Exercise the same egress guard without the optional two-book cache.
 const plan=documentCase('postgres','课件PPT'),pending={id:'local',plan};
 const expected=studioDocumentResponse(documentsEnabled,9,studioStep(plan,[]));
 const data={model:capture.cases[0].model,stream:false,service_tier:'default',max_completion_tokens:studioOutputTokens(plan.kind),
  messages:[{role:'system',content:expected.system},{role:'user',content:expected.input}],response_format:expected.responseFormat};
 let reads=0,calls=0;
 const events=[],credential=randomUUID(),url='https://api.openai.com/v1/chat/completions';
 const fetcher=documentFetcher({current:()=>pending,book:{sampling:{}},log:r=>events.push(r),
  readKey:()=>{reads++;return credential},transport:async()=>{calls++;throw Error('connection interrupted')}});
 const post=(body,endpoint=url)=>fetcher(endpoint,{method:'POST',headers:{},body});
 const body=JSON.stringify(data);
 await assert.rejects(post(body,'https://example.test/'));
 await assert.rejects(post(JSON.stringify({...data,n:2})),/Unexpected provider request/);
 await assert.rejects(post(body+' '.repeat(49152)),/budget/);
 assert.deepEqual([calls,reads],[0,0]);
 await assert.rejects(post(body),/transport interrupted/);
 await assert.rejects(post(body),/duplicate/);
 assert.deepEqual([calls,reads],[1,1]);
 assert.equal(JSON.stringify(events).includes(credential),false);
 assert.deepEqual(events.map(e=>e.stage),['preflight-limit','dispatch','transport-error']);
});

// Only the provider is replaced. The recording supplies the content, while
// token counts and wallet movements belong to this isolated test alone.
const available=existsSync('local-data/studio-semantic-books/paired.json');
test('two teachers publish a lesson, two devices share one settlement, and a newer graph blocks only new dispatches',
 {skip:available?false:'Requires the local studio-semantic-books/paired.json cache'},async t=>{
 const {response}=JSON.parse(readFileSync(new URL('./fixtures/studio-lesson.json',import.meta.url),'utf8'));
 assert.ok(response);
 const {book}=reviewedMaterials();
 const usage={prompt_tokens:200,completion_tokens:40,total_tokens:240},calls=[];
 async function fetcher(url,options){
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  calls.push(JSON.parse(options.body));
  assert.equal(calls.length,1,'Unexpected extra generation or repair');
  return Response.json({model:capture.cases[0].model,service_tier:'default',usage,
   // A complete response exactly at the budget must not buy a continuation.
   choices:[{finish_reason:'length',message:{content:JSON.stringify(response)}}]});
 }
 const {f,me,model,graph,source,sample,plan}=await lessonClassroom(t,book,fetcher);
 const peer=await f.peer();
 const ordinary=planId(me,source,sample,'课件PPT');
 assert.notEqual(plan.id,ordinary);
 const changed=structuredClone(plan);
 changed.sources[0].text+='未发布的新增内容。';
 const missing=structuredClone(plan),window=missing.document.coverage.course;
 window.links=window.links.filter(([a,b])=>a!==6||b!==3);
 assert.equal(window.links.length,plan.document.coverage.course.links.length-1);
 const recap=structuredClone(plan);
 delete recap.document.coverage.course.revisit;
 for(const invalid of [{...plan,id:randomUUID()},{...plan,id:ordinary},changed,missing,recap]){
  assert.equal(documentPlanIssue(invalid),null);
  assert.equal((await f.post(invalid,{op:'submit'})).status,409);
 }
 assert.equal((await peer(plan,{op:'submit',user:'S002'})).status,409);
 assert.equal((await peer(plan,{op:'restore'})).status,404);
 assert.equal(calls.length,0);

 const balance=async()=>Number(await f.redis(['GET','wallet:units:S001']));
 const initial=await balance();
 f.drop(); // The worker loses the acknowledgement of the committed debit.
 const [view,duplicate]=await Promise.all([f.run(plan),peer(plan,{op:'submit'})]);
 assert.equal(duplicate.status,200);
 assert.equal((await duplicate.json()).id,plan.id);
 assert.equal(view.state,'completed',view.error);
 assert.deepEqual(view.events.filter(e=>e.type==='recovered').map(e=>e.step),[1]);
 assert.equal(view.steps.length,1);
 assert.equal(calls.length,1);
 const schema=calls[0].response_format.json_schema;
 assert.equal(schema.name,'studio_lesson_deck');
 assert.equal(schema.strict,true);
 assert.doesNotMatch(JSON.stringify(calls[0]),/内部复核|教师甲|教师乙|T001|T002|S001|fileDigest|studio-review:/);
 const fresh=await graph(me.userId);
 const id=planId(me,fresh,studentMaterials(book,fresh).sample,'教学讲解');
 assert.equal(id,plan.id);
 async function restore(){
  const res=await peer({id},{op:'restore'});
  assert.equal(res.status,200);
  return checkStudioRecord(await res.json(),id,f.courseId);
 }
 const record=await restore();
 assert.equal(record.state,'completed');
 assert.deepEqual(record.plan,plan);
 assert.deepEqual(record.steps,view.steps);
 const {output}=record.artifact;
 assert.equal(output.teaching.lessons.length,12);
 assert.ok(output.teaching.comparisons.length);
 const topics=new Map(output.outline.map(t=>[t.id,t]));
 const taught=output.teaching.lessons.map(({topic})=>topics.get(topic).source);
 assert.deepEqual(new Set(taught),new Set(plan.sources.map(s=>s.id)));
 assert.ok(taught.indexOf('D6')<taught.indexOf('D3')&&taught.indexOf('D3')<taught.indexOf('D7'));
 assert.deepEqual(lessonMap(output).outline,output.outline);
 assert.equal((await peer({id},{op:'restore',user:'S002'})).status,404);

 // Advance the revision with the same approved chapters. The ID must still
 // change, and a request admitted before the update must not buy a lesson.
 const stale=publicationPlan({...me,userId:'S002'},source,sample,'教学讲解',model,undefined,book.goal);
 const {Queue}=withBackend(createPostgresBackend);
 const queue=new Queue('studio-v1-'+textId(f.issuer).slice(0,24),{connection:{connectionString:f.pool.options.connectionString}});
 try{
  await queue.pause();
  assert.equal((await f.request(stale,'submit','S002')).state,'waiting');
  const {revision,entities,relations}=source.model;
  await graph('T001',{expectedRevision:revision,entities,relations,questionVersions:[]});
  const latest=await graph(me.userId);
  assert.equal(latest.model.revision,revision+1);
  assert.deepEqual(latest.studio.catalogue,source.studio.catalogue);
  assert.notEqual(planId(me,latest,sample,'教学讲解'),id);
  await queue.resume();
 }finally{await queue.close()}
 const stopped=await f.run(stale,'S002');
 assert.equal(stopped.state,'failed');
 assert.ok(!stopped.events.some(e=>e.type==='dispatched'));
 assert.equal((await peer(stale,{op:'resume',user:'S002',attempt:stopped.attempt})).status,409);
 assert.equal((await peer({},{op:'previous',fields:{revision:3,part:0,kind:'课件PPT'}})).status,404);
 assert.equal(await f.redis(['DEL','course-ai:receipt:S001:'+id+'-step-1']),1);
 assert.deepEqual(await restore(),record);
 assert.deepEqual(await f.run(plan),view);
 assert.equal(calls.length,1);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),1);
 assert.equal(await f.redis(['LLEN','skill:usage:S002']),0);
 const units=courseUsageUnits({inputRate:'0.1',outputRate:'0.2'},usage.prompt_tokens,usage.completion_tokens);
 assert.equal(view.steps[0].points,units/10000);
 assert.equal(await balance(),initial-units);
 const ledger=await f.report(true);
 assert.equal(ledger.length,1);
 assert.deepEqual([ledger[0].attempts,ledger[0].confirmed_items],[1,1]);
 t.diagnostic('Offline lesson replay with simulated usage. One confirmed debit for the deck and its map.');
});

test('offline gateway accepts the identical V12 answer after correcting the arithmetic false positive',
 {skip:available?false:'Requires the local studio-semantic-books/paired.json cache'},async t=>{
 const {events,responseHash}=online.find(c=>c.promptVersion===12);
 const [dispatch,reply,original]=events;
 assert.equal(hash(reply.text),responseHash);
 assert.equal(original.state,'failed');
 assert.equal(original.units,0);
 const {book}=reviewedMaterials();
 let calls=0;
 async function fetcher(url,{body}){
  assert.equal(++calls,1);
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  assert.equal(hash(body),dispatch.promptHash);
  return Response.json({model:reply.model,service_tier:'default',usage:reply.usage,
   choices:[{finish_reason:reply.finish,message:{content:reply.text}}]});
 }
 const {f,plan}=await lessonClassroom(t,book,fetcher);
 const result=await f.run(plan);
 assert.equal(result.state,'completed',result.error);
 assert.equal(calls,1);
 const record=await checkStudioRecord(await f.request(plan,'restore'),plan.id,f.courseId);
 assert.deepEqual(record.artifact.output,documentOutput(plan,reply.text));
 assert.equal(record.artifact.output.teaching.comparisons.length,3);
 const ledger=await f.report(true);
 assert.deepEqual(ledger.map(r=>[r.attempts,r.confirmed_items]),[[1,1]]);
});

// V4 passed structural validation in the original run. Keep that historical
// receipt intact, but make the current admission check reject its teaching gaps.
test('the gateway rejects the recorded V4 omissions before settlement, without a second dispatch',
 {skip:available?false:'Requires the local studio-semantic-books/paired.json cache'},async t=>{
 const {events,responseHash}=online.find(row=>row.promptVersion===4);
 const [,reply,original]=events;
 assert.equal(hash(reply.text),responseHash);
 assert.deepEqual([original.state,original.confirmed],['completed',1]);
 const {book}=reviewedMaterials();
 let calls=0;
 async function fetcher(url,{body}){
  calls++;
  assert.equal(calls,1,'Unexpected continuation or repair');
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  assert.equal(JSON.parse(body).response_format.json_schema.name,'studio_lesson_deck');
  return Response.json({model:reply.model,service_tier:'default',usage:reply.usage,
   choices:[{finish_reason:reply.finish,message:{content:reply.text}}]});
 }
 const {f,plan}=await lessonClassroom(t,book,fetcher);
 const balance=()=>f.redis(['GET','wallet:units:S001']);
 const before=await balance();
 const view=await f.run(plan);
 assert.equal(view.state,'failed');
 assert.match(view.error,/原损失|残差|正例|一对其余|加权/u);
 assert.match(view.error,/不扣平台积分/u);
 assert.deepEqual(view.steps,[]);
 const restored=await f.request(plan,'restore');
 assert.equal(restored.state,'failed');
 assert.equal(restored.artifact,undefined);
 assert.equal(calls,1);
 const ledger=await f.report(true);
 assert.equal(ledger.length,1);
 assert.deepEqual([ledger[0].attempts,ledger[0].confirmed_items],[1,0]);
 const details=await f.details(ledger[0].batch_key);
 assert.equal(details.length,1);
 const [call]=details;
 assert.deepEqual([call.outcome,call.receipt_confirmed],['rejected',false]);
 assert.deepEqual([Number(call.input_tokens),Number(call.output_tokens)],[reply.usage.prompt_tokens,reply.usage.completion_tokens]);
 assert.equal(await f.redis(['EXISTS','skill:hold:S001','course-ai:receipt:S001:'+plan.id+'-step-1']),0);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),0);
 assert.equal(await balance(),before);
});
