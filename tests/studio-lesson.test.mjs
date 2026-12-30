import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {lessonMap,lessonPassages} from '../shared/studio-lesson.mjs';
import {documentOutput,documentPlanIssue,studioPlanInput,studioStep} from '../shared/studio-batch.mjs';
import {outlineInputIssue,readOutlineResult} from '../shared/studio-outline.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {preservesReview} from '../server/teaching/studio-previous.ts';
import {slideCitationIndices,slideLessonTopics,outlineText} from '../src/studio-outline.ts';
import {checkStudioRecord} from '../src/studio-record.ts';
import {publishedSample} from '../src/studio-publication.ts';
import {planId,publicationPlan} from '../src/remote-teaching/published-record.ts';
import {config,me} from './studio-revision-cases.mjs';
import {documentsEnabled} from './studio-document-replay.mjs';
import {lessonBrowserCase} from './studio-lesson-browser-case.mjs';
import {lessonFixture,lessonMetrics} from './studio-lesson-replay.mjs';
import {lessonCapture} from './studio-lesson-live.mjs';
import {lessonDispatch,lessonEvidence} from './studio-lesson-evidence.mjs';
import {documentFetcher} from './studio-documents-live.mjs';
import {studioOutputTokens} from '../shared/studio-format.mjs';

const reverseKeys=o=>Array.isArray(o)?o.map(reverseKeys):o&&typeof o==='object'?
 Object.fromEntries(Object.entries(o).reverse().map(([k,v])=>[k,reverseKeys(v)])):o;
async function data(){
 const {source,single,record}=await lessonBrowserCase();
 return {source,single,record,plan:record.plan,input:studioStep(record.plan,[]),response:JSON.parse(record.steps[0].text),output:record.artifact.output};
}

test('only a complete, once-settled lesson survives a length stop in the evaluation archive',async()=>{
 const {plan,input,output,response}=await data();
 const decode=studioDocumentResponse(documentsEnabled,9,input),model=config.model,id='teaching-deck';
 const sent={id,stage:'dispatch',...lessonDispatch(plan,decode)};
 const usage={prompt_tokens:3137,completion_tokens:2060,total_tokens:5197,
  prompt_tokens_details:{cached_tokens:0},completion_tokens_details:{reasoning_tokens:0}};
 const received={id,stage:'response',model,status:200,responseKind:'content',finish:'length',text:JSON.stringify(response),
  usage,hasUsage:true,nanoUSD:11622750};
 const archive={id,stage:'archive',state:'completed',attempts:1,confirmed:1,units:7257,estimatedUSD:'0.011622750'};
 const capture=(reply={},settlement={},projected=output)=>lessonCapture(
  [sent,{...received,...reply},{...archive,...settlement}],plan,decode,projected,'test');
 for(const finish of ['stop','length']){
  const saved=capture({finish});
  assert.equal(saved.finish,finish);
  assert.deepEqual(saved.response,response);
  assert.deepEqual(saved.evidence.usage,usage);
  assert.equal(saved.evidence.estimatedUSD,'0.011622750');
  assert.equal(saved.evidence.testWallet.points,0.7257);
  assert.equal(saved.evidence.promptHash,sent.promptHash);
 }
 const rejected={...archive,state:'failed',confirmed:0,units:0,error:'教学推导未通过'};
 const failed=lessonEvidence([sent,received,rejected],plan,decode);
 assert.equal(failed.gateway.state,'failed');
 assert.equal(failed.gateway.error,rejected.error);
 assert.equal(failed.usage.total_tokens,5197);
 assert.equal(failed.testWallet.points,0);
 assert.equal(failed.estimatedUSD,'0.011622750');
 assert.throws(()=>capture({},rejected));
 assert.throws(()=>capture({hasUsage:false}));
 assert.throws(()=>capture({usage:{...usage,total_tokens:0}}));
 assert.throws(()=>capture({nanoUSD:0}));
 assert.throws(()=>capture({},{units:0}));
 assert.throws(()=>capture({},{estimatedUSD:'0'}));
 assert.throws(()=>lessonEvidence([{...sent,promptHash:'changed'},received,archive],plan,decode));
 assert.equal(capture({nanoUSD:undefined}).evidence.estimatedUSD,null);
 assert.throws(()=>capture({text:received.text.slice(0,-1)}),/Incomplete/);
 assert.throws(()=>capture({finish:'content_filter'}));
 assert.throws(()=>capture({responseKind:'refusal'}));
 assert.throws(()=>capture({},{confirmed:0}));
 assert.throws(()=>capture({},{attempts:2}));
 assert.throws(()=>capture({},{state:'failed'}));
 assert.throws(()=>capture({},{},{...output,cards:[]}));
});

