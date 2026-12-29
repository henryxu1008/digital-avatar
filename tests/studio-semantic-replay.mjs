// Rebuild from public course snapshots and the actual model's structured
// decisions. No provider, account, database or external request is needed.
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {check,semanticChecks} from './studio-semantic-materials.mjs';
import {courseSample} from './studio-course-cases.mjs';
import {documentCase} from './studio-document-cases.mjs';
import {documentOutput,studioStep} from '../shared/studio-batch.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {courseMarkdown,courseSuggestions} from '../src/studio-course-markdown.ts';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {hash,documentsEnabled} from './studio-document-replay.mjs';
import {textId} from '../src/learning-summary.ts';
import recording from './fixtures/studio-semantic.json' with {type:'json'};

const directory=process.argv[2],book=JSON.parse(readFileSync('local-data/studio-semantic-books/paired.json','utf8'));
check(book);
assert.deepEqual(book.sources.map(({text,...s})=>s),recording.sections);
book.sampling={course:true,semantic:true};
const {courseIndex:index}=courseSample(book);
assert.equal(index.chapters.length,12);
const contains=(id,t)=>[book.sources[id-1].section,book.sources[id-1].text].some(s=>s.includes(t));
for(const t of index.terms)for(const m of t.mentions)assert.ok(contains(m.chapter,m.evidence));
for(const [id,word,alias] of semanticChecks.aliases){
 assert.ok(index.terms.some(t=>[t.name,...t.aliases].includes(word)&&t.aliases.includes(alias)&&t.mentions.some(m=>m.chapter===id)));
}
assert.deepEqual(index.inferred.map(r=>[r.from,r.to]),semanticChecks.prior.map(([a,b])=>[a,b]));
const accepted=[];
for(const run of recording.runs.filter(r=>r.cases[0].response)){
 let prev;
 for(const row of run.cases){
  const p=documentCase('paired',row.reused?'课件PPT':'思维导图',prev?.outline,book);
  if(prev?.semantic)p.document.semantic=prev.semantic;
  // First run of the pairwise protocol predates the local dependency layer.
  // Reproduce the exact archived fingerprint without dropping any live checks.
  if(run.name==='verified'){
   const {inferred,...before}=index;
   p.document.coverage.course.digest=textId(JSON.stringify(before));
  }
  const input=studioStep(p,[]),d=studioDocumentResponse(documentsEnabled,9,input);
  assert.equal(hash(JSON.stringify(input)),row.inputHash);
  assert.equal(hash(d.input),row.projection);
  assert.equal(hash(d.system),row.systemHash);
  const o=documentOutput(p,d.normalize(JSON.stringify(row.response)));
  assert.ok(o);
  assert.equal(hash(JSON.stringify(o)),row.outputHash);
  assert.equal((o.nodes??o.slides).length,row.reused?18:16);
  const lessons=o.outline.filter(t=>t.parent&&t.parent!=='K1');
  assert.equal(lessons.length,12);
  for(const s of p.sources)assert.equal(lessons.filter(t=>t.source===s.id&&s.text.includes(t.evidence)).length,1);
  if(prev){
   assert.deepEqual(o.outline,prev.outline);assert.deepEqual(o.semantic,prev.semantic);
   assert.deepEqual(o.slides.slice(1,-1).map(s=>s.topic),o.outline.map(t=>t.id));
  }
  const pairs=courseSuggestions(index,o.semantic);
  for(const r of pairs)assert.ok(contains(r.from,r.left)&&contains(r.to,r.right));
  const same=pairs.filter(r=>r.kind==='same').map(r=>[r.from,r.to]);
  const matches=(a,b)=>same.some(([s,t])=>s===a&&t===b||s===b&&t===a);
  for(const [a,b] of semanticChecks.distinct)assert.ok(!matches(a,b));
  assert.deepEqual(same,run.name==='verified'?[[3,7],[2,10]]:[[3,7]]);
  const named=semanticChecks.sameFact.filter(([a,b])=>matches(a,b)).length;
  const id=run.name+'-'+row.id;
  assert.deepEqual(screenStudioDocument(o),[],id+' document quality');
  assert.equal(pairs.filter(r=>r.kind==='infer').length,2);
  console.log(id,'same',named+'/'+semanticChecks.sameFact.length,'implicit',index.inferred.length,
   'near misses merged 0/'+semanticChecks.distinct.length);
  prev=o;
  if(run.name==='integrated')accepted.push({id,output:{...o,coverage:{...o.coverage,courseIndex:index}}});
 }
}
assert.equal(accepted.length,2);
if(directory){
 mkdirSync(directory);
 const write=(name,text)=>writeFileSync(join(directory,name),text,{flag:'wx'});
 write('accepted.json',JSON.stringify(accepted,null,2)+'\n');
 write('outline.md',courseMarkdown(index,accepted[0].output.semantic));
 write('index.json',JSON.stringify(index,null,2)+'\n');
}
