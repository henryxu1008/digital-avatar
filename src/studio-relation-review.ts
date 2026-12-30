import {Graph,alg} from '@dagrejs/graphlib';
import type {CourseIndex,SemanticPair,SemanticTerm} from '../shared/studio-course.mjs';
import {studioEvidenceConflict} from '../shared/studio-evidence.mjs';
import {matchesAcronymUse} from './studio-semantic-terms.ts';

export type PairReview={status:'supported'|'uncertain'|'conflict';reason:string};
const supported=(reason:string):PairReview=>({status:'supported',reason});
const uncertain=(reason:string):PairReview=>({status:'uncertain',reason});
const conflict=(reason:string):PairReview=>({status:'conflict',reason});
const compact=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/gu,' ');
const normalize=(s:string)=>compact(s).toLowerCase();
const title=(s:string)=>normalize(s).replace(/^(?:第\s*[\d一二三四五六七八九十百千零〇两]+\s*[章节]|(?:chapter\s+)?\d+(?:\.\d+)*\b)[\s.:：、-]*/u,'')
 .replace(/\s*·\s*第\s*\d+(?:[–-]\d+)?\s*页$/u,'').trim();
const names=(term:SemanticTerm)=>[term.name,...term.aliases].map(normalize);
const identifier=/[a-z0-9_]/u;
function* occurrences(text:string,key:string){
 if(!key)return;
 for(let i=text.indexOf(key);i>=0;i=text.indexOf(key,i+key.length)){
  if(identifier.test(key[0])&&identifier.test(text[i-1]??''))continue;
  if(identifier.test(key.at(-1)!)&&identifier.test(text[i+key.length]??''))continue;
  yield i;
 }
}
const contains=(text:string,key:string)=>!occurrences(text,key).next().done;

// Only retained source excerpts can independently corroborate a proposal.
// Local extraction also stores fragments beyond a chapter's focus. Its
// conclusion, direction and score are not evidence for a new decision.
function excerpts(index:CourseIndex,id:number){
 const chapter=index.chapters[id-1],quotes=[chapter.section];
 if(chapter.focus)quotes.push(chapter.focus);
 for(const t of index.terms??[])for(const m of t.mentions)if(m.chapter===id&&m.evidence)quotes.push(m.evidence);
 for(const l of index.links)if(l.to===id&&!index.reviewed?.prerequisites.some(([a,b])=>a===l.from&&b===id))
  quotes.push(l.evidence);
 for(const local of index.inferred??[]){
  if(local.from===id)quotes.push(local.left);
  if(local.to===id)quotes.push(local.right);
 }
 return quotes;
}
function retained(quotes:string[],quote:string){
 if(!quote.trim())return false;
 return quotes.some(source=>{
  if(source===quote)return true;
  // Don't endorse a quotation that starts after a negation or cuts off
  // the condition at the end of a clause.
  const i=source.indexOf(quote),end=i+quote.length;
  return i>=0&&(!i||/[。！？.!?\n]\s*$/u.test(source.slice(0,i)))&&
   (end===source.length||/[。！？.!?]$/u.test(quote)||/^[。！？.!?\n]/u.test(source[end]));
 });
}

function backwards(index:CourseIndex,from:number,to:number){
 if(!index.links.some(l=>l.kind==='requires'&&l.from===to))return false;
 if(from<to&&!index.links.some(l=>l.kind==='requires'&&l.from>l.to))return false;
 const graph=new Graph();
 for(const l of index.links)if(l.kind==='requires')graph.setEdge(String(l.from),String(l.to));
 return alg.preorder(graph,[String(to)]).includes(String(from));
}

