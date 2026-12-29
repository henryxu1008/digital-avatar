import assert from 'node:assert/strict';
import test from 'node:test';
import {estimateFromUsage} from './studio-usage-fixture.mjs';
import {courseSuggestions} from '../src/studio-course-markdown.ts';
import {courseUsageUnits} from '../shared/studio-batch.mjs';
import {semanticChecks} from './studio-semantic-materials.mjs';
import recording from './fixtures/studio-semantic.json' with {type:'json'};

test('five paid graph iterations preserve every outcome, including rejected proposals and deck reuse',()=>{
 let tokens=0,total=0;
 for(const run of recording.runs){
  const [map,deck]=run.cases;
  assert.equal(map.reused,false);
  assert.equal(deck.reused,true);
  assert.deepEqual(map.accepted,deck.accepted);
  for(const row of run.cases){
   const {input,output,estimatedNanoUSD}=estimateFromUsage({model:recording.model,usage:row.usage,service_tier:'default'});
   assert.equal(row.status,200);
   assert.equal(row.state,'completed');
   assert.equal(row.attempts,1);
   assert.equal(row.confirmed,1);
   assert.equal(row.units,courseUsageUnits({inputRate:'0.1',outputRate:'0.2'},input,output));
   assert.equal(row.nanoUSD,estimatedNanoUSD);
   assert.equal(row.estimatedUSD,(estimatedNanoUSD/1e9).toFixed(9));
   total+=row.nanoUSD;tokens+=row.usage.total_tokens;
  }
 }
 assert.deepEqual([recording.runs.length,total,tokens],[5,45528750,37820]);
});

test('actual bad proposals remain in the record; implementation-only evidence cannot imply a shared definition',()=>{
 const [pilot,paired,grounded,verified,final]=recording.runs.map(r=>r.cases[0]);
 assert.ok(pilot.accepted.some(([a,b,k])=>a===4&&b===9&&k==='same'));
 assert.ok(paired.accepted.some(([a,b,k])=>a===11&&b===5&&k==='infer'));
 assert.ok(!grounded.accepted.some(([,,k])=>k==='infer'));
 assert.ok(verified.accepted.some(([a,b,k])=>a===2&&b===10&&k==='same'));
 const check=final.response.relations.checks.P5;
 assert.equal(check.label,'same');
 const index={chapters:recording.sections,terms:[{name:'多类方法',aliases:['multinomial logistic regression'],mentions:[{chapter:4},{chapter:9}]}]};
 const bad={kind:check.label,from:4,to:9,left:'Multinomial logistic regression predicts a distribution.',
  right:'The named classifier is implemented in SomeClassifier.',reason:check.reason};
 assert.deepEqual(courseSuggestions(index,[bad]),[]);
 assert.deepEqual(courseSuggestions(index,[{...bad,right:'Logistic regression can be used for binary labels.'}]),[]);
 assert.equal(courseSuggestions(index,[{...bad,right:'Multinomial logistic regression yields class probabilities.'}]).length,1);
 assert.ok(semanticChecks.distinct.some(([a,b])=>a===bad.from&&b===bad.to));
});
