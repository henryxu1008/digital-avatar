import assert from 'node:assert/strict';
import test from 'node:test';
import {lessonClaimIssues} from '../shared/studio-lesson-quality.mjs';
import runs from './fixtures/studio-lesson-online.json' with {type:'json'};

// Preserve the actual fourth response even after the live prompt changes.
// Minimal source cues let CI exercise the claim checks without either book.
const run=runs.find(r=>r.promptVersion===4);
const response=JSON.parse(run.events.find(e=>e.stage==='response').text);
const evidence={
 D6:'Choose the coefficients minimizing the residual sum of squares.',
 D9:'Classification may use One-vs-Rest or multinomial logistic regression.',
 D11:'F-measures use the weighted harmonic mean of precision and recall.',
 D3:'损失函数包含关于欧氏范数平方的惩罚项。',
 D5:'正例罕见时，真负例会主导准确率。'
};

function project(source,overrides={},check){
 const {heading,explain,application,derivation}=response.lessons[source];
 const topic='K3',lesson={topic,explain,application,...(derivation?{derivation}:{}),...overrides};
 const slides=check?['question','answer'].map((field,i)=>({
  type:i?'summary':'objective',topic:'K2',bulletTopics:['K2',topic],
  // Another question on the same page must not qualify this answer.
  bullets:[i?'需要结合正例稀少的前提。':'正例稀少时如何评价模型？',check[field]]
 })):[];
 return {kind:'课件PPT',outline:[{id:topic,source,heading,evidence:evidence[source]}],teaching:{lessons:[lesson]},slides};
}

function flagged(output,pattern){
 const issues=lessonClaimIssues(output);
 assert.equal(issues.length,1);
 assert.equal(issues[0].topic,'K3');
 assert.match(issues[0].issue,pattern);
}
const accepted=output=>assert.deepEqual(lessonClaimIssues(output),[]);

test('residual signs depend on the declared subtraction order, not the sign of the square',()=>{
 flagged(project('D6'),/残差/);
 accepted(project('D6',{application:'若预测高于观测，残差就为负。'}));
 accepted(project('D6',{application:'预测值低于实际值时，残差应为正。'}));
 accepted(project('D6',{application:'若预测高于观测，残差平方后为正。'}));
 const derivation={...response.lessons.D6.derivation,start:'残差=Xw−y。'};
 accepted(project('D6',{derivation}));
 flagged(project('D6',{derivation,application:'若预测高于观测，残差就为负。'}),/残差/);
});

test('One-vs-Rest is a choice of classification strategy, not a one-to-many relation',()=>{
 flagged(project('D9'),/一对其余/);
 accepted(project('D9',{explain:'逻辑回归可做二分类，也可用一对其余策略解决多分类。'}));
 accepted(project('D9',{explain:'一对其余分类并非一对多关系。'}));
});

test('the generic F-measure retains the weighting qualifier while F1 is a special case',()=>{
 flagged(project('D11'),/加权/);
 const application='查漏检和误报时，比较两套分类器的精确率和召回率。';
 accepted(project('D11',{application,explain:'一般 F 指标是精确率与召回率的加权调和平均。'}));
 accepted(project('D11',{application,explain:'F1 是精确率与召回率的调和平均。'}));
});

test('a qualified example cannot rescue an unconditional explanation of total loss',()=>{
 flagged(project('D3'),/总损失/);
 flagged(project('D3',{explain:'给定两组权重，参数越大总损失越高。'}),/总损失/);
 accepted(project('D3',{explain:'原损失与正惩罚强度均相同，权重范数越大，总损失越高。'}));
 accepted(project('D3',{explain:'在固定的正惩罚强度下，权重范数越大，惩罚项越大。'}));
});

test('true negatives dominate when positives are rare, not under arbitrary class imbalance',()=>{
 const check=response.modules.C;
 assert.equal(check.check,'D5');
 flagged(project(check.check,{},check),/正例稀少/);
 accepted(project(check.check,{},{...check,question:'正例稀少时为什么不能只看准确率？'}));
 accepted(project(check.check,{},{...check,answer:'若负例占多数，真负例会主导准确率。'}));
});
