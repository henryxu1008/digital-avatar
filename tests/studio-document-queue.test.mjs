import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {courseUsageUnits,documentOutput,studioRequest} from '../shared/studio-batch.mjs';
import {documentCase,documentCourses} from './studio-document-cases.mjs';
import {reviewFixture} from './studio-review-fixture.mjs';
import recordings from './fixtures/studio-documents.json' with {type:'json'};

// Only the provider is replaced. The two HTTP servers share PostgreSQL,
// BullMQ and Redis, including the real settlement and recovery paths.
const rates={inputRate:'0.1',outputRate:'0.2'};
for(const course of ['python','postgres'])test(course+' structured documents restore without charging for a cross-topic '+(course==='postgres'?'answer':'point'),async t=>{
 const acceptance=recordings.runs.find(run=>run.id==='concise');
 assert.ok(acceptance,'Missing Studio acceptance recording');
 const mapCase=acceptance.cases.find(c=>c.id===course+'-map');
 const deckCase=acceptance.cases.find(c=>c.id===course+'-deck');
 assert.ok(mapCase?.response&&deckCase?.response);
 const calls=[],pending=[];
 async function fetcher(url,options){
  const hold=JSON.parse(await f.redis(['GET','skill:hold:S001']));
  calls.push({url,body:JSON.parse(options.body),reserved:hold.units});
  const row=pending.shift();
  assert.ok(row,'Unexpected extra generation or judge request');
  return Response.json({model:recordings.model,service_tier:'default',usage:row.usage,
   choices:[{finish_reason:'stop',message:{content:JSON.stringify(row.response)}}]});
 }
 const f=await reviewFixture(t,{...documentCourses[course],documentSchema:true,credential:randomUUID(),fetcher});
 const peer=await f.peer();
 const balance=async()=>Number(await f.redis(['GET','wallet:units:S001']));
 const usage=()=>f.redis(['LLEN','skill:usage:S001']);
 async function restore({id}){
  const res=await peer({id},{op:'restore'});
  assert.equal(res.status,200);
  return res.json();
 }
 async function replay(plan,row,state,attempt){
  const before=await balance(),billCount=await usage(),count=calls.length;
  const {input}=studioRequest(plan,[]);
  assert.equal(createHash('sha256').update(input).digest('hex'),row.inputHash);
  const expected=studioDocumentResponse({STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'},9,JSON.parse(input));
  assert.ok(expected);
  pending.push(row);
  if(state==='completed')f.drop(); // Redis commits but loses the reply.
  const view=await f.run(plan,'S001',attempt);
  assert.equal(view.state,state,view.error);
  assert.equal(calls.length,count+1);
  assert.equal(pending.length,0);
  const {url,body,reserved}=calls.at(-1);
  const bytes=Buffer.byteLength(expected.input+expected.system)+Buffer.byteLength(JSON.stringify(expected.responseFormat));
  assert.equal(reserved,courseUsageUnits(rates,bytes+256,body.max_completion_tokens));
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  assert.equal(body.model,recordings.model);
  assert.equal(body.response_format.json_schema.name,plan.kind==='思维导图'?'studio_map':'studio_deck');
  assert.equal(body.response_format.json_schema.strict,true);
  assert.deepEqual(body.response_format,expected.responseFormat);
  const prompt=JSON.parse(body.messages.at(-1).content);
  assert.deepEqual(prompt,JSON.parse(expected.input));
  if(plan.document.outline){
   const [root,...taught]=plan.document.outline;
   assert.ok(taught.some(t=>t.source===root.source&&t.evidence===root.evidence));
   assert.deepEqual(prompt.outline.map(({ref,parent,heading})=>[ref,parent,heading]),
    taught.map(t=>[t.id,t.parent,t.heading]));
   for(const [i,{checks}] of prompt.outline.entries()){
    assert.ok(Object.values(checks).length);
    for(const quote of Object.values(checks))assert.ok(taught[i].evidence.includes(quote));
   }
   assert.ok(prompt.sources.every(s=>!('text' in s)&&!('excerpts' in s)));
  }
  const record=await restore(plan);
  assert.deepEqual(record.plan,plan);
  assert.equal(record.state,state);
  assert.deepEqual(record.steps,view.steps);
  const report=(await f.report(true)).find(r=>r.kind===plan.kind);
  const details=await f.details(report.batch_key);
  const last=details.at(-1),{prompt_tokens:tokensIn,completion_tokens:tokensOut}=row.usage;
  assert.deepEqual([last.phase,Number(last.input_tokens),Number(last.output_tokens)],['generation',tokensIn,tokensOut]);
  assert.equal(last.estimated_usd,row.estimatedUSD);
  assert.equal(report.reviews,0);
  assert.equal(await f.redis(['EXISTS','skill:hold:S001']),0);
  const receipt='course-ai:receipt:S001:'+plan.id+'-step-1';
  if(state==='failed'){
   assert.match(view.error,/输出结构/);
   assert.deepEqual(view.steps,[]);
   assert.equal(record.artifact,undefined);
   assert.deepEqual([last.outcome,last.issues,last.receipt_confirmed],['rejected',['schema'],false]);
   assert.equal(report.confirmed_items,0);
   assert.equal(await f.redis(['EXISTS',receipt]),0);
   assert.equal(await usage(),billCount);
   assert.equal(await balance(),before);
  }else{
   assert.equal(view.steps.length,1);
   assert.deepEqual(view.events.filter(e=>e.type==='recovered').map(e=>e.step),[1]);
   assert.deepEqual([last.outcome,last.receipt_confirmed,report.confirmed_items],['validated',true,1]);
   const step=view.steps[0],units=courseUsageUnits(rates,tokensIn,tokensOut);
   assert.equal(units,row.units);
   assert.equal(step.points,units/10000);
   assert.equal(await balance(),before-units);
   assert.equal(await usage(),billCount+1);
   assert.deepEqual(record.artifact.output,documentOutput(plan,step.text));
   assert.deepEqual(record.artifact.output.coverage,plan.document.coverage);
   // A durable restore must also work after the shorter Redis receipt expires.
   assert.equal(await f.redis(['DEL',receipt]),1);
  }
  assert.deepEqual(await restore(plan),record);
  assert.deepEqual(await f.run(plan),view);
  assert.equal(calls.length,count+1);
  return {record,prompt};
 }

 const map=f.plan(documentCase(course,'思维导图'));
 const {record:mapRecord,prompt:mapPrompt}=await replay(map,mapCase,'completed');
 const output=mapRecord.artifact.output;
 assert.equal(output.nodes[0].heading,mapCase.response.root.heading);
 const passages=mapPrompt.sources.flatMap(s=>s.excerpts);
 assert.equal(output.nodes.length,passages.length+1);
 for(const [i,{ref,checks}] of passages.entries()){
  const {heading,page}=mapCase.response.topics[ref];
  assert.ok(page.points.every(k=>Object.hasOwn(checks,k)));
  // The short paragraphs in these courses fit in full. Do not lose a
  // worked example's result just because only its first steps were selected.
  assert.deepEqual(output.nodes[i+1],{topic:'K'+(i+2),heading,text:Object.values(checks).join(' ')});
 }
 const deck=f.plan(documentCase(course,'课件PPT',output.outline));
 // Both counterexamples change one sentence ID to a valid selection from
 // another lesson. A document-wide whitelist alone would accept either.
 const lessons=Object.entries(deckCase.response.lessons);
 const [topic,lesson]=lessons.find(([,p])=>p.type==='concept');
 const wrong=structuredClone(deckCase);
 if(course==='postgres'){
  const [exercise]=lessons.find(([,p])=>p.type==='practice');
  wrong.response.lessons[exercise].answer=lesson.points[0];
 }else{
  const [,example]=lessons.find(([,p])=>p.type==='example');
  wrong.response.lessons[topic].points[0]=example.points[0];
 }
 const {record:failure}=await replay(deck,wrong,'failed');
 const {record:completed,prompt}=await replay(deck,deckCase,'completed',failure.attempt);
 assert.equal(completed.attempt,failure.attempt+1);
 const saved=completed.artifact.output;
 assert.deepEqual(saved.outline,output.outline);
 assert.deepEqual(saved.slides.slice(1,-1).map(s=>s.topic),output.outline.map(t=>t.id));
 const [root]=output.outline;
 // A paragraph shared with the introduction gets only one lesson. The
 // first body page keeps the original introduction from the accepted map.
 assert.ok(!Object.hasOwn(deckCase.response.lessons,root.id));
 assert.deepEqual(saved.slides[1],{topic:root.id,type:'concept',heading:root.heading,bullets:[root.text]});
 for(const [id,page] of lessons){
  const topic=output.outline.find(t=>t.id===id),checks=prompt.outline.find(t=>t.ref===id).checks;
  const slide=saved.slides.slice(1,-1).find(s=>s.topic===id);
  assert.equal(slide.type,page.type);
  assert.equal(slide.heading,topic.heading);
  if(page.type==='practice'){
   assert.ok(checks[page.answer]);
   assert.deepEqual(slide.bullets,[page.question,'答案：'+checks[page.answer]]);
  }else if(page.type==='example'||page.points.length===3){
   assert.deepEqual(slide.bullets,Object.values(checks));
  }else{
   const lines=Object.keys(checks).filter(k=>page.points.includes(k)).map(k=>checks[k]);
   assert.equal(lines.length,page.points.length);
   assert.deepEqual(slide.bullets,lines);
  }
 }
 const objective=saved.slides[0],summary=saved.slides.at(-1),{review}=deckCase.response;
 const topics=review.map(r=>r.answer.split('.')[0]);
 assert.equal(new Set(topics).size,review.length);
 assert.deepEqual(objective.bulletTopics,topics);
 assert.deepEqual(summary.bulletTopics,topics);
 assert.deepEqual(objective.bullets,review.map(r=>r.question));
 assert.deepEqual(summary.bullets,review.map((r,i)=>prompt.outline.find(t=>t.ref===topics[i]).checks[r.answer]));
 assert.equal(await usage(),2);
 assert.equal(await balance(),1000000-mapCase.units-deckCase.units);
});
