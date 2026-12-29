// No supplier calls. Replay both ordinary volumes and the separately
// identified duplicate-handout control against the pinned public sources.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {replayChapters} from './studio-chapter-replay.mjs';
import {slideCitations} from '../src/studio-outline.ts';
import {courseSample,curriculumBook} from './studio-course-cases.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {hash} from './studio-document-replay.mjs';
import history from './fixtures/studio-curriculum.json' with {type:'json'};

const [directory,destination]=process.argv.slice(2);
if(!directory)throw Error('Expected <material directory> [new output directory]');
const indexed=new Map();
const results=replayChapters(directory,{
 runs:history.runs,bookFor:(run,course)=>curriculumBook(directory,course,run.part,run.id==='overlap'),
 inspect({book,course,id,run,row,plan,output}){
  const {courseIndex:index}=courseSample(book);
  assert.equal(hash(JSON.stringify(index)),row.digest,id);
  const key=run.id==='overlap'?'control':course;
  if(indexed.has(key))assert.deepEqual(indexed.get(key),index);
  indexed.set(key,index);
  for(const {to,evidence} of index.links)assert.ok(book.sources[to-1].text.includes(evidence));
  const lessons=output.outline.filter(t=>t.parent&&t.parent!=='K1');
  const positions=lessons.map(t=>{
   const s=plan.sources.find(s=>s.id===t.source);
   return index.chapters.find(c=>c.material===s.material&&c.section===s.section).id;
  });
  assert.deepEqual(positions,row.positions);
  const bridgeId=course==='learning'?(run.part===1?8:13):(run.part===1?2:14);
  const {material,section}=index.chapters[bridgeId-1];
  assert.deepEqual(slideCitations(output,output.nodes?0:1),[{source:material,label:section}],id+' bridge');
  if(output.slides)assert.deepEqual(output.slides.slice(1,-1).map(s=>s.topic),output.outline.map(t=>t.id));
  if(run.id==='overlap'){
   assert.ok(!lessons[positions.indexOf(14)].evidence.includes('Control-D'));
   const recap=lessons[positions.indexOf(17)];
   assert.match(recap.heading,/回顾/);
   assert.ok(recap.evidence.includes('Control-D'));
  }
  assert.deepEqual(screenStudioDocument(output),[],id);
  // Emulate the local-only UI attachment after exact cloud verification.
  output.coverage={...output.coverage,courseIndex:index};
  console.log(id,positions.length,'chapters',output.outline[0].text);
 }
});
assert.equal(results.length,10);
if(destination){
 mkdirSync(destination);
 writeFileSync(join(destination,'accepted.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
 for(const [key,index] of indexed)writeFileSync(join(destination,key+'.json'),JSON.stringify(index,null,2)+'\n',{flag:'wx'});
}