test('session replay keeps metered usage, and a rejected run never becomes a completed lesson after validator changes',
 {skip:existsSync('local-data/studio-semantic-books/paired.json')?false:'Requires the paired local textbook cache'},async t=>{
 const {record,plan,decode,requestHash,output}=await lessonFixture();
 // The original, independent session fixture has no provider receipt.
 // Pair that response with synthetic events in this isolated test only.
 const id='teaching-deck',directory=mkdtempSync(join(tmpdir(),'lesson-evidence-'));
 const lesson=join(directory,'lesson.json'),events=join(directory,'events.jsonl');
 t.after(()=>{
  for(const file of [lesson,events])if(existsSync(file))unlinkSync(file);
  rmdirSync(directory);
 });
 const sent={id,stage:'dispatch',...lessonDispatch(plan,decode)};
 const received={id,stage:'response',model:sent.model,status:200,responseKind:'content',finish:'stop',text:record.steps[0].text,
  usage:{prompt_tokens:600,completion_tokens:300,total_tokens:900},hasUsage:true};
 const settled={id,stage:'archive',state:'completed',attempts:1,confirmed:1,units:1200};
 const rows=[sent,received,settled];
 const persist=()=>writeFileSync(events,rows.map(r=>JSON.stringify(r)).join('\n'));
 persist();
 const saved=lessonCapture(rows,plan,decode,output,requestHash);
 writeFileSync(lesson,JSON.stringify(saved));
 for(const file of [events,lesson]){
  const replay=await lessonFixture(file);
  const step=replay.record.steps[0];
  assert.deepEqual([step.inputTokens,step.outputTokens,step.points],[600,300,0.12]);
  assert.equal(replay.evidence.estimatedUSD,null);
 }
 saved.evidence.usage.total_tokens=100;
 writeFileSync(lesson,JSON.stringify(saved));
 await assert.rejects(lessonFixture(lesson));
 Object.assign(settled,{state:'failed',confirmed:0,units:0});
 persist();
 const rejected=await lessonFixture(events);
 assert.equal(rejected.evidence.usage.total_tokens,900);
 assert.equal(rejected.record,undefined);
 assert.equal(rejected.output,undefined);
 await assert.rejects(lessonFixture(lesson));
});

