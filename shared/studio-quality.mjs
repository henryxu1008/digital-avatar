import {diceCoefficient} from 'dice-coefficient';
import {trigram} from 'n-gram';
import {comparisonLines,comparisonTopics} from './studio-lesson.mjs';

// Advisory checks only. A supported quotation does not establish a unique
// answer, and a lexical match is not a semantic or grading decision.
const compact=value=>value.normalize('NFKC').replace(/\s+/gu,'');
const key=value=>compact(value).toLowerCase().replace(/[\p{P}\p{S}]/gu,'');
const numeric=value=>/^[+−-]?\d[\d,.]*(?:[%‰°℃]|\p{L}{1,4})?$/u.test(compact(value));
const digits=text=>compact(text).match(/\d+(?:[.,]\d+)*/gu)??[];
const stem=item=>item.question??item.heading;
const value=item=>item.answer??item.text;
const similar=(a,b)=>a===b||Math.min(a.length,b.length)>=8&&diceCoefficient(a,b)>=0.75;

function repeated(item,earlier){
 const a=key(stem(item)),b=key(stem(earlier));
 if(similar(a,b))return true;
 const left=key(value(item)),right=key(value(earlier));
 if(item.options&&earlier.options){
  if(numeric(item.answer)||numeric(earlier.answer)||Math.min(left.length,right.length)<3)return false;
  // A short term can recur with a modifier even in a different passage.
  return Math.abs(left.length-right.length)<=3&&(left.endsWith(right)||right.endsWith(left));
 }
 return key(item.evidence)===key(earlier.evidence)&&similar(left,right);
}

function conditionOmitted(evidence,question,answer){
 const content=question+answer;
 // A standalone comparative prompt should identify its baseline.
 if(/更[高低多少快慢好差大小](?:时|说明|提示|表明|意味着|的情况下)/u.test(question)&&
    !/相对|高于|低于|比|与|和|但|而|较之|两者|哪[个项种]|,/u.test(question))return true;
 for(const match of evidence.matchAll(/(?:若|如果|只有|仅当|在)([^。,;!?]{2,32}),([^。,;!?]+)/gu)){
  const [full,clause,conclusion]=match;
  if(full.startsWith('在')&&!/(?:前提下|条件下|相同时|一致时|情况下)$/.test(clause))continue;
  const requirement=clause.replace(/(?:已经|已|的|前提下|条件下|情况下|时$)/gu,'');
  // Ignore a condition attached to some other claim in the same passage.
  if(!conclusion.includes(answer)&&!(conclusion.length>=3&&
    (answer.includes(conclusion.slice(-3))||answer.includes(conclusion.slice(0,3))))&&diceCoefficient(conclusion,answer)<0.32)continue;
  const normalized=content.replace(/(?:已经|已|的)/gu,'');
  if(requirement.length>=8&&diceCoefficient(requirement,key(question))>=0.32)continue;
  if(requirement.length>=2&&!normalized.includes(requirement)&&
   !(requirement.length>=5&&normalized.includes(requirement.slice(-4))))return true;
 }
 // Definitions that explicitly restrict the source population.
 const population=evidence.match(/来自((?:同一|相同|不同)[^。,的]{1,8})的([^。,]{2,4})/u);
 return !!population&&content.includes(population[2].slice(0,2))&&!content.includes(population[1]);
}

function multipleCases(question,sources){
 if(sources.length<2||digits(question).length||/(?:讲义|文档|案例|第[一二三四五六七八九十]|[两二三四五六七八九十]个)/u.test(question))return false;
 // Multiple materials may reuse a label such as 方案甲 or 乙模型.
 const label=question.match(/[甲乙丙丁戊己庚辛壬癸]|(?<![a-zA-Z])[A-Z](?![a-zA-Z])/u)?.[0];
 if(!label)return false;
 return new Set(sources.filter(s=>s.text.includes(label)).map(s=>s.material)).size>1;
}

