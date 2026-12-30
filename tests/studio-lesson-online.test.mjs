import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import captures from './fixtures/studio-lesson-online.json' with {type:'json'};
import {lessonCase} from './studio-lesson-cases.mjs';
import {currentLessonVersion} from '../server/studio-lesson.mjs';
import {lessonEvidence} from './studio-lesson-evidence.mjs';
import {lessonMetrics} from './studio-lesson-replay.mjs';
import {hash} from './studio-document-replay.mjs';
import {derivationIssue,lessonClaimIssues,lessonIssue} from '../shared/studio-lesson-quality.mjs';
import {calculationIssue,misplacedCheck} from '../shared/studio-lesson-grounding.mjs';
import {lessonLines,lessonMap,lessonSchema,unfinishedLessonText} from '../shared/studio-lesson.mjs';
import {readOutlineResult} from '../shared/studio-outline.mjs';
import {documentOutput} from '../shared/studio-batch.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {auditPublication} from '../src/studio-evidence-audit.ts';

const response=v=>JSON.parse(captures.find(c=>c.promptVersion===v).events[1].text);

test('offline lesson replay exports Markdown with the original model and no live receipt',{
 skip:!existsSync('local-data/studio-semantic-books/paired.json')&&'Requires the local paired textbooks'
},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'lesson-replay-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const dest=join(dir,'preview');
 execFileSync(process.execPath,['--experimental-strip-types','tests/studio-lesson-replay.mjs',dest],
  {stdio:'pipe',windowsHide:true});
 const report=JSON.parse(await readFile(join(dest,'report.json'),'utf8'));
 assert.equal(report.evidence.simulatedReceipt,true);
 assert.equal(report.claimIssues.length,0);
 const md=await readFile(join(dest,'lesson.md'),'utf8');
 assert.match(md,/待教师审核 · Codex/);
 assert.doesNotMatch(md,/undefined/);
 assert.ok(JSON.parse(await readFile(join(dest,'accepted.json'),'utf8')).length>0);
});
const excerpt='平方误差会令把甲（1）误判为乙（10）的损失，是误判成丙（2）的81倍。';

test('a named matrix product in a residual expression is valid only with both operands defined and cited',()=>{
 const d=response(10).lessons.D6.derivation;
 const evidence='Fit Xw to the observed y by minimizing the residual sum of squares.';
 assert.equal(derivationIssue(d,evidence),null);
 for(const start of ['y−Xq。','cross-validation','Xw−Xw','y−']){
  assert.match(derivationIssue({...d,start},evidence),/推导/);
 }
 assert.match(derivationIssue({...d,symbols:'y表示观测目标'},evidence),/推导/);
 assert.match(derivationIssue(d,'Fit observations by minimizing squared error.'),/推导/);
});

test('multinomial logistic regression is not polynomial regression',()=>{
 const topic='K9',lesson={...response(10).lessons.D9,topic};
 const output={outline:[{id:topic,heading:lesson.heading,evidence:'One-vs-Rest or multinomial logistic regression.'}],
  teaching:{lessons:[lesson]}};
 assert.match(lessonClaimIssues(output)[0].issue,/多项式/);
 lesson.application='同一分类器可设一对其余或多项逻辑回归。';
 assert.deepEqual(lessonClaimIssues(output),[]);
});

test('recorded responses keep the original answer bytes, one dispatch and actual settlement',()=>{
 for(const {events,responseHash} of captures){
  assert.deepEqual(events.map(e=>e.stage),['dispatch','response','archive']);
  const [,reply,receipt]=events;
  assert.equal(hash(reply.text),responseHash);
  assert.equal(reply.status,200);
  assert.equal(reply.finish,'stop');
  assert.equal(reply.usage.total_tokens,reply.usage.prompt_tokens+reply.usage.completion_tokens);
  assert.equal(receipt.attempts,1);
  assert.equal(receipt.confirmed,Number(receipt.state==='completed'));
  assert.equal(receipt.units>0,receipt.confirmed===1);
 }
});

test('a correct multiplier cannot substitute for the two errors of the same example',()=>{
 for(const version of [1,2])assert.match(calculationIssue(response(version).lessons.D4.derivation,excerpt),/平方误差/);
 for(const version of [3,4,5])assert.equal(calculationIssue(response(version).lessons.D4.derivation,excerpt),undefined);
});

test('a question and its key condition cannot be borrowed together from another chapter',()=>{
 const {question,answer,check}=response(1).modules.C;
 const local={...response(1).lessons[check],evidence:'Precision and recall can be combined in a weighted harmonic mean.'};
 const other={evidence:'评价分类时，只有类别均衡且各种错误代价相同时，原始准确率才是合适的评价指标。'};
 const members=[local,other];
 assert.ok(misplacedCheck(question,answer,local,members));
 assert.ok(!misplacedCheck(question,answer,other,members));
 assert.ok(!misplacedCheck(question,'请计算调和平均数。',local,members));
 const {modules,lessons}=response(8);
 const wrong={...lessons.D5,evidence:'正例罕见时，真负例会主导总准确率。'};
 const fold={...lessons.D2,evidence:'交叉验证是在其余各折上训练，并在留出的折上评估。'};
 const c=modules.C;
 assert.ok(misplacedCheck(c.question,c.answer,wrong,[fold,wrong]));
 assert.ok(!misplacedCheck(c.question,c.answer,fold,[fold,wrong]));
});

