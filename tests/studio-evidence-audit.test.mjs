import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {lessonLines} from '../shared/studio-lesson.mjs';
import {auditPublication} from '../src/studio-evidence-audit.ts';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';

function classroom(files,part=0){
 const graph={courseId:1,canEdit:true,questions:[],materials:files.map(f=>f.material),
  model:{revision:1,entities:[],relations:[]}};
 const {data}=prepareCatalogue(graph,files);
 return publishedSample({...graph,canEdit:false,studio:data},part);
}
const file=(material,text)=>({material,sections:[{label:'基础',text}]});
function lesson(evidence,{text=evidence,heading='基本概念',passage=evidence}={}){
 const sample=classroom([file('教材.docx',passage)]);
 const leaf={id:'K2',parent:'K1',source:'D1',heading,text,evidence};
 const output={kind:'思维导图',cards:[],coverage:sample.coverage,
  outline:[{...leaf,id:'K1',parent:null,heading:'课程'},leaf],nodes:[{topic:leaf.id,heading,text}]};
 return {sample,output,row:()=>auditPublication(sample,output)[0]};
}

test('a correct but incomplete explanation surfaces the missing bound or combined metric for review',()=>{
 for(const [source,brief,extended,warning] of [
  ['The penalty strength \\(\\alpha \\geq 0\\) controls shrinkage.','α越大系数收缩越明显。','α≥0，α越大系数收缩越明显。',/惩罚强度/],
  ['The F-measure is a weighted harmonic mean of precision and recall.','精确率关注误报，召回率关注漏检。','F值用加权调和平均综合精确率和召回率。',/F 度量/]
 ]){
  const {output,row}=lesson(source,{text:brief});
  output.teaching={lessons:[{topic:'K2',explain:brief,application:'核对实际预测的样本。'}],comparisons:[]};
  assert.match(row().flags.join(''),warning);
  output.teaching.lessons[0].explain=extended;
  assert.doesNotMatch(row().flags.join(''),warning);
 }
});

test('published passages must be unique contiguous spans of the exact book, chapter and version',()=>{
 const first='操作期间请关闭电源。',second='操作期间请保持供电。';
 const sample=classroom([file('甲.docx',first),file('乙.docx',second)]);
 const {output}=lesson(second);
 output.coverage=sample.coverage;
 const read=()=>auditPublication(sample,output)[0];
 assert.equal(read().matched,false);
 assert.match(read().flags[0],/连续/u);
 assert.equal(read().material,'甲.docx');
 assert.deepEqual(read().support,[]);
 output.outline[1].source='D2';
 assert.equal(read().matched,true);
 assert.equal(read().chapter,2);
 output.coverage=structuredClone(sample.coverage);
 output.coverage.course.digest='e'.repeat(64);
 assert.equal(read().chapter,0);
 assert.equal(read().material,'');
 output.coverage=sample.coverage;
 sample.sources.reverse();
 assert.equal(read().matched,false);
 sample.sources.reverse();
 sample.sources.push({...sample.sources[1]});
 assert.equal(read().matched,false);
 const spliced=lesson('数据必须重新划分。',{passage:'数据必须根据任务重新划分。'}).row();
 assert.equal(spliced.matched,false);
 assert.equal(spliced.before+spliced.after,'');
 const repeated=lesson(first,{passage:first+'请注意。'+first}).row();
 assert.equal(repeated.matched,false);
 assert.match(repeated.flags[0],/多次/u);
});

test('a part-local D1 resolves to the global ordinal and keeps only its reviewed names',()=>{
 const sections=Array.from({length:14},(_,i)=>({label:'第'+(i+1)+'章',text:'本节示例名称为项目'+(i+1)+'。'}));
 const sample=classroom([{material:'教材.docx',sections}],2);
 const {output}=lesson(sample.sources[0].text);
 output.coverage=sample.coverage;
 sample.courseIndex.reviewed={points:[{name:'第一册',chapters:[1]},{name:'项目十三',chapters:[13]}]};
 const [row]=auditPublication(sample,output);
 assert.equal(row.chapter,13);
 assert.deepEqual(row.points,['项目十三']);
 assert.equal(row.matched,true);
 assert.deepEqual(row.pages,[]);
});

