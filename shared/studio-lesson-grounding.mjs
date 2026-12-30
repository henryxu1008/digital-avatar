import BigNumber from 'bignumber.js';
import {trigram,nGram} from 'n-gram';
import {plain} from './studio-passages.mjs';

// Recover only an unambiguous "true label, two mistakes, stated multiple"
// example. A second example in the same paragraph can use unrelated numbers.
// Check the source itself before offering the operands to the model.
export function squaredErrorExample(evidence){
 const text=plain(evidence).normalize('NFKC');
 const candidates=text.match(/平方误差[^。！？\n]{1,130}?\d+\s*倍/gu)??[];
 if(candidates.length!==1)return;
 const clause=candidates[0];
 if((clause.match(/误判|错判/gu)??[]).length!==2)return;
 const numbers=clause.match(/[+-]?\d+(?:\.\d+)?/gu);
 if(numbers?.length!==4||numbers.some(n=>!/^\d{1,6}$/u.test(n)))return;
 const [base,a,b,factor]=numbers;
 const sq=x=>new BigNumber(x).minus(base).pow(2);
 if(sq(b).isZero()||!sq(a).eq(sq(b).times(factor)))return;
 return {base,a,b,factor,first:sq(a).toFixed(),second:sq(b).toFixed()};
}

export function calculationIssue(d,evidence){
 const example=squaredErrorExample(evidence);
 if(!example||!d)return;
 const {base,a,b,factor,first,second}=example;
 const invalid='平方误差示例需列出两次计算并据此推出原文的倍数';
 // Fold e₁ and e₂ as labels before NFKC. Otherwise e₁=81 is read as
 // the numeric assertion 1=81. Keep every equality on the right intact.
 const work=[d.start,d.step,d.result].join('\n')
  .replace(/(?<![a-z0-9])([a-z])(?:_[12]|[₁₂])(?=\s*[=＝])/giu,'$1')
  .replace(/²/gu,'^2').normalize('NFKC')
  .replace(/[−–]/gu,'-').replace(/[ \t]/gu,'').replace(/\^\{2\}/gu,'^2')
  .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/gu,'$1/$2').replace(/\\div|÷|除以|∶/gu,'/');
 const deltas=[a,b].map(x=>new BigNumber(x).minus(base).abs().toFixed());
 const allowed=new Set([base,a,b,...deltas,first,second,factor,'1','2']);
 // A second example (e.g. a fractional prediction) cannot supply the
 // reasoning between the two squared errors and their ratio.
 if((work.match(/\d+(?:\.\d+)?/gu)??[]).some(n=>!allowed.has(n)))return invalid;
 const pairs=Array.from(work.matchAll(/(\d+)-(\d+)/gu),m=>[m[1],m[2]]);
 if(pairs.some(pair=>!pair.includes(base)||!pair.includes(a)&&!pair.includes(b)))return invalid;
 const both=[a,b].every(x=>pairs.some(pair=>pair.includes(x)&&pair.includes(base)));
 const named=[base,a,b].every(x=>(d.symbols?.match(/\d+/gu)??[]).includes(x));
 const diff=work.match(/(?<!误)(?:差值?|相差)(?:分别)?(?:为|是)?(\d+)(?:和|与|、|,)(\d+)/u);
 if(diff&&(diff[1]!==deltas[0]||diff[2]!==deltas[1]))return invalid;
 if(!both&&!(named&&diff))return invalid;

 // Reduce only explicit squares of the two differences. Then 81=80 and
 // 81/1=80 can be rejected even if the correct factor appears elsewhere.
 const squares=new Set();
 let inconsistent=false;
 const reduced=work.replace(/(?:\((\d+)-(\d+)\)|\((-?\d+)\)|(\d+))\^2(?!\d)/gu,(_,x,y,s,n)=>{
  const value=(x?new BigNumber(x).minus(y):new BigNumber(s??n)).pow(2).toFixed();
  if(value!==first&&value!==second)inconsistent=true;
  squares.add(value);
  return value;
 });
 const values=reduced.match(/(?:(?:平方(?:误差|后)?|误差平方|平方值)(?:分别)?(?:为|是|得到|得)?|(?:先|分别)(?:算|求|计算)?得(?:到)?)(\d+)(?:和|与|、|,)(\d+)/u)
  ??reduced.match(/前者(?:得|为|是)(\d+),?后者(?:得|为|是)(\d+)/u);
 if(inconsistent||values&&(values[1]!==first||values[2]!==second))return invalid;
 if(!values&&!(squares.has(first)&&squares.has(second)))return invalid;
 let divided=false;
 const differences=reduced.replace(/(\d+)-(\d+)(?==)/gu,(_,x,y)=>new BigNumber(x).minus(y).toFixed());
 const computed=differences.replace(/(\d+)\/(\d+)/gu,(_,x,y)=>{
  if(x!==first||y!==second)inconsistent=true;
  divided=true;
  return factor;
 });
 const equations=new Set();
 for(const [,x,y] of computed.matchAll(/(-?\d+)(?==(-?\d+))/gu)){
  if(x!==y)return invalid;
  equations.add(x);
 }
 if(inconsistent)return invalid;
 const stated=[...computed.matchAll(/(-?\d+)倍|(?:比值|之比|相除|倍数)(?:为|是|得|=)?(-?\d+)/gu)];
 if(stated.some(m=>(m[1]??m[2])!==factor))return invalid;
 if(!stated.length&&!(divided&&equations.has(factor)))return invalid;
 if(!divided&&!values&&![first,second].every(n=>equations.has(n)))return invalid;
}

const fourGram=nGram(4);
const compact=s=>s.normalize('NFKC').replace(/\s+/gu,'');
// A translated question may have no literal overlap with its own passage.
// Flag only when *both* the question and a distinct answer condition match
// the same different source and neither occurs in the selected explanation.
export function misplacedCheck(question,answer,at,members){
 const local=compact([at.evidence,at.heading,at.explain,at.application].join('\n'));
 const foreign=t=>/^\p{Script=Han}+$/u.test(t)&&!local.includes(t);
 const qs=trigram(compact(question)).filter(foreign),as=fourGram(compact(answer)).filter(foreign);
 if(!qs.length||!as.length)return false;
 return members.some(r=>{
  if(r===at)return false;
  const text=compact(r.evidence);
  return qs.some(q=>text.includes(q)&&as.some(a=>!a.includes(q)&&text.includes(a)));
 });
}
