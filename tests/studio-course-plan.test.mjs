import test from 'node:test';
import assert from 'node:assert/strict';
import {createOutlineSampler} from '../src/studio-outline-sources.ts';
import {outlineText,slideCitations} from '../src/studio-outline.ts';
import {mapMarkdown} from '../src/studio-map-export.ts';
import {publicationContentForArtifact,studioOutputFromPublication} from '../src/learning-artifacts.ts';
import {documentCase} from './studio-document-cases.mjs';
import {courseOrder,courseWindowIssue} from '../shared/studio-course.mjs';
import {documentPlanIssue,studioPlanInput,studioStep,documentOutput} from '../shared/studio-batch.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {outlineInputIssue,publishOutline,readOutlineResult} from '../shared/studio-outline.mjs';

const same='用同一份验证集比较候选模型时，必须固定样本划分。';
const files=Array.from({length:16},(_,i)=>({
 material:i<12?'理论':'应用',section:'第'+(i+1)+'章 '+(i===1?'模型验证':'案例'+(i+1)),
 text:'案例'+(i+1)+'的观测需要记录测量环境。'
}));
files[1].text=same;
files[12].text=same+'本章在第二章的基础上，使用新的样本检查模型验证结果。';
files[13].text=same;
files[14].text='参见第二章。分类时还需要检查类别权重。';
const sample=(part,rows=files)=>{
 const sampler=createOutlineSampler({part,course:true});
 for(const [name,sources] of Map.groupBy(rows,s=>s.material))
  sampler.add({name,assetId:name,sections:sources.map(s=>({label:s.section,text:s.text}))});
 return sampler.result();
};
const plan=(part,kind='思维导图',outline,rows=files)=>documentCase('case',kind,outline,{goal:'模型选择',sources:rows,sampling:{course:true,part}});
const compile=p=>studioDocumentResponse({STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'},9,studioStep(p,[]));
function response(fmt){
 const {lessons,chapters}=JSON.parse(fmt.input);
 if(lessons)return {lessons:Object.fromEntries(lessons.map(t=>[t.id,{type:'concept',focus:'样本'}]))};
 const keys=chapters.length<4?['A']:chapters.length<7?['A','B']:['A','B','C'];
 return {root:{heading:'课程复习'},themes:Object.fromEntries(keys.map(k=>[k,{heading:'专题'+k}])),
 chapters:Object.fromEntries(chapters.map(({id,excerpts},i)=>[id,{heading:'案例'+i,ref:Object.keys(excerpts)[0],theme:keys[i%keys.length]}]))};
}
const render=(p,fmt=compile(p),r=response(fmt))=>documentOutput(p,fmt.normalize(JSON.stringify(r)));

test('one private master outline across overview and volumes, no hidden titles or previous quotations in the model context',()=>{
 const [a,b,c]=[0,1,2].map(n=>sample(n));
 for(const current of [b,c]){
  assert.deepEqual(a.courseIndex,current.courseIndex);
  assert.equal(current.coverage.course.digest,a.coverage.course.digest);
 }
 assert.ok(c.courseIndex.chapters.every(t=>t.focus||t.id===14));
 assert.ok(c.courseIndex.repeats.some(r=>r.from===2&&r.to===13));
 assert.ok(c.courseIndex.concepts.some(r=>r.from===2&&r.to===13));
 const p=plan(2),fmt=compile(p),request=studioStep(p,[]);
 assert.equal(documentPlanIssue(p),null);
 assert.deepEqual(request.course.ids,[13,14,15,16]);
 assert.equal(JSON.stringify(p).includes(files[1].section),false);
 assert.equal(fmt.input.includes(request.course.digest),false);
 assert.equal(fmt.input.includes(files[1].section),false);
 const decoded=JSON.parse(fmt.input);
 assert.equal(Object.values(decoded.chapters[0].excerpts).includes(same),false);
 assert.equal(decoded.chapters[1].review,true);
 const out=render(p,fmt);
 assert.match(out.outline[0].text,/第1册/);
 assert.ok(out.outline.some(t=>t.heading.startsWith('回顾')&&t.evidence===same));
 assert.equal(out.nodes.length,7);
 const ppt=plan(2,'课件PPT',out.outline),deck=render(ppt);
 assert.deepEqual(deck.outline,out.outline);
 assert.equal(deck.slides[1].bullets[0],out.outline[0].text);
 const pub=publishOutline({...out,coverage:{...out.coverage,courseIndex:c.courseIndex}});
 assert.doesNotMatch(pub,/courseIndex|digest|requires|第2章 模型验证/);
});

test('the bridge cites the linked chapter in the map, PPT and public copy, leaving the V2 receipt intact',()=>{
 const map=render(plan(1)),deck=render(plan(1,'课件PPT',map.outline));
 for(const output of [map,deck]){
  const i=output.nodes?0:1,before=structuredClone(output);
  // As in the learning textbook, the first lesson is not the prerequisite.
  assert.equal(output.cards[i].label,files[0].section);
  assert.match(output.cards[i].text,/第2册第1项会用到/);
  const expected=[{source:files[1].material,label:files[1].section}];
  assert.deepEqual(slideCitations(output,i),expected);
  const published=studioOutputFromPublication(publicationContentForArtifact({kind:output.kind,studio:output}));
  assert.deepEqual(slideCitations(published,i),expected);
  const text=map===output?mapMarkdown(output,'课程'):outlineText(output).split('\n\n')[i];
  assert.match(text.split('来源：')[1].split('\n')[0],/第2章 模型验证/);
  assert.deepEqual(output,before);
 }
});

test('a middle volume cites its incoming and outgoing lessons in reading order, even after thematic grouping',()=>{
 const rows=Array.from({length:25},(_,i)=>({
  material:'实验讲义',section:'第'+(i+1)+'章',text:'样本'+(i+1)+'的分析需要核实数据采集环境。'
 }));
 rows[14].text='在第二章的基础上，使用新的样本检查模型验证结果。';
 rows[24].text='在第十四章的基础上，检查极端条件下的估计结果。';
 const map=render(plan(2,'思维导图',undefined,rows));
 assert.match(map.cards[0].text,/第1册第2项。第3册第1项/);
 for(const output of [map,render(plan(2,'课件PPT',map.outline,rows))]){
  const index=output.nodes?0:1;
  const expected=[15,14].map(id=>({source:'实验讲义',label:'第'+id+'章'}));
  assert.deepEqual(slideCitations(output,index),expected);
  const copy=studioOutputFromPublication(publicationContentForArtifact({kind:output.kind,studio:output}));
  assert.equal(copy.cards[index].label,'第15章；实验讲义 · 第14章');
 }
});

test('changing only earlier course knowledge invalidates matching and leaves a legacy volume untouched',()=>{
 const first=plan(2);
 const rows=structuredClone(files);
 rows[1].text='前册这一节改为课程评估与数据清洗。';
 const second=plan(2,'思维导图',undefined,rows);
 assert.notEqual(first.document.coverage.course.digest,second.document.coverage.course.digest);
 assert.notEqual(studioPlanInput(first),studioPlanInput(second));
 const legacy=documentCase('case','思维导图',undefined,{goal:'模型选择',sources:files,sampling:{part:2}});
 assert.equal(studioStep(legacy,[]).course,undefined);
 assert.equal(documentPlanIssue(legacy),null);
 assert.equal(compile(legacy).input.includes('"course":'),false);
});

test('course graph, plan range, passage offsets and digest are validated before inference, stable after JSONB reordering',()=>{
 const p=plan(2),original=studioPlanInput(p);
 p.document.coverage.course=Object.fromEntries(Object.entries(p.document.coverage.course).reverse());
 assert.equal(studioPlanInput(p),original);
 for(const change of [
  c=>c.part=1,c=>c.total=99,c=>c.ids.reverse(),c=>c.ids[1]=c.ids[0],c=>c.digest='changed',
  c=>c.links.push([16,16,'requires']),c=>c.links.push([13,14,'requires'],[14,13,'requires']),
  c=>c.links.push([1,2,'requires']),c=>c.links.push([2,99,'reference']),c=>c.links.push([14,13,'repeat']),
  c=>c.focus=[[1,22,2]],c=>c.repeats=[[999,0,12,1]],c=>c.index={text:'out of scope'}
 ]){
  const bad=structuredClone(p);
  change(bad.document.coverage.course);
  assert.ok(documentPlanIssue(bad),String(change));
 }
 const request=studioStep(p,[]);
 request.course.ids.shift();
 assert.ok(outlineInputIssue(request));
 p.document.coverage.courseIndex=sample(2).courseIndex;
 assert.ok(documentPlanIssue(p));
});

test('a cyclic grouping of valid prerequisites is interleaved without reversing the chapter DAG or losing the pinned order',()=>{
 const p=plan(2),c=p.document.coverage.course;
 c.links=[[14,13,'requires'],[13,16,'requires'],[15,14,'reference']];
 assert.equal(courseWindowIssue(c,p.sources),null);
 const order=courseOrder(c);
 assert.ok(order.indexOf(14)<order.indexOf(13)&&order.indexOf(13)<order.indexOf(16));
 const out=render(p);
 const ids=out.outline.filter(t=>t.parent&&t.parent!=='K1').map(t=>t.source);
 assert.ok(ids.indexOf('D2')<ids.indexOf('D1')&&ids.indexOf('D1')<ids.indexOf('D4'));
 const ppt=plan(2,'课件PPT',out.outline);
 ppt.document.coverage.course=c;
 assert.deepEqual(render(ppt).slides.slice(1,-1).map(t=>t.topic),out.outline.map(t=>t.id));
});

test('single-chapter final volumes retain a real leaf and review-only passages never silently disappear',()=>{
 const rows=files.slice(0,13).map(s=>({...s,material:'同一本教材'}));
 rows[12].text=rows[1].text;
 const p=plan(2,'思维导图',undefined,rows);
 assert.equal(p.document.coverage.selection.available,13);
 const map=render(p);
 assert.equal(map.nodes.length,3);
 assert.match(map.nodes.at(-1).heading,/回顾/);
 const deck=render(plan(2,'课件PPT',map.outline,rows));
 assert.equal(deck.slides.length,5);
 assert.equal(deck.outline.at(-1).evidence,rows[1].text);
});

test('ten recurring introductory statements cannot hide the new application at the end',()=>{
 const rows=structuredClone(files);
 const review=Array.from({length:10},(_,i)=>'记录项目'+i+'的样本来源及复核条件。').join('');
 rows[1].text=review;
 rows[12].text=review+'在应用阶段还应检查不同来源的样本偏差。';
 const p=plan(2,'思维导图',undefined,rows);
 const current=JSON.parse(compile(p).input).chapters[0];
 assert.equal(current.review,undefined);
 assert.deepEqual(Object.values(current.excerpts),['在应用阶段还应检查不同来源的样本偏差。']);
});

test('the check on chapter order also applies to pinned outlines and reordered slide receipts',()=>{
 const p=plan(2),c=p.document.coverage.course;
 c.links=[[13,14,'requires']];
 const result=render(p);
 const deck=plan(2,'课件PPT',result.outline);
 deck.document.coverage.course=c;
 const format=compile(deck),data=JSON.parse(format.normalize(JSON.stringify(response(format))));
 const input=studioStep(deck,[]);
 assert.equal(readOutlineResult(input,JSON.stringify(data)).issue,null);
 const lessons=result.outline.filter(t=>t.parent&&t.parent!=='K1');
 const [a,b]=['D1','D2'].map(source=>data.slides.findIndex(s=>s.type==='concept'||s.type==='example'||s.type==='practice'?
  s.topic===lessons.find(t=>t.source===source).id:false));
 assert.ok(a>0&&b>a);
 [data.slides[a],data.slides[b]]=[data.slides[b],data.slides[a]];
 assert.match(readOutlineResult(input,JSON.stringify(data)).issue,/先修/);
 c.links=[[14,13,'requires']];
 assert.match(documentPlanIssue(deck),/先修/);
});
