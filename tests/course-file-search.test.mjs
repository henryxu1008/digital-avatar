import assert from 'node:assert/strict';
import test from 'node:test';
import {documentMatcher,matchDocumentSections} from '../src/course-file-meta.ts';
import {teachingContext,teachingMatcher} from '../src/teaching-intelligence.ts';
import {quizSources,sampleQuizFile} from '../src/student-quiz-ai.ts';
import {courseAssetInUse,listedMaterials,materialLocation,materialSections} from '../src/course-materials.ts';
import {courseRetrievalKey} from '../src/course-assistant-retrieval.ts';
import {seedStore} from '../src/identity.ts';

test('incremental paragraph search preserves order, full matches, duplicates, limits and unrelated fallback',()=>{
 const files=[
  {material:'first.pdf',assetId:'a',sections:[{label:'1',text:'第一段\n第一段\n第二段\n第三段'},{label:'2',text:'alpha 文本\nalpha 文本\n简短'}]},
  {material:'second.pdf',assetId:'b',sections:[{label:'1',text:'alpha 文本生成\n文本生成\n文本生成\n最后'}]}
 ];
 const q='alpha 文本生成？',opts={maxHits:4,maxPerSection:2};
 const local=documentMatcher(q),ai=teachingMatcher(q,opts);
 for(const f of files)for(const section of f.sections)for(const paragraph of section.text.split('\n')){
  local.add(f.material,f.assetId,section.label,paragraph);
  ai.add(f.material,f.assetId,section.label,paragraph);
 }
 assert.deepEqual(local.hit(),{material:'second.pdf',assetId:'b',label:'1',excerpt:'alpha 文本生成'});
 assert.deepEqual(local.hit(),matchDocumentSections(files,q));
 assert.deepEqual(ai.hits().map(h=>h.excerpt),['alpha 文本生成','文本生成','alpha 文本','第一段']);
 assert.deepEqual(ai.hits(),teachingContext(files,q,opts));
 assert.deepEqual(teachingContext(files,'unrelated',{maxHits:2}).map(h=>h.excerpt),['第一段','第二段']);
 assert.equal(teachingContext(files,q,{maxChars:2}).length,0);
 assert.equal(matchDocumentSections(files,'第'),undefined);
});

test('Studio sampling releases inactive files without changing the replay request',()=>{
 const files=Array.from({length:15},(_,i)=>({name:'教材'+i,assetId:'v'+i,sections:[
  {label:'正文',text:('段落'+i+' ').repeat(10000)},{label:'练习',text:'  最后的重点  '}
 ]}));
 for(const focus of [undefined,'重点','正文','不存在']){
  const compact=files.map(file=>sampleQuizFile(file,focus));
  assert.ok(compact.every(f=>f.samples.length<=12&&!('sections' in f)));
  assert.deepEqual(quizSources(compact,focus),quizSources(files,focus));
 }
});

test('one remaining knowledge-base copy or archived original retains the immutable file',()=>{
 const asset={id:'keep'},entries=[{asset}],s={courses:[],personal:{}};
 assert.equal(courseAssetInUse(s,'keep'),false);
 assert.equal(courseAssetInUse({...s,personal:{S2:{knowledgeBases:[{entries}]}}},'keep'),true);
 assert.equal(courseAssetInUse({...s,officialKnowledge:[{entries}]},'keep'),true);
 assert.equal(courseAssetInUse({...s,courseMaterialArchive:[{asset}]},'keep'),true);
});

test('100,000-item outline and course selections use linear membership checks',()=>{
 const store=seedStore(),course=store.courses[0];
 const materials=Array.from({length:100000},(_,i)=>i+'.pdf');
 const selected=materials.filter((_,i)=>i%2===0);
 // Count the mechanism, not wall-clock time. A second linear traversal per
 // source would otherwise require billions of equality checks in this test.
 const includes=()=>assert.fail('unexpected per-item array membership scan');
 Object.defineProperty(materials,'includes',{value:includes});
 Object.defineProperty(selected,'includes',{value:includes});
 const loc={book:'A',chapter:'B'};
 course.materials=materials;
 course.materialOutline={'0.pdf':loc,'99999.pdf':loc,'removed.pdf':loc};
 const {books,unassigned}=materialSections(course);
 assert.deepEqual(books[0].chapters[0].files,['0.pdf','99999.pdf']);
 assert.equal(unassigned.length,99998);
 assert.deepEqual(listedMaterials(['missing.pdf','99999.pdf','0.pdf'],materials),['99999.pdf','0.pdf']);
 const key=JSON.parse(courseRetrievalKey(store,course.id,'问题',selected));
 assert.equal(key[2].length,50000);
 assert.equal(key[2].at(-1)[0],'99998.pdf');
 assert.equal(materialLocation({...course,materials:['0.pdf']},'removed.pdf'),undefined);
});