function checkOptions(item,question,answer,evidence,issues,sources){
 const options=item.options.map(compact);
 if(new Set(options).size<options.length)issues.push('equivalent-options');
 if(numeric(answer)){
  const supported=new Set(digits(evidence));
  const candidates=new Set(options.filter(numeric).flatMap(digits).filter(n=>supported.has(n)));
  const namesSubject=/[甲乙丙丁戊己庚辛壬癸]|[A-Z]|前者|后者|第[一二三四五六七八九十\d]|较[高低大小]|最[高低大小]|分别是|相差|合计|总和/u.test(question);
  if(candidates.size>1&&/分别|依次|各为/u.test(evidence)&&!namesSubject)issues.push('ambiguous-value');
  const base=evidence.match(/(\d+(?:,\d{3})*)[^\d。,;]{0,12}(?:等分|分为|分成|划分|平均分)/u)?.[1];
  if(base&&/每(?:一)?(?:轮|组|次|份|人|批|折)|单(?:轮|组|次|份|人|批|折)/u.test(question)&&
    !digits(question).includes(base)&&!digits(answer).includes(base))issues.push('missing-total');
  if(multipleCases(question,sources))issues.push('case-scope');
 }else{
  // Three choices share a category suffix but the fourth is of another type.
  const tail=answer.at(-1);
  const suffix=answer.slice(-2);
  const rest=options.filter(o=>!o.endsWith(suffix));
  // Two pairs of terms, but only the key's category is asked about.
  // E.g. two copying methods alongside two unrelated sorting methods.
  const split=/^\p{Script=Han}{2}$/u.test(suffix)&&question.includes(suffix)&&rest.length===2&&
   /^\p{Script=Han}{2}$/u.test(rest[0].slice(-2))&&rest[1].endsWith(rest[0].slice(-2))&&
   !question.includes(rest[0].slice(-2));
  if(split||answer.length>=2&&/[\p{Script=Han}]/u.test(tail)&&
   options.filter(o=>o.endsWith(tail)).length===3)issues.push('option-category');
 }
}

export function screenStudioItem(item,previous=[],sources=[]){
 const question=compact(stem(item)),answer=compact(value(item)),evidence=compact(item.evidence);
 const issues=[];
 if(item.options)checkOptions(item,question,answer,evidence,issues,sources);
 if(conditionOmitted(evidence,question,answer))issues.push('missing-condition');
 if(/可能|可以尝试|通常|有助于/u.test(evidence)&&/必须|一定会|必然|需要|肯定会/u.test(answer)&&
   !/必须|一定会|必然|需要|肯定会/u.test(evidence))issues.push('overstatement');
 const index=previous.findIndex(other=>repeated(item,other));
 if(index!==-1)issues.push('topic-overlap');
 return {issues,...(index===-1?{}:{relatedStep:index+1})};
}

export function screenStudioBatch(items,sources){
 return items.map((item,i)=>screenStudioItem(item,items.slice(0,i),sources));
}

// A prompt may be in the title or a bullet, with no question mark. Treat
// even an unlabelled statement after it as a possible worked answer.
const questionWord=/\?|为什么|为何|如何|怎么|什么|哪[些个一条类种项步门]|何[时处种者]|是否|能否|多少|几[个行条种项次列]|吗$/u;
const exerciseTask=/(?:^|[,:;])(?:问题:|题[目干]:|问[:\p{Script=Han}]|请|试问|判断(?!题)|指出|求出|计算(?!结果)|说明|解释|写出|给出|选出|比较|预测|列举|填空(?=:)|填入)/u;
const checkLabel=/(?:^|(?<=[?。!;,]))(?:参考答案|答案|答|解答|作答提示|作答要点|提示|解析|核对(?:依据|要点|答案|提示)?|参考结果|参考解法):/u;
function practiceIssue(slide){
 let question=false,check=false;
 for(const line of [slide.heading,...slide.bullets]){
  const text=compact(line),marker=checkLabel.exec(text);
  if(marker&&key(text.slice(marker.index+marker[0].length)))check=true;
  // Do not use a question word inside the answer to infer a missing stem.
  const prompt=marker?text.slice(0,marker.index):text;
  for(const clause of prompt.split(/(?<=[?。!;])/u)){
   if(questionWord.test(clause)||exerciseTask.test(clause))question=true;
   else if(question&&key(clause))check=true;
  }
 }
 if(!question)return 'practice-missing-question';
 if(!check)return 'practice-missing-check';
}

