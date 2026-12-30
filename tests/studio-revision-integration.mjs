import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {courseGraphSchema,graphPath} from '../shared/knowledge-api.ts';
import {documentPlanIssue,studioStep} from '../shared/studio-batch.mjs';
import {buildPatch} from '../shared/studio-patch.mjs';
import {textId} from '../shared/text-id.ts';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {checkStudioRecord} from '../src/studio-record.ts';
import capture from './fixtures/studio-published-course.json' with {type:'json'};
import revision from './fixtures/studio-revision.json' with {type:'json'};
import {reviewFixture} from './studio-review-fixture.mjs';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {baseline,filesFor,proposal,publicationRecord,replacement,studentMaterials} from './studio-published-materials.mjs';

// The books are real, hash-checked public texts in the local material cache.
// Only the original pair has provider receipts. The C7 replies were obtained
// from isolated Codex sessions. Their usage here is strictly simulated.
const available=existsSync('local-data/studio-semantic-books/paired.json');
test('offline classroom revision over HTTP, PostgreSQL and Redis with two recorded originals and two isolated C7 responses',
 {skip:available?false:'Requires the local studio-semantic-books/paired.json cache'},async t=>{
 const {book}=reviewedMaterials(),files=filesFor(book);
 const [map,deck]=capture.cases;
 const simulated={prompt_tokens:200,completion_tokens:40,total_tokens:240};
 const replies=[...capture.cases,...revision.cases.map(({response})=>({usage:simulated,response}))];
 const calls=[];
 async function fetcher(url,options){
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  calls.push(JSON.parse(options.body));
  const row=replies.shift();
  assert.ok(row,'Unexpected extra generation or repair');
  return Response.json({model:map.model,service_tier:'default',usage:row.usage,
   choices:[{finish_reason:'stop',message:{content:JSON.stringify(row.response)}}]});
 }
 const f=await reviewFixture(t,{fetcher,documentSchema:true,credential:randomUUID(),course:book.course,
  sources:files.map(({material,sections})=>({material,text:sections.map(s=>s.text).join('\n')}))});
 const peer=await f.peer(),path=graphPath(f.courseId);
 const me={userId:'S001',role:'学生端',school:f.issuer},model={modelId:9,revision:1};
 async function graph(user,body){
  const res=await f.teachingRequest(user,path,{body});
  assert.equal(res.status,200,user+' graph status '+res.status);
  return body?res.data:courseGraphSchema.parse(res.data);
 }
 async function publish(body){
  const {expectedRevision}=body;
  const before=await graph(me.userId);
  assert.equal(before.model.revision,expectedRevision);
  await graph('T001',body);
  const {pending}=await graph('T002');
  assert.equal(pending.mine,false);
  assert.deepEqual(pending.data,body.studio.data);
  assert.deepEqual(await graph(me.userId),before);
  await graph('T002',{expectedRevision,entities:[],relations:[],questionVersions:[],
   studio:{id:pending.id,action:'approve',note:'内部复核通过'}});
  const published=await graph(me.userId);
  assert.equal(published.model.revision,expectedRevision+1);
  assert.equal(published.studio.review.revision,published.model.revision);
  assert.deepEqual(published.studio.review.declined,[]);
  assert.doesNotMatch(JSON.stringify(published),/内部复核|教师甲|教师乙|pending|decisions|fileDigest/);
  return published;
 }
 async function restore(plan){
  const res=await peer(plan,{op:'restore'});
  assert.equal(res.status,200);
  const record=await checkStudioRecord(await res.json(),plan.id,f.courseId);
  assert.deepEqual(record.plan,plan);
  assert.equal(record.state,'completed');
  return record;
 }
 async function run(plan,recording){
  assert.equal(documentPlanIssue(plan),null);
  if(recording)assert.equal(textId(JSON.stringify(studioStep(plan,[]))),recording.inputHash);
  const count=calls.length;
  const view=await f.run(plan);
  assert.equal(view.state,'completed',view.error);
  const record=await restore(plan);
  assert.deepEqual(record.steps,view.steps);
  assert.equal(calls.length,count+1);
  const body=calls.at(-1),schema=body.response_format.json_schema;
  assert.doesNotMatch(JSON.stringify(body),/内部复核|教师甲|教师乙|T001|T002|fileDigest|studio-review:/);
  if(recording){
   assert.equal(schema.name,recording.schema);
   assert.equal(record.steps[0].inputTokens,recording.usage.prompt_tokens);
   assert.equal(record.steps[0].outputTokens,recording.usage.completion_tokens);
  }else{
   const isMap=plan.kind==='思维导图';
   assert.equal(schema.name,isMap?'studio_revision_map':'studio_revision_deck');
   const payload=JSON.parse(body.messages.at(-1).content);
   assert.deepEqual(Object.keys(payload).sort(),['difficulty','goal','lessons','mode']);
   assert.deepEqual(payload.lessons.map(c=>c.id),['C7']);
   assert.deepEqual(Object.keys(schema.schema.properties.lessons.properties),['C7']);
   const lesson=payload.lessons[0],source=plan.sources[6];
   if(isMap){
    assert.equal(lesson.section,source.section);
    assert.ok(lesson.excerpts['C7.1']);
    for(const excerpt of Object.values(lesson.excerpts))assert.ok(source.text.includes(excerpt));
   }else{
    assert.equal(lesson.heading,revision.cases[0].response.lessons.C7.heading);
    assert.ok(source.text.includes(lesson.evidence));
   }
  }
  return record;
 }
 await graph('T001',{expectedRevision:0,entities:baseline,relations:[],questionVersions:[]});
 const first=await publish(proposal(await graph('T001'),files,'内部复核初版').body);
 assert.deepEqual(publicationRecord(first),capture.record);
 const {sample}=studentMaterials(book,first);
 const originalMap=await run(publicationPlan(me,first,sample,'思维导图',model,undefined,book.goal),map);
 const originalDeck=await run(publicationPlan(me,first,sample,'课件PPT',model,originalMap),deck);
 assert.deepEqual(originalMap.artifact.output.outline,originalDeck.artifact.output.outline);
 const current=await graph('T001');
 const {course,data,changes}=prepareCatalogue(current,replacement(files));
 assert.equal(changes.kept.length,11);
 assert.equal(changes.changed.length,1);
 assert.deepEqual(changes.affected,['岭回归']);
 const {entities,relations}=course.knowledgeModel;
 const revised=await publish({expectedRevision:2,entities,relations,questionVersions:[],
  studio:{action:'propose',materialsDigest:current.materialsDigest,data,note:'内部复核修订后的 C7'}});
 const next=publishedSample(revised,0);
 assert.equal(revised.model.revision,3);
 assert.equal(revised.studio.catalogue[6].digest,capture.change.chapterDigest);
 assert.equal(next.coverage.course.digest,capture.change.digest);
 assert.deepEqual(next.courseIndex.reviewed.prerequisites,[]);
 const leaves=output=>new Map(output.outline.filter(t=>t.parent&&t.parent!=='K1').map(t=>[t.source,t]));
 async function revise(original,prior){
  const {kind}=original.plan;
  const fields={revision:3,kind,part:0};
  assert.equal((await peer({}, {op:'previous',user:'S002',fields})).status,404);
  const res=await peer({}, {op:'previous',fields});
  assert.equal(res.status,200);
  const {record,chapters}=await res.json();
  assert.deepEqual(record,original);
  assert.deepEqual(chapters,first.studio.catalogue);
  const plan=publicationPlan(me,revised,next,kind,model,prior,record.plan.goal);
  const patch=buildPatch(record,chapters,revised.studio.catalogue,plan,3);
  assert.ok(patch);
  assert.equal(patch.previous,record.id);
  assert.deepEqual(patch.slots.flatMap((s,i)=>s.keep?[]:[i+1]),[7]);
  plan.document.patch=patch;
  const updated=await run(plan);
  const before=record.artifact.output,after=updated.artifact.output;
  assert.deepEqual(after.semantic.map(({from,to,kind})=>[from,to,kind]),[[2,10,'same']]);
  const old=leaves(before),now=leaves(after);
  assert.equal(now.size,12);
  const page=(output,topic)=>{
   const row=output.slides.slice(1,-1).find(s=>s.topic===topic);
   return [row.heading,row.type,row.bullets];
  };
  for(const [source,topic] of old){
   const revisedTopic=now.get(source);
   if(source==='D7'){
    assert.equal(revisedTopic.heading,revision.cases[0].response.lessons.C7.heading);
    assert.notEqual(revisedTopic.heading,topic.heading);
    continue;
   }
   for(const key of ['heading','text','evidence'])assert.equal(revisedTopic[key],topic[key],source+' '+key);
   if(after.slides)assert.deepEqual(page(after,revisedTopic.id),page(before,topic.id),source);
  }
  return updated;
 }
 const nextMap=await revise(originalMap);
 const nextDeck=await revise(originalDeck,nextMap);
 assert.deepEqual(nextDeck.artifact.output.outline,nextMap.artifact.output.outline);
 for(const row of [originalMap,originalDeck,nextMap,nextDeck])assert.deepEqual(await restore(row.plan),row);
 assert.equal(calls.length,4);
 assert.equal(replies.length,0);
 assert.equal(await f.redis(['LLEN','skill:usage:S001']),4);
 const ledger=await f.report(true);
 assert.equal(ledger.length,4);
 for(const row of ledger)assert.deepEqual([row.attempts,row.confirmed_items],[1,1]);
 t.diagnostic('Offline replay only. Both artifacts preserved 11 lessons and restored on a second device.');
});
