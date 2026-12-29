import assert from 'node:assert/strict';
import test from 'node:test';
import {documentCase} from './studio-document-cases.mjs';
import {estimateFromUsage} from './studio-usage-fixture.mjs';
import recording from './fixtures/studio-chapters.json' with {type:'json'};
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {chapterSources,outlinePrompt,readOutlineResult} from '../shared/studio-outline.mjs';
import {studioStep,studioPlanInput,documentPlanIssue,documentOutput,courseUsageUnits} from '../shared/studio-batch.mjs';

const enabled={STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'};
const compile=plan=>studioDocumentResponse(enabled,9,studioStep(plan,[]));
const normalize=(format,data)=>format.normalize(JSON.stringify(data));
const sections=Array.from({length:20},(_,i)=>({
 material:i<10?'上册':'下册',section:'第'+(i%10+1)+'章',
 text:'本章讨论项目'+(i+1)+'的观测方法。项目'+(i+1)+'可使用留出样本核对。'
}));
function plan(part=0,kind='思维导图',outline,rows=sections){
 return documentCase('book',kind,outline,{sources:rows,goal:'比较建模与评估',sampling:{part}});
}
const prompt={type:'example'};
function response(format){
 const {chapters,lessons}=JSON.parse(format.input);
 if(lessons)return {lessons:Object.fromEntries(lessons.map(t=>[t.id,{...prompt,focus:t.text.match(/项目\d+/u)?.[0]??'核对'}]))};
 const n=chapters.length>=7?3:2;
 const themes=Object.fromEntries(['A','B','C'].slice(0,n).map((key,i)=>[key,{heading:'模块'+key}]));
 const deck=format.responseFormat.json_schema.name.endsWith('_deck');
 return {root:{heading:'项目设计与评价'},themes,
  chapters:Object.fromEntries(chapters.map(({id,excerpts},i)=>[id,{
   heading:'方法'+id,theme:Object.keys(themes)[i%n],ref:Object.keys(excerpts)[0],...(deck?{...prompt,focus:Object.values(excerpts)[0].match(/项目\d+/u)?.[0]??'核对'}:{})
  }]))};
}

test('the volume belongs to the immutable plan and omitted chapter titles never reach the provider',()=>{
 const p=plan(1),q=plan(2);
 assert.equal(documentPlanIssue(p),null);
 assert.equal(documentPlanIssue(q),null);
 assert.deepEqual(p.document.coverage.selection,{available:20,part:1});
 assert.equal(chapterSources(q.sources).length,8);
 assert.equal(JSON.parse(compile(q).input).chapters.length,8);
 assert.ok(!compile(q).input.includes('上册'));
 assert.match(outlinePrompt(studioStep(q,[])),/独立叶节点/);
 const original=studioPlanInput(p);
 const changed=structuredClone(p);
 changed.document.coverage.selection.part=0;
 assert.notEqual(original,studioPlanInput(changed));
 const {part,available}=p.document.coverage.selection;
 p.document.coverage.selection={part,available};
 assert.equal(original,studioPlanInput(p));
 for(const selection of [{available:21,part:1},{available:20,part:2},{available:20,part:3},{available:12,part:1},{available:20,part:-1}]){
  p.document.coverage.selection=selection;
  assert.ok(documentPlanIssue(p));
 }
});

test('a 12-chapter map fits 16 nodes, groups across books, and the same outline yields an 18-slide deck',()=>{
 const p=plan(1),format=compile(p),raw=response(format);
 assert.equal(studioDocumentResponse({},9,studioStep(p,[])),undefined);
 const map=documentOutput(p,normalize(format,raw));
 assert.equal(map.nodes.length,16);
 const {outline}=map,modules=outline.filter(t=>t.parent==='K1');
 assert.equal(modules.length,3);
 const children=modules.flatMap(parent=>outline.filter(t=>t.parent===parent.id));
 assert.deepEqual(new Set(children.map(t=>t.source)),new Set(p.sources.map(s=>s.id)));
 assert.ok(modules.some(m=>new Set(children.filter(t=>t.parent===m.id)
  .map(t=>p.sources.find(s=>s.id===t.source).material)).size>1));
 const deck=plan(1,'课件PPT',outline),schema=compile(deck);
 const r=response(schema),text=normalize(schema,r);
 assert.ok(!('outline' in JSON.parse(text)));
 const output=documentOutput(deck,text),slides=output.slides;
 assert.deepEqual(output.outline,outline);
 assert.equal(slides.length,18);
 assert.deepEqual(slides.slice(1,-1).map(t=>t.topic),outline.map(t=>t.id));
 assert.deepEqual(slides[0].bulletTopics,slides.at(-1).bulletTopics);
 assert.equal(slides.at(-1).bullets.length,3);
 assert.equal(slides.filter(t=>t.type==='practice').length,3);
 for(const s of slides.filter(t=>t.type==='practice')){
  const topic=outline.find(t=>t.id===s.topic);
  assert.equal(s.bullets[0].slice(3).replace('____',s.bullets[1].slice(3)),topic.evidence);
 }
 const fresh=plan(2,'课件PPT'),freshSchema=compile(fresh);
 const made=documentOutput(fresh,normalize(freshSchema,response(freshSchema)));
 assert.equal(made.slides.length,14);
 assert.equal(made.outline.filter(t=>t.parent==='K1').length,3);
});

test('no omitted, duplicated, misquoted or ungrouped chapter is quietly accepted',()=>{
 const p=plan(),schema=compile(p);
 for(const change of [
  data=>{delete data.chapters.C12},
  data=>{data.chapters.C13=data.chapters.C1},
  data=>{data.chapters.C3.ref=data.chapters.C2.ref},
  data=>{data.chapters.C4.theme='missing'},
  data=>{for(const t of Object.values(data.chapters))t.theme='A'},
  data=>{data.root.text='前'.repeat(72)},
  data=>{data.themes.B.text='残句，后续还要'},
  data=>{data.chapters.C1.point='额外内容'}
 ]){
  const data=response(schema);
  change(data);
  assert.equal(normalize(schema,data),undefined);
 }
 const duplicates=response(schema);
 duplicates.chapters.C3.heading=duplicates.chapters.C4.heading;
 assert.match(readOutlineResult(studioStep(p,[]),normalize(schema,duplicates)).issue,/重复标题/);
});

test('a chapter can use later chunks without counting them as more chapters',()=>{
 const rows=sections.slice(0,4).map((s,i)=>({...s,text:Array.from({length:100},(_,n)=>'项目'+i+'的说明'+n+'。').join('')+'本节提供完整的判断条件。'}));
 const p=plan(0,'思维导图',undefined,rows),schema=compile(p);
 assert.ok(p.sources.length>4);
 const {chapters}=JSON.parse(schema.input);
 assert.equal(chapters.length,4);
 const data=response(schema),next=p.sources[1];
 assert.equal(next.section,p.sources[0].section);
 const [ref,quote]=Object.entries(chapters[0].excerpts).find(([,text])=>next.text.includes(text));
 data.chapters.C1.ref=ref;
 const output=documentOutput(p,normalize(schema,data));
 const first=output.outline.find(item=>item.heading===data.chapters.C1.heading);
 assert.equal(first.source,next.id);
 assert.equal(first.evidence,quote);
 assert.equal(output.outline.length,7);
 assert.equal(output.outline.filter(t=>t.parent==='K1').length,2);
});

test('a figure illustrating a wrong prediction and a recap of an earlier lesson cannot displace core material',()=>{
 const facts=[
  '图 4.1.1 展示反例。该评分反而把极端输入判作最安全。\n多层感知机在隐藏层使用非线性激活函数。',
  '在 4.1 节 中，我们已经手工完成过分类。小批量训练从图像学习特征。',
  '然后，不同的应用就可各用一个环境。两个应用需要同一软件包的不兼容版本时会产生冲突。',
  '将可迭代对象中的项目追加到列表末尾。类似于 a[len(a):] = iterable。'
 ];
 const p=plan(0,'思维导图',undefined,sections.slice(0,4).map((s,i)=>({...s,text:facts[i]})));
 const format=compile(p),data=response(format);
 assert.doesNotMatch(format.input,/最安全|已经手工|然后，/);
 assert.match(format.input,/可迭代对象中的项目追加到列表末尾。类似于 a\[len/);
 assert.match(compile(plan(0,'课件PPT')).system,/逐字复制/);
 const output=documentOutput(p,normalize(format,data));
 assert.ok(output.outline[0].text.includes(data.chapters.C1.heading));
 assert.equal(output.outline.some(t=>t.text.includes('比较建模与评估')),false);
 data.themes.B.text='讨论训练和未提供的章节。';
 assert.equal(normalize(format,data),undefined);
});

test('long claims and formulas remain available even beside short captions, with no unanswerable review constraint',()=>{
 const rows=sections.slice(0,4).map((s,i)=>({...s,text:'图 1 为训练流程。\n项目'+i+'将多个特征组合成向量，'+'包含非线性映射的隐藏层学习新的表示，'.repeat(4)+'最后给出预测结果。'}));
 const p=plan(0,'课件PPT',undefined,rows),format=compile(p),data=response(format);
 assert.doesNotMatch(format.input,/训练流程/);
 const output=documentOutput(p,normalize(format,data));
 assert.equal(output.slides.at(-1).bullets.length,2);
 assert.equal(output.slides.filter(t=>t.type==='practice').length,0);
 assert.ok(output.outline.every(t=>t.evidence.length>72));
 const reuse=plan(0,'课件PPT',output.outline,rows),pinned=compile(reuse);
 assert.deepEqual(documentOutput(reuse,normalize(pinned,response(pinned))).outline,output.outline);
 data.chapters.C2.point='分类器正确率超过一半且可逆。';
 assert.equal(normalize(format,data),undefined);
});

test('the model cannot change a comparison, move a condition to a different subject, or invent a check',()=>{
 const facts=[
  '各类别正确率均超过一半是混淆矩阵可逆的充分条件。',
  '解释器和脚本相比支持更多数据结构，和编译器相比可做更多检查。',
  '实现网络后，在训练前检查网络初始状态，训练后比较运行时间。',
  '泛化机制仍是开放问题。'
 ];
 const rows=sections.slice(0,4).map((s,i)=>({...s,text:facts[i]}));
 const p=plan(0,'课件PPT',undefined,rows),fmt=compile(p),data=response(fmt);
 data.chapters.C1.focus='分类器可逆';
 data.chapters.C2.focus='比脚本检查更多';
 data.chapters.C3.focus='实现前';
 data.chapters.C4.focus='为何';
 const out=documentOutput(p,normalize(fmt,data));
 for(const fact of facts)assert.ok(out.slides.some(s=>s.bullets.includes(fact)));
 assert.equal(out.slides.some(s=>s.type==='practice'),false);
 data.chapters.C1.point='分类器正确率超过一半且可逆。';
 assert.equal(normalize(fmt,data),undefined);
});

test('public-course dispatches distinguish interrupted usage from priced rejections and accepted receipts',()=>{
 const unknown=[];
 for(const run of recording.runs)for(const row of run.cases){
  const saved=row.state==='completed';
  assert.equal(row.confirmed,Number(saved));
  if(!row.usage){
   unknown.push(run.id+'/'+row.id);
   assert.equal(row.estimatedUSD,null);
   assert.equal(row.units,0);
   continue;
  }
  const {input,output,estimatedNanoUSD}=estimateFromUsage({model:recording.model,usage:row.usage,service_tier:'default'});
  assert.equal(row.nanoUSD,estimatedNanoUSD);
  assert.equal(row.estimatedUSD,(estimatedNanoUSD/1e9).toFixed(9));
  assert.equal(row.units,saved?courseUsageUnits({inputRate:'0.1',outputRate:'0.2'},input,output):0);
 }
 assert.deepEqual(unknown,['baseline/learning-map','part1/python-map']);
});

test('the recorded flat baseline missed five Python chapters, ordered volumes teach every section exactly once',()=>{
 const runs=new Map(recording.runs.map(r=>[r.id,r.cases]));
 const old=runs.get('baseline').find(c=>c.id==='python-deck');
 assert.equal(old.selected.length,11);
 assert.equal(old.stats.rootChildren,13);
 assert.deepEqual(old.stats.grouped,[]);
 for(const [key,book] of Object.entries(recording.materials))for(const kind of ['map','deck']){
  const covered=[];
  for(const part of [1,2]){
   const current=recording.runs.filter(r=>r.part===part).flatMap(r=>r.cases).filter(c=>c.response);
   const row=current.find(c=>c.id===key+'-'+kind);
   assert.equal(row.state,'completed');
   assert.equal(row.reused,kind==='deck');
   assert.equal(row.schema,'studio_chapter_'+kind);
   assert.ok(row.stats.rootChildren>=2&&row.stats.rootChildren<=3);
   assert.deepEqual(row.selected,row.stats.grouped);
   const map=current.find(c=>c.id===key+'-map').response;
   assert.equal(Object.keys(map.chapters).length,row.selected.length);
   assert.equal(new Set(Object.values(map.chapters).map(c=>c.theme)).size,row.stats.rootChildren);
   for(const [id,c] of Object.entries(map.chapters))assert.ok(c.ref.startsWith(id+'.'));
   if(kind==='deck')assert.equal(Object.keys(row.response.lessons).length,row.selected.length);
   covered.push(...row.stats.grouped);
  }
  assert.deepEqual(covered,book.sections.map((s,i)=>i+1));
 }
});

test('navigation can link chapters with different measurements without attributing them all to its first source',()=>{
 const hours=[64,72,48,96];
 const rows=sections.slice(0,4).map((s,i)=>({...s,text:'课程共计 '+hours[i]+' 学时。'}));
 const p=plan(0,'思维导图',undefined,rows),fmt=compile(p),data=response(fmt);
 for(const [i,c] of Object.values(data.chapters).entries())c.heading=hours[i]+'学时实训安排';
 const result=readOutlineResult(studioStep(p,[]),normalize(fmt,data));
 assert.equal(result.issue,null);
 const {outline}=result.output;
 const questions=outline.filter(t=>!t.parent||t.parent==='K1').map(t=>t.text);
 assert.equal(new Set(questions).size,3);
 assert.ok(questions.every(q=>q.endsWith('？')&&!/\d/u.test(q)));
 for(const [i,row] of rows.entries())assert.ok(outline.some(t=>t.text===row.text&&t.heading===hours[i]+'学时实训安排'));
 const deck=plan(0,'课件PPT',outline,rows),pinned=compile(deck);
 const slides=documentOutput(deck,normalize(pinned,response(pinned))).slides;
 assert.deepEqual(slides[0].bullets,questions.slice(1));
 data.chapters.C4.heading='120学时实训安排';
 assert.match(readOutlineResult(studioStep(p,[]),normalize(fmt,data)).issue,/数值或单位/);
});

test('an adjacent exception or negative branch cannot lose the action it qualifies',()=>{
 const facts=['先删除指定值的首项。 如果无此值则抛出异常。','只有在安装了组件后才能运行。否则将报错。'];
 const rows=sections.slice(0,4).map((s,i)=>({...s,text:facts[i]??s.text}));
 const p=plan(0,'思维导图',undefined,rows),fmt=compile(p);
 const {chapters}=JSON.parse(fmt.input);
 for(const [i,fact] of facts.entries())assert.deepEqual(Object.values(chapters[i].excerpts),[fact]);
 const out=documentOutput(p,normalize(fmt,response(fmt)));
 for(const fact of facts)assert.ok(out.nodes.some(n=>n.text===fact));
});

test('swapped non-numeric fill-in keys cannot survive restore with matching topic numbers',()=>{
 const rows=sections.slice(0,4).map((s,i)=>({...s,text:'项目'+(i+1)+'采用独立方案'+i+'开展数据核对。'}));
 const p=plan(0,'课件PPT',undefined,rows),fmt=compile(p);
 const text=normalize(fmt,response(fmt)),input=studioStep(p,[]);
 const data=JSON.parse(text);
 assert.equal(data.slides[0].heading,'课前填空');
 assert.equal(readOutlineResult(input,text).issue,null);
 data.slides.at(-1).bullets.reverse();
 assert.match(readOutlineResult(input,JSON.stringify(data)).issue,/填空/);
});

// Exercise real headings, groups, references and lesson keys in CI without
// copying textbooks into the repository. This checks structure only. For
// actual evidence and hashes use the full, local studio-chapter-replay.
test('the final provider choices decode against masked chapter slots with no network or keys',()=>{
 let count=0;
 for(const run of recording.runs){
  const outlines=new Map();
  for(const row of run.cases.filter(c=>c.response)){
   const [key,kind]=row.id.split('-');
   const rows=recording.materials[key].sections.map(({material,section},i)=>({
    material,section,text:Array.from({length:10},(_,j)=>'课程样本'+i+'的候选材料'+j+'。').join('')
   }));
   const p=plan(run.part,kind==='map'?'思维导图':'课件PPT',outlines.get(key),rows);
   const result=documentOutput(p,normalize(compile(p),row.response));
   assert.ok(result,row.id);
   if(kind==='map')outlines.set(key,result.outline);
   else assert.deepEqual(result.outline,outlines.get(key));
   assert.equal((result.nodes??result.slides).length,row.stats.items);
   for(const t of result.outline.filter(t=>t.parent&&t.parent!=='K1'))
    assert.equal(t.text,t.evidence);
   count++;
  }
 }
 assert.equal(count,8);
});
