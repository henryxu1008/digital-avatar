import assert from 'node:assert/strict';
import test from 'node:test';
import {documentOutput,documentPlanIssue,studioPlanInput,studioStep,verifyDocumentStep} from '../shared/studio-batch.mjs';
import {outlineInputIssue} from '../shared/studio-outline.mjs';
import {checkStudioRecord} from '../src/studio-record.ts';
import {lessonBrowserCase} from './studio-lesson-browser-case.mjs';
import {layeredBrowserCase} from './studio-layered-cases.mjs';

const verify=r=>checkStudioRecord(r,r.id,r.plan.courseId);
const reorder=v=>Array.isArray(v)?v.map(reorder):v&&typeof v==='object'?
 Object.fromEntries(Object.entries(v).reverse().map(([k,value])=>[k,reorder(value)])):v;

test('a layered publication has an independent identity, a closed step range and no single-shot bypass',async()=>{
 const orig=await lessonBrowserCase();
 const {record:{plan,steps,artifact}}=await layeredBrowserCase(orig);
 assert.notEqual(plan.id,orig.record.id);
 assert.notEqual(studioPlanInput(plan),studioPlanInput({...plan,document:{...plan.document,layered:undefined}}));
 assert.ok(documentPlanIssue({...plan,count:1}));
 assert.ok(documentPlanIssue({...plan,document:{...plan.document,teaching:undefined}}));
 assert.ok(documentPlanIssue({...plan,kind:'思维导图'}));
 assert.ok(outlineInputIssue(studioStep(plan,[])),'Public requests cannot supply receipt history');
 assert.equal(documentOutput(plan,orig.record.steps[0].text),undefined);
 assert.ok(verifyDocumentStep(plan,[],orig.record.steps[0].text).issue);
 const prior=[];
 for(const [i,step] of steps.entries()){
  const part=verifyDocumentStep(plan,prior,step.text);
  assert.equal(part.issue,null);
  assert.deepEqual(part.output,i===plan.count-1?artifact.output:undefined);
  prior.push(step.text);
 }
 assert.throws(()=>studioStep(plan,prior));
});

test('restore accepts every paid prefix including the gap between final settlement and archival',async()=>{
 const {record}=await layeredBrowserCase();
 await verify(reorder(record));
 for(let n=0;n<=record.steps.length;n++){
  const partial={...record,state:'failed',steps:record.steps.slice(0,n),artifact:undefined};
  await verify(partial);
  await assert.rejects(verify({...partial,artifact:record.artifact}));
  await assert.rejects(verify({...partial,state:'completed'}));
  if(!n)continue;
  for(const patch of [{text:'{}'},{digest:'other'},{points:0},{inputTokens:0.1}]){
   const copy=structuredClone(partial);
   Object.assign(copy.steps.at(-1),patch);
   await assert.rejects(verify(copy));
  }
 }
});

test('even a valid earlier chapter edit invalidates later requests and a rewritten finished deck cannot be restored',async()=>{
 const {record}=await layeredBrowserCase();
 const edited=structuredClone(record);
 const chapter=JSON.parse(edited.steps[1].text);
 edited.steps[1].text=JSON.stringify({...chapter,heading:'精确率的分母'});
 await verify({...edited,state:'running',artifact:undefined,steps:edited.steps.slice(0,2)});
 await assert.rejects(verify(edited),/回执/u);
 const spliced=structuredClone(record);
 [spliced.steps[1],spliced.steps[2]]=[spliced.steps[2],spliced.steps[1]];
 await assert.rejects(verify(spliced),/回执/u);
 record.artifact.output.slides.at(-1).bullets[0]='改写已经确认的答案';
 await assert.rejects(verify(record),/不完整/u);
});
