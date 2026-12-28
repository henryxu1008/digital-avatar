import test from 'node:test';
import assert from 'node:assert/strict';
import {courseUsageUnits,studioItem} from '../shared/studio-batch.mjs';
import {screenStudioItem,screenStudioBatch} from '../shared/studio-quality.mjs';
import {studioReferenceIssue} from '../server/studio-response.mjs';
import {studioPrice} from '../server/teaching/studio-cost.ts';
import {live,passages,sources,providerInfo,observation,savedOutput,reviewOutcome} from './studio-live-cases.mjs';

const entries=Object.entries(live);
const saved=(side,batch,step)=>live[side].calls.find(c=>c.batch===batch&&c.step===step&&c.item);
function parse(call,previous=[]){
 const data=savedOutput(call),flash=!!data.cards;
 const item=studioItem({sources,previous,kind:flash?'记忆闪卡':undefined},JSON.stringify(data));
 assert.ok(item,call.batch+' '+call.step);
 assert.equal(studioReferenceIssue(data,flash),undefined);
 assert.equal(item.answer??item.text,call.item.answer??call.item.text);
 return item;
}

test('Replay the 48 original items in batch order, preserve the review labels and report misses',t=>{
 const expected={
  openai:{saved:24,baseline:17,unique:17,review:12,matched:8,extra:0},
  qwen:{saved:24,baseline:18,unique:6,review:20,matched:19,extra:0}
 };
 const knownMisses={
  openai:['quiz2#2 检查多解','quiz2#3 改题干','cards2#3 改题干','quiz3#2 改选项'],
  qwen:['quiz4#2 改写题目']
 };
 const distinct={openai:[24,12,8],qwen:[15,13,12]};
 const allContent=new Set();
 for(const [side,{calls}] of entries){
  const batches=new Map(),baseline=[],misses=[],extra=[],content=new Map();
  const all=calls.filter(c=>c.outcome==='saved');
  const review=all.filter(c=>c.review!=='可作草稿').length;
  for(const call of all){
   const earlier=batches.get(call.batch)??[];
   const item=parse(call,earlier.map(i=>i.question??i.heading));
   assert.equal(call.step,earlier.length+1);
   assert.equal(courseUsageUnits({inputRate:'0.1',outputRate:'0.2'},call.usage.input,call.usage.output),call.units);
   if(call.stage==='baseline')baseline.push(item.question??item.heading);
   const result=screenStudioItem(item,earlier,sources);
   const name=call.batch+'#'+call.step+' '+call.review;
   const outcome=reviewOutcome(call,result.issues);
   // Compare the whole normalized item (including options and evidence),
   // not just its title. Keep every dispatch in the independent cost test.
   const key=JSON.stringify(savedOutput(call));
   if(content.has(key))assert.equal(content.get(key),outcome,'Repeated item changed review outcome');
   content.set(key,outcome);allContent.add(key);
   if(outcome==='missed')misses.push(name);
   if(outcome==='extra')extra.push(name);
   earlier.push(item);batches.set(call.batch,earlier);
   // The web summary and the server evaluate exactly the same items.
   assert.deepEqual(screenStudioBatch(earlier,sources).at(-1),result);
  }
  assert.equal(batches.size,8);
  for(const rows of batches.values())assert.equal(rows.length,3);
  const stats={saved:all.length,baseline:baseline.length,unique:new Set(baseline).size,review,matched:review-misses.length,extra:extra.length};
  t.diagnostic(side+' | review flags '+stats.matched+'/'+review+' | additional '+extra.length+
   ' | baseline unique titles '+stats.unique+'/'+stats.baseline);
  if(misses.length)t.diagnostic(side+' | human review still needed for '+misses.join(', '));
  assert.deepEqual(stats,expected[side]);
  assert.deepEqual(misses,knownMisses[side]);
  const unique=[...content.values()],matched=unique.filter(s=>s==='matched').length;
  const reviewUnique=matched+unique.filter(s=>s==='missed').length;
  assert.deepEqual([content.size,reviewUnique,matched],distinct[side]);
  t.diagnostic(side+' | unique full items '+content.size+' | matching reasons '+matched+'/'+reviewUnique);
 }
 assert.equal(allContent.size,39);
});

