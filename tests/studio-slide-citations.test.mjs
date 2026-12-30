import assert from 'node:assert/strict';
import test from 'node:test';
import {studioOutputFromPublication} from '../src/learning-artifacts.ts';
import {outlineText,slideCitations,slideLessonTopics} from '../src/studio-outline.ts';
import {slideBranch} from '../src/studio-deck-data.ts';
import {publicOutlineContent} from '../shared/studio-outline.mjs';
import {chapterQuestion} from '../shared/studio-course.mjs';
import {comparisonDeck,deck,locations,publish} from './studio-citation-fixture.mjs';

test('navigation templates keep the original single, comparison and measurement-safe wording',()=>{
 const pair=[{heading:'收入'},{heading:'10元'}];
 assert.deepEqual(chapterQuestion('theme',pair.slice(0,1),'当期收入'),{text:'怎样用本节原文说明“收入”？',compares:false});
 assert.deepEqual(chapterQuestion('theme',pair,'金额为10元。'),{text:'“收入”与“10元”分别说明什么？两者有什么联系？',compares:true});
 assert.deepEqual(chapterQuestion('course',pair,'金额为10元。'),{text:'“收入”和“10元”分别属于哪个模块？',compares:true});
 assert.deepEqual(chapterQuestion('theme',pair,'金额为20元。',1),{text:'本课第二组章节围绕哪个主题展开？',compares:false});
 assert.deepEqual(chapterQuestion('course',pair,'金额为20元。'),{text:'按本课讲解顺序，开篇和收尾的章节分别属于哪个模块？',compares:false});
});

test('citations follow the bullets and deduplicate by file and location, including repeated topics',()=>{
 const output=deck();
 assert.deepEqual(slideCitations(output,0),[locations[0],locations[1],locations[2],locations[4]]);
 assert.deepEqual(slideLessonTopics(output,0),['K1','K2','K3','K4','K5']);
 assert.deepEqual(slideLessonTopics(output,6),['K5','K2']);
 assert.deepEqual(slideBranch(output,0),[]);
 assert.deepEqual(slideCitations(output,2),[locations[1]]);
 assert.deepEqual(slideCitations(output,6),[locations[4],locations[1]]);
 const pages=outlineText(output).split('\n\n');
 assert.ok(pages[0].endsWith('来源：查询讲义.pdf · 连接；查询讲义.pdf · 排序；统计讲义.pdf · 统计；事务讲义.pdf · 回滚'));
 assert.ok(pages.at(-1).endsWith('来源：事务讲义.pdf · 回滚；查询讲义.pdf · 排序'));
 assert.doesNotMatch(outlineText(output,true),/来源：/);
});

test('chapter questions cite both named lessons, preserve direct edges and never rewrite the receipt',()=>{
 const output=comparisonDeck(),before=structuredClone(output);
 const citation=i=>({source:output.cards[i].source,label:output.cards[i].label});
 for(const [index,from,to] of [[1,3,13],[2,3,7],[8,9,13]]){
  assert.deepEqual(slideLessonTopics(output,index),['K'+from,'K'+to]);
  assert.deepEqual(slideCitations(output,index),[citation(from),citation(to)]);
 }
 assert.deepEqual(slideLessonTopics(output,3),['K3']);
 for(const [index,labels] of [
  [0,['建模与评估','回归目标与正则化','分类模型与指标']],
  [1,['建模与评估','回归目标与正则化','分类模型与指标']],
  [2,['回归目标与正则化','线性回归预测值','稀疏估计']],
  [8,['分类模型与指标','多分类概率','准确率计算']]
 ]){
  const nodes=slideBranch(output,index);
  assert.deepEqual(nodes.map(n=>n.heading),labels);
  assert.deepEqual(nodes.map(n=>n.parent),[null,0,0]);
 }
 assert.ok(outlineText(output).split('\n\n')[2].endsWith('来源：教材甲.pdf · 线性回归预测值练习；教材乙.pdf · 稀疏估计练习'));
 const raw=publish(output);
 assert.doesNotMatch(raw,/bulletTopics|evidence|"outline"|"slides"/);
 assert.equal(outlineText(studioOutputFromPublication(raw)),outlineText(output));
 assert.deepEqual(output,before);
});

test('partial names, arbitrary prose, duplicate headings and stale evidence cannot add citations',()=>{
 for(const edit of [
  o=>{o.cards[7].evidence='其他章节'},
  o=>{o.cards[7].text='已编辑'},
  o=>{o.outline[4].heading=o.outline[6].heading},
  o=>{o.outline[6].parent='K8'},
  o=>{o.cards[2].label='旧位置'},
  o=>{o.slides[2].bullets[0]='更换过的标题'},
  ...['“线性回归预测值”与“稀疏”分别说明什么？两者有什么联系？',
      '“线性回归预测值”与“准确率计算”分别说明什么？两者有什么联系？',
      '“线性回归预测值”与“稀疏估计”应结合完整语境阅读。'].map(text=>o=>{
   o.outline[1].text=o.cards[2].text=o.slides[2].bullets[0]=text;
  })
 ]){
  const output=comparisonDeck();
  edit(output);
  assert.deepEqual(slideLessonTopics(output,2),['K2']);
  assert.deepEqual(slideCitations(output,2),[{source:output.cards[2].source,label:output.cards[2].label}]);
 }
});

test('public V1 snapshots retain the locations without quoting or publishing private structure',()=>{
 const output=deck(),before=structuredClone(output);
 const raw=publish(output),view=studioOutputFromPublication(raw);
 assert.equal(publicOutlineContent(raw,output.kind),raw);
 assert.doesNotMatch(raw,/教师核对原文|K[1-5]|D[1-5]|evidence|bulletTopics|outline|slides/);
 assert.deepEqual(output,before);
 assert.equal(view.cards[1].source,locations[0].source);
 assert.equal(view.cards[1].label,locations[0].label);
 assert.equal(outlineText(view),outlineText(output));
});

test('legacy or stale projections fall back to the current location',()=>{
 const output=deck(),legacy={kind:output.kind,cards:[output.cards[0]]};
 assert.deepEqual(slideCitations(legacy,0),[locations[0]]);
 assert.deepEqual(slideCitations(legacy,8),[]);
 assert.equal(studioOutputFromPublication(publish(legacy)).cards[0].label,locations[0].label);
 for(const edit of [
  o=>{delete o.slides[0].bulletTopics},o=>{o.slides[0].bulletTopics.pop()},
  o=>{o.slides[0].bulletTopics[1]='K9'},o=>{o.cards[2].text='已修改的内容'},
  o=>{o.slides[0].bulletTopics.reverse()}
 ]){
  const changed=structuredClone(output);
  edit(changed);
  assert.deepEqual(slideCitations(changed,0),[locations[0]]);
 }
});
