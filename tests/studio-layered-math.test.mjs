import assert from 'node:assert/strict';
import test from 'node:test';
import {derivationIssue,layeredDerivationIssue,lessonFormulaConflict} from '../shared/studio-lesson-quality.mjs';
import runs from './fixtures/studio-lesson-online.json' with {type:'json'};
import session from './fixtures/studio-lesson.json' with {type:'json'};

const v12=JSON.parse(runs.find(r=>r.promptVersion===12).events.find(e=>e.stage==='response').text);
const metrics=String.raw`召回率 \(\textrm{TP}/(\textrm{TP}+\textrm{FN})\)，精确率 \(\textrm{TP}/(\textrm{TP}+\textrm{FP})\)。`;
const decay=String.raw`损失中加入关于欧氏范数平方 \(\|\mathbf{w}\|_2^2\) 的光滑惩罚项。`;

// The failing fields come from the first paired-textbook layered trial.
// Keep the regressions executable in CI without the private course cache.
test('step 5 checks the two totals rather than requiring individual counts to be nonzero',()=>{
 const ref=v12.lessons.D5;
 const check=condition=>layeredDerivationIssue({...ref,derivation:{...ref.derivation,condition}},metrics);
 for(const condition of ['TP、FP、FN分母非零','TP、FP、FN须均非零','TP≠0、FP≠0、FN≠0',
  'TP、FP、FN各为正','TP、FP、FN都不能为零','分母分别是TP、FP、FN','TP+FN>0或TP+FP>0','TP+FN>0，TP+FP>0且FN>0'])
  assert.match(check(condition),/分母/u,condition);
 for(const condition of ['TP+FN>0且TP+FP>0','TP+FP 和 TP+FN 都不为零','0<TP+FP，0<FN+TP',
  'TP 可以为零，两个分母都非零。','TP、FP、FN均为非负整数，两指标分母非零。'])
  assert.equal(check(condition),undefined,condition);
});

test('step 7 requires a positive penalty for a strict ranking, including after a targeted repair',()=>{
 const ref=v12.lessons.D3;
 const original={condition:'拟合误差相同，λ相同',symbols:'w为参数向量，λ为惩罚强度，L为原损失',
  start:'J=L+λ∥w∥₂²',
  step:'同一L下，w₁=(1,1)，∥w₁∥₂²=1²+1²=2；w₂=(2,0)，∥w₂∥₂²=2²+0²=4。',
  result:'J₁=L+2λ，J₂=L+4λ；因λ相同且2λ<4λ，w₁对应总损失更小，说明相同拟合误差下更偏向较小∥w∥₂²的参数。'};
 const check=(patch,base=original)=>layeredDerivationIssue({...ref,derivation:{...base,...patch}},decay);
 assert.match(check({}),/正惩罚/u);
 for(const condition of ['原损失相同且λ≥0','λ=0且原误差相同','拟合误差相同，λ固定'])
  assert.match(check({condition}),/正惩罚/u);
 const repair={condition:'原误差相同且惩罚强度同',symbols:'w表示参数向量，‖w‖₂²表示平方范数，L为原损失，J为总损失',
  start:'J=L+‖w‖₂²',step:'因范数平方反映权重大小，w₁较大时惩罚更强；若L同，J= L+‖w₁‖₂²更大。再取w₂较小，J= L+‖w₂‖₂²更小。',
  result:'当L相同且惩罚强度相同，较小的‖w‖₂²给出更小的J；权重衰减因此偏向更平滑的参数。'};
 assert.match(check({},repair),/系数/u);
 assert.match(check({condition:'原损失相同，λ>0',start:original.start},repair),/系数/u);
 for(const condition of ['原损失相同，固定λ>0','固定拟合误差且 λ 为正','原损失相同，取同一正惩罚强度','原损失相同，固定λ≥0.1'])
  assert.equal(check({condition}),undefined,condition);
 assert.equal(check({condition:'原损失相同，示例取λ=1',result:'原损失相同，平方范数越大总损失越高。'},repair),undefined);
});

test('a correct formula cannot excuse an incorrect denominator explanation or a misplaced accuracy condition',()=>{
 const ref=v12.lessons.D5;
 const check=patch=>layeredDerivationIssue({...ref,derivation:{...ref.derivation,...patch}},metrics);
 assert.match(check({step:'同取TP作共同分子，分母分别统计漏报与误报。'}),/正例总数/u);
 assert.match(check({condition:'分母非零且两类均衡'}),/准确率/u);
 assert.equal(check({step:'分母分别统计实际与预测正例总数。'}),undefined);
});

test('indexed losses compared alongside squared norms do not imply an L1 penalty',()=>{
 const result='若L₀相同且‖w₁‖₂²>‖w₂‖₂²，则L₁>L₂，含义是更强收缩更占优。';
 assert.equal(lessonFormulaConflict(result,decay),false);
 assert.equal(lessonFormulaConflict(result+'采用 L₁ 范数。',decay),true);
 assert.equal(lessonFormulaConflict('L₁>L₂',decay),true);
 const ref=v12.lessons.D3;
 const check=patch=>layeredDerivationIssue({...ref,derivation:{...ref.derivation,...patch}},decay);
 assert.match(check({result}),/收缩/u);
 assert.match(check({condition:'固定 λ>0。'}),/原损失/u);
 assert.match(check({result:'表示同误差下更偏向参数更平滑的模型。'}),/光滑/u);
});

test('a defined residual with a hatted prediction is a valid starting equation',()=>{
 const d={condition:'已知观测与线性预测',symbols:'y为观测值，ŷ为预测值，w为系数，b为截距。',start:'r=y−ŷ。',
  step:'RSS=∑(y−(Xw+b))²，平方后求和避免正负抵消。',result:'最小化RSS后得到w与b，使预测更接近条件期望E(y|X)。'};
 assert.ok(!derivationIssue(d,'拟合时要最小化残差平方和。'));
 assert.ok(derivationIssue({...d,symbols:'y为观测值。'},'拟合时要最小化残差平方和。'));
});

test('residual assignments retain cited matrix symbols, a defined intercept and matching sample indices',()=>{
 const evidence='Approximate y by Xw and minimize the residual sum of squares, fitting coefficients and an intercept.';
 const d={condition:'线性回归最小二乘',symbols:'y为观测值，Xw为预测值，r为残差，w为系数，b为截距。',
  start:'rᵢ＝yᵢ−(Xw＋b)ᵢ。',step:'残差先相减再平方求和，避免正负抵消。',
  result:'∑rᵢ²＝∑[yᵢ−(Xw＋b)ᵢ]²，取最小值时系数与截距最贴近观测数据。'};
 assert.equal(derivationIssue(d,evidence),null);
 assert.equal(derivationIssue({...d,start:'r＝y−Xw。'},evidence),null);
 for(const start of ['rᵢ＝yᵢ−(Xw＋b)ⱼ。','r=y−Xq。','r=y−Xw=','r=y−'])
  assert.ok(derivationIssue({...d,start},evidence),start);
 assert.ok(derivationIssue({...d,symbols:'y为观测值，Xw为预测值。'},evidence));
});

test('the two historical samples retain their qualitative penalty and denominator derivations',()=>{
 for(const {lessons} of [v12,session.response]){
  assert.equal(layeredDerivationIssue(lessons.D3,decay),undefined);
  assert.equal(layeredDerivationIssue(lessons.D5,metrics),undefined);
  assert.equal(layeredDerivationIssue(lessons.D7,decay),undefined);
 }
});
