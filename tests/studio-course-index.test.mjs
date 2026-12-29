import assert from 'node:assert/strict';
import test from 'node:test';
import {createCourseIndex} from '../src/studio-course-index.ts';

function course(rows){
 const index=createCourseIndex();
 for(const [section,text='示例。',material='教材'] of rows)
  index.add({material,section,texts:Array.isArray(text)?text:[text]});
 const out=index.finish();
 for(const link of out.links){
  assert.notEqual(link.from,link.to);
  assert.ok(link.evidence.length<=160&&!/[\ud800-\udfff]/u.test(link.evidence));
  const source=rows[link.to-1][1];
  assert.ok([source].flat().some(text=>text.includes(link.evidence)));
 }
 return out;
}
const edges=({links})=>links.map(l=>[l.from,l.to,l.kind]);

test('chapter positions and volume boundaries follow non-empty inputs, not numbers or blanks',()=>{
 const index=createCourseIndex();
 index.add({material:'扫描件',section:'第 1 页',texts:[' \n','']});
 const rows=Array.from({length:25},(_,i)=>({material:'上册',section:'第'+(i+3)+'章',texts:['','各章原文'+i]}));
 rows.forEach(index.add);
 rows[0].texts[1]='改写';
 const first=index.finish();
 assert.deepEqual(first.chapters.map(c=>[c.id,c.part]),rows.map((_,i)=>[i+1,1+Math.floor(i/12)]));
 assert.deepEqual(first.chapters[0],{id:1,part:1,material:'上册',section:'第3章'});
 assert.deepEqual(first.links,[]);
 assert.doesNotMatch(JSON.stringify(first),/各章原文|改写/);
 first.chapters.length=0;
 assert.equal(index.finish().chapters.length,25);
});

test('an explicit use of a numbered result is a dependency, a forward pointer is not',()=>{
 const out=course([
  ['2.1 线性回归','后续会在 2.6 节 中讨论过拟合。','回归'],
  ['2.2 合成数据','训练资料。','回归'],
  ['2.3 从零实现','掌握了线性回归的理论（2.1 节），又有了真实值参数已知的合成数据集（2.2 节），现在我们把这两部分落到代码上。','回归'],
  ['2.6 泛化','划分验证集。','回归'],
  ['3.1 分类','沿用 2.1 节 的最大似然思路，导出交叉熵损失。2.6 节 针对回归介绍了验证集划分。','分类'],
  ['3.6 分布偏移',['', '由 3.1.2.2 节 可知，交叉熵的梯度就是残差。'],'分类']
 ]);
 assert.deepEqual(edges(out),[[4,1,'reference'],[1,3,'requires'],[2,3,'requires'],[1,5,'requires'],[4,5,'reference'],[5,6,'requires']]);
});

test('Python title references survive forward links, while generic unmarked nouns do not create links',()=>{
 const out=course([
  ['2. 使用 Python 的解释器','请参阅附录 交互式编辑和编辑历史 了解相关功能键的介绍。'],
  ['4. 更多控制流工具','在 数据结构 一章中，我们将讨论 list() 的更多细节。'],
  ['5. 数据结构','提供模块支持。'],
  ['6. 模块','本节需要先掌握《数据结构》的基础知识。'],
  ['10. 标准库概览','许多对于数据结构的需求可以通过内置列表类型来满足。'],
  ['14. 交互式编辑和编辑历史','关于解释器的启动方法，详见第二章。']
 ]);
 assert.deepEqual(edges(out),[[6,1,'reference'],[3,2,'reference'],[3,4,'requires'],[1,6,'reference']]);
});

test('Chinese ordinals, explicit English chapters, nested citations and page ranges resolve by label',()=>{
 const out=course([
  ['第十二章 变量 · 第 1–12 页'],
  ['Chapter 13: Loops','本节以第 12 章的定义为基础。'],
  ['第十四章 数据处理','先修知识：Chapter 13。参见《变量》。'],
  ['2.6 泛化','本章依赖第十四章。'],
  ['实例','本例使用第 2 章第 6 节中的方法。']
 ]);
 assert.deepEqual(edges(out),[[1,2,'requires'],[2,3,'requires'],[1,3,'reference'],[3,4,'requires'],[4,5,'requires']]);
});

test('duplicate names never pick an arbitrary chapter; a same-material number takes precedence',()=>{
 const out=course([
  ['第一章 基础','原理。','甲'],
  ['第二章 基础','其他定义。','甲'],
  ['第三章 练习','本章基于《基础》。参阅第一章。','甲'],
  ['第一章 基础','内容不同。','乙'],
  ['练习','详见第一章。本节沿用《基础》。','丙'],
  ['拓展','前置知识：《基础》。','丙'],
  ['拓展（2）','另一节。','丙'],
  ['应用','本章依赖《拓展》。','丙'],
  ['补充','本章依赖《基础》。','乙']
 ]);
 assert.deepEqual(edges(out),[[1,3,'reference']]);
});

