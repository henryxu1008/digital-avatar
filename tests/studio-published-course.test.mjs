import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {checkSettlement,currentPromptVersion,replayPublished,requestFor} from './studio-published-replay.mjs';
import {replayPublication} from './studio-published-materials.mjs';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {courseSuggestions} from '../src/studio-course-markdown.ts';
import {reviewCoursePair} from '../src/studio-relation-review.ts';
import recording from './fixtures/studio-published-course.json' with {type:'json'};
import materials from './fixtures/studio-semantic.json' with {type:'json'};

const {record,change,cases}=recording;

test('approved classroom snapshot pins 12 public passages and excludes review identities and notes',()=>{
 assert.deepEqual(record.chapters.map(([material,section,,sha256])=>({material,section,sha256})),
  materials.sections.map(({material,section,sha256})=>({material,section,sha256})));
 assert.doesNotMatch(JSON.stringify(recording),/T001|T002|教师甲|教师乙|内部复核|createdAt|pending|reviewer|requestId/u);
 assert.equal(record.revision,2);
 assert.deepEqual(record.relations,[['ols','ridge','先修']]);
 const ridge=record.points.find(p=>p.id==='ridge');
 assert.deepEqual(ridge.chapters,[3,7]);
 assert.deepEqual(ridge.aliases,['Ridge regression','Tikhonov 正则化']);
 assert.ok(record.order.indexOf(6)<record.order.indexOf(3)&&record.order.indexOf(3)<record.order.indexOf(7));
 assert.equal(change.revision,3);
 assert.equal(change.changed,7);
 assert.deepEqual(change.affected,['岭回归']);
 assert.notEqual(change.chapterDigest,record.chapters[6][2]);
 assert.notEqual(change.digest,record.digest);
});

test('raw model mistakes are preserved separately from teacher decisions and deck reuse',()=>{
 const [map,deck]=cases,checks=map.response.relations.checks;
 assert.equal(Object.keys(checks).length,10);
 assert.equal(Object.values(checks).filter(c=>c.label==='same').length,8);
 assert.equal(checks.P5.label,'same');
 assert.match(checks.P5.aRef,/^C4\./u);
 assert.match(checks.P5.bRef,/^C9\./u);
 assert.deepEqual(record.exclusions,[[4,9,'same']]);
 assert.equal(deck.response.relations,undefined);
 assert.equal(Object.keys(deck.response.lessons).length,12);
 assert.equal(Object.keys(map.response.chapters).length,12);
 for(const [id,row] of Object.entries(map.response.chapters))assert.ok(row.ref.startsWith(id+'.'));
});

test('both real calls settled exactly once and retain separate provider cost and wallet units',()=>{
 assert.deepEqual(checkSettlement(cases),{tokens:8429,nanoUSD:6428250});
 assert.deepEqual(cases.map(r=>r.units),[6703,2676]);
 for(const key of ['confirmed','attempts','units','nanoUSD']){
  const edited=structuredClone(cases);
  edited[1][key]++;
  assert.throws(()=>checkSettlement(edited));
 }
});

// Public excerpts are deliberately kept outside Git. The replay CLI always
// requires them, while the provenance and settlement tests also run in CI.
if(existsSync('local-data/studio-semantic-books/paired.json')){
 test('rebuild from the actual books, including citations, weak excerpts and the corrected student view',()=>{
  const {results,gaps}=replayPublished(recording);
  const {coverage:{courseIndex:index},semantic}=results[0].output;
  assert.deepEqual(semantic.map(p=>[p.from,p.to,p.kind]),[[3,7,'same'],[2,10,'same'],[6,7,'related']]);
  const shown=courseSuggestions(index,semantic);
  assert.equal(shown.length,2);
  assert.ok(!shown.some(p=>p.from===4&&p.to===9&&p.kind==='same'));
  assert.equal(reviewCoursePair(index,shown.find(p=>p.from===2&&p.to===10)).status,'uncertain');
  assert.equal(results[0].output.nodes.length,16);
  assert.equal(results[1].output.slides.length,18);
  // D8's L1 norm, D9's classification use and D2's training procedure
  // are in the source chapter but absent from the selected sentence.
  assert.deepEqual(gaps,[8,9,2]);
  // Request bytes observed at the updated local gateway with a stub transport
  // serving the two archived responses. The paid recording keeps its old hashes.
  const {book}=replayPublication(reviewedMaterials().book,record);
  assert.deepEqual([requestFor(book).promptHash,requestFor(book,results[0].output).promptHash],[
   'a49b9adfa616babb58fa9f54488853cebe4e6905e2e4e2ea1df840fe9fa90ea1',
   '370cbec4a601fc5e49021d44e58686c425a344cc0fb25379adaa97d556bb9e51'
  ]);
 });
 test('the original provider request cannot be relabelled as a new gateway capture',()=>{
  assert.equal(recording.promptVersion,undefined);
  assert.throws(()=>replayPublished({...recording,promptVersion:currentPromptVersion}),/published-map promptHash/);
  assert.throws(()=>replayPublished({...recording,promptVersion:99}),/Unknown published prompt version/);
 });
 test('changing a published quote or restoring a stale review fails before a deck is replayed',()=>{
  const tampered=structuredClone(recording);
  tampered.record.chapters[6][3]='0'.repeat(64);
  assert.throws(()=>replayPublished(tampered),/Published evidence/);
  const stale=structuredClone(recording);
  stale.change.digest=stale.record.digest;
  assert.throws(()=>replayPublished(stale));
 });
}