test('Changing the missing information clears the corresponding alert without changing the answer',()=>{
 const cases=[
  ['qwen','quiz4',3,'ambiguous-value',{question:'在两个模型的例子中，乙的平均绝对误差是多少元？'}],
  ['openai','quiz1',3,'missing-total',{question:'1000 条记录均分为五折，每轮用于训练的记录有多少条？'}],
  ['openai','quiz3',3,'missing-total',{question:'1000 条记录均分为五折，每轮用于验证的记录有多少条？'}],
  ['qwen','quiz1',2,'case-scope',{question:'在三个模型的租房案例中，模型甲的验证误差是多少元？'}],
  ['qwen','cards1',2,'missing-condition',{heading:'若模型已充分训练，两个误差都高且接近说明什么？'}],
  ['openai','cards3',2,'missing-condition',{heading:'验证误差比训练误差明显更高时提示什么？'}],
  ['qwen','cards4',2,'overstatement',{text:'若模型已经充分训练，这种表现提示欠拟合，可以尝试增加有用特征。'}],
  ['openai','quiz1',1,'option-category',{options:['训练集','验证集','测试集','开发集']}]
 ];
 for(const [side,batch,step,flag,edit] of cases){
  const item=parse(saved(side,batch,step)),before=structuredClone(item);
  const check=changes=>screenStudioItem({...item,...changes},[],sources).issues;
  assert.ok(check({}).includes(flag),flag);
  assert.ok(!check(edit).includes(flag),flag+' should clear');
  assert.deepEqual(item,before);
 }
 const quiz=[1,2,3].map(step=>parse(saved('openai','quiz4',step)));
 const warning=screenStudioBatch(quiz,sources)[2];
 assert.equal(warning.relatedStep,1);
 assert.ok(warning.issues.includes('topic-overlap'));
});

test('Checks generalize beyond the course, never classify a number alone as a repeated concept',()=>{
 const base={question:'方案甲的材料费是多少元？',answer:'75',options:['75','90','25','50'],evidence:'甲和乙的材料费分别为 75 元和 90 元。'};
 const ambiguous={...base,question:'材料费是多少元？'};
 const item={...base,question:'本周工厂的在岗员工共有多少人？',evidence:'本周工厂的在岗员工有75人。'};
 assert.ok(screenStudioItem(ambiguous).issues.includes('ambiguous-value'));
 assert.deepEqual(screenStudioItem(base).issues,[]);
 assert.deepEqual(screenStudioItem(item,[base]).issues,[]);
 assert.ok(screenStudioItem({...item,question:'本周工厂的在岗员工一共有多少人呢？'},[item]).relatedStep===1);
 assert.ok(screenStudioItem({...item,options:['７５','75','３０','100']}).issues.includes('equivalent-options'));
 assert.deepEqual(screenStudioItem({...item,options:['C#','C++','C','Python'],answer:'C'}).issues,[]);
 const split={...base,question:'每组有多少名学生？',evidence:'将 300 名学生平均分为四组，每组有 75 名学生。'};
 assert.ok(screenStudioItem(split).issues.includes('missing-total'));
 assert.ok(!screenStudioItem({...split,question:'300 名学生平均分为四组，每组有多少名学生？'}).issues.length);
 const flash={heading:'植物会怎样？',text:'种子可能发芽。',evidence:'只有温度适宜，种子才可能发芽。'};
 assert.ok(screenStudioItem(flash).issues.includes('missing-condition'));
 assert.deepEqual(screenStudioItem({...flash,heading:'只有温度适宜，种子才可能怎样？'}).issues,[]);
 const attributed={...flash,text:'种子表皮可以保护胚。',evidence:flash.evidence+'种子表皮可以保护胚。'};
 assert.deepEqual(screenStudioItem(attributed).issues,[]);
 assert.deepEqual(screenStudioItem({...attributed,heading:'如何取得更多数据？'}).issues,[]);
});

