import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import test from 'node:test';
import {lessonIssue,needsDerivation,lessonFormulaConflict} from '../shared/studio-lesson-quality.mjs';

const text='回归预测的是连续数值量。估算房价时可以根据房屋面积、房龄等信息预测成交价格。';
const housing={heading:'回归的预测目标',explain:'回归给出连续的金额，因此同一片区内的房价也能有细微差别。',
 application:'估算一套住房的售价属于分类还是回归？'};
const precision=String.raw`精确率为 \(\textrm{TP}/(\textrm{TP}+\textrm{FP})\)。`;
const recall=String.raw`召回率为 \(\textrm{TP}/(\textrm{TP}+\textrm{FN})\)。`;
const detection={heading:'精确率的分母',explain:'精确率衡量报出的正例中有多少判断正确，误报会降低这一比例。',
 application:'若检出的真阳性数不变，误报增多会怎样？',
 derivation:{condition:'至少预测出一个正例',symbols:'TP 为真正例数，FP 为误报数',start:'预测正例共有 TP+FP 个',
  step:'只有真正例才是判对的正例，故分子为 TP',result:'精确率为 TP/(TP+FP)'}};

test('clear explanations, concrete tasks and translated lessons are distinct from quotations',()=>{
 const original=structuredClone(housing);
 assert.equal(lessonIssue(housing,text),null);
 assert.deepEqual(housing,original);
 assert.equal(lessonIssue({heading:'Lasso',explain:'Lasso 能将不需要的特征系数压成零，让模型只保留少量输入。',
  application:'若特征系数恰好为零，可以去掉该特征吗？'},
 'The Lasso is a linear model that estimates sparse coefficients.'),null);
 for(const [field,value] of [
  ['heading','本节核心内容'],['heading','这个模型'],['explain','Estimate the price from features.'],
  ['explain','这个方法可以用于解决上述两个问题。'],['explain','它预测的价格可以是连续变化的金额。'],
  ['explain','回归很重要，要在实际应用中掌握这一概念。'],['explain','需要仔细观察并认真分析之后再做选择。'],
  ['application','What happens when prices change?'],['application',housing.explain],
  ['application','请结合实际情况灵活运用。'],['application','请自行思考并完成练习。']
 ])assert.ok(lessonIssue({...housing,[field]:value},text),value);
});

test('deleting punctuation, truncating an excerpt and adding framing do not create an explanation',()=>{
 const paragraph='估算房价时可以根据房屋面积、房龄等信息预测成交价格。';
 const source='一个新情境是估算一套房屋的价格。'+paragraph+'这种任务要求预测连续的数值量。';
 for(const copy of [paragraph,paragraph.replace(/[、。]/gu,''),paragraph.split('').join('\u200b'),
  '举例来说，'+paragraph+'由此可见任务的重点。','估算房价时可以根据房屋面积和房龄等信息预测成交价格。']){
  for(const field of ['explain','application'])assert.match(lessonIssue({...housing,[field]:copy},source),/照抄/u);
 }
 const english='Linear models predict a continuous value from a combination of inputs.';
 assert.match(lessonIssue({...housing,explain:'回归要点可以用一句话来说明：Linear models predict a continuous value。'},english),/照抄/u);
 assert.equal(lessonIssue(detection,precision),null,'mathematical notation can be repeated accurately');
});

test('assignments, ranges, model names and indexes do not trigger an invented derivation',()=>{
 for(const example of [String.raw`\(\ell_1\)-norm and \(\ell_2\)-norm.`,'采用 L1、L₂ 或 ℓ₁ 惩罚。',
  '1970-1977 年的研究，见图 2.6.2。','2024/05/20 修订版','F₁、x₂ 和 x_3 是标签。',String.raw`\(F_\beta\), \(F_1\).`,
  'K-fold cross-validation. 通常取 K = 5 或 K = 10。','建筑面积为 70 平方米。',
  'The strength α ≥ 0 controls shrinkage.','normalize=False, One-vs-Rest, Elastic-Net.'])
  assert.equal(needsDerivation(example),false,example);
 for(const example of [precision,recall,'TP/(TP+FP)','tp/(tp+fp)','k − 1 folds','训练集有 K-1 折。','x²','x^{2}','10 − 1 = 9',
  '误差求平方后相加','残差平方和','residual sum of squares','欧氏范数平方惩罚',
  String.raw`\(\|\mathbf{w}\|_2^2\)`,String.raw`\frac{TP}{TP+FP}`])
  assert.equal(needsDerivation(example),true,example);
});