test('names, statements, rendered nodes and slides cannot silently change quantities or conditions',()=>{
 const {output,row}=lesson('课程共 64 学时。');
 assert.deepEqual(row().flags,[]);
 output.nodes[0].heading='课程共 640 学时';
 assert.match(row().flags.join(''),/数值或单位/u);
 output.kind='课件PPT';
 delete output.nodes;
 output.slides=[{topic:'K2',type:'concept',heading:'课时安排',bullets:['课程共 64 学分。']}];
 assert.match(row().flags.join(''),/数值或单位/u);
 for(const [original,text,flag] of [
  ['只有温度低于 20 度才允许启动。','只有温度低于 30 度才允许启动。',/数值/u],
  ['仅当温度高于 10 度时才开启。','仅当温度低于 10 度时才开启。',/条件/u],
  ['如果样本独立，可以估计误差。','可以估计误差。',/条件/u],
  ['该操作可以跳过。','该操作必须跳过。',/限定语/u],
  ['该操作不可跳过。','该操作可跳过。',/否定/u],
  ['多项逻辑回归又称 Softmax 回归。','逻辑回归又称 Softmax 回归。',/范围/u],
  ['使用 10 折交叉验证。','使用 5 折交叉验证。',/数值/u]
 ])assert.match(lesson(original,{text}).row().flags.join(''),flag,original);
 assert.deepEqual(lesson('时长为 1 小时。',{text:'时长为 60 分钟。'}).row().flags,[]);
});

test('an unresolved reference to preceding conditions is marked even when the source starts halfway through an explanation',()=>{
 for(const text of ['本节针对这三种情况建立指标。','这个方法解决了这两个问题。','These assumptions allow us to estimate the error.']){
  const row=lesson(text).row();
  assert.ok(row.matched);
  assert.match(row.flags.join(''),/具体所指/u);
  assert.deepEqual(row.support,[]);
 }
 assert.deepEqual(lesson('这两个问题分别是：数据不足与类别失衡。').row().flags,[]);
});

test('display-only formula changes are allowed while powers, indices, signs and penalties remain meaningful',()=>{
 assert.deepEqual(lesson('使用 L1 正则化。',{heading:'L₁ 惩罚'}).row().flags,[]);
 assert.match(lesson('使用 L1 正则化。',{heading:'L₂ 惩罚'}).row().flags.join(''),/范数/);
 const ref='方程为 \\(y=x^2\\)。';
 assert.deepEqual(lesson(ref,{text:'方程为 y=x²。'}).row().flags,[]);
 for(const text of ['方程为 y=x³。','方程为 y=x₂。','方程为 y=x2。'])
  assert.match(lesson(ref,{text}).row().flags.join(''),/公式/u);
 assert.match(lesson('使用 \\(K - 1\\) 折。',{text:'使用 K + 1 折。'}).row().flags.join(''),/公式/u);
 assert.match(lesson('模型采用 L1 惩罚。',{text:'模型采用 L2 惩罚。'}).row().flags.join(''),/范数/u);
 assert.deepEqual(lesson('使用 \\(K - 1\\) 折。',{text:'使用 K - 1 折。'}).row().flags,[]);
});

test('a teaching map checks the complete derivation without requiring the explanation to restate the equation',()=>{
 const evidence='如果采用 K 折交叉验证，每轮使用 \\(K - 1\\) 折训练，留一折用于验证。';
 const heading='交叉验证的训练划分',text='交叉验证按轮留出不同部分，以估计模型在新样本上的表现。';
 const {output,row}=lesson(evidence,{text,heading});
 const note={topic:'K2',explain:text,application:'每一轮有几折数据未参与训练？',
  derivation:{condition:'如果采用 K 折交叉验证',symbols:'K 是总折数',start:'现有 K 折数据',
   step:'为留出独立的验证集，从总数扣除一折',result:'余下 K − 1 折用于训练'}};
 output.teaching={lessons:[note],comparisons:[]};
 const result=note.derivation.result;
 assert.deepEqual(row().flags,[]);
 note.derivation.result='扣除验证集后，其余各折均用于训练';
 assert.deepEqual(row().flags,[]);
 note.derivation.result='用 K + 1 折进行训练';
 assert.match(row().flags.join(''),/公式/u);
 note.derivation.result=result;
 output.kind='课件PPT';
 delete output.nodes;
 output.slides=[{type:'concept',topic:'K2',heading,bullets:lessonLines(note)}];
 assert.deepEqual(row().flags,[]);
 output.slides[0].bullets[3]='训练数据一共 K - 2 折';
 assert.match(row().flags.join(''),/公式/u);
 delete note.derivation;
 assert.match(row().flags.join(''),/推导/u);
});

test('evidence review still reports wrong scope, measurements and metric bindings in teaching fields',()=>{
 const heading='分类评估',text='阈值决定哪些待检样本被标成正例。';
 for(const [source,application,expected] of [
  ['课程共 64 学时。','课程共 640 学时。',/数值/u],
  ['仅当温度高于 10 度时允许启动。','仅当温度低于 10 度时允许启动。',/条件/u],
  ['如果样本独立，可以估计误差。','可以估计误差。',/条件/u],
  ['该操作不可跳过。','该操作可跳过。',/否定/u],
  ['该操作可以跳过。','该操作必须跳过。',/限定语/u],
  ['多项逻辑回归又称 Softmax 回归。','逻辑回归又称 Softmax 回归。',/范围/u],
  ['精确率为 TP/(TP+FP)，召回率为 TP/(TP+FN)。','精确率为 TP/(TP+FN)。',/公式/u],
  ['惩罚项使用 L2 范数。','惩罚项使用 L1 范数。',/范数/u]
 ]){
  const {output,row}=lesson(source,{heading,text});
  output.teaching={lessons:[{topic:'K2',explain:text,application}],comparisons:[]};
  assert.match(row().flags.join(''),expected,source);
 }
});

