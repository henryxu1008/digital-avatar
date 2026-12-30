import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {buildPatch} from '../shared/studio-patch.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {documentOutput,documentPlanIssue,studioStep,studioPlanInput} from '../shared/studio-batch.mjs';
import {readOutlineResult} from '../shared/studio-outline.mjs';
import {textId} from '../shared/text-id.ts';

const me={school:'A',userId:'S001',role:'学生端'},config={modelId:9,revision:1};
const settings={STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'};
const original=[
 {label:'训练数据',text:'训练数据用于学习模型参数。'},
 {label:'验证数据',text:'验证数据用于进行模型选择。'},
 {label:'独立测试',text:'测试集用于估计泛化误差。'}
];
function edition(sections,revision){
 const graph={courseId:8,materials:['教材.pdf'],canEdit:false,questions:[],model:{revision,entities:[],relations:[]}};
 const {data}=prepareCatalogue(graph,[{material:graph.materials[0],sections}]);
 graph.studio=data;
 return graph;
}
function build(kind='思维导图',update=original.map((s,i)=>i===1?{...s,text:'验证数据用于比较超参数。'}:s)){
 const old=edition(original,2),next=edition(update,3);
 const make=source=>publicationPlan(me,source,publishedSample(source),kind,config,undefined,'数据划分');
 const first=make(old),plan=make(next),deck=kind==='课件PPT';
 const outline=['实验设计','实验方法','参数学习','模型选择','泛化估计'].map((heading,i)=>{
  const s=first.sources[Math.max(0,i-2)];
  return {id:'K'+(i+1),parent:i===0?null:i===1?'K1':'K2',heading,text:s.text,source:s.id,evidence:s.text};
 });
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const slides=[{type:'objective',topic:'K1',heading:'目标',bullets:[outline[0].text]},
  ...nodes.map(({topic,heading,text})=>({type:'concept',topic,heading,bullets:[text]})),
  {type:'summary',topic:'K1',heading:'小结',bullets:[outline[0].text]}];
 const output=documentOutput(first,JSON.stringify({outline,...(deck?{slides}:{nodes})}));
 assert.ok(output);
 const record={id:first.id,plan:first,digest:textId(studioPlanInput(first)),state:'completed',artifact:{output}};
 const derive=(r=record,p=plan)=>buildPatch(r,old.studio.catalogue,next.studio.catalogue,p,3);
 const patch=derive();
 if(patch)plan.document.patch=patch;
 return {plan,patch,record,derive};
}
const format=plan=>studioDocumentResponse(settings,9,studioStep(plan,[]));
for(const kind of ['思维导图','课件PPT'])test(kind+' sends only changed passages and rejects edits to frozen lessons even without a pinned outline',()=>{
 const {plan,patch}=build(kind),deck=kind==='课件PPT';
 assert.deepEqual(patch.slots.map(s=>!!s.keep),[true,false,true]);
 assert.equal(documentPlanIssue(plan),null);
 const decode=format(plan),payload=JSON.parse(decode.input);
 assert.deepEqual(payload.lessons.map(l=>l.id),['C2']);
 assert.doesNotMatch(decode.input,/参数学习|估计泛化误差|用于进行模型选择|参数选择/);
 const answer={ref:'C2.1',heading:'比较超参数',...(deck?{type:'concept',focus:'超参数'}:{})};
 const normalize=lessons=>decode.normalize(JSON.stringify({lessons}));
 assert.equal(normalize({C1:answer,C2:answer}),undefined);
 assert.equal(normalize({C2:{...answer,ref:'C1.1'}}),undefined);
 const text=normalize({C2:answer});
 const result=readOutlineResult(studioStep(plan,[]),text);
 assert.ok(result.output,result.issue);
 const edited=JSON.parse(text);
 if(deck)edited.slides.find(s=>s.heading==='参数学习').type='example';
 else edited.nodes.find(n=>n.heading==='参数学习').heading='标题被修改';
 assert.match(readOutlineResult(studioStep(plan,[]),JSON.stringify(edited)).issue,/改写/);
 const rekey=JSON.parse(JSON.stringify(plan,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).reverse()):v));
 assert.equal(studioPlanInput(rekey),studioPlanInput(plan));
 rekey.document.patch.slots[0].keep.heading='新标题';
 assert.notEqual(studioPlanInput(rekey),studioPlanInput(plan));
});

test('revision identity follows exact unique content across a move and rename, never across a split or changed goal',()=>{
 const {patch,derive,record,plan}=build('思维导图',[
  {...original[2],label:'留出测试'},original[0],{...original[1],text:'验证数据用于比较超参数。'}
 ]);
 assert.deepEqual(patch.slots.map(s=>[s.from,!!s.keep]),[[3,true],[1,true],[2,false]]);
 const [a,b,c]=record.plan.sources;
 const pair={from:1,to:3,term:a.section,other:c.section,kind:'related',left:a.text,right:c.text,reason:'训练与测试'};
 record.artifact.output.semantic=[pair,{...pair,to:2,other:b.section,right:b.text}];
 assert.deepEqual(derive().candidates,undefined,'renamed topic has a different scope label');
 assert.equal(derive({...record,state:'failed'}),undefined);
 assert.equal(derive(record,{...plan,goal:'完全不同的课程'}),undefined);
 assert.equal(derive(record,{...plan,courseId:10}),undefined);
 assert.equal(build('思维导图',original).patch,undefined);
 assert.equal(build('思维导图',[...original,{label:'额外测试',text:'新增独立的测试数据。'}]).patch,undefined);
 patch.slots[0].from=1;
 assert.match(documentPlanIssue(plan),/局部修订/);
});

test('pending suggestions follow moved evidence only, and cannot arrive in a new lesson response',()=>{
 const {record,plan,derive}=build('思维导图',[original[2],original[0],{...original[1],text:'验证数据用于比较超参数。'}]);
 const [a,b,c]=record.plan.sources;
 const pair={from:1,to:3,term:a.section,other:c.section,kind:'related',left:a.text,right:c.text,reason:'训练与测试'};
 record.artifact.output.semantic=[pair,{...pair,to:2,other:b.section,right:b.text}];
 const patch=plan.document.patch=derive();
 assert.deepEqual(patch.candidates,[{...pair,from:2,to:1}]);
 const decode=format(plan);
 assert.ok(!decode.input.includes(pair.reason));
 const text=decode.normalize(JSON.stringify({lessons:{C3:{ref:'C3.1',heading:'比较超参数'}}}));
 assert.deepEqual(documentOutput(plan,text).semantic,patch.candidates);
 assert.equal(documentOutput(plan,JSON.stringify({...JSON.parse(text),semantic:[pair]})),undefined);
 patch.candidates[0].left='这段内容出自另一册。';
 assert.match(documentPlanIssue(plan),/图谱/);
});

test('recorded paired books: regenerate only C7 and keep the original 11 map lessons and 11 deck pages',
 {skip:!existsSync('local-data/studio-semantic-books/paired.json')},async()=>{
 const {replayRevision}=await import('./studio-revision-replay.mjs');
 const {cases,results}=await replayRevision();
 assert.equal(results[0].output.nodes.length,16);
 assert.equal(results[1].output.slides.length,18);
 assert.deepEqual(results[0].output.outline,results[1].output.outline);
 for(const {plan,decode,raw,text} of cases){
  assert.equal(decode.normalize(JSON.stringify(raw)),text);
  assert.equal(decode.normalize(JSON.stringify({lessons:{C7:{...raw.lessons.C7,theme:'C'}}})),undefined);
  assert.ok(documentOutput(plan,text));
 }
});