test('every stage must have independent content including the intermediate reasoning',()=>{
 const check=derivation=>lessonIssue({...detection,derivation},precision);
 assert.match(check(null),/推导/u);
 for(const field of Object.keys(detection.derivation)){
  for(const part of [undefined,'','略','略去细节','推导过程省略',detection.derivation[field==='start'?'step':'start']])
   assert.match(check({...detection.derivation,[field]:part}),/推导/u,field);
 }
 for(const step of ['根据公式即可得出结果','代入公式即可','通过计算即可得出结论','TP/(TP+FP)'])
  assert.match(check({...detection.derivation,step}),/推导/u,step);
 assert.match(check({...detection.derivation,symbols:'TP 表示真正例数'}),/符号/u);
 assert.equal(check({...detection.derivation,result:'真正例占全部预测正例的比例就是精确率'}),null);
});

test('five populated fields cannot replace a ratio, a fold subtraction or a penalty calculation with a slogan',()=>{
 const both=recall+precision;
 const derivation={...detection.derivation,symbols:'TP 为真正例，FP 为误报，FN 为漏报',
  start:'预测正例为 TP+FP，实际正例为 TP+FN',
  step:'分子都是 TP，分别除以预测正例数和实际正例数',
  result:'精确率为 TP/(TP+FP)，召回率为 TP/(TP+FN)'};
 const check=result=>lessonIssue({...detection,derivation:{...derivation,result}},both);
 assert.equal(check(derivation.result),null);
 for(const result of ['所以分类效果更好','召回率和精确率都反映分类效果。','精确率为 TP，召回率也为 TP',
   '精确率等于真正例所占比例','精确率为 TP/(TP+FP)','精确率为 TP/(TP+FN)，召回率为 TP/(TP+FP)'])
  assert.match(check(result),/分母/u,result);
 const folds={heading:'留出验证集',explain:'每轮用不同样本验证，能观察模型对未参与训练的数据表现如何。',
  application:'一共要轮换几次才能让每折都参与验证？',
  derivation:{condition:'样本被分为若干折',symbols:'K 为总折数',start:'从现有 K 折中选择数据',
   step:'从样本中取出验证集，再用剩余样本训练',result:'验证集用于检查模型效果'}};
 const source='将数据分成 K 折，每次在 K-1 折上训练，留出的那一折用于验证。';
 assert.match(lessonIssue(folds,source),/留出折数/u);
 folds.derivation.step='每轮留出一折作为验证集，再用剩余样本训练';
 assert.equal(lessonIssue(folds,source),null);
 assert.match(lessonIssue(folds,'在训练时加入关于权重范数平方的惩罚项。'),/平方/u);
});

test('check both sides of a ratio and keep each denominator attached to its own named metric',()=>{
 const both=recall+'和'+precision;
 for(const valid of ['精确率=TP/(TP+FP)','查准率为 TP ÷ (FP + TP)','召回率=TP/(TP+FN)',
  '精确率的分母为 FP+TP','召回率的分母由 TP 和 FN 构成',
  String.raw`查全率为 \frac{\mathrm{TP}}{\mathrm{TP}+\mathrm{FN}}`])
  assert.equal(lessonFormulaConflict(valid,both),false,valid);
 for(const invalid of ['精确率=TP/(TP+FN)','查全率为 TP/(TP+FP)','召回率为 TP/(TP+TN)',
  '精确率的分母为 TP+FN','召回率的分母由 FP 和 TP 构成',
  '精确率为 TP/TP+FP','精确率为 FP/(TP+FP)','精确率为 TP/(TP-FP)',
  '召回率为 TP/(TP+FP)，精确率为 TP/(TP+FN)'])
  assert.equal(lessonFormulaConflict(invalid,both),true,invalid);
 for(const field of ['condition','symbols','start','step','result']){
  const derivation={...detection.derivation,[field]:detection.derivation[field]+'，分母为 TP+FN'};
  assert.match(lessonIssue({...detection,derivation},precision),/分母/u,field);
 }
 for(const field of ['heading','explain','application'])
  assert.match(lessonIssue({...detection,[field]:detection[field]+'精确率为 TP/(TP+FN)'},precision),/分母/u);
});