test('All 61 dispatches, including 12 rejections and the network gap, reconcile to the old pilot totals',t=>{
 const expected={
  openai:[30,29,5,1,24641,2540,0,23832,29910750,6021750,22344750,6267750,1298250],
  qwen:[31,31,7,0,20098,2134,6785,17988,null,null,null,null,null]
 };
 for(const [side,{calls}] of entries){
  const rows=calls.map(c=>({...c,price:studioPrice(providerInfo(side),observation(side,c))}));
  const rejected=rows.filter(r=>r.outcome==='rejected');
  const missing=rows.filter(r=>r.price.pricing==='unknown');
  const usage=rows.filter(r=>r.price.input!==null);
  const sum=(rows,fn)=>rows.reduce((n,row)=>n+fn(row),0);
  const cost=rows=>rows.every(r=>r.price.nanoUSD===undefined)?null:sum(rows,r=>r.price.nanoUSD??0);
  assert.deepEqual(rows.map(r=>r.n),rows.map((_,i)=>i+1));
  assert.ok(missing.every(r=>r.outcome==='network'&&r.price.nanoUSD===undefined));
  assert.ok(usage.every(r=>r.price.pricing===(side==='openai'?'estimated':'local')));
  assert.ok(rejected.every(c=>!c.units&&!c.item));
  assert.deepEqual([rows.length,usage.length,rejected.length,missing.length,
   sum(usage,r=>r.price.input),sum(usage,r=>r.price.output),sum(usage,r=>r.price.cached),
   sum(rows,r=>r.units??0),cost(rows),cost(rejected),
   ...['baseline','confirmation','resume'].map(stage=>cost(rows.filter(r=>r.stage===stage)))],expected[side]);
  t.diagnostic(side+' | calls '+rows.length+' | rejects '+rejected.length+' | unknown usage '+missing.length+
   ' | known USD '+(cost(rows)===null?'not priced':cost(rows)/1e9));
 }
});

test('Only use the evidence retained from failed generations, never reconstruct missing distractors',()=>{
 const rejected=entries.flatMap(([,p])=>p.calls.filter(c=>c.outcome==='rejected'));
 assert.deepEqual(rejected.filter(c=>!c.partial).map(c=>c.issue),['answer','quantity']);
 assert.deepEqual(rejected.map(c=>c.issue),[
  'answer','answer','number','answer','answer',
  'quantity','quantity','quantity','quantity','quantity','quantity','answer'
 ]);
 const drafts=rejected.filter(c=>c.partial);
 assert.equal(drafts.length,10);
 for(const {partial:{ref,question,answer},issue:historical} of drafts){
  const evidence=passages[ref];
  assert.ok(evidence);
  // The historical capture contains only the proposed answer. Test the
  // extractive rule or the question/quantity mismatch on the known fields.
  const issue=studioReferenceIssue({questions:[{question,options:[answer],correct:0,evidence,explanation:''}]},false);
  assert.equal(issue,historical,question);
 }
});

test('Rates apply only to the exact provider and tier, including cache discounts and inclusive reasoning',()=>{
 const spec=providerInfo('openai'),r={...observation('openai',live.openai.calls[0]),input:1000,output:300,cached:100,reasoning:111};
 assert.equal(studioPrice(spec,r).nanoUSD,2032500);
 assert.equal(studioPrice({...spec,model:'gpt-5.4-mini'},r).nanoUSD,2032500);
 assert.equal(studioPrice(spec,{...r,input:1,output:0,cached:1,reasoning:0}).nanoUSD,75);
 for(const changed of [{tier:'priority'},{tier:undefined},{model:'unverified'},{cached:1001},{cached:undefined},{cached:-1}]){
  const result=studioPrice(spec,{...r,...changed});
  assert.equal(result.pricing,'unpriced');assert.equal(result.nanoUSD,undefined);
 }
 for(const invalid of [{input:NaN},{input:-1},{output:Infinity},{output:0.01},{input:0,output:0}]){
  const result=studioPrice(spec,{...r,...invalid});
  assert.equal(result.pricing,'unknown');assert.equal(result.nanoUSD,undefined);
 }
 for(const changed of [{provider:'cloud-compatible'},{model:'different'},{provider:'local-compatible'}])
  assert.equal(studioPrice({...spec,...changed},r).nanoUSD,undefined);
});
