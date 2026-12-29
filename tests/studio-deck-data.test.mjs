import assert from 'node:assert/strict';
import test from 'node:test';
import {readOutlineResult} from '../shared/studio-outline.mjs';
import {slideChart,slideBranch} from '../src/studio-deck-data.ts';

function deck(){
 const outline=['分组调查','数据对比','调查步骤','抽样方式','调查对象','计算占比','复核结论'].map((heading,i)=>({
  id:'K'+(i+1),heading,parent:i===0?null:i<=4?'K1':'K2',source:'D1',text:'说明'+heading+'的做法。',
  evidence:i===1?'调查结果：甲组：42%，乙组：57%。':heading+'是课堂练习的一部分。'
 }));
 const slides=outline.map(({id:topic,heading,text},i)=>({
  topic,heading,type:i===0?'objective':i===outline.length-1?'summary':'concept',
  bullets:i===1?['甲组：42%','乙组：57%']:[text]
 }));
 const sources=[{id:'D1',material:'调查讲义',section:'第一节',text:outline.map(t=>t.evidence).join('\n')}];
 const parsed=readOutlineResult({kind:'课件PPT',sources},JSON.stringify({outline,slides}));
 assert.equal(parsed.issue,null);
 return parsed.output;
}

function chart(bullets,evidence=bullets.join('；')){
 const output=deck();
 output.slides[1].bullets=bullets;
 Object.assign(output.cards[1],{text:bullets.join('\n'),evidence});
 output.outline[1].evidence=evidence;
 return slideChart(output,1);
}

test('chart uses the exact quantities and units in the current quote, in slide order',()=>{
 const output=deck(),before=structuredClone(output);
 assert.deepEqual(slideChart(output,1),{labels:['甲组','乙组'],values:[42,57],unit:'%'});
 assert.deepEqual(output,before);
 assert.deepEqual(chart(['乙组：12 人；','甲组：0人。'],'甲组为0人，乙组为12人。'),
  {labels:['乙组','甲组'],values:[12,0],unit:'人'});
 assert.deepEqual(chart(['A组: ０.５％','B组: 2.50 %'],'A组：0.5%\nB组：2.5%'),
  {labels:['A组','B组'],values:[0.5,2.5],unit:'%'});
 assert.deepEqual(chart(['甲：1元','乙：2元','丙：3元','丁：4元','戊：5元']),
  {labels:['甲','乙','丙','丁','戊'],values:[1,2,3,4,5],unit:'元'});
});

test('chart declines prose, dates, ranges, estimates, mixed units and unsuitable sizes',()=>{
 for(const bullets of [
  ['甲组：42%'],['甲组：42%','乙组：57%','两组对比'],
  ['甲组：1人','乙组：2人','丙组：3人','丁组：4人','戊组：5人','己组：6人'],
  ['甲组有12人','乙组有15人'],['甲组：12人，14人出席','乙组：15人'],
  ['甲组：2023年','乙组：2024年'],['2023年：42%','2024年：57%'],
  ['甲组：12','乙组：15'],['甲组：-3人','乙组：15人'],['甲组：1.5人','乙组：2人'],
  ['甲组：12至14人','乙组：15人'],['甲组：12人以上','乙组：15人'],
  ['甲组：约12人','乙组：15人'],['甲组上限：12人','乙组：15人'],
  ['甲组：12%','乙组：15‰'],['甲组：12人','乙组：15名'],
  ['甲组：12人','甲组：15人'],['标签'.repeat(8)+'：12人','乙组：15人'],
  ['甲组：123456789人','乙组：15人'],['甲组：1e5人','乙组：15人'],['甲组：1²人','乙组：15人']
 ])assert.equal(chart(bullets),undefined,bullets.join('，'));
});

test('chart rejects partial matches, swapped labels, duplicate facts and unsupported comparisons',()=>{
 const bullets=['甲组：12人','乙组：15人'];
 for(const quote of [
  '', '人数共计27人。','甲组：12人','甲组：15人；乙组：12人','甲组：112人；乙组：15人',
  '甲组：12人次，乙组：15人','非甲组：12人，乙组：15人','甲组：12人，乙组：15名',
  '甲组：12人，乙组：15人，甲组：13人。','预计人数：甲组：12人；乙组：15人。',
  '甲组：至少12人，乙组：15人','甲组：12人，乙组：15人左右'
 ])assert.equal(chart(bullets,quote),undefined,quote);
 const output=deck();
 const stale=structuredClone(output);
 stale.outline[1].evidence='这一页原先所用的数据已经失效。';
 assert.equal(slideChart(stale,1),undefined);
 output.cards[0].evidence=output.cards[1].evidence;
 output.cards[1].evidence='其他页面没有可核对的数据。';
 assert.equal(slideChart(output,1),undefined);
});

test('branch preserves real direct links, limits siblings and keeps later active leaves in view',()=>{
 const output=deck(),before=structuredClone(output);
 const root=(heading,active)=>({heading,parent:null,active});
 const child=(heading,active=false)=>({heading,parent:0,active});
 assert.deepEqual(slideBranch(output,0),[root('分组调查',true),child('数据对比'),child('调查步骤'),child('抽样方式')]);
 assert.deepEqual(slideBranch(output,1),[root('数据对比',true),child('计算占比'),child('复核结论')]);
 assert.deepEqual(slideBranch(output,4),[root('分组调查',false),child('调查步骤'),child('抽样方式'),child('调查对象',true)]);
 assert.deepEqual(slideBranch(output,6),[root('数据对比',false),child('计算占比'),child('复核结论',true)]);
 assert.deepEqual(output,before);
});

test('branch omits overlong labels without truncating, reparenting or inventing a root',()=>{
 const output=deck();
 output.outline[1].heading='长'.repeat(17);
 assert.deepEqual(slideBranch(output,1),[]);
 assert.deepEqual(slideBranch(output,5),[]);
 assert.deepEqual(slideBranch(output,0).map(t=>t.heading),['分组调查','调查步骤','抽样方式','调查对象']);
 output.outline[1].heading='a'.repeat(32);
 assert.equal(slideBranch(output,1)[0].heading,'a'.repeat(32));
});

test('a branch requires a complete, grounded slide-to-outline mapping and a single ordered tree',()=>{
 for(const change of [
  d=>{delete d.outline},d=>{d.outline[1].parent='K5'},d=>{d.outline[1].parent=null},
  d=>{d.outline[0].parent='K1'},d=>{d.outline[1].id='K3'},
  d=>{d.outline[2].heading=d.outline[1].heading},d=>{d.cards[1].evidence='不匹配的引文'},
  d=>{d.slides[1].topic='K9'},d=>{d.slides.pop();d.cards.pop()}
 ]){
  const output=deck();
  change(output);
  assert.deepEqual(slideBranch(output,1),[],String(change));
 }
});

test('legacy decks, foreign kinds, missing pages and stale card projections use the text fallback',()=>{
 for(const change of [
  d=>{delete d.slides},d=>{d.kind='思维导图'},d=>{d.cards.pop()},
  d=>{d.cards[1].heading='其他页面'},d=>{d.cards[1].text='过时的文本'}
 ]){
  const output=deck();
  change(output);
  assert.equal(slideChart(output,1),undefined);
  assert.deepEqual(slideBranch(output,1),[]);
 }
 for(const index of [-1,0.5,99]){
  assert.equal(slideChart(deck(),index),undefined);
  assert.deepEqual(slideBranch(deck(),index),[]);
 }
});