test('norms, powers, training fold counts and explicit measurements cannot silently switch',()=>{
 for(const source of [String.raw`The penalty uses an \(\ell_2\)-norm.`,'使用欧氏范数。','惩罚为 ‖w‖₂²。','系数的二范数。']){
  for(const valid of ['采用 L2 惩罚','惩罚为 ℓ₂ 范数','约束系数的二范数'])assert.equal(lessonFormulaConflict(valid,source),false,source);
  for(const invalid of ['L1 范数','L₁ 惩罚','L_{1} 正则化','‖w‖₁','约束系数的一范数'])assert.equal(lessonFormulaConflict(invalid,source),true,invalid);
 }
 for(const [source,wrong] of [['K − 1','K + 1'],['k-1','K - 2'],['y=x^2','y=x³'],['y=x²','y=x₂'],['x²','x2'],['‖w‖₂²','‖w‖₂³']])
  assert.equal(lessonFormulaConflict(wrong,source),true,source);
 const source=text+'课程共 64 学时。';
 assert.match(lessonIssue({...housing,application:'如果课程共 40 学时，可以安排几次练习？'},source),/数值/u);
});

test('a set difference can identify the held-out fold only with matching source symbols',()=>{
 const source=String.raw`交叉验证把数据分成 K 折，在 K-1 折 \(\mathcal{D} \setminus \mathcal{D}_i\) 上训练。`;
 const folds={heading:'K折交叉验证估计泛化',explain:'把样本分折后轮流留一折验证，可以让每个样本既参与训练又接受检验，从而更稳地估计泛化误差。',
  application:'样本少时用5折比较模型。',
  derivation:{condition:'数据可随机分成K个等大折，且每轮独立训练评估。',symbols:'K为折数，𝒟为数据集，𝒟ᵢ为第i折，i为轮次编号。',
   start:'将𝒟划分为𝒟₁,…,𝒟_K。',result:'得到K个验证结果，可综合判断泛化能力。'}};
 function check(expression){
  const step='第i轮用'+expression+'训练，再在𝒟ᵢ上算验证损失。';
  return lessonIssue({...folds,derivation:{...folds.derivation,step}},source);
 }
 for(const valid of ['𝒟\\𝒟ᵢ','D∖D_i','D \\setminus D_{i}','K−1折'])assert.equal(check(valid),null,valid);
 for(const wrong of ['𝒟ᵢ\\𝒟','D∖D_j','D∖T_i','D∪D_i','D∖D','K−2折'])assert.ok(check(wrong),wrong);
});

test('F1 is an inline classifier metric, not a general rule for subscripts',()=>{
 const source='The F-measure (F_1) is a harmonic mean of precision and recall.';
 for(const notation of ['F1','F₁','F_1','F_{1}'])
  assert.equal(lessonFormulaConflict('误报和漏报都重要时看'+notation+'。',source),false,notation);
 for(const wrong of ['F2','F_2','F¹'])assert.equal(lessonFormulaConflict(wrong,source),true,wrong);
 assert.equal(lessonFormulaConflict('F1','矩阵元素为 F_1。'),true);
 assert.equal(lessonFormulaConflict('x2','计算精确率时的变量为 x₂。'),true);
});

test('a second clipped ratio cannot hide behind a valid first ratio or a verbal conclusion',()=>{
 const start='召回率=TP/(TP+FN)，精确率=TP/(TP+FP)';
 const result='召回率高表示少漏检，精确率高表示少误报。';
 const both='只有当类别均衡且所有错误代价相同时，原始准确率才合适。'+recall+precision;
 const derivation={condition:'二分类且已知TP、FP、FN。',symbols:'TP为真正例，FP为假正例，FN为假反例。',
  start,step:'前者看找全正例，后者看判成正例的可靠性。',result};
 const check=(change={},explain=detection.explain)=>lessonIssue({...detection,explain,derivation:{...derivation,...change}},both);
 assert.equal(check(),null);
 assert.equal(check({step:start,start:derivation.step}),null);
 for(const broken of [start.slice(0,-1),start+')',start.slice(0,-7),'精确率=TP/']){
  assert.equal(lessonFormulaConflict(broken,both),true,broken);
  assert.match(check({start:broken,result:'因此'+start}),/括号|分母/u);
 }
 assert.match(check({start:'召回率=TP/(TP+FN)'}),/分母/u);
 assert.match(check({result:'召回率和精确率都反映分类效果。'}),/分母/u);
 assert.match(check({result:'精确率反映误报，召回率也反映误报。'}),/分母/u);
 const condition='准确率只在类别均衡且误判代价相近时可靠；类别稀少时，精确率和召回率更能暴露漏检与误报。';
 assert.match(check({},condition),/相同/u);
 assert.equal(check({},condition.replace('相近','相同')),null);
});

