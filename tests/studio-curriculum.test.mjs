import assert from 'node:assert/strict';
import test from 'node:test';
import {estimateFromUsage} from './studio-usage-fixture.mjs';
import {courseUsageUnits,documentOutput,studioStep} from '../shared/studio-batch.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {documentCase} from './studio-document-cases.mjs';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import books from './fixtures/studio-chapters.json' with {type:'json'};
import recording from './fixtures/studio-curriculum.json' with {type:'json'};

test('all ten course-outline requests were settled once, including the separate duplicate-handout control',()=>{
 let total=0,count=0,tokens=0;
 for(const {cases} of recording.runs)for(const row of cases){
  const {input,output,estimatedNanoUSD}=estimateFromUsage({model:recording.model,usage:row.usage,service_tier:'default'});
  assert.equal(row.state,'completed');
  assert.equal(row.confirmed,1);
  assert.equal(row.units,courseUsageUnits({inputRate:'0.1',outputRate:'0.2'},input,output));
  assert.equal(row.nanoUSD,estimatedNanoUSD);
  assert.equal(row.estimatedUSD,(estimatedNanoUSD/1e9).toFixed(9));
  total+=estimatedNanoUSD;
  count++;
  tokens+=input+output;
 }
 assert.deepEqual([count,tokens,total],[10,30097,29829000]);
});

test('two real courses use the same global index on every volume, respecting 12 prerequisite edges',()=>{
 const [first,second,control]=recording.runs;
 for(const [course,book] of Object.entries(books.materials)){
  const ids=new Set(),coverage=[];
  for(const run of [first,second]){
   const [map,deck]=run.cases.filter(r=>r.id.startsWith(course+'-'));
   assert.ok(!map.reused&&deck.reused);
   ids.add(map.digest);ids.add(deck.digest);
   assert.deepEqual(map.positions,deck.positions);
   assert.equal(new Set(map.positions).size,map.ids.length);
   for(const [from,to] of map.requires)assert.ok(map.positions.indexOf(from)<map.positions.indexOf(to));
   coverage.push(...map.positions);
  }
  assert.equal(ids.size,1);
  assert.deepEqual(coverage.sort((a,b)=>a-b),book.sections.map((s,i)=>i+1));
 }
 const learning=[first,second].map(r=>r.cases.find(t=>t.id==='learning-map'));
 assert.equal(learning.flatMap(row=>row.requires.concat(row.incoming)).length,12);
 assert.deepEqual(learning[1].incoming,[[8,13,'requires'],[7,18,'requires']]);
 assert.equal(second.cases.find(c=>c.id==='python-map').incoming.length,0);
 assert.notEqual(control.cases[0].digest,second.cases.find(t=>t.id==='python-map').digest);
});

// The books stay out of git. Exercise the real provider routing choices
// on synthetic quote slots in CI. Full input/output hashes are checked in
// studio-curriculum-replay.mjs against the actual downloaded prose.
test('recorded chapter choices can be projected offline without the original book or a supplier',()=>{
 for(const run of recording.runs){
  const saved=new Map();
  for(const row of run.cases){
   const [key,kind]=row.id.split('-');
   const sections=[...books.materials[key].sections];
   if(run.id==='overlap')sections.push({material:'复习讲义.docx',section:'解释器退出操作'});
   const sources=sections.map(({material,section},i)=>({material,section,
    text:Array.from({length:10},(_,n)=>'案例'+(i+1)+'使用选项'+n+'记录结果。').join('')}));
   const plan=documentCase(key,kind==='map'?'思维导图':'课件PPT',saved.get(key),{goal:'复习',sources,sampling:{course:true,part:run.part}});
   plan.document.coverage.course.links=[...row.requires,...row.incoming];
   const decoder=studioDocumentResponse(documentsEnabled,9,studioStep(plan,[]));
   assert.equal(hash(decoder.system),row.systemHash);
   const output=documentOutput(plan,decoder.normalize(JSON.stringify(row.response)));
   assert.ok(output,row.id);
   if(kind==='map')saved.set(key,output.outline);
   else assert.deepEqual(saved.get(key),output.outline);
   const lessons=output.outline.filter(t=>t.parent&&t.parent!=='K1');
   assert.equal(lessons.length,row.ids.length);
   const positions=lessons.map(t=>row.ids[Number(t.source.slice(1))-1]);
   assert.deepEqual(positions,row.positions);
  }
 }
});