const implementation=/(?:\bis implemented (?:in|by|as) [\w.]+|(?:参见|实现见|详见)\s*[\w.]+)[.。]?$/iu;
const denial=/(?:不(?:能|可|会|需要|是|适用|允许|包含|使用|支持|得|依赖)|禁止|无需|无须|并非|没有|\b(?:no|not|never|without|cannot)\b)/iu;
const conditional=/(?:仅当|只有|除非|至少|至多|大于|小于|超过|低于|限定|仅在|[<>≤≥]|\b(?:only|unless|except|above|below|at least|at most)\b)/iu;
function norm(s:string){
 // Unicode subscripts are folded by NFKC. Also recognize TeX's closing
 // norm bar and the explicit Euclidean norm before comparing penalties.
 const text=s.replace(/欧氏范数|euclidean norm/gu,' l2');
 return new Set([...text.matchAll(/(?<![a-z0-9])(?:l|\\ell|\\\||‖)\s*_?\s*\{?([12])(?!\d)/gu)].map(m=>m[1]));
}
// These are reasons to read the surrounding text, not evidence of a false claim.
export function citationContext(heading:string,evidence:string){
 const normalized=evidence.normalize('NFKC').toLowerCase();
 const cited=norm(normalized);
 return {implementation:implementation.test(normalized),
  figure:/(?:[图表]\s*\d|\b(?:fig(?:ure)?\.?|table)\s*\d)/iu.test(normalized),
  missingNorms:[...norm(heading.normalize('NFKC').toLowerCase())].filter(n=>!cited.has(n))};
}
const penalty=/(?:惩罚项?|正则化|罚项|\b(?:penalt(?:y|ies)|regulari[sz]ation|penali[sz]\w+)\b)/iu;
function quantityConflict(a:string,b:string){
 const x=norm(a),y=norm(b);
 const numbers=/(?<!第|图|表)[+-]?\d+(?:\.\d+)?(?=\s*(?:折|轮|次|人|项|个|页|folds?\b|steps?\b|iterations?\b))/gu;
 if(a.replace(numbers,'#')===b.replace(numbers,'#')&&
    JSON.stringify(a.match(numbers)?.map(Number))!==JSON.stringify(b.match(numbers)?.map(Number)))return true;
 return (x.size===1&&y.size===1&&[...x][0]!==[...y][0])||
  studioEvidenceConflict(a,b)||studioEvidenceConflict(b,a);
}

// A mention of a specific variant elsewhere in the same chapter cannot
// narrow the *selected* sentence about the whole family.
function broader(a:string,b:string,terms:SemanticTerm[]){
 for(const topic of terms)for(const phrase of names(topic)){
  const base=phrase.replace(/^[a-z-]+ (?=[a-z-]+ [a-z-]+)|^(?:多项|二元|二分类|多类|加权)(?=\p{Script=Han}{2})/u,'');
  if(base!==phrase&&contains(a,phrase)&&contains(b,base)&&!contains(b,phrase)&&
    !names(topic).some(name=>contains(b,name)))return true;
 }
 return false;
}

// A short title need not restate all the conditions of a lesson. Check
// for a change of polarity or an omitted qualification in assertions.
export function citationDifferences(claim:string,evidence:string,terms:SemanticTerm[],heading:boolean){
 const a=normalize(claim),b=normalize(evidence);
 const x=norm(a),y=norm(b);
 const mismatch=x.size>0&&y.size>0&&[...x].some(n=>!y.has(n));
 const limit=/(?:不超过|不低于|不少于|不高于|低于|高于|小于|大于|至多|至少|超过|[<>≤≥]=?|\b(?:above|below|at least|at most)\b)/gu;
 const qualifier=(s:string)=>[s.match(conditional)?.[0]??'',...s.match(limit)??[]].join('|');
 // The generic receipt checker deliberately skips bounds. Here a direct
 // change to the *same* stated limit is worth surfacing for review.
 const bounds=(s:string)=>[...s.matchAll(limit)].flatMap(m=>{
  const n=s.slice(m.index+m[0].length).match(/^\s*([+-]?\d+(?:\.\d+)?)\s*([^\d\s，。,.!;；]*)/u);
  return n?[{unit:n[2],amount:Number(n[1])}]:[];
 });
 const left=bounds(a),right=bounds(b);
 const changed=left.length===1&&right.length===1&&left[0].unit===right[0].unit&&left[0].amount!==right[0].amount;
 const strong=/(?:必须|必然|总是|一定|所有|一律|\b(?:must|always|all)\b)/iu;
 const premise=/(?:如果|若|当.{1,36}时|在.{1,36}(?:情况下|条件下|前提下)|\b(?:if|when|provided that)\b)/iu;
 const condition=!heading&&(denial.test(a)!==denial.test(b)||qualifier(a)!==qualifier(b)||
  strong.test(a)&&!strong.test(b)||premise.test(b)&&!premise.test(a));
 const family=(s:string)=>s.replace(/(?:多项|二元|二分类|多类|加权)(?=\p{Script=Han}{2})|\b(?:multinomial|binary|multiclass|weighted) (?=[a-z])/gu,'');
 return {condition,norm:mismatch,quantity:changed||!mismatch&&quantityConflict(a,b),
  scope:a!==b&&family(a)===family(b)||broader(a,b,terms)||broader(b,a,terms)};
}
const operation=/(?:使用|利用|基于|沿用|依赖于?|改进了?|扩展了?|用到|采用|最小化|最大化|调用|需要|借助|根据|(?:\b(?:based on|depends? on|builds? on|computed (?:from|using)|uses?|using|requires?|derived from|extensions? of|(?:limitations?|problems?|drawbacks?|improvements?) (?:of|over)|(?:weighted |harmonic |geometric |arithmetic )*(?:mean|average|sum|product|ratio) of)\s+)(?:the )?)\s*$/u;
const generic=/^(?:model|models|training|definition|table|section|sample|examples?|data|method|results?|this|that|using|模型|数据|方法|概念|基本概念|注意事项|训练|指标|问题|结果|分析|使用)$/u;
function application(left:string,right:string,section:string,topics:SemanticTerm[],uses:string){
 const source=normalize(left),original=compact(right),target=original.toLowerCase(),heading=title(section);
 const keys=new Set<string>();
 if(!/(?:本章|本节).{0,8}(?:介绍|讨论|列出|提到)|未涉及|不涉及|不讨论|[?？]|\b(?:introduces|lists|mentions)\b/u.test(source))keys.add(heading);
 for(const group of topics){
  const labels=names(group);
  if(labels.filter(n=>contains(source,n)).length>=2)for(const n of labels)keys.add(n);
 }
 if(uses)for(const i of occurrences(source,uses)){
  const after=source.slice(i+uses.length);
  if(/^(?:是指|是|定义为|指的是|又称|称为| means | is (?:the |a |an )| refers to )/u.test(after))keys.add(uses);
 }
 for(const key of keys){
  if((uses&&key!==uses)||key.length<2||generic.test(key))continue;
  for(const i of occurrences(target,key)){
   // A manually selected or imported pair has no "uses" hint. Compare
   // the actual token at the verb, before treating it as evidence.
   if(!matchesAcronymUse(original.slice(i,i+key.length),section+'\n'+left))continue;
   const before=target.slice(0,i).split(/[。！？；;.!?\n]/u).at(-1)!;
   if(/(?:无需|无须|禁止|禁止使用|不使用|不需要|不依赖于?|不采用|不必|\b(?:without|does not require|does not use)\s+(?:the )?)\s*$/u.test(before))return 'denied';
   const cue=operation.exec(before);
   if(!cue||/[？?]/u.test(target))continue;
   const prefix=before.slice(0,cue.index);
   if(/(?:并不|不|未|禁止|不必|无需|无须|不能|不应|不可|\b(?:not|never|without))\s*$/u.test(prefix))return 'denied';
   if(denial.test(before)||conditional.test(before)||/(?:介绍|列举|提及|讨论|是否|假如|如果)/u.test(prefix))continue;
   return 'used';
  }
 }
 return 'unknown';
}

// Review the two actual quotations. Never use a proposed reason, title,
// model confidence, nearest-neighbour score or an earlier verdict as proof.
export function reviewCoursePair(index:CourseIndex,pair:SemanticPair):PairReview{
 const {from,to,kind,left,right}=pair;
 const a=index.chapters[from-1],b=index.chapters[to-1];
 if(from===to||!a||!b||a.id!==from||b.id!==to)
  return conflict('两端必须指向当前课程中的不同章节。');
 const reversed='建议方向与已有先修路径或原文用法相反。';
 if(kind==='infer'&&backwards(index,from,to))return conflict(reversed);
 const l=excerpts(index,from),r=excerpts(index,to);
 if(!retained(l,left)||!retained(r,right)){
  if(retained(r,left)&&retained(l,right))return conflict('两侧引文与所标章节对调。');
  return uncertain('本地索引未保留足以核对两侧引文的原文。');
 }
 const x=normalize(left),y=normalize(right),first=title(a.section),second=title(b.section);
 const terms=index.terms??[];
 const aTerms=terms.filter(t=>t.mentions.some(m=>m.chapter===from));
 const bTerms=terms.filter(t=>t.mentions.some(m=>m.chapter===to));
 const insufficient='实现名称或章节标题不足以说明知识关系。';
 if(x===normalize(a.section)||y===normalize(b.section)||x===first||y===second||x.length<4||y.length<4)
  return uncertain(insufficient);
 if(kind==='same'){
  if(broader(x,y,aTerms)||broader(y,x,bTerms))return conflict('原文区分了具体方法与更宽的类别。');
  const limits=(s:string)=>s.match(conditional)?.[0]??'';
  if(quantityConflict(x,y)||denial.test(x)!==denial.test(y)||limits(x)!==limits(y))
   return conflict('原文中的适用范围、条件或量值不一致。');
 }
 if(implementation.test(x)||implementation.test(y))return uncertain(insufficient);
 const common=aTerms.filter(t=>bTerms.includes(t)&&names(t).some(n=>contains(x,n))&&names(t).some(n=>contains(y,n)));
 if(kind==='same'){
  // Require an aligned predicate in addition to a shared alias. In
  // particular, an L2 penalty in both sources is stronger than “ridge”.
  const sameNorm=norm(x).size===1&&norm(y).size===1&&penalty.test(x)&&penalty.test(y);
  const asserted=/(?:是|定义为|表示|等于|称为|用于|计算|采用|通过|包括|组成|\b(?:is|are|means|equals|refers to|represents|computes|uses)\b)/u;
  const statement=(s:string)=>asserted.test(s)&&!/[?？]|^(?:该|这种|这些|它们?|this |these |it |they )/u.test(s);
  const samePredicate=common.some(t=>{
   const after=(s:string)=>{
    for(const key of names(t))if(s.startsWith(key)&&contains(s,key))return s.slice(key.length).trim();
   };
   const predicate=after(x);
   return predicate&&statement(predicate)&&predicate===after(y);
  });
  if((x===y&&statement(x))||samePredicate||(common.length&&sameNorm&&!denial.test(x)&&!conditional.test(x)))
   return supported('两处原文支持同一具体事实。');
  return uncertain('共同术语或相近表述不足以证明同一事实。');
 }
 const use=normalize(pair.uses??'');
 const forward=application(left,right,a.section,aTerms,use);
 const reverse=application(right,left,b.section,bTerms,'');
 if(kind==='infer'){
  if(forward==='denied')return conflict('原文明确否定了该依赖。');
  if(reverse==='used'&&forward!=='used')return conflict(reversed);
  if(forward==='used'&&reverse!=='used')return supported('后文明确使用了前文说明的方法或术语。');
  return uncertain('未找到从定义到实际使用的明确依据。');
 }
 if(common.length||forward==='used'||reverse==='used')
  return supported('两侧原文有可核对的共同术语或用法。');
 return uncertain('尚无独立于相似度和提议的关联依据。');
}
