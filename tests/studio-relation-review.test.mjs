import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewCoursePair} from '../src/studio-relation-review.ts';
import {createSemanticTerms} from '../src/studio-semantic-terms.ts';
import recording from './fixtures/studio-semantic.json' with {type:'json'};

function sample(rows){
 const glossary=createSemanticTerms();
 const chapters=rows.map(([section,focus],i)=>{
  glossary.add(i+1,section,[focus]);
  return {id:i+1,part:1,material:'课本'+i,section,focus};
 });
 return {chapters,links:[],repeats:[],terms:glossary.finish()};
}
function pair(index,from=1,to=2,kind='same',uses){
 const a=index.chapters[from-1],b=index.chapters[to-1];
 return {from,to,kind,term:a.section,other:b.section,left:a.focus,right:b.focus,uses,reason:'模型认定二者完全相同'};
}
const status=(index,p)=>reviewCoursePair(index,p).status;

test('review relies on retained quotations, ignores scores and reasons, and does not mutate evidence',()=>{
 const index=sample([['精确率','精确率用于衡量正类预测的可靠程度。'],['准确率','准确率反映全部样本的预测结果。']]);
 const row=pair(index,1,2,'related'),before=structuredClone({index,row});
 assert.equal(status(index,row),'uncertain');
 assert.deepEqual(reviewCoursePair(index,row),reviewCoursePair(index,{...row,reason:'本机向量余弦相似度 1.000'}));
 assert.equal(status(index,{...row,kind:'same'}),'uncertain');
 assert.equal(status(index,{...row,to:1}),'conflict');
 assert.equal(status(index,{...row,to:9}),'conflict');
 assert.equal(status(index,{...row,left:row.right,right:row.left}),'conflict');
 assert.equal(status(index,{...row,left:'未保留的教材原文'}),'uncertain');
 assert.equal(status(index,{...row,left:row.term,right:row.other}),'uncertain');
 assert.deepEqual({index,row},before);
});

test('real C4/C9 suggestion cannot equate a specific variant with the whole family or its implementation',()=>{
 const row=recording.runs.find(r=>r.name==='integrated').cases[0];
 assert.ok(row.accepted.some(([a,b,k])=>a===4&&b===9&&k==='same'));
 const index=sample(recording.sections.map(({section})=>[section,'本章内容。']));
 const source='softmax 回归（softmax regression，又称多项逻辑回归，multinomial logistic regression）给出多类概率。';
 const implementation='The logistic regression is implemented in LogisticRegression.';
 index.chapters[3].focus=source;
 index.chapters[8].focus=implementation;
 const mentions='The implementation also supports multinomial logistic regression.';
 const terms=createSemanticTerms();
 terms.add(4,index.chapters[3].section,[source]);
 terms.add(9,index.chapters[8].section,[implementation,mentions]);
 index.terms=terms.finish();
 assert.ok(index.terms.some(t=>t.mentions.some(m=>m.chapter===9)));
 assert.equal(status(index,pair(index,4,9)),'conflict');
 assert.equal(status(index,pair(index,9,4)),'conflict');
 assert.equal(status(index,pair(index,4,9,'related')),'uncertain');
 const alias={...pair(index,4,9),right:mentions};
 assert.equal(status(index,alias),'uncertain');
});

test('shared aliases need a matching assertion, and a norm or a penalty alone is insufficient',()=>{
 const index=sample([
  ['权重衰减','岭回归（ridge regression）在模型中加入关于欧氏范数平方的惩罚项。'],
  ['Ridge regression','Ridge regression imposes a penalty using the \\(\\ell_2\\)-norm.']
 ]);
 const check=()=>status(index,pair(index));
 assert.equal(check(),'supported');
 index.chapters[1].focus='Ridge regression imposes an L1 penalty.';
 assert.equal(check(),'conflict');
 index.chapters[1].focus='We now describe ridge regression.';
 assert.equal(check(),'uncertain');
 assert.equal(status(index,pair(index,1,2,'related')),'supported');
 const clear=sample([['概念甲','偏差是观测量与基准量之差。'],['概念乙','偏差是观测量与基准量之差。']]);
 assert.equal(status(clear,pair(clear)),'supported');
});

