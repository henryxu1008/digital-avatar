import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {studioStep,readDocumentStep} from '../shared/studio-batch.mjs';
import {lessonMap} from '../shared/studio-lesson.mjs';
import {auditPublication} from '../src/studio-evidence-audit.ts';
import archive from './fixtures/studio-layered-online.json' with {type:'json'};
import {replayLayeredEvents} from './studio-layered-replay.mjs';
import {me,config} from './studio-revision-cases.mjs';
import {lessonCase} from './studio-lesson-cases.mjs';
import {lessonMetrics} from './studio-lesson-replay.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';

const cache=existsSync('local-data/studio-semantic-books/paired.json');
const options={skip:cache?false:'Requires the local paired textbook cache'};
function course(){
 const {source,sample,plan}=lessonCase();
 const student={...me,school:teachingSnapshot().iss};
 return {sample,plan:publicationPlan(student,source,sample,'分层讲解',config,undefined,plan.goal)};
}

test('paired textbook trials preserve the actual successful and failed checkpoints after validator changes',options,async()=>{
 const {sample,plan}=course();
 const runs=await Promise.all(archive.slice(0,6).map(({events})=>replayLayeredEvents(plan,events,true)));
 assert.deepEqual(runs.map(r=>[r.archive.state,r.archive.calls,r.archive.confirmed,r.archive.repairs]),
  [['completed',16,14,2],['failed',5,3,1],['completed',16,14,2],
   ['completed',16,14,2],['failed',7,5,1],['completed',17,14,3]]);
 for(const {record} of runs.filter(r=>r.archive.state==='completed')){
  const {output}=record.artifact;
  const {chapters,verbatim,questions,derivations,comparisons}=lessonMetrics(output);
  assert.deepEqual([chapters,verbatim,questions,derivations,comparisons.length],[12,0,3,6,3]);
  assert.deepEqual([output.slides.length,lessonMap(output).nodes.length],[18,16]);
  assert.equal(auditPublication(sample,output).filter(q=>q.matched).length,12);
 }
 // Recognizing the original subscripted equations today grants no receipt.
 for(const i of [1,4]){
  const {record}=runs[i];
  assert.equal(record.artifact,undefined);
  const answer=archive[i].events.find(e=>e.id==='step-'+(record.steps.length+1)&&e.stage==='response');
  const part=readDocumentStep(studioStep(plan,record.steps.map(s=>s.text)),answer.text);
  assert.equal(part.issue,null);
 }
});

test('three fixed-protocol lesson trials reproduce the first-pass rate and all six repairs without changing the paid prefix',options,async()=>{
 const {sample,plan}=course();
 const results=await Promise.all(archive.slice(6).map(({events})=>replayLayeredEvents(plan,events)));
 assert.deepEqual(results.map(r=>[r.archive.calls,r.archive.confirmed,r.archive.units]),
  [[15,14,20467],[17,14,22798],[16,14,22296]]);
 const steps=results.flatMap(r=>r.outcomes);
 assert.equal(steps.filter(s=>!s.firstIssue).length,36);
 assert.equal(steps.filter(s=>!s.finalIssue).length,42);
 for(const {record} of results){
  const {output}=record.artifact;
  const {chapters,verbatim,questions,derivations,comparisons}=lessonMetrics(output);
  assert.deepEqual([chapters,verbatim,questions,derivations,comparisons.length],[12,0,3,6,3]);
  assert.deepEqual([output.slides.length,lessonMap(output).nodes.length],[18,16]);
  assert.equal(auditPublication(sample,output).filter(q=>q.matched).length,12);
 }
});

test('a second failure cannot produce a synthetic settlement and usage changes invalidate the replay',options,async()=>{
 const {plan}=course(),events=archive[2].events;
 await replayLayeredEvents(plan,events);
 for(const change of [
  rows=>{rows.at(-1).receiptHashes[3]=rows.at(-1).receiptHashes[2]},
  rows=>{rows.at(-1).units++},
  rows=>{rows.find(e=>e.id.endsWith('-repair')&&e.stage==='response').nanoUSD++},
  rows=>{rows.find(e=>e.id.endsWith('-repair')&&e.stage==='dispatch').promptHash='modified'},
  rows=>{rows.splice(1,1)}
 ]){
  const rows=structuredClone(events);
  change(rows);
  await assert.rejects(replayLayeredEvents(plan,rows));
  await assert.rejects(replayLayeredEvents(plan,rows,true));
 }
});