test('no dependency follows from a negation, a preview, an unrelated number or a self reference',()=>{
 const out=course([
  ['1. 起点','后续将在第2章中使用新的算法。'],
  ['2. 示例','无需先掌握第1章。请参阅第2章。'],
  ['2.6 指标','图 2.6 展示模型。'],
  ['3. 实验','版本为 2.6，系数 2.6，详见图 2.6。2.6 节点仍然在线。共有 2 节课。'],
  ['4. 结论','如 2.6 节所示，模型可以推广。']
 ]);
 assert.deepEqual(edges(out),[[2,1,'reference'],[1,2,'reference'],[3,5,'reference']]);
});

test('qualified dependencies respect negations, lists and quoted chapter references',()=>{
 const out=course([
  ['1. 数据结构'],['2. 图模型'],
  ['3. 构建索引','先修知识：第一章、第二章。'],
  ['4. 检索','本章不能依赖第2章定义的工具。需要先掌握《第一章》。'],
  ['5. 附录','分析基于数据结构。作为术语的“图模型”在这里没有章节含义。']
 ]);
 assert.deepEqual(edges(out),[[1,3,'requires'],[2,3,'requires'],[1,4,'requires'],[2,4,'reference']]);
});

test('a stronger later use supersedes earlier mentions and ordinary references yield the three slots',()=>{
 const out=course([
  ['第一章 A'],['第二章 B'],['第三章 C'],['第四章 D'],['第五章 E'],
  ['第六章 实践',['参见第1章。详见第2章。参阅第3章。','本章依赖第4章。复用第5章中定义的指标。使用第1章的公式。']]
 ]);
 assert.deepEqual(edges(out),[[4,6,'requires'],[1,6,'requires'],[5,6,'requires']]);
 assert.equal(out.links[1].evidence,'使用第1章的公式。');
});

test('explicit reverse prerequisites are allowed across files, circular claims cannot impose a circular order',()=>{
 const out=course([
  ['综合实验','先修课程：《基础数学》。','实验'],
  ['基础数学','课程基础。','数学'],
  ['一阶模型','本章依赖《二阶模型》。','实验'],
  ['二阶模型','本章依赖《一阶模型》。','实验']
 ]);
 assert.deepEqual(edges(out),[[2,1,'requires'],[4,3,'reference'],[3,4,'requires']]);
 const shared=course([['演示','先修课程：《图算法》。'],['几何','本章依赖《图算法》。'],['图算法','本章依赖《几何》。']]);
 assert.deepEqual(edges(shared),[[3,1,'requires'],[3,2,'reference'],[2,3,'requires']]);
});

test('late evidence remains a short exact Unicode-safe excerpt of a very long document',()=>{
 const out=course([
  ['第 1 章 规范'],
  ['第 2 章 应用','无关正文'.repeat(150000)+'🚀'.repeat(63)+'本节沿用第 1 章规定的操作符'+'🚀'.repeat(101)]
 ]);
 assert.deepEqual(edges(out),[[1,2,'requires']]);
 assert.match(out.links[0].evidence,/沿用第 1 章/u);
 assert.ok(JSON.stringify(out).length<600);
});

test('long indentation neither stalls ordinary prose nor consumes the title citation budget',()=>{
 const spaces=' '.repeat(262143);
 const out=course([
  ['1. 数据结构'],
  ['2. 概述',spaces+'普通文字。'],
  ['3. 示例',spaces+'数据结构 一章中讨论过列表。']
 ]);
 assert.deepEqual(edges(out),[[1,3,'reference']]);
 assert.equal(out.links[0].evidence,'数据结构 一章中讨论过列表。');
});

test('20,000 chapters with a deep dependency chain and one back edge remain bounded without recursive graph traversal',()=>{
 const index=createCourseIndex();
 for(let i=1;i<=20000;i++)index.add({material:'连续教材',section:'第'+i+'章',texts:[
  i===1?'本章依赖第20000章。':'本章先掌握第'+(i-1)+'章的原理。'
 ]});
 const {chapters,links}=index.finish();
 assert.equal(chapters.length,20000);
 assert.equal(chapters.at(-1).part,1667);
 assert.equal(links.length,20000);
 assert.equal(links[0].kind,'reference');
 assert.ok(links.slice(1).every(l=>l.kind==='requires'&&l.from===l.to-1));
 assert.deepEqual(links[12],{from:12,to:13,kind:'requires',evidence:'本章先掌握第12章的原理。'});
});
