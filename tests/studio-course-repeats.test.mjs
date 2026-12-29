import test from 'node:test';
import assert from 'node:assert/strict';
import {createCourseRepeats} from '../src/studio-course-repeats.ts';
import {coursePartSize} from '../shared/studio-course.mjs';

const statement='随机抽样可以用于估计总体均值，抽取时需要保留样本记录。';

test('global chapter order includes different materials, skips same-part matches and remembers the earliest lesson',()=>{
 const index=createCourseRepeats();
 const files=[
  {material:'讲义.docx',chapters:[{id:1,text:statement},{id:coursePartSize,text:statement}]},
  {material:'实验手册.pdf',chapters:[
   {id:coursePartSize+1,text:'实验采用分组对照法验证结果。'+statement+statement},
   {id:coursePartSize*2+1,text:statement}
  ]}
 ];
 for(const file of files)for(const {id,text} of file.chapters)index.add(id,[text]);
 assert.equal(index.owner(1,statement),undefined);
 assert.equal(index.owner(12,statement),undefined);
 assert.equal(index.owner(13,statement),1);
 assert.equal(index.owner(14,statement),undefined,'chapter 14 did not contain that sentence');
 assert.equal(index.owner(25,statement),1);
 assert.deepEqual(index.finish(),[{from:1,to:13},{from:1,to:25}]);
 assert.equal(index.owner(25,'实验采用分组对照法验证结果。'),undefined);
});

test('matches full-width punctuation, layout spaces and very close verified paraphrases',()=>{
 const index=createCourseRepeats();
 const before='将样本分为Ａ组和Ｂ组，训练数据占８０％，其余用于验证。';
 const after='将 样 本 分为 A 组和 B 组, 训练数据占 80%, 其余用于验证.';
 const close=statement.replace('可以用于','可用于');
 const alternate='换言之，'+statement;
 index.add(11,[before,statement]);
 index.add(13,[after+'\n'+close,alternate]);
 assert.deepEqual(index.finish(),[{from:11,to:13}]);
 for(const s of [before,after,close,alternate])assert.equal(index.owner(13,s),11,s);
 assert.equal(index.owner(13,'训练数据占８０％，其余用于验证。'),undefined);
});

test('a single changed number, condition, code token or direction defeats even near-perfect lexical overlap',()=>{
 const index=createCourseRepeats();
 const base='仅当程序处于调试模式时，Python 的 read_file 函数必须逐行读取 12 个样本，不允许省略空值，空文件除外。';
 const original=[base,'负载增长时可以采用逐步增加工作线程数量的方法。','该模型以外的样本均不参加训练。',
  '字符串的精确比较必须保留参数 "x  y" 内的所有空格。','增长量与基准值 x² 成正比，必须先计算平方。'];
 const changes=[['12','13'],['12','-12'],['12','1.2'],['不允许','允许'],['必须','可以'],['仅当','除非'],['调试模式','生产模式'],
  ['空文件除外','空文件在内'],['read_file','readFile'],['read_file','READ_FILE'],['read_file','read file'],['Python','Java']];
 const changed=[...changes.map(([a,b])=>base.replace(a,b)),original[1].replace('增加','减少'),
  original[2].replace('不参加','参加'),original[3].replace('x  y','x y'),original[4].replace('x²','x2')];
 index.add(2,original);
 index.add(17,changed);
 for(const line of changed)assert.equal(index.owner(17,line),undefined,line);
 assert.deepEqual(index.finish(),[]);
});

test('titles, fragments, exercises, URLs and references to missing context cannot be lessons',()=>{
 const index=createCourseRepeats();
 const invalid=['机器学习在自然语言处理领域的应用','本章介绍如何通过抽样计算均值，',
  '抽取训练样本时需要特别注意哪些内容？','前者可以用于估计总体均值，抽取时需要保留记录。',
  'https://example.test/materials.html.','抽样与训练。','训练数据必须使用...'];
 index.add(1,invalid);
 index.add(13,invalid);
 assert.deepEqual(index.finish(),[]);
});

test('each summary has at most three distinct origins but exact queries retain other verified matches',()=>{
 const index=createCourseRepeats();
 const rows=Array.from({length:5},(_,i)=>'实验各组分别需要收集 '+(10+i)+' 份完整有效的样本。');
 rows.forEach((row,i)=>index.add(i+1,[row]));
 index.add(13,[rows[0],...rows]);
 const summary=index.finish();
 assert.deepEqual(summary,[{from:1,to:13},{from:2,to:13},{from:3,to:13}]);
 assert.equal(index.owner(13,rows[4]),5);
 summary.pop();
 assert.equal(index.finish().length,3);
});

test('chapter and sentence bounds never turn a cropped tail into a quotation',()=>{
 const index=createCourseRepeats();
 assert.throws(()=>index.add(0,[]),RangeError);
 index.add(1,['值'.repeat(32768)+statement]);
 assert.throws(()=>index.add(1,[statement]),RangeError);
 index.add(13,[statement]);
 assert.equal(index.owner(13,statement),undefined);
 assert.throws(()=>index.add(20001,[statement]),RangeError);
});

// Set STUDIO_REPEAT_STRESS=1 with node --expose-gc for a ~100 MB streamed
// corpus and a retained-heap measurement in this isolated test process.
test('a 20k-chapter scan keeps last-part matches and bounds the number of summary edges',t=>{
 const stress=process.env.STUDIO_REPEAT_STRESS==='1';
 global.gc?.();
 const heap=process.memoryUsage().heapUsed,start=performance.now();
 const index=createCourseRepeats();
 let bytes=0;
 for(let id=1;id<=20_000;id++){
  const text=statement+(stress?Array.from({length:45},(_,i)=>
   '教材第'+id+'章中的第'+i+'个独立教学案例以不同的数值和条件说明数据处理的具体步骤。').join(''):
   '教材的第 '+id+' 章附有这一节的独立操作实例。');
  bytes+=Buffer.byteLength(text);
  index.add(id,[text]);
 }
 const pairs=index.finish();
 assert.equal(pairs.length,20_000-coursePartSize);
 assert.deepEqual(pairs.at(-1),{from:1,to:20_000});
 if(stress){
  global.gc?.();
  const delta=process.memoryUsage().heapUsed-heap;
  t.diagnostic(JSON.stringify({bytes,ms:Math.round(performance.now()-start),heapIncrease:delta}));
  assert.ok(bytes>=100_000_000);
  if(global.gc)assert.ok(delta<100_000_000);
 }
 assert.equal(index.owner(20_000,statement),1);
});
