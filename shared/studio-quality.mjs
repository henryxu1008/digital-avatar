import {diceCoefficient} from 'dice-coefficient';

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
