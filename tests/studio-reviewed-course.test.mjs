import assert from 'node:assert/strict';
import test from 'node:test';
import {courseSample} from './studio-course-cases.mjs';
import {applyReview,reviewDraft} from '../src/studio-knowledge-review.ts';
import {applyReviewedCourse,reviewedTerm} from '../src/studio-reviewed-course.ts';
import {readReviewCandidates,writeReviewCandidates} from '../src/studio-review-exchange.ts';
import {courseSuggestions,courseMarkdown,courseConnections} from '../src/studio-course-markdown.ts';
import {courseOrder,courseWindowIssue,orderedCourse} from '../shared/studio-course.mjs';
import {arrangeCourse,courseContext,selectCourseChoices} from '../server/studio-course.mjs';
import {studioStep} from '../shared/studio-batch.mjs';
import {textId} from '../src/learning-summary.ts';
import recording from './fixtures/studio-reviewed-course.json' with {type:'json'};
import sequenced from './fixtures/studio-reviewed-sequence.json' with {type:'json'};
import {estimateFromUsage} from './studio-usage-fixture.mjs';

function fixture(){
 const materials=['甲.pdf','乙.pdf'];
 const sources=['点估计','模型比较','参数估计','统计量'].map((section,i)=>({
  material:materials[i<2?0:1],section,text:section+'有明确的统计含义，必须结合抽样条件计算并检验。'
 }));
 const sample=courseSample({sources,sampling:{course:true,semantic:true}});
 const index=sample.courseIndex;
 const course={id:35,materials,materialAssets:Object.fromEntries(materials.map(id=>[id,{id}]))};
 const same={from:1,to:3,kind:'same',term:'估计',other:'估计',left:'私有摘录',right:'个人笔记',reason:'个人任务'};
 let draft=applyReview(course,reviewDraft(course),index,{...same,action:'merge',name:'规范名',aliases:['术语别名'],
  description:'本机定义',conditions:'适用范围',counterexample:'反例正文'});
 draft=applyReview(course,draft,index,{action:'require',kind:'infer',from:4,to:1});
 draft=applyReview(course,draft,index,{action:'reject',kind:'same',from:1,to:2});
 const saved={...course,knowledgeModel:draft.model,studioReview:draft.review};
 return {sample,index,saved,same};
}
test('rejecting a prerequisite through a merged chapter removes it from both the graph and the provider order',()=>{
 const {sample,index,saved}=fixture();
 // Chapter 4 → 1 projects to chapter 3 too, because 1 and 3 were merged.
 const pair={from:4,to:3,kind:'infer'};
 const corrected=applyReview(saved,reviewDraft(saved),index,{...pair,action:'reject'});
 const project=d=>applyReviewedCourse({...saved,knowledgeModel:d.model,studioReview:d.review},sample);
 const result=project(corrected);
 assert.deepEqual(result.courseIndex.reviewed.prerequisites,[]);
 assert.ok(result.courseIndex.reviewed.declined.some(([a,b,k])=>a===4&&b===3&&k==='infer'));
 assert.ok(!result.coverage.course.links.some(([a,b,k])=>a===4&&[1,3].includes(b)&&k==='requires'));
 const approved=applyReview(saved,corrected,index,{...pair,to:1,action:'require'});
 const again=project(approved);
 assert.deepEqual(again.courseIndex.reviewed.prerequisites,[[4,1],[4,3]]);
 assert.deepEqual(again.courseIndex.reviewed.declined,[[1,2,'same']]);
 assert.equal(courseWindowIssue(again.coverage.course,again.sources),null);
});