test('a denial in an unrelated sentence does not reverse the teaching claim',()=>{
 const evidence='预测目标不是训练集上的高分。在验证集上检查泛化能力。';
 const text='在验证集上检查泛化能力，可以衡量模型面对未见样本时的误差。';
 const {output,row}=lesson(evidence,{heading:'验证集与泛化',text});
 output.teaching={lessons:[{topic:'K2',explain:text,application:'如何划分训练集和验证集？'}],comparisons:[]};
 assert.deepEqual(row().flags,[]);
});

test('a shorter quote never suppresses the complete conditional sentence or invents support',()=>{
 const passage='先准备数据。仅当样本独立时，可以使用此方法。';
 const partial=lesson('可以使用此方法。',{passage}).row();
 assert.match(partial.flags.join(''),/完整语境/u);
 assert.deepEqual(partial.support,['仅当样本独立时，可以使用此方法。']);
 assert.equal(partial.before+partial.evidence+partial.after,passage);
 const sample=classroom([file('甲.docx','该模型可得到稀疏结果。'),file('乙.docx','模型采用 L1 惩罚。')]);
 const {output}=lesson(sample.sources[0].text,{heading:'L1 稀疏化'});
 output.coverage=sample.coverage;
 const [row]=auditPublication(sample,output);
 assert.match(row.flags.join(''),/范数/u);
 assert.deepEqual(row.support,[]);
 const ref='The Lasso estimates sparse coefficients.';
 const ambiguous=lesson(ref,{heading:'L1 Lasso',passage:ref+' An unrelated estimator uses L1. Lasso does not use L1.'});
 assert.deepEqual(ambiguous.row().support,[]);
 const changed=lesson(ref);
 changed.output.nodes[0].heading='L1 Lasso';
 assert.match(changed.row().flags.join(''),/范数/u);
});

test('opening and closing bullets refer to their own topics, including a mismatched answer',()=>{
 const {output,row}=lesson('此例使用 5 折。');
 output.kind='课件PPT';
 delete output.nodes;
 const shared={topic:'K1',heading:'练习',bulletTopics:['K1','K2']};
 output.slides=[
  {...shared,type:'objective',bullets:['填空：另一题____。','填空：此例使用 ____ 折。']},
  {type:'concept',topic:'K2',heading:'示例',bullets:['此例使用 5 折。']},
  {...shared,type:'summary',bullets:['10','5']}
 ];
 assert.deepEqual(row().pages,[1,2,3]);
 assert.deepEqual(row().flags,[]);
 output.slides[2].bullets.reverse();
 assert.match(row().flags.join(''),/首尾填空/u);
});

test('both recorded publications point to the right supplementary sentences and reviewed names',{
 skip:!existsSync('local-data/studio-semantic-books/paired.json')&&'Local paired books unavailable'
},async()=>{
 const {default:recording}=await import('./fixtures/studio-published-course.json',{with:{type:'json'}});
 const {reviewedMaterials}=await import('./studio-reviewed-materials.mjs');
 const {replayPublication}=await import('./studio-published-materials.mjs');
 const {replayPublished}=await import('./studio-published-replay.mjs');
 const {sample}=replayPublication(reviewedMaterials().book,recording.record);
 for(const {output} of replayPublished(recording).results){
  const before=structuredClone({sample,output});
  const rows=auditPublication(sample,output);
  assert.deepEqual({sample,output},before);
  assert.equal(rows.length,12);
  assert.deepEqual(rows.filter(r=>r.flags.length).map(r=>r.source),['D8','D4','D5','D9','D2']);
  for(const row of rows){
   const source=sample.sources.find(s=>s.id===row.source);
   assert.ok(row.matched);
   assert.equal(row.before+row.evidence+row.after,source.text);
   for(const phrase of row.support)assert.ok(source.text.includes(phrase)&&!row.evidence.includes(phrase));
  }
  const at=id=>rows.find(r=>r.source===id);
  assert.match(at('D8').support[0],/\\ell_1/u);
  assert.match(at('D9').support[0],/classification/u);
  assert.match(at('D2').support[0],/训练模型.*验证损失/u);
  assert.deepEqual(at('D9').pages,output.slides?[1,12,18]:[]);
  assert.deepEqual(at('D2').pages,output.slides?[1,15,16,18]:[]);
  assert.deepEqual(at('D8').pages,output.slides?[3,8]:[]);
  assert.deepEqual(at('D12').pages,output.slides?[9,14]:[]);
  for(const id of ['D3','D7'])assert.deepEqual(at(id).points,['岭回归']);
 }
});