test('symbolic nonzero conditions bind every denominator even with just one Chinese character',()=>{
 const both=recall+precision;
 const lesson={heading:'分类评估要看精确率和召回率',explain:'类别不均衡时，准确率会被多数负例掩盖，所以要拆成找全正例和判对正例两类指标。',
  application:'若疾病很少见，模型总说没病也可能高准确率，但召回率会很差。'};
 const derivation={symbols:'TP：真阳性；FN：假阴性；FP：假阳性。',start:'先分别统计正例命中、漏报和误报。',
  step:'共同分子都用TP，再按不同分母归一化。',result:'召回率=TP/(TP+FN)，精确率=TP/(TP+FP)。'};
 const check=condition=>lessonIssue({...lesson,derivation:{...derivation,condition}},both);
 for(const condition of ['TP+FN≠0且TP+FP≠0。','(FP+TP)>0，(FN+TP)!=0','0 < TP+FN 且 0≠TP+FP',
   'TP+FN 和 TP+FP 均非零','TP+FN与TP+FP都不为零','TP+FN和TP+FP都不为0，且讨论正类检测。',
   '预测正例与实际正例的数量均不为零。'])
  assert.equal(check(condition),null,condition);
 for(const condition of ['TP+FN≠0','TP+FN≠0且TP+FN≠0','TP+FN≠0或TP+FP≠0','TP+FN≠0且TP+FP=0',
   'TP+FN为0和TP+FP都不为0，且讨论正类检测。','TP+FN不为0，且讨论正类检测。','TP+FN和TP+FP都为0，且讨论正类检测。',
   '要求TP+FN等于零且TP+FP≠0','TP+FN且TP+FP≠0','TP+FN≥0且TP+FP≠0','TP+FN≠0且TP+TN≠0','TP+FN≠01且TP+FP≠0'])
  assert.match(check(condition),/分母/u,condition);
 const single=condition=>lessonIssue({...detection,derivation:{...detection.derivation,condition}},precision);
 assert.equal(single('TP+FP≠0'),null);
 assert.match(single('TP+FP=0'),/分母/u);
 assert.match(single('TP+FN≠0'),/分母/u);
});

test('leave-one-out equivalence must agree across the explanation and the final result',()=>{
 const evidence='KFold uses k folds. If k = n, this is equivalent to the Leave One Out strategy. Train on k - 1 folds.';
 const lesson={heading:'KFold的训练与测试',application:'数据量不大时，可把每组都轮流当测试折，比较平均表现。',
  derivation:{condition:'样本数允许尽量均分，k≥2。',symbols:'k：折数；k−1：训练折数；留出折：测试折。',
   start:'先把全部样本分成k组。',step:'每轮取k−1组学习，剩下1组做检验。',result:'当k=n时，等价于Leave One Out策略。'}};
 const check=end=>lessonIssue({...lesson,explain:'KFold把样本分成k组，反复用k−1组训练、1组测试，'+end},evidence);
 for(const end of ['若k=n可近似留一法。','当折数等于样本数时，近似于留一法。','K = n时接近Leave-One-Out。'])
  assert.match(check(end),/等价/u,end);
 for(const end of ['若k=n等价于留一法。','k=n时并非近似留一法，而是完全相同。','k<n时划分的组大小可近似相等。'])
  assert.equal(check(end),null,end);
});

const book='local-data/studio-semantic-books/paired.json';
test('paired source excerpts distinguish examples and penalties from symbols and labels',{
 skip:!existsSync(book)&&'Local paired books unavailable'
},()=>{
 const {sources}=JSON.parse(readFileSync(book,'utf8'));
 assert.deepEqual(sources.flatMap(({text},i)=>needsDerivation(text)?[i+1]:[]),[2,3,4,5,6,10]);
 for(const {section,text} of sources)assert.equal(lessonFormulaConflict(text,text),false,section);
});
