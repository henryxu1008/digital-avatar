import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {reviewedMaterials,checkReviewedOutput} from './studio-reviewed-materials.mjs';
import {documentCase} from './studio-document-cases.mjs';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import {studioStep,documentOutput} from '../shared/studio-batch.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {courseMarkdown,courseSuggestions} from '../src/studio-course-markdown.ts';
import {reviewCoursePair} from '../src/studio-relation-review.ts';
import recording from './fixtures/studio-reviewed-course.json' with {type:'json'};
import sequenced from './fixtures/studio-reviewed-sequence.json' with {type:'json'};

const {book,projected:{courseIndex:index}}=reviewedMaterials();
function replay(rows,original){
 const results=[];
 let previous;
 for(const row of rows){
  const p=documentCase('paired',row.reused?'课件PPT':'思维导图',previous?.outline,book);
  // The first recording predates the explicit introduction -> recap order.
  const window=p.document.coverage.course;
  assert.deepEqual(window.links[0],[3,7,'requires']);
  if(original)window.links.shift();
  if(previous?.semantic)p.document.semantic=previous.semantic;
  const input=studioStep(p,[]),d=studioDocumentResponse(documentsEnabled,9,input);
  assert.equal(hash(JSON.stringify(input)),row.inputHash);
  assert.equal(hash(d.system),row.systemHash);
  const o=documentOutput(p,d.normalize(JSON.stringify(row.response)));
  assert.equal(hash(JSON.stringify(o)),row.outputHash);
  assert.deepEqual(screenStudioDocument(o),[]);
  for(const s of p.sources){
   const evidence=o.outline.filter(t=>t.parent&&t.parent!=='K1'&&t.source===s.id);
   assert.equal(evidence.length,1);
   assert.ok(s.text.includes(evidence[0].evidence));
  }
  if(!row.reused)assert.equal(row.response.relations.checks.P5.label,'same');
  const wrong=o.semantic.find(p=>p.from===4&&p.to===9&&p.kind==='same');
  if(original)assert.equal(reviewCoursePair(index,wrong).status,'conflict');
  else assert.equal(wrong,undefined);
  const pairs=courseSuggestions(index,o.semantic);
  assert.ok(!pairs.some(p=>p.kind==='same'&&p.from===4&&p.to===9));
  assert.ok(!pairs.some(p=>p.from===3&&p.to===7));
  if(!original){
   const folds=pairs.find(p=>p.from===2&&p.to===10&&p.kind==='same');
   assert.equal(reviewCoursePair(index,folds).status,'uncertain');
  }
  console.log(row.id,'normalized',o.semantic.length,'remaining',pairs.length,'C4/C9',wrong?'conflict':'filtered');
  results.push({id:row.id,output:{...o,coverage:{...o.coverage,courseIndex:index}}});
  previous=o;
 }
 checkReviewedOutput(results);
 return results;
}

replay(recording,true);
const results=replay(sequenced,false);
if(process.argv[2]){
 const dir=process.argv[2];
 mkdirSync(dir);
 writeFileSync(join(dir,'accepted.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
 writeFileSync(join(dir,'outline.md'),courseMarkdown(index,results[1].output.semantic),{flag:'wx'});
}
