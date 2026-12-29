import assert from 'node:assert/strict';
import test from 'node:test';
import {createSemanticTerms} from '../src/studio-semantic-terms.ts';

function collect(rows){
 const terms=createSemanticTerms();
 for(const [i,[section,...texts]] of rows.entries())terms.add(i+1,section,texts);
 const groups=terms.finish();
 for(const {name,aliases,mentions} of groups){
  assert.ok(name.length<=64&&aliases.every(a=>a.length<=64));
  assert.ok(mentions.length<=16&&new Set(mentions.map(m=>m.chapter)).size===mentions.length);
  for(const {chapter,term,evidence} of mentions){
   assert.ok(rows[chapter-1].some(s=>s.includes(evidence)),evidence);
   assert.ok(evidence.includes(term)&&evidence.length<=160&&!/[\ud800-\udfff]/u.test(evidence));
  }
 }
 return new Map(groups.map(g=>[g.name,g]));
}

test('Chinese synonyms, abbreviated definitions, bilingual names and quoted titles keep literal provenance',()=>{
 const groups=collect([
  ['1. 解析错误','检查提示信息。'],
  ['2. 异常','语法错误又称解析错误，是常见的问题。关键字形参也叫作命名形参。'],
  ['3. 面向对象编程（OOP）','格式化字符串字面值 （简称为 f-字符串）在字符串前加前缀。'],
  ['4. 应用','支持 OOP。'],
  ['5. 数据交换','数据交换格式 JSON (JavaScript Object Notation)。']
 ]);
 assert.deepEqual(groups.get('语法错误').aliases,['解析错误']);
 assert.deepEqual(groups.get('语法错误').mentions.map(m=>m.chapter),[1,2]);
 assert.deepEqual(groups.get('关键字形参').aliases,['命名形参']);
 assert.deepEqual(groups.get('面向对象编程').mentions.map(m=>m.term),['面向对象编程','OOP']);
 assert.deepEqual(groups.get('格式化字符串字面值').aliases,['f-字符串']);
 assert.deepEqual(groups.get('JavaScript Object Notation').aliases,['JSON']);
});

test('single chapter bilingual definitions can combine multiple explicit names',()=>{
 const groups=collect([
  ['模型评估','精确率（precision，又称查准率）与召回率（recall，又称查全率）。'],
  ['代价敏感评估','精确率（又称阳性预测值）和召回率（又称灵敏度或真正例率）。'],
  ['模型','多层感知机（Multilayer Perceptron, MLP）可以处理非线性问题。'],
  ['应用','MLP 常用于表示学习。']
 ]);
 assert.deepEqual(groups.get('精确率').aliases,['precision','查准率','阳性预测值']);
 assert.deepEqual(groups.get('召回率').aliases,['recall','查全率','灵敏度','真正例率']);
 assert.deepEqual(groups.get('多层感知机').aliases,['Multilayer Perceptron','MLP']);
 assert.equal(groups.get('多层感知机').mentions[1].term,'MLP');
});

test('a naming clause ends before the actual term and sentence-initial English preserves its spelling',()=>{
 const terms=collect([
  ['2.7 估计方法','在统计学中称为岭回归（ridge regression）或 Tikhonov 正则化（Tikhonov regularization），在深度学习中称为权重衰减（weight decay）。'],
  ['3.1 回归模型','softmax 回归（softmax regression，又称多项逻辑回归，multinomial logistic regression）。'],
  ['3.4 指标','精确率（precision，又称查准率）与召回率（recall，又称查全率）。'],
  ['1.1. Ridge regression and classification','Ridge regression uses a penalty.'],
  ['Logistic regression','Multinomial logistic regression predicts classes.'],
  ['Precision and recall','Metric definitions.']
 ]);
 assert.deepEqual(terms.get('岭回归').mentions.map(m=>m.term),['岭回归','Ridge regression']);
 assert.deepEqual(terms.get('Tikhonov 正则化').aliases,['Tikhonov regularization']);
 assert.deepEqual(terms.get('权重衰减').aliases,['weight decay']);
 assert.ok(terms.get('softmax 回归').aliases.includes('多项逻辑回归'));
 assert.equal(terms.get('softmax 回归').mentions[1].term,'Multinomial logistic regression');
 assert.equal(terms.get('精确率').mentions[1].term,'Precision');
 assert.deepEqual(terms.get('召回率').aliases,['recall','查全率']);
});

test('a short form with two incompatible expansions cannot connect their lessons',()=>{
 const groups=collect([
  ['语言学','自然语言处理（Natural Language Processing，NLP）。'],
  ['编程','神经语言程序学（Neuro Linguistic Programming，NLP）。'],
  ['练习','解释 NLP 的含义。']
 ]);
 assert.equal(groups.size,2);
 for(const entry of groups.values()){
  assert.ok(!entry.aliases.includes('NLP'));
  assert.equal(entry.mentions.length,1);
 }
});

test('examples, numbers, ordinary parentheses and negations are not aliases',()=>{
 const groups=collect([['练习',
  '字符数量（100字）。代码（例如 node）。提示（可选）。使用 f.write(string)。',
  '模型（X, Y）。数值版本（3.13）。分类器（不是神经网络）。课程（示例）。',
  '线性回归不简称 LR。聚类算法并非又称分类器。语句（参见附录）。'
 ]]);
 assert.equal(groups.size,0);
});

test('acronyms match whole identifiers and preserve exact case, with bounded snapshots',()=>{
 const index=createSemanticTerms();
 index.add(1,'1. 人工智能（AI）',[]);
 index.add(2,'2. 缩写',['TRAIN ai _AI AI1 AI_extra']);
 index.add(13,'3. 工具',['🚀'.repeat(28)+'AI 参与搜索。']);
 const initial=index.finish();
 assert.deepEqual(initial[0].mentions.map(m=>m.chapter),[1,13]);
 initial[0].mentions[0].term='篡改';
 for(let i=14;i<=70;i++)index.add(i,'使用',['AI 分析流程。']);
 const [group]=index.finish();
 assert.equal(group.mentions.length,16);
 assert.equal(group.mentions[0].term,'人工智能');
});

test('oversized text, many definitions and repeated whitespace have bounded output',()=>{
 const index=createSemanticTerms();
 index.add(1,'记号',[' '.repeat(262143)+'普通文字。']);
 for(let i=2;i<=1100;i++){
  const term='术语'+String.fromCodePoint(0x5600+i);
  index.add(i,term,[term+'又称别称'+String.fromCodePoint(0x5600+i)+'。']);
 }
 const groups=index.finish();
 assert.equal(groups.length,500);
 assert.ok(groups.every(t=>t.mentions.length===1));
});
