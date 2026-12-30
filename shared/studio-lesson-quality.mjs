import {diceCoefficient} from 'dice-coefficient';
import {bigram,nGram,trigram} from 'n-gram';
import {studioEvidenceConflict} from './studio-evidence.mjs';

const key=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const han=s=>s.match(/\p{Script=Han}/gu)?.length??0;
const phrases=nGram(20);
function copied(text,source){
 const line=key(text);
 if(line.length<6)return false;
 if(source.includes(line)||diceCoefficient(line,source)>=0.82)return true;
 // Padding a lifted paragraph can defeat a whole-string similarity score.
 // Don't treat a repeated identifier or necessary equation as a paragraph.
 if(phrases(line).some(p=>han(p)>=10&&source.includes(p)))return true;
 const latin=text.match(/[a-z]+(?:\s+[a-z]+){3,}/giu)??[];
 if(latin.some(p=>p.length>=24&&source.includes(key(p))))return true;
 const parts=trigram(line);
 return parts.filter(p=>source.includes(p)).length>=0.8*parts.length;
}

// Preserve the distinction between a power, an index and a plain number
// before compatibility folding. Only unwrap simple TeX atoms.
function math(text){
 return text.replace(/[₀-₉]+/gu,n=>'_'+n).replace(/[⁰¹²³⁴-⁹]+/gu,n=>'^'+n)
  .normalize('NFKC').replace(/\p{Cf}|\\[()[\]]/gu,'')
  .replace(/\\(?:textrm|mathrm|text|mathbf|mathit)\{([A-Za-z]+)\}/gu,'$1')
  .replace(/\b(?:tp|fp|tn|fn)\b/giu,t=>t.toUpperCase())
  .replace(/([_^])\{(\d+)\}/gu,'$1$2')
  .replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/gu,'($1)/($2)')
  .replace(/\(([A-Za-z]+)\)(?=\s*\/)/gu,'$1')
  .replace(/\\ell(?![a-z])/gu,'L').replace(/\\\||\|\||∥/gu,'‖')
  .replace(/[−–]/gu,'-').replace(/\\(?:times|cdot)(?![a-z])|[×⋅]/gu,'*')
  .replace(/\\div(?![a-z])|÷/gu,'/');
}

// Binary operations require two operands. A bare assignment such as K=5,
// a date range, a subscript or the hyphen in K-fold is not a calculation.
function operations(text){
 const pairs=[];
 const expression=text.replace(/\b[12]\d{3}\s*[-/]\s*\d{1,4}(?:[-/]\d{1,2})?\b/gu,' ');
 for(const m of expression.matchAll(/((?<![\w.])(?:[A-Za-zΑ-Ωα-ω]+(?:_\d+)?|\d+(?:\.\d+)?)|‖(?:_[12])?|\))\s*([-+*/^])\s*(?=\(?\s*([A-Za-zΑ-Ωα-ω]+(?:_\d+)?|\d+(?:\.\d+)?))/gu)){
  const [,a,op,b]=m;
  if([a,b].some(t=>/^[A-Za-z]{2}/u.test(t)&&!/^[A-Z]{2,5}$/u.test(t)))continue;
  if(op==='-'&&/^\d/u.test(b)&&/^[A-Z]{2,}$/u.test(a))continue;
  pairs.push([a.toLowerCase(),op,b.toLowerCase()]);
 }
 return pairs;
}
const square=/平方(?![米厘千公])|\^2\b|二次方|自乘|\bsum of squares\b|\bsquared (?:norm|error|loss|penalty)\b/iu;
export function needsDerivation(evidence){
 const text=math(evidence);
 return operations(text).length>0||square.test(text)||/\\(?:[dt]?frac|sqrt|sum|prod|int)(?![a-z])|[∑∏∫√]|求和|相除|除以|乘以/iu.test(text);
}