test('a teacher dependency overrules an opposite textual hint without sending private metadata',()=>{
 const {sample,index,saved,same}=fixture();
 index.links.push({from:1,to:4,kind:'requires',evidence:'旧教材交叉引用'});
 sample.coverage.course.digest=textId(JSON.stringify(index));
 const before=structuredClone(sample);
 const result=applyReviewedCourse(saved,sample);
 assert.deepEqual(sample,before);
 const {courseIndex:next,sources,coverage}=result,scope=coverage.course;
 assert.deepEqual(scope.revisit,[3]);
 assert.equal(scope.digest,textId(JSON.stringify(next)));
 assert.equal(courseWindowIssue(scope,sources),null);
 assert.deepEqual(orderedCourse(scope),scope);
 assert.equal(courseWindowIssue({...scope,revisit:[3,3]},sources),'全课程大纲与本次生成范围不匹配');
 assert.ok(courseWindowIssue({...scope,revisit:[13]},sources));
 assert.ok(next.links.some(e=>e.from===1&&e.to===4&&e.kind==='reference'));
 const order=courseOrder(scope);
 assert.ok(order.indexOf(4)<order.indexOf(1)&&order.indexOf(4)<order.indexOf(3));
 const input=studioStep({kind:'思维导图',sources,goal:'',count:1,avoidQuestion:'',
  document:{version:2,mode:'课后复习',difficulty:'综合',coverage}},[]);
 assert.doesNotMatch(JSON.stringify(input),/规范名|术语别名|本机定义|适用范围|反例正文|studio-point/);
 assert.deepEqual(courseContext(input.course).course.order,order);
 const chapter={id:'C3',sources,choices:[{source:'D3',evidence:sources[2].text}]};
 selectCourseChoices(chapter,input.course);
 assert.equal(chapter.review,true);
 const md=courseMarkdown(next);
 assert.match(md,/教师已确认先修关系/);
 assert.doesNotMatch(md,/依据（[^\n]*教师已确认先修关系/);
 const confirmed=courseConnections(next).get(1).find(e=>e.from===4);
 assert.ok(confirmed.confirmed&&!confirmed.evidence);
 for(const t of ['规范名','术语别名','本机定义','适用范围','反例正文'])assert.ok(md.includes(t));
 const rejected={...same,from:2,to:1};
 assert.deepEqual(courseSuggestions(next,[same,rejected]),[]);
 assert.equal(courseSuggestions(next,[{...rejected,kind:'related'}]).length,1);
});
test('a reviewed term does not swallow other meanings or mark unreviewed passages as approved',()=>{
 const {sample,index,saved}=fixture();
 index.terms=['规范名','术语别名'].map(name=>({name,aliases:[],mentions:[1,2,3].map(chapter=>({
  chapter,term:name,evidence:'原文'+chapter
 }))}));
 const {courseIndex:next}=applyReviewedCourse(saved,sample);
 for(const name of ['规范名','术语别名']){
  const residual=next.terms.find(t=>t.name===name&&t.mentions[0].chapter===2);
  assert.deepEqual(residual.mentions.map(m=>m.chapter),[2]);
  assert.equal(reviewedTerm(next,residual),undefined);
 }
 assert.equal(reviewedTerm(next,next.terms[0]).name,'规范名');
 assert.equal(courseMarkdown(next).split('定义 · 本机定义').length-1,1);
});
test('a recap follows its first lesson across themes even against an opposing textual suggestion',()=>{
 const {sample,index,saved}=fixture();
 index.links.push({from:3,to:1,kind:'requires',evidence:'反向教材提示'});
 const {courseIndex:next,coverage:{course}}=applyReviewedCourse(saved,sample);
 assert.equal(courseWindowIssue(course,sample.sources),null);
 assert.ok(next.links.some(e=>e.from===3&&e.kind==='reference'));
 assert.ok(!next.links.some(e=>e.from===1&&e.to===3));
 const members=['lecture','review','review','basis'].map((theme,i)=>({theme,ordinal:i+1}));
 const plan=arrangeCourse(course,members,['review','lecture','basis'],members);
 assert.deepEqual(plan.keys,['basis','lecture','review']);
});
test('a full cross-volume link budget cannot evict a local teacher prerequisite or recap',()=>{
 const {sample,index,saved}=fixture();
 const {course:window}=sample.coverage;
 // Model a heavily reused foundation in a 160-chapter catalogue.
 for(let id=5;id<=160;id++){
  index.chapters.push({id,material:'乙.pdf',section:'后续'+id,part:Math.ceil(id/12)});
  if(id>12)index.links.push({from:2,to:id,kind:'requires',evidence:'后续使用'});
 }
 window.total=160;window.part=1;
 for(let id=5;id<=12;id++){
  sample.sources.push({id:'D'+id,material:'乙.pdf',section:'后续'+id,text:'教材第'+id+'章'});
  window.ids.push(id);
 }
 index.links.push({from:130,to:4,kind:'requires',evidence:'前置阅读'});
 index.links.push({from:1,to:131,kind:'requires',evidence:'循环一'},{from:131,to:4,kind:'requires',evidence:'循环二'});
 window.digest=textId(JSON.stringify(index));
 const {coverage:{course},courseIndex}=applyReviewedCourse(saved,sample);
 assert.ok(courseIndex.links.some(e=>e.from===131&&e.to===4&&e.kind==='reference'));
 assert.equal(course.links.length,144);
 assert.equal(courseWindowIssue(course,sample.sources),null);
 for(const pair of [[4,1],[4,3],[1,3],[130,4]])
  assert.ok(course.links.some(([a,b,k])=>k==='requires'&&a===pair[0]&&b===pair[1]),String(pair));
});
test('course, source version and pinned receipts isolate later review edits',()=>{
 const {sample,saved}=fixture(),reviewed=applyReviewedCourse(saved,sample);
 assert.equal(applyReviewedCourse({...saved,id:36},sample),sample);
 const version={...saved,materialAssets:{'甲.pdf':{id:'changed'},'乙.pdf':{id:'changed'}}};
 assert.equal(applyReviewedCourse(version,sample),sample);
 const updated={...saved,studioReview:undefined};
 assert.equal(applyReviewedCourse(updated,sample),sample);
 assert.deepEqual(applyReviewedCourse(updated,sample,reviewed.courseIndex),reviewed);
 const stale=structuredClone(sample);
 stale.coverage.course.digest='0'.repeat(64);
 assert.equal(applyReviewedCourse(updated,stale,reviewed.courseIndex),stale);
 const partial=structuredClone(sample);
 partial.courseIndex.chapters[2].focus='教材已替换';
 assert.equal(applyReviewedCourse(saved,partial).coverage.course.revisit,undefined);
});
test('candidate exchange uses only positions, strictly checks the selected chapter catalogue and re-reads citations',()=>{
 const {index,same}=fixture();
 const raw=writeReviewCandidates(index,[same]);
 assert.doesNotMatch(raw,/私有摘录|个人笔记|个人任务|甲.pdf|参数估计|规范名/);
 const [p]=readReviewCandidates(raw,index);
 assert.equal(p.left,index.chapters[0].focus);
 assert.equal(p.right,index.chapters[2].focus);
 const file=JSON.parse(raw);
 for(const change of [{accepted:true},{candidates:[[1,1,'infer']]},{candidates:[[3,9,'same']]},
  {candidates:[[1,3,'requires']]},{candidates:[...file.candidates,...file.candidates]}])
  assert.throws(()=>readReviewCandidates(JSON.stringify({...file,...change}),index));
 assert.throws(()=>readReviewCandidates('字'.repeat(22000),index));
 assert.throws(()=>readReviewCandidates(raw,{...index,chapters:index.chapters.toReversed()}));
});
test('both live runs retain the erroneous API proposal and independent accounting for both documents',()=>{
 let tokens=0,total=0;
 for(const pair of [recording,sequenced]){
  assert.equal(pair.length,2);
  assert.equal(pair[0].response.relations.checks.P5.label,'same');
  assert.equal(pair[1].reused,true);
 }
 for(const row of [...recording,...sequenced]){
  const cost=estimateFromUsage({...row,service_tier:'default'});
  assert.equal(cost.estimatedNanoUSD,row.nanoUSD);
  assert.equal(row.attempts,1);
  assert.equal(row.confirmed,1);
  tokens+=row.usage.total_tokens;total+=row.nanoUSD;
 }
 assert.deepEqual([tokens,total],[16737,20037750]);
});