test('quantities, negation and conditions cannot be erased by a same-fact suggestion',()=>{
 for(const [a,b] of [
  ['每学期需要学习 64 学时。','每学期需要学习 640 学时。'],
  ['训练时间为 15 分钟。','训练时间为 15 秒。'],
  ['准确率为 62%。','准确率为 82%。'],
  ['方法采用 5 折交叉验证。','方法采用 10 折交叉验证。'],
  ['该方法可用于分类。','该方法不可用于分类。'],
  ['需要至少 10 人。','需要至多 10 人。']
 ]){
  const index=sample([['前者',a],['后者',b]]);
  assert.equal(status(index,pair(index)),'conflict',a);
 }
 const index=sample([['前者','不允许使用抽样估计。'],['后者','允许使用抽样估计。']]);
 const claim=pair(index);
 assert.equal(status(index,{...claim,left:claim.right}),'uncertain');
});

test('the method is defined on one side, used on the other, and co-mention never supplies the reverse edge',()=>{
 const index=sample([['1.1. Ordinary Least Squares','The fit minimizes the residual sum of squares.'],
  ['1.2. Ridge regression','Ridge addresses some of the problems of Ordinary Least Squares by adding a penalty.']]);
 const uses='Ordinary Least Squares';
 assert.equal(status(index,pair(index,1,2,'infer',uses)),'supported');
 assert.equal(status(index,pair(index,2,1,'infer',uses)),'conflict');
 assert.equal(status(index,pair(index,1,2,'infer','misleading operand')),'uncertain');
 index.chapters[1].focus='This chapter lists Ordinary Least Squares and Ridge.';
 assert.equal(status(index,pair(index,1,2,'infer',uses)),'uncertain');
 index.chapters[1].focus='This process does not require Ordinary Least Squares.';
 assert.equal(status(index,pair(index,1,2,'infer',uses)),'conflict');
});

test('real C11→C5 error is reversed by an arithmetic use, not by chapter order or recorded decisions',()=>{
 assert.ok(recording.runs.find(r=>r.name==='paired').cases[0].accepted.some(([a,b,k])=>a===11&&b===5&&k==='infer'));
 const index=sample(recording.sections.map(({section},i)=>[section,i===4?
  '精确率（precision，又称查准率）和召回率（recall，又称查全率）是两个分类指标。':'其他内容。']));
 const right='The F-measure can be interpreted as a weighted harmonic mean of the precision and recall.';
 const row={...pair(index,5,11,'infer','precision'),right};
 index.inferred=[row];
 assert.equal(status(index,row),'supported');
 const backwards={...pair(index,11,5,'infer','precision'),left:right};
 assert.equal(status(index,backwards),'conflict');
 index.inferred=[backwards];
 assert.equal(status(index,backwards),'conflict');
 index.inferred=[];
 assert.equal(status(index,row),'uncertain');
});

test('a transitive prerequisite path protects against cycles, ordinary references do not',()=>{
 const index=sample([['数据估计','贝叶斯估计基于先验分布更新参数。'],['模型选择','比较不同模型。'],
  ['先验分布','先验分布描述已有的参数知识。']]);
 const p=pair(index,3,1,'infer','先验分布');
 index.links=[{from:1,to:2,kind:'requires',evidence:'使用数据估计。'},
  {from:2,to:3,kind:'reference',evidence:'参见模型选择。'}];
 assert.equal(status(index,p),'supported');
 index.links[1].kind='requires';
 assert.equal(status(index,p),'conflict');
});

test('chapter numbers are not measurements, and negated or hypothetical use cannot prove a prerequisite',()=>{
 const titles=sample([['第 1 章 测量','测量方法。'],['第 2 章 测量','测量方法。']]);
 const claim=pair(titles);
 assert.equal(status(titles,{...claim,left:claim.term,right:claim.other}),'uncertain');
 const index=sample([['抽样估计','抽样估计是用样本估计总体的方法。'],['参数估计','参数估计不基于抽样估计。']]);
 assert.equal(status(index,pair(index,1,2,'infer','抽样估计')),'conflict');
 index.chapters[1].focus='本章讨论是否使用抽样估计。';
 assert.equal(status(index,pair(index,1,2,'infer','抽样估计')),'uncertain');
});