test('minimizing the residual sum of squares does not minimize the coefficients',()=>{
 const topic='K1',lesson={...response(7).lessons.D6,topic};
 const output={outline:[{id:topic,heading:lesson.heading,evidence:'Minimize the residual sum of squares.'}],
  teaching:{lessons:[lesson]}};
 assert.match(lessonClaimIssues(output)[0].issue,/最小化系数/);
 lesson.derivation.step='将每项残差平方后相加，求使平方和最小的系数。';
 assert.deepEqual(lessonClaimIssues(output),[]);
});

test('a stop reason and parseable JSON do not guarantee complete step or comparison text',()=>{
 const {lessons,modules}=response(3);
 for(const s of [lessons.D2.derivation.symbols,lessons.D2.derivation.step,lessons.D4.derivation.step,
  lessons.D10.derivation.step,modules.C.comparison.difference])assert.ok(unfinishedLessonText(s),s);
 for(const s of ['最小化残差平方和。','k=n 时等价于 Leave One Out。','前者对总数求和'])assert.ok(!unfinishedLessonText(s),s);
 const d={...response(4).lessons.D4.derivation,start:'甲'.repeat(40),step:'乙'.repeat(39),result:'丙'.repeat(20)};
 const lines=lessonLines({explain:'解释',derivation:d,application:'应用'});
 assert.ok(lines.every(s=>s.length<=80));
 assert.deepEqual(lines.slice(2,4),[d.start,d.step+' → '+d.result]);
});

test('standalone explanations and cross-book pairs are required even with valid chapter ids',()=>{
 const r=response(5).lessons.D9;
 assert.match(lessonIssue(r,'A linear classification model.'),/指代/);
 const sample=response(6);
 const sources=Object.keys(sample.lessons).map(id=>({id,material:Number(id.slice(1))<=5?'甲':'乙',text:'单独一段原文'}));
 assert.ok(lessonSchema(sources,6).safeParse(sample).success);
 const schema=lessonSchema(sources,9);
 assert.deepEqual(Object.keys(schema.shape),['title','objective','lessons','modules']);
 const current=lessonSchema(sources,currentLessonVersion);
 assert.deepEqual(Object.keys(current.shape),['title','objective','modules','lessons']);
 assert.deepEqual(Object.keys(current.shape.modules.shape.A.shape),['heading','comparison','question','answer','check']);
 assert.ok(!current.safeParse(response(11)).success);
 const long=sources.map(s=>({...s,text:'甲'.repeat(350)+'。'+'乙'.repeat(300)}));
 assert.ok(lessonSchema(long,currentLessonVersion).safeParse(response(11)).success);
 assert.ok(!schema.safeParse(sample).success);
 assert.ok(schema.safeParse(response(4)).success);
 const sameBook=structuredClone(response(4));
 sameBook.modules.B.comparison.right='D5';
 assert.ok(!schema.safeParse(sameBook).success);
 assert.match(lessonIssue(sample.lessons.D5,'Precision and recall are separate ratios.'),/中间理由/);
});

test('paired textbooks reproduce each version, the rejected outputs and the final lesson projections',
 {skip:existsSync('local-data/studio-semantic-books/paired.json')?false:'Requires the local paired textbooks'},()=>{
 for(const {promptVersion,requestHash,responseHash,events} of captures){
  const data=lessonCase(promptVersion),{plan,input,decode,sample}=data;
  assert.equal(data.requestHash,requestHash);
  const proof=lessonEvidence(events,plan,decode);
  assert.equal(proof.responseHash,responseHash);
  const decoded=decode.normalize(events[1].text);
  const {issue}=readOutlineResult(input,decoded);
  const output=documentOutput(plan,decoded);
  if(promptVersion===12){
   assert.equal(proof.gateway.state,'failed');
   assert.match(proof.gateway.error,/平方误差/);
   assert.equal(proof.testWallet.points,0);
   assert.equal(issue,null);
  }else if(proof.gateway.state==='failed'){
   if(promptVersion===7)assert.match(issue,/截断|容量/);
   if(promptVersion===8)assert.match(issue,/另一章/);
   if(promptVersion===9)assert.match(issue,/每个教学模块/);
   if(promptVersion===10)assert.match(lessonClaimIssues(output)[0].issue,/多项式/);
   if(promptVersion===11)assert.match(issue,/唯一定位/);
   assert.equal(proof.testWallet.points,0);
   assert.ok(issue||lessonClaimIssues(output).length);
   continue;
  }
  assert.equal(issue,null);
  const claims=lessonClaimIssues(output);
  const quotes=auditPublication(sample,output);
  assert.equal(quotes.filter(q=>q.matched).length,12);
  if(promptVersion===4){
   assert.equal(claims.length,5);
   for(const c of claims)assert.ok(quotes.find(r=>r.topic===c.topic).flags.includes(c.issue));
   continue;
  }
  assert.deepEqual(claims,[]);
  assert.match(quotes.find(q=>q.source==='D7').flags.join(''),/惩罚强度/);
  assert.match(quotes.find(q=>q.source==='D11').flags.join(''),/F 度量/);
  const {comparisons,...metrics}=lessonMetrics(output);
  assert.deepEqual(metrics,{chapters:12,verbatim:0,derivations:6,questions:3});
  assert.equal(comparisons.length,3);
  assert.equal(output.slides.length,18);
  assert.equal(lessonMap(output).nodes.length,16);
  for(const view of [output,lessonMap(output)])assert.deepEqual(screenStudioDocument(view),[]);
 }
});