// Keep token boundaries (including spaces between adjacent keywords).
// Ignore short names and ordinary prose unless there is a code cue.
function identifiers(text){
 const raw=text.normalize('NFKC');
 return Array.from(raw.matchAll(/\b[A-Za-z][A-Za-z0-9_]{2,}\b/gu),match=>{
  const word=match[0],offset=match.index;
  const code=/^[A-Z][A-Z0-9_]+$|[a-z][A-Z]|[A-Za-z]_[A-Za-z]/u.test(word)||
   /(?:\.|调用)\s*$/u.test(raw.slice(0,offset))||/^\s*(?:\(|方法|函数|接口)/u.test(raw.slice(offset+word.length));
  return {name:word.toLowerCase(),code};
 });
}

// A document can use several excerpts from one file. Report a possible
// citation mix-up only when another topic actually quotes the identifier.
export function screenStudioDocument(output){
 const map=output?.kind==='思维导图';
 const rows=map?output.nodes:output?.kind==='课件PPT'?output.slides:undefined;
 if(!Array.isArray(rows)||!Array.isArray(output.outline))return [];
 const quotes=new Map(),vocabulary=new Map(),evidence=new Map(),issues=[];
 for(const topic of output.outline){
  if(!topic?.id||typeof topic.evidence!=='string')continue;
  evidence.set(topic.id,compact(topic.evidence));
  const terms=identifiers(topic.evidence);
  quotes.set(topic.id,new Set(terms.map(t=>t.name)));
  for(const {name,code} of terms)vocabulary.set(name,code||vocabulary.get(name)===true);
 }
 // A chapter navigation question borrows its first child's citation, but
 // can name concepts from its entire branch. Keep other branches isolated
 // and never expand a factual leaf's support to its neighbours.
 const navigation=new Map();
 for(const t of output.outline.toReversed()){
  if(!quotes.has(t?.id)||!t.source||typeof t.text!=='string'||!/[?？]$/u.test(t.text))continue;
  const children=output.outline.filter(c=>c?.parent===t.id&&quotes.has(c.id));
  if(!children.some(c=>t.source===c.source&&t.evidence===c.evidence))continue;
  const terms=new Set(quotes.get(t.id)),passages=[evidence.get(t.id)];
  for(const c of children){
   const branch=navigation.get(c.id);
   for(const term of branch?.terms??quotes.get(c.id))terms.add(term);
   passages.push(branch?.text??evidence.get(c.id));
  }
  navigation.set(t.id,{terms,text:passages.join('\n'),topic:t});
 }
 // Require a direct phrase in another quote and no shared pair in this
 // one. Generic root and multi-topic headings can cover several sections.
 function misplacedTitle(text,id,branch){
  if(id===output.outline[0]?.id||!evidence.has(id))return false;
  const title=compact(text);
  const cited=branch?.text??evidence.get(id);
  // A translated heading has no chance to share a Chinese bigram with
  // English prose. Seeing that phrase in a Chinese companion book is
  // insufficient evidence of a swap. Identifier checks remain independent.
  if(!/\p{Script=Han}/u.test(cited)||diceCoefficient(title,cited))return false;
  return trigram(title).some(term=>/^\p{Script=Han}{3}$/u.test(term)&&
   [...evidence.values()].some(quote=>quote.includes(term)));
 }
 function mismatch(text,id,branch){
  const cited=branch?.terms??quotes.get(id);
  return cited&&identifiers(text).some(({name,code})=>!cited.has(name)&&vocabulary.has(name)&&(code||vocabulary.get(name)));
 }
 for(const [index,row] of rows.entries()){
  if(!quotes.has(row?.topic)||typeof row.heading!=='string')continue;
  const lines=map?[row.text]:row.bullets;
  if(!Array.isArray(lines)||!lines.every(line=>typeof line==='string'))continue;
  if(!map&&row.type==='practice'){
   const issue=practiceIssue(row);
   if(issue)issues.push({issue,index});
  }
  const ids=map?undefined:row.bulletTopics;
  const nav=navigation.get(row.topic);
  let branch=!ids&&nav&&row.heading===nav.topic.heading&&lines.length===1&&lines[0]===nav.topic.text?nav:undefined;
  const comparison=output.teaching?.comparisons?.find(c=>c.topic===row.topic);
  if(comparison&&!ids&&lines.join(' ')===comparisonLines(comparison).join(' ')){
   const pair=comparisonTopics(output.outline,comparison);
   if(pair)branch={terms:new Set(pair.flatMap(t=>[...quotes.get(t.id)])),text:pair.map(t=>evidence.get(t.id)).join('\n')};
  }
  // A multi-topic overview title can legitimately combine several concepts.
  const misplaced=lines.some((line,j)=>{
   if(!ids)return mismatch(line,row.topic,branch);
   const entry=navigation.get(ids[j]);
   return mismatch(line,ids[j],entry?.topic.text===line?entry:undefined);
  });
  if(misplaced||!ids&&(mismatch(row.heading,row.topic,branch)||misplacedTitle(row.heading,row.topic,branch)))
   issues.push({issue:'identifier-evidence-mismatch',index});
 }
 return issues;
}
