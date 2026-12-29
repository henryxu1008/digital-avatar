import {z} from 'zod';
import {bigram,trigram} from 'n-gram';
import {diceCoefficient} from 'dice-coefficient';
import {groundedPairs,semanticLabel} from '../shared/studio-semantic.mjs';

const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const common=/^(?:a|an|the|in|on|at|is|as|and|to|of|by|be|or|are|for|can|it|this|that|when|have|also|which|where|with|from|than|into|they|their|using|these|most|each|other|meanwhile|such|then|will|some|more|only|对比|使用|我们|可以|通过|方法|问题|结果|这些|表示|下列|进行|得到|一个|需要|如果|就是|数据|模型|这种|例如|其中)$/iu;

// Shortlist concrete pairs from the submitted passages, not the private
// course catalogue. A lexical match is a question for the model, not proof.
function keys(text){
 const result=new Set();
 for(const run of text.matchAll(/[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*/gu)){
  const words=Array.from(segmenter.segment(run[0]),t=>t.segment).filter(t=>/\p{L}/u.test(t));
  for(const parts of [...trigram(words),...bigram(words),...words.map(w=>[w])]){
   const phrase=parts.join(parts.some(w=>/\p{Script=Han}/u.test(w))?'':' ');
   if(phrase.length>64||common.test(parts[0])||common.test(parts.at(-1))||
     !/[\p{Script=Han}]{2}|[A-Za-z]{4}/u.test(phrase))continue;
   if(text.includes(phrase))result.add(phrase.toLowerCase());
  }
 }
 for(const m of text.matchAll(/\\\(([^()]{3,35})\\\)/gu))result.add(m[0].toLowerCase());
 return result;
}

function prepare(c){
 const title=semanticLabel(c.section);
 const refs=c.choices.concat(c.extra);
 const phrases=keys(title);
 for(const t of refs)for(const k of keys(t.evidence))phrases.add(k);
 const text=refs.map(t=>t.evidence).join(' ').toLowerCase();
 return {id:c.id,ordinal:c.ordinal,material:c.material,title,phrases,refs,text};
}

function pairsOf(chapters){
 const rows=[];
 for(const [i,a] of chapters.entries())for(const b of chapters.slice(i+1)){
  const terms=[...a.phrases].filter(t=>b.phrases.has(t)).sort((x,y)=>y.length-x.length);
  const hints=[];
  for(const t of terms)if(!hints.some(s=>s.includes(t)))hints.push(t);
  const prose=diceCoefficient(a.text,b.text);
  if(!hints.length&&prose<0.25)continue;
  const hit=hints[0]??'';
  const score=(hit?Math.min(16,hit.length)+Math.min(5,hints.length):0)+
   (hit&&(a.title.toLowerCase().includes(hit)||b.title.toLowerCase().includes(hit))?5:0)+
   (a.material!==b.material?7:0)+prose*6+
   (hints.some(t=>t.startsWith('\\('))?6:0)-chapters.filter(c=>c.phrases.has(hit)).length*2;
  rows.push({a,b,hints:hints.slice(0,4),score});
 }
 return rows.sort((a,b)=>b.score-a.score).slice(0,10);
}

const label=z.enum(['same','aBeforeB','bBeforeA','related','none']);
const reason=z.string().max(100);
export const instruction='独立核对 compare 列出的每一对章节 a、b。hints 仅用于召回，可能错误。查阅 knowledge 中两章所有候选原句（含 S 编号的公式或步骤）。优先用双方都详细阐述了原理、计算步骤和公式的引文对，填最具体的 aRef 和 bRef。'+
 'same 表示两段独立说明同一个操作、定义或事实，用一句中文归纳两侧都能证明的共同点。不同条件、上下位概念、同一章节大类、仅一侧有定义均不算同义。'+
 'aBeforeB 表示 b 的计算、改进或应用实际使用 a 定义的方法或量，bBeforeA 反之。若同时有同名和依赖，优先检查复合指标的组成、改进方法的基础，必须选择应用步骤和基础定义作为两侧原文。'+
 'related 表示同主题下易混淆但不同的原理，说明区别。仅关键词相同或无法证明选 none。reason 不超过40个汉字。'+
 'extra 仅补充 compare 之外不同表述或跨语言的同一事实，找不到请留空。'+
 '正文 ref 限选本章 excerpts 列出的编号，同一事实再次讲授时优先突出新用途。';

export function semanticPlan(input){
 const chapters=input.map(prepare),pairs=pairsOf(chapters);
 const slots=pairs.map(({a,b,hints},i)=>({id:'P'+(i+1),a,b,hints}));
 const compare=Object.fromEntries(slots.map(({id,a,b,hints})=>[id,{a:a.id,b:b.id,hints}]));
 const ids=c=>z.enum(c.refs.map(t=>t.ref));
 const refs=z.enum(chapters.flatMap(c=>c.refs.map(t=>t.ref)));
 const schema=z.strictObject({
  checks:z.strictObject(Object.fromEntries(slots.map(({id,a,b})=>[id,z.strictObject({aRef:ids(a),bRef:ids(b),label,reason})]))),
  extra:z.array(z.strictObject({aRef:refs,bRef:refs,reason})).max(2)
 });
 const lookup=new Map(chapters.flatMap(c=>c.refs.map(t=>[t.ref,{c,text:t.evidence}])));
 function project(course,groups){
  const rows=[];
  function add({aRef,bRef,label,reason},hints){
   if(label==='none')return;
   const [a,b]=label==='bBeforeA'?[bRef,aRef]:[aRef,bRef];
   const left=lookup.get(a),right=lookup.get(b),from=left.c.ordinal,to=right.c.ordinal;
   const kind=label==='aBeforeB'||label==='bBeforeA'?'infer':label;
   const row={from,to,kind,left:left.text,right:right.text,term:left.c.title,other:right.c.title,reason};
   if(kind==='infer'){
    const hint=hints.find(s=>right.text.toLowerCase().includes(s)&&(left.c.title+' '+left.text).toLowerCase().includes(s));
    if(!hint)return;
    const at=right.text.toLowerCase().indexOf(hint);
    row.uses=right.text.slice(at,at+hint.length);
   }
   rows.push(row);
  }
  for(const {id,hints} of slots)add(groups.checks[id],hints);
  for(const row of groups.extra){
   const a=lookup.get(row.aRef).c,b=lookup.get(row.bRef).c;
   if(pairs.some(p=>p.a===a&&p.b===b||p.a===b&&p.b===a))continue;
   add({...row,label:'same'},[]);
  }
  return groundedPairs(course,input,rows.sort((a,b)=>Number(a.kind==='related')-Number(b.kind==='related')));
 }
 return {compare,schema,project};
}