test('offline provider diagnostics distinguish refusals, empty replies and errors without logging their prose',async()=>{
 const {plan,input}=await data();
 const decode=studioDocumentResponse(documentsEnabled,9,input);
 const body=JSON.stringify({model:config.model,stream:false,service_tier:'default',max_completion_tokens:studioOutputTokens(plan.kind),
  messages:[{role:'system',content:decode.system},{role:'user',content:decode.input}],response_format:decode.responseFormat});
 for(const [kind,status,finish,message] of [
  ['refusal',200,'stop',{refusal:'private detail',content:null}],
  ['filtered',200,'content_filter',{content:'private detail'}],
  ['empty',200,'stop',{content:'  '}],
  ['provider-error',429,undefined,{content:'private detail'}],
  ['invalid-response',200,undefined,undefined]
 ]){
  const events=[],pending={plan,id:'teaching-deck'};
  const transport=async()=>message?Response.json({choices:[{finish_reason:finish,message}],
   ...(status===429?{error:{code:'rate_limit_exceeded',message:'private detail'}}:{})},{status}):new Response('private detail');
  const fetcher=documentFetcher({current:()=>pending,book:{sampling:{}},log:e=>events.push(e),readKey:()=>'offline',transport});
  const post=()=>fetcher('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{},body});
  await post();
  assert.equal(events[1].responseKind,kind);
  assert.equal(events[1].hasUsage,false);
  assert.equal(pending.answered,false);
  assert.doesNotMatch(JSON.stringify(events),/private detail/);
  await assert.rejects(post(),/duplicate/);
 }
});

test('the lesson is one versioned, structured deck and cannot be restored as a legacy map or deck',async()=>{
 const {source,single,record,plan,input,output,response}=await data();
 for(const kind of ['课件PPT','思维导图'])assert.notEqual(plan.id,planId(me,source,publishedSample(source),kind));
 assert.throws(()=>publicationPlan(me,single,publishedSample(single),'教学讲解',config),/至少两个/);
 assert.equal(documentPlanIssue(plan),null);
 assert.equal(studioPlanInput(plan),studioPlanInput(reverseKeys(plan)));
 assert.deepEqual(await checkStudioRecord(reverseKeys(record),plan.id,plan.courseId),record);
 for(const change of [{kind:'思维导图'},{course:undefined},{teaching:2},{outline:output.outline},{semantic:[]}]){
  assert.ok(outlineInputIssue({...input,...change}));
 }
 assert.equal(studioDocumentResponse({},9,input),undefined);
 const decode=studioDocumentResponse(documentsEnabled,9,input);
 assert.equal(decode.responseFormat.json_schema.strict,true);
 assert.equal(decode.responseFormat.json_schema.name,'studio_lesson_deck');
 assert.deepEqual(JSON.parse(decode.input).chapters.map(c=>c.passages.A.derive),[true,false]);
 assert.equal(decode.normalize('not JSON'),undefined);
 assert.equal(decode.normalize(JSON.stringify({...response,outline:[]})),undefined);
 assert.deepEqual(documentOutput(plan,decode.normalize(record.steps[0].text)),output);
 const legacy=structuredClone(plan);
 delete legacy.document.teaching;
 assert.notEqual(studioPlanInput(legacy),studioPlanInput(plan));
 assert.equal(documentOutput(legacy,record.steps[0].text),undefined);
 assert.equal(documentOutput(plan,JSON.stringify({outline:output.outline,slides:output.slides})),undefined);
 const corrupt=structuredClone(record);
 corrupt.artifact.output.teaching.lessons[0].derivation.result='改写结果';
 await assert.rejects(checkStudioRecord(corrupt,plan.id,plan.courseId),/不完整/);
});

test('missing chapters, invented citations, omitted derivations and empty comparisons fail before projection',async()=>{
 const {input,response}=await data();
 for(const [change,reason] of [
  [r=>delete r.lessons.D2,/不完整/],
  [r=>r.lessons.D2.passage='B',/唯一定位/],
  [r=>r.lessons.D2.evidence='新编引文',/不完整/],
  [r=>r.lessons.D1.application=input.sources[1].text,/照抄/],
  [r=>r.lessons.D1.derivation=null,/推导/],
  [r=>r.lessons.D1.derivation.result='精确率为 TP\/(TP+FN)',/分母|公式|结果/],
  [r=>r.lessons.D2.application=r.lessons.D1.application,/重复/],
  [r=>r.modules.A.comparison=null,/跨书/],
  [r=>r.modules.A.comparison.right='D1',/不同教材/],
  [r=>r.modules.A.comparison.difference='二者有所不同',/共同点或区别/],
  [r=>r.modules.A.question='请自行思考',/学习检查/],
  [r=>r.modules.A.answer='精确率为 TP\/(TP+FN)',/学习检查/]
 ]){
  const r=structuredClone(response);
  change(r);
  assert.match(readOutlineResult(input,JSON.stringify(r)).issue,reason);
 }
 const single=structuredClone(input);
 single.sources[1].material=single.sources[0].material;
 single.sources[1].section='另一章节';
 assert.match(readOutlineResult(single,JSON.stringify(response)).issue,/不同教材/);
 response.modules.A.comparison=null;
 Object.assign(response.modules.A,{check:'D2',question:'漏检的正例增多，召回率如何变化？',answer:'正例总数不变时，漏检会使召回率下降。'});
 const {issue,output}=readOutlineResult(single,JSON.stringify(response));
 assert.equal(issue,null);
 const group=output.outline.find(t=>t.parent==='K1');
 assert.equal(group.source,'D2');
 assert.equal(group.evidence,single.sources[1].text);
});

test('comparison slides and map nodes reference exactly two verified chapters, even with identical section labels',async()=>{
 const {output}=await data();
 for(const view of [output,lessonMap(output)]){
  const [pair]=view.teaching.comparisons;
  const at=(view.slides??view.nodes).findIndex(r=>r.topic===pair.topic);
  assert.deepEqual(slideLessonTopics(view,at),[pair.left,pair.right]);
  assert.deepEqual(slideCitationIndices(view,at).map(i=>view.cards[i].source),['甲册.docx','乙册.docx']);
  assert.match(outlineText(view),/甲册\.docx · 检验；乙册\.docx · 检验/);
  for(const tamper of [v=>v.cards[at].text+='新文本',v=>v.teaching.comparisons[0].right=pair.left,
    v=>v.teaching.comparisons[0].common='新共同点',v=>v.cards[at].source='乙册.docx',
    v=>v.outline.find(t=>t.id===pair.right).parent='K1']){
   const v=structuredClone(view);
   tamper(v);
   assert.deepEqual(slideCitationIndices(v,at),[at]);
  }
 }
});

test('a metric and API identifier from the second book are valid only on the paired comparison',async()=>{
 const {input,response}=await data();
 input.sources[0].text+='此项耗时10分钟。';
 input.sources[1].text+='可调用 recall_score()。此项耗时20分钟。';
 const c=response.modules.A.comparison;
 c.difference='前者耗时10分钟，而后者用 recall_score() 耗时20分钟。';
 const {issue,output}=readOutlineResult(input,JSON.stringify(response));
 assert.equal(issue,null);
 assert.deepEqual(screenStudioDocument(output),[]);
 output.slides.find(s=>s.heading==='理解精确率').bullets.push('调用 recall_score()。');
 assert.equal(screenStudioDocument(output)[0].issue,'identifier-evidence-mismatch');
 c.difference='前者耗时20分钟，而后者耗时10分钟。';
 assert.match(readOutlineResult(input,JSON.stringify(response)).issue,/对应引文/);
 c.difference='前者衡量精确率而后者衡量召回率'.padEnd(76,'甲');
 assert.equal(readOutlineResult(input,JSON.stringify(response)).issue,null);
});

test('the server independently checks prerequisites and recaps against the current authorized edition',()=>{
 const catalogue=['第一课','第二课','第三课','第四课'].map(section=>({material:'同一教材',section}));
 const data={catalogue,review:{
  points:[{id:'base',sources:[catalogue[0]]},{id:'next',sources:[catalogue[2],catalogue[1]]}],
  declined:[{kind:'infer',from:catalogue[2],to:catalogue[3]}]
 }};
 const model={relations:[{source:'base',target:'next'}]};
 const links=[[1,2,'requires'],[1,3,'requires'],[2,3,'requires']];
 const volume={ids:[1,2,3,4],links,revisit:[3]};
 assert.equal(preservesReview(volume,data,model),true);
 for(const link of links)
  assert.equal(preservesReview({...volume,links:links.filter(e=>e!==link)},data,model),false);
 assert.equal(preservesReview({...volume,revisit:[]},data,model),false);
 assert.equal(preservesReview({...volume,links:[...links,[3,4,'requires']]},data,model),false);
 assert.equal(preservesReview({ids:[3,4],revisit:[3],links:[]},data,model),true);
});

test('long passages preserve source offsets and do not break surrogate pairs',()=>{
 const s='甲'.repeat(349)+'🧮'+'乙'.repeat(349);
 const {A,B}=lessonPassages(s);
 assert.equal(A+B,s);
 assert.ok([A,B].every(t=>t.length<=500&&t.isWellFormed()));
 const t='节选。'.repeat(210),result=lessonPassages(t);
 assert.ok(result.A.endsWith('。')&&result.A+result.B===t);
});

test('the independent two-textbook response covers every chapter and binds each derivation and comparison',
 {skip:existsSync('local-data/studio-semantic-books/paired.json')?false:'Requires the paired local textbook cache'},async()=>{
 const {output,record,input}=await lessonFixture();
 assert.deepEqual(screenStudioDocument(output),[]);
 assert.deepEqual(screenStudioDocument(lessonMap(output)),[]);
 const {comparisons,...metrics}=lessonMetrics(output);
 assert.deepEqual(metrics,{chapters:12,verbatim:0,derivations:6,questions:3});
 assert.equal(comparisons.length,2);
 for(const projection of [output,lessonMap(output)]){
  const rows=projection.slides??projection.nodes;
  const i=rows.findIndex(r=>r.heading==='轮流留出样本，辨别分类错误');
  assert.equal(projection.cards[i].label,input.sources[11].section);
  assert.equal(projection.cards[i].evidence,input.sources[11].text);
 }
 const answer=JSON.parse(record.steps[0].text),compare=answer.modules.B.comparison;
 const copy=structuredClone(answer);
 copy.lessons.D4.application=input.sources[0].text.split('。')[0]+'。';
 assert.match(readOutlineResult(input,JSON.stringify(copy)).issue,/照抄/);
 const empty=structuredClone(answer);
 for(const l of Object.values(empty.lessons))if(l.theme==='C')l.theme='A';
 empty.modules.B.check='D3';
 empty.lessons.D7.theme='A';
 assert.match(readOutlineResult(input,JSON.stringify(empty)).issue,/每个教学模块/);
 const swapped=structuredClone(answer);
 swapped.modules.B.comparison.difference='权重衰减用一范数平滑地约束权重，而套索回归用二范数，可把部分系数压到零。';
 assert.match(readOutlineResult(input,JSON.stringify(swapped)).issue,/对应引文/);
 [compare.left,compare.right]=[compare.right,compare.left];
 assert.match(readOutlineResult(input,JSON.stringify(answer)).issue,/对应引文/);
 compare.right='D6';
 assert.match(readOutlineResult(input,JSON.stringify(answer)).issue,/本模块/);
});