function norms(text){
 // A pair of indexed losses in an inequality can be mistaken for norm
 // names. Only disambiguate the pair in the presence of the corresponding
 // squared-norm comparison. Keep explicit norm names and penalties.
 const compared=/‖[^‖]+‖_?2\^2\s*[<>]\s*‖[^‖]+‖_?2\^2/u.test(text)?
  text.replace(/(?<![\w])L_([12])\s*[<>]\s*L_(?!\1)[12](?![\w]|范数|惩罚|正则)/gu,''):text;
 const s=compared.replace(/欧氏范数|euclidean norm|[二2]阶?范数/giu,' L2').replace(/[一1]阶?范数/gu,' L1');
 return new Set(Array.from(s.matchAll(/(?:(?<![a-z0-9])L|‖)\s*_?\s*([12])(?!\d)/giu),m=>m[1]));
}

// Keep the association when the same sentence defines both metrics. The
// union of symbols {TP,FP,FN} cannot distinguish two swapped denominators.
const precision=/精确率|查准率|\bprecision\b/iu;
const recall=/召回率|查全率|\brecall\b/iu;
function ratios(text){
 const result=[];
 for(const match of text.matchAll(/\b(TP|FP|TN|FN)\s*\/\s*(\([^()]*\)|\w+)|分母(?:是|为|取|等于|由|:)?\s*\(?\s*((?:TP|FP|TN|FN)\s*(?:\+|和|与)\s*(?:TP|FP|TN|FN))/giu)){
  const prefix=text.slice(0,match.index).split(/[。;!?\n]/u).at(-1);
  const name=prefix.match(/精确率|查准率|召回率|查全率|\b(?:precision|recall)\b/giu)?.at(-1);
  const metric=name?precision.test(name)?'precision':'recall':'';
  const denominator=(match[2]??match[3]).toUpperCase().replace(/\s+/gu,'').replace(/^\((.*)\)$/u,'$1').replace(/[和与]/gu,'+');
  const terms=denominator.split('+').sort().join('+');
  result.push({metric,numerator:match[1]?.toUpperCase(),terms});
 }
 return result;
}

// A clipped denominator can otherwise disappear from the ratio matches
// while the complete first ratio makes the line look well-formed.
function brokenRatio(text){
 if(!/\b(?:TP|FP|TN|FN)\s*\//u.test(text))return false;
 let depth=0;
 for(const ch of text){
  if(ch==='(')depth++;
  if(ch===')'&&--depth<0)return true;
 }
 return depth!==0||/\b(?:TP|FP|TN|FN)\s*\/(?!\s*(?:\(|[A-Z]))/u.test(text);
}

// Match a full set minus its indexed fold. Compare the symbols and index
// to the source before accepting this in place of an explicit K−1 count.
function heldOutFolds(text){
 const normalized=math(text.replace(/ᵢ/gu,'_i')).replace(/\\mathcal\{([A-Z])\}/gu,'$1')
  .replace(/\\(?:smallsetminus|setminus|backslash)\b/gu,'∖');
 return Array.from(normalized.matchAll(/(?<!\w)([A-Z])\s*[∖\\]\s*\1_\{?([a-z])\}?(?!\w)/gu),
  m=>m[1]+'_'+m[2]);
}

// A direct conflict check, not an algebra solver or a proof of equivalence.
// A verbal explanation need not reproduce every formula in its quotation.
export function lessonFormulaConflict(content,evidence){
 const claim=math(content),source=math(evidence);
 if(brokenRatio(claim))return true;
 const cited=norms(source);
 if([...norms(claim)].some(n=>!cited.has(n)))return true;
 const reference=ratios(source);
 if(reference.length&&ratios(claim).some(c=>!reference.some(r=>r.terms===c.terms&&
  (!r.numerator||!c.numerator||r.numerator===c.numerator)&&(!r.metric||!c.metric||r.metric===c.metric))))return true;
 // F1 is the usual inline spelling of F₁ in classifier evaluation.
 // Never drop arbitrary indexes such as x₂ or confuse F¹ with F₁.
 const metric=/(?:精确率|召回率|查准率|查全率|调和平均|F值|\b(?:precision|recall|F[- ]?(?:measure|score)|harmonic mean)\b)/iu.test(source);
 const indexed=s=>Array.from(s.matchAll(/(?<!\w)(?!L)[a-zα-ω][_^]?\d+(?!\w)/giu),
  m=>metric&&m[0]==='F1'?'F_1':m[0]);
 const indices=indexed(source);
 if(indexed(claim).some(t=>!indices.includes(t)&&indices.some(u=>u[0]===t[0]&&/[_^]/u.test(u))))return true;
 const original=operations(source);
 return operations(claim).some(([a,op,b])=>{
  if(reference.length&&op==='/'&&/^(?:tp|fp|fn|tn)$/u.test(a))return false;
  const same=original.filter(([x])=>x===a);
  return same.length>0&&!same.some(([,sign,y])=>sign===op&&y===b);
 });
}

const referent=/^(?:它|他们|上述|前述|上文|前文|如上|如图|见图|图中|其中|前者|后者|这里|这(?:些|个|种|一|两|是|样)|该(?:方法|模型|算法|指标|公式|函数|工具|问题|步骤)|此(?:方法|模型|算法|处|时))|(?:这|上述|以上)[两二三四五六七八九十\d]+[种个项类点条]?(?:问题|情况|条件|假设|步骤|情形)/u;
const generic=/^(?:核心|基础|基本|主要|重要|本章|本节|关键|知识|学习|相关|课程|内容|原理|方法|概念|模型|示例|要点|应用|讲解|总结|重点|知识点|复习|\d)+$/u;
const filler=/(?:很重要|非常重要|至关重要|加深理解|灵活运用|举一反三|结合实际|实际问题|根据情况|本节内容|掌握[了好]?这一|认真学习|自行思考|自行练习|请复习|复习本节|^(?:略去|省略|同上)|待补充|答案略|如上所述|由上可知|代入公式即可|推导过程|得[到出](?:结果|结论))/u;

// Allow the same ratio in words, but a claim about the model's performance
// does not explain which population the numerator was divided by.
function explainsRatio(r,result,work){
 const includesRatio=line=>ratios(line).some(c=>c.numerator===r.numerator&&c.terms===r.terms&&
  (!r.metric||c.metric===r.metric));
 if(includesRatio(result))return true;
 if(r.numerator!=='TP'||!['FP+TP','FN+TP'].includes(r.terms))return false;
 const predicted=r.terms==='FP+TP';
 const name=predicted?precision:recall;
 const population=predicted?/(?:预测|判定?|报告|报出)(?:为|的)?正|TP\s*\+\s*FP/iu:
  /(?:实际|真实|所有|全部)(?:为|的)?正|TP\s*\+\s*FN/iu;
 const error=predicted?/误报|误判为正|查准|假阳性|假正例|FP/iu:/漏报|漏检|遗漏|查全|假阴性|假负例|FN/iu;
 return result.split(/[。,;!?]/u).some(line=>name.test(line)&&(
  // The calculation can precede a verbal interpretation in the result.
  work.some(includesRatio)&&(error.test(line)||population.test(line))||
  population.test(line)&&/占|比例|分母|除以|比重/u.test(line)&&/TP|真正例|真阳性|判对|正确|命中/iu.test(line)));
}
// A short formula can state the entire precondition. If a denominator
// is named explicitly, verify each required sum, not just the last ≠0.
function ratioCondition(condition,reference){
 const expected=new Set(reference.map(r=>r.terms));
 if(!expected.size)return;
 const text=math(condition).replace(/\s+/gu,'').replace(/\\neq?|!=/gu,'≠').replace(/零/gu,'0');
 const sums=[...text.matchAll(/\b(?:TP|FP|TN|FN)\+(?:TP|FP|TN|FN)\b/gu)];
 if(!sums.length)return;
 if(/或|∨|‖|\bOR\b/iu.test(text))return false;
 const seen=new Set();
 const positive=/^\)?(?:均|都|皆|必须|须)?(?:≠0|>0|≥1|(?:不为|不等于|大于|非)0)(?!\d|\.\d)/u;
 let collective=false;
 for(let i=sums.length-1;i>=0;i--){
  const m=sums[i];
  const terms=m[0].split('+').sort().join('+');
  if(!expected.has(terms))return false;
  const after=text.slice(m.index+m[0].length,sums[i+1]?.index),before=text.slice(0,m.index);
  // “TP+FN 和 TP+FP 均非零” shares a predicate, “TP+FN 且 TP+FP≠0” does not.
  const shared=collective&&/^\)?(?:和|与|、|,|以及)\(?$/u.test(after);
  if(!shared&&!positive.test(after)&&!/(?<![\d.])(?:0[<≠]|1≤)\(?$/u.test(before))return false;
  collective=shared||/^\)?(?:均|都|皆)/u.test(after);
  seen.add(terms);
 }
 return expected.size===seen.size;
}

// Only newly generated layers use these admission rules. Do not reject
// an archived, already settled V1 lesson when restoring its projection.
export function layeredDerivationIssue(lesson,evidence){
 const d=lesson.derivation;
 if(!d)return;
 const source=math(evidence);
 const reference=ratios(source).filter(r=>r.numerator==='TP'&&['FP+TP','FN+TP'].includes(r.terms));
 if(reference.length){
  if(/分母(?:分别|仅|只|是|为|统计|计算)*(?:漏报|误报|漏检|假阳性|假阴性)(?:数|量|与|和|、|[，。；]|$)/u.test(d.step))
   return '分母应统计实际或预测正例总数，不能只统计漏报或误报';
  if(/(?:类别|两类|样本)(?:均衡|平衡)/u.test(d.condition)&&!/(?:无须|不必|不要求|无需)/u.test(d.condition))
   return '请分开准确率的适用条件和比率的计算条件，召回率与精确率无需类别均衡';
  // Check complete sums first, then look for individual counts wrongly
  // described as denominators. A count can be zero even when both ratios exist.
  const single=math(d.condition).replace(/\s+/gu,'').replace(/零/gu,'0').replace(/\\neq?|!=/gu,'≠')
   .replace(/\b(?:TP|FN|FP)\+(?:TP|FN|FP)\b/gu,'总数');
  if(ratioCondition(d.condition,reference)===false||
     /(?:TP|FN|FP)(?:分别|均|都|皆|各|需|须|必须|应|为|是|作)*(?:分母|≠0|>0|≥1|非0|不(?:能|可|得)?为0|大于0|不等于0|为正)/u.test(single)||
     /分母(?:是|为|取|分别|:)*(?:TP|FP|FN)|0(?:<|≠)(?:TP|FP|FN)/u.test(single))
   return '非零条件针对每个分母的和，不能把 TP、FP 或 FN 单独当作分母或要求各项非零';
 }
 if(!/欧氏范数(?:的)?平方|(?:L_?2|二)范数(?:的)?平方|squared (?:euclidean|L2) norm|‖[^‖\n]+‖_?2\^2/iu.test(source))return;
 if(/固定\s*[λα]\s*>\s*0[。.]?$/u.test(d.condition)&&!/(?:原损失|误差|拟合损失|基础损失)/u.test(d.condition))
  return '比较总损失时请同时说明原损失相同和惩罚强度固定为正';
 const work=math([d.condition,d.symbols,d.start,d.step,d.result].join('\n'))
  .replace(/[ \t]+/gu,'').replace(/\\lambda/gu,'λ').replace(/\\alpha/gu,'α').replace(/零/gu,'0');
 // A bare additive norm silently chooses unit strength. A qualitative
 // “原损失+惩罚项” does not specify a coefficient and should remain valid.
 const unit=/(?:λ|α|惩罚强度|惩罚系数)(?:固定|取|设为|为|等于|=)+1(?:\.0+)?(?![.\d])/u;
 if(/(?:\+|惩罚项=)\(?‖[^‖\n]+‖(?:_?2)?\^2(?!\)?\*?[λα])/u.test(work)&&!unit.test(work)&&!unit.test(source))
  return '原文未指定单位惩罚系数，请保留惩罚系数，或用“原损失+惩罚项”讲解';
 if(/(?:更强收缩|收缩越强)(?:更占优|越好|更好)|参数更平滑|更平滑的参数/u.test(d.result))
  return '光滑描述的是惩罚项，不能推断参数更平滑或收缩越强越好，请比较固定原损失时的惩罚大小';
 const strict=/[<>](?!=)|[更较越][大小高低优重轻强弱]|高于|低于|优于|大于|小于/u;
 const positive=/(?:λ|α|惩罚强度|惩罚系数)(?:相同|固定|不变|相等|且|并|为|取|是|严格|均|都)*(?:>\d|大于0|正(?!则)|[=≥](?:[1-9]|0\.\d*[1-9]))|0<[λα]|正(?:的)?惩罚(?:强度|系数)/u;
 if(/[λα]/u.test(work)&&strict.test([d.step,d.result,lesson.explain,lesson.application].join('\n'))&&!positive.test(work))
  return '严格比较总损失须固定原损失，并限定同一正惩罚系数，例如 λ>0，仅说系数相同不够';
}

// The generic operator scan deliberately skips ordinary words (e.g.
// "cross-validation"). A matrix product like Xw can still be a complete
// operand when both the quote and the symbol definitions use that name.
function definedDifference(start,symbols,evidence){
 // A residual may have a left-hand name and a common sample index.
 // Remove only matching indices and verify any explicit intercept.
 let expression=math(start);
 if(/residual sum of squares|残差平方和/iu.test(evidence)){
  const indexed=start.replace(/\s/gu,'').match(/^r(ᵢ|_i)[=＝]y\1[-−－]\((Xw)[＋+]b\)\1[。.]?$/u);
  if(indexed&&/\bb\s*(?:为|表示|代表|是)截距/u.test(symbols)&&/intercept|截距/iu.test(evidence))
   expression='y-Xw';
  expression=expression.replace(/^\s*r\s*=\s*/u,'');
  if(/^y\s*-\s*ŷ[。. ]?$/u.test(expression)&&
     /y\s*(?:为|表示|代表|是)(?:实际|真实|观测)/u.test(symbols)&&/ŷ\s*(?:为|表示|代表|是)(?:线性)?预测/u.test(symbols))return true;
 }
 const parts=expression.match(/^\s*([A-Za-z]{1,6})\s*-\s*([A-Za-z]{1,6})\s*[。. ]?$/u);
 if(!parts||parts[1]===parts[2])return false;
 const names=t=>new Set(math(t).match(/\b[A-Za-z]+\b/gu));
 const defined=names(symbols),quoted=names(evidence);
 return parts.slice(1).every(s=>defined.has(s)&&quoted.has(s));
}

export function derivationIssue(derivation,evidence){
 if(!derivation)return needsDerivation(evidence)?'含运算的引文缺少推导步骤':null;
 const {condition,symbols,start,step,result}=derivation;
 const fields=[condition,symbols,start,step,result];
 if(fields.some(t=>!t?.trim()||filler.test(key(t)))||new Set(fields.map(key)).size!==5||
    han(symbols)<2||han(step)<5||han(result)<3||
    han(start)<2&&!needsDerivation(start)&&!definedDifference(start,symbols,evidence))
  return '推导需分别说明前提、符号含义、起点、中间理由与结论';
 const source=math(evidence),terms=new Set(math(symbols).toUpperCase().match(/\b[A-Z]+\b/gu));
 const reference=ratios(source).filter(r=>r.numerator);
 const nonzero=ratioCondition(condition,reference);
 if(nonzero===false)return '推导前提需逐项保证原式分母非零';
 if(!nonzero&&han(condition)<3)return '推导需说明适用前提';
 const required=new Set(source.match(/\b(?:TP|TN|FP|FN)\b/gu));
 const folds=/\bK\s*-\s*1\b/iu;
 if(folds.test(source))required.add('K');
 if([...required].some(t=>!terms.has(t))||han(symbols)<2*required.size)return '推导需要解释原式中各符号的含义';
 const lines=[start,step,result].map(math);
 if(fields.some(line=>brokenRatio(math(line))))return '推导中的分母或括号不完整';
 if(reference.some(r=>!explainsRatio(r,lines[2],lines.slice(0,2))))
  return '推导结论需要保留指标对应的分子、分母和含义';
 const work=lines.join('\n');
 if(folds.test(source)&&!folds.test(work)&&!/(?:留出?|扣除|减去|取出|抽出)(?:其中)?[一1]折/u.test(work)&&
    !heldOutFolds([start,step,result].join('\n')).some(fold=>heldOutFolds(evidence).includes(fold)))
  return '推导需说明总折数与留出折数的关系';
 if(square.test(source)&&!square.test(work))return '推导需保留原文中的平方运算';
 for(const line of [step,result]){
  const support=[evidence,...fields.filter(t=>t!==line)].map(key);
  if(!needsDerivation(line)&&!bigram(key(line)).some(p=>support.some(s=>s.includes(p))))
   return '推导中的中间理由和结论需要关联已知量或原式';
 }
 return null;
}

export function lessonIssue(lesson,evidence,passages=[evidence]){
 const {heading,explain,application,derivation}=lesson;
 if(!key(heading)||generic.test(key(heading)))return '标题需要点明讲解对象';
 if([heading,explain,application].some(t=>referent.test(key(t))))return '请写明具体对象，避免依赖前文或图表的指代';
 if(han(explain)<10||han(application)<6)return '请用中文写出具体讲解和应用或学习检查';
 const source=key(evidence);
 // Check every supplied passage for copying. Only the selected evidence
 // may support factual, measurement and mathematical claims below.
 if(passages.some(s=>[explain,application].some(t=>copied(t,key(s)))))return '讲解和应用不能照抄或截取原文';
 if([explain,application].some(t=>filler.test(key(t)))||diceCoefficient(key(explain),key(application))>=0.82||
    key(explain)===key(heading)||key(application)===key(heading))return '请分别写出具体原理和应用，避免空泛或重复表述';
 // A Chinese translation need not share characters with an English source.
 if(han(evidence)>=6&&!bigram(key(explain)).some(t=>source.includes(t)||key(heading).includes(t)))
  return '讲解需要说明标题或引文中的具体对象';
 const issue=derivationIssue(derivation,evidence);
 if(issue)return issue;
 const claims=[heading,explain,application,...Object.values(derivation??{})];
 if(/(?:错误|误判|错分|误报|分类)代价(?:都|均|完全)?相[同等]/u.test(evidence)&&
    claims.some(t=>/(?:错误|误判|错分|误报|分类)代价(?:基本相同|相近|相似|大致相等|差不多)/u.test(t)))
  return '讲解将错误代价相同的条件放宽为相近';
 // K-fold with one sample per fold is exactly leave-one-out. A correct
 // result line cannot override a weaker claim earlier in the same lesson.
 const onePerFold=/(?:\bk\s*=\s*n\b|\bn\s*=\s*k\b|折数(?:等于样本(?:总)?数|与样本(?:总)?数相同))/iu;
 const original=math(evidence);
 if(onePerFold.test(original)&&/(?:equivalent to(?: the)? Leave[- ]One[- ]Out|等价于留一法)/iu.test(original)&&
    claims.some(t=>math(t).split(/[。;!?]/u).some(s=>onePerFold.test(s)&&
     /(?<!不是|并非)(?:近似|接近|近乎|大致相当于|类似)(?:于|等价于|等于)?(?:留一法|Leave[- ]One[- ]Out|LOO)/iu.test(s))))
  return '折数等于样本数时与留一法等价，不能说成近似';
 if(claims.some(t=>studioEvidenceConflict(t,evidence)))return '讲解中的数值或单位与引文不符';
 if(claims.some(t=>lessonFormulaConflict(t,evidence)))return '讲解中的公式、分母或范数与引文不符';
 return null;
}

// Test an explicit sign claim against the lesson's own subtraction order.
// No assumed sign convention for an unnamed difference or for its square.
function residualConflict(d,text){
 if(!d)return false;
 const normalize=s=>math(s).replace(/\s+/gu,'')
  .replace(/(?:观测|真实|实际)(?:目标)?值?|(?<![a-z])y(?![a-z])/gu,'观测')
  .replace(/(?:线性)?预测(?:目标)?值?|Xw|ŷ/gu,'预测');
 const work=normalize([d.start,d.step,d.result].join('。'));
 const definition=work.match(/(?:残差(?:为|等于|是|=|:)|之差为)(观测|预测)(?:-|减去?)(预测|观测)/u);
 if(!definition||definition[1]===definition[2])return false;
 const pairs=normalize(text).matchAll(/(预测|观测)(?:比|高于|大于|超过|低于|小于)(观测|预测)([高大低小]?)[时，,则就的]*残差(?:就|应|会|应当)?(?:为|是|呈)(正|负)/gu);
 for(const [phrase,a,b,adj,sign] of pairs){
  if(a===b||phrase.includes('比')&&!adj)continue;
  const higher=/低于|小于/u.test(phrase)||/[低小]/u.test(adj)?b:a;
  if((higher===definition[1])!==(sign==='正'))return true;
 }
 return false;
}

// New admissions and teacher review share these checks. Previously settled
// records can still be reconstructed and inspected with their actual usage.
export function lessonClaimIssues(output){
 const issues=[];
 for(const lesson of output?.teaching?.lessons??[]){
  const {topic,explain,application,derivation:d}=lesson;
  const row=output.outline.find(t=>t.id===topic);
  if(!row)continue;
  const {evidence}=row;
  const check=(output.slides??[]).flatMap(page=>page.bullets.filter((_,i)=>page.bulletTopics?.[i]===topic)).join(' ');
  const fields=[row.heading,explain,application,...Object.values(d??{}),check];
  const report=issue=>issues.push({topic,issue});
  if(residualConflict(d,fields.join('。')))report('残差的正负与推导中的减法顺序相反');
  if(/One[- ]vs[- ]Rest/iu.test(evidence)&&!/One[- ]to[- ]Many/iu.test(evidence)&&
    fields.some(t=>/(?<!不是|并非|而非)一对多/u.test(t)))report('请区分一对其余分类和一对多关系');
  if(/\bmultinomial logistic regression\b/iu.test(evidence)&&!/\bpolynomial\b|多项式/u.test(evidence)&&
    fields.some(t=>/(?<!不是|并非|而非)多项式(?:形式|回归|逻辑回归|分类)/u.test(t)))
   report('多项逻辑回归被误译为多项式形式');
  if(/weighted harmonic mean|加权调和平均/iu.test(evidence)&&fields.some(t=>
   /F\s*(?:值|分数|指标|度量|β|_?beta)/iu.test(t)&&t.includes('调和平均')&&!/加权|权重|赋权|等权/u.test(t)))
   report('一般 F 指标的解释需保留加权条件');
  if(/(?:欧氏范数平方|squared (?:euclidean|L2) norm)/iu.test(evidence)&&
    [explain,application,check].some(t=>/(?:参数|范数|权重)[^。]{0,10}越[大小][^。]{0,8}总损失越/u.test(t)&&
     !/(?:原损失|拟合误差|基础损失|训练误差|残差平方和|拟合得)[^。]{0,12}(?:相同|不变|固定|相等|一致|一样)|(?:固定|相同|给定)[的了]?(?:原损失|拟合误差|基础损失|训练误差|残差平方和)/u.test(t)))
   report('比较总损失时需要固定原损失和惩罚强度');
  if(/residual sum of squares|残差平方和/iu.test(evidence)&&fields.some(t=>
    /(?:让|使|令)(?:拟合|回归|模型)?系数(?:取得?|达到|变得)最小/u.test(t)))
   report('最小二乘需要最小化残差平方和，不能改为最小化系数');
  if(/正例罕见|正类稀少/u.test(evidence)&&[explain,application,check].some(t=>
   /真负例[^。]{0,6}主导/u.test(t)&&!/(?:正[例类样本]+|阳性)[^。]{0,6}(?:少|罕见|低|稀有)|负[例类样本]+[^。]{0,6}(?:多|高|占优)/u.test(t)))
   report('真负例主导准确率的说明缺少正例稀少的前提');
 }
 return issues;
}
