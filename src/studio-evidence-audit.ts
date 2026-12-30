import {diceCoefficient} from 'dice-coefficient';
import {chapterKey} from '../shared/graph-review.ts';
import type {StudioBatchOutput} from '../shared/studio-batch.mjs';
import {lessonLines} from '../shared/studio-lesson.mjs';
import {derivationIssue,lessonClaimIssues,lessonFormulaConflict} from '../shared/studio-lesson-quality.mjs';
import type {OutlineTopic} from '../shared/studio-outline.mjs';
import {plain} from '../shared/studio-passages.mjs';
import {displayFormula,lessonParagraphs} from './studio-lesson-text.ts';
import {slideLessonTopics} from './studio-outline.ts';
import type {publishedSample} from './studio-publication.ts';
import {citationContext,citationDifferences} from './studio-relation-review.ts';

export type PublicationAudit={
 topic:string;source:string;heading:string;material:string;section:string;
 before:string;evidence:string;after:string;chapter:number;points:string[];pages:number[];
 flags:string[];support:string[];matched:boolean;
};
type Sample=ReturnType<typeof publishedSample>;
const risk={
 source:'来源与当前教材章节不匹配。',
 missing:'当前章节中未找到连续的原文引文。',
 repeated:'引文在当前章节中出现多次，无法唯一定位。',
 norm:'引文未写明标题中的范数，请核对 L1 或 L2。',
 implementation:'引文只列出实现名称，请核对用途或原理。',
 referent:'引文指向前文的问题或条件，请核对具体所指。',
 figure:'引文引用了图表，请核对具体步骤或条件。',
 partial:'引文截取了部分句子，请核对完整语境。',
 quantity:'数值或单位与引文不一致。',
 formula:'公式、符号或范数与引文不一致。',
 derivation:'引文含运算，请核对推导步骤。',
 qualification:'请核对讲解中的适用条件、否定或限定语。',
 strength:'原文限定惩罚强度 α 非负，请在本讲中说明取值范围。',
 measure:'引文还介绍了 F 度量，请核对是否需要讲解精确率和召回率的加权调和平均。',
 condition:'适用条件、否定或限定语与引文不一致。',
 scope:'具体方法与上位概念的范围可能不同。',
 answer:'首尾填空与答案无法还原本节原句。'
};

const render=(s:string)=>displayFormula(plain(s)).normalize('NFC');
const compact=(s:string)=>render(s).replace(/\s+/gu,'');
// Compare literal operations, not a bag of digits. In particular x², x₂ and
// x2 are distinct. No symbolic simplification or claim of equivalence.
function formulas(s:string){
 // Norm labels have a dedicated comparison (L1, L₁, ℓ₁). Folding
 // arbitrary indices here would also equate x₂ and x2.
 const text=render(s).replace(/−/gu,'-').replace(/(?<![\w.])[Lℓ]([₁₂])(?![₀-₉\d])/gu,
  (_,n)=>n==='₁'?'L1':'L2');
 const parts=text.match(/\\\([^\n]{1,240}?\\\)|\\\[[^\n]{1,240}?\\\]|\$[^$\n]{1,160}\$|(?<![\w.])[A-Za-zα-ωΑ-Ω0-9]+(?:[²³⁰¹⁴-⁹₀-₉]+|[ \t]*[=+*/^×÷≤≥<>_-][ \t]*[A-Za-zα-ωΑ-Ω0-9.²³⁰¹⁴-⁹₀-₉]+)+/gu)??[];
 return new Set(parts.filter(t=>/[=+*/^×÷≤≥<>²³⁰¹⁴-⁹₀-₉\\]|\d\s*[-_]|[-_]\s*\d/u.test(t))
  .map(t=>t.replace(/\s+/gu,'').replace(/[.]$/u,'')));
}

// A bullet on a shared opener/answer page belongs to its own topic, not
// necessarily to the page's first topic. Reconstruct each cloze separately.
function claimsFor(output:StudioBatchOutput,topic:OutlineTopic,links:string[][]){
 const headings=new Set([topic.heading]),bodies=new Set([topic.text]),pages:number[]=[];
 const lesson=output.teaching?.lessons.find(l=>l.topic===topic.id);
 const slides=output.slides??[];
 let broken=false;
 for(const node of output.nodes??[])if(node.topic===topic.id){
  headings.add(node.heading);
  bodies.add(node.text);
 }
 for(const [index,page] of slides.entries()){
  if(!(page.bulletTopics??[page.topic]).includes(topic.id)){
   // A comparison question links to both passages, but its navigation
   // text does not constitute a factual claim about either one.
   if(links[index]?.includes(topic.id))pages.push(index+1);
   continue;
  }
  pages.push(index+1);
  if(!page.bulletTopics){
   headings.add(page.heading);
   if(lesson)for(const line of page.bullets)bodies.add(line);
   else bodies.add(lessonParagraphs(page.bullets,topic.evidence).join(' '));
   continue;
  }
  for(const [i,id] of page.bulletTopics.entries()){
   if(id!==topic.id)continue;
   const line=page.bullets[i]??'';
   if(page.type==='objective'&&line.includes('____')){
    const last=slides.at(-1),answer=last?.bullets[i];
    if(!answer||last?.type!=='summary'||last.bulletTopics?.[i]!==id){broken=true;continue}
    const filled=line.replace(/^填空：/u,'').replace('____',()=>answer);
    if(compact(filled)!==compact(topic.text))broken=true;
    bodies.add(filled);
   }else if(page.type!=='objective'&&(page.type!=='summary'||!slides[0].bullets[i]?.includes('____')))bodies.add(line);
  }
 }
 return {headings,bodies,pages,broken,lesson};
}

const sentences=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'sentence'}):undefined;
function teachingCondition(lines:string[],evidence:string){
 const text=lines.join('\n');
 if(!citationDifferences(text,evidence,[],false).condition)return false;
 // An explicit obligation or changed bound matters even in a translation.
 const strict=/(?:仅当|只有[^。!?！？\n]{1,48}才|必须|禁止|必然|总是|一律|除非|\b(?:only if|must|always|unless)\b)/iu;
 const bound=/(?:不超过|不低于|不少于|不高于|低于|高于|小于|大于|至多|至少|超过|[<>≤≥]=?)\s*[+-]?\d/u;
 if(strict.test(text)!==strict.test(evidence)||bound.test(text)&&bound.test(evidence))return true;
 // A negative verb elsewhere in a paragraph need not deny the same claim.
 // Use lexical overlap only to select comparable statements for review.
 const clauses=(s:string)=>(sentences?Array.from(sentences.segment(s),v=>v.segment):[s])
  .map(line=>compact(line).replace(/只有当/gu,'只有')).filter(Boolean);
 const original=clauses(evidence);
 return clauses(text).some(line=>original.some(source=>
  diceCoefficient(line,source)>=0.35&&citationDifferences(line,source,[],false).condition));
}
const classification=/(?:分类|\bclassification\b)/iu;
const training=/(?:训练|\btrain(?:ing|ed)?\b)/iu;
const validation=/(?:验证|评估|\b(?:validation|test|evaluat\w*)\b)/iu;
const fold=/(?:折|留出|\b(?:folds?|held.out)\b)/iu;
function context(text:string,at:number,row:PublicationAudit,headings:Set<string>,flags:Set<string>){
 const {evidence}=row,heading=[...headings].join(' ');
 const {implementation,figure,missingNorms}=citationContext(heading,evidence);
 if(implementation)flags.add(risk.implementation);
 if(figure)flags.add(risk.figure);
 if(missingNorms.length)flags.add(risk.norm);
 // “These two issues” cannot stand on its own. The preceding text may
 // be outside the approved excerpt. Never fill it from a different chapter.
 const referent=/(?:这|上述|以上|前述)(?:[两二三四五六七八九十\d]+[种个项类点条]?|些)(?:问题|情况|条件|假设|步骤|情形)|\bthese (?:two |three |four )?(?:issues|problems|conditions|assumptions|cases)\b/iu;
 if(referent.test(evidence)&&!/(?:如下|分别是|分别为|as follows)[:：]/iu.test(evidence))flags.add(risk.referent);
 if(!sentences)return;
 const end=at+evidence.length;
 const support=new Set<string>();
 const names:string[]=heading.match(/[A-Za-z]{3,}/gu)??[];
 if(implementation){
  const subject=evidence.split(/\bis implemented\b|参见|实现见|详见/iu)[0].replace(/^the\s+/iu,'').trim();
  if(subject.length>=2)names.push(subject);
 }
 for(const {segment,index} of sentences.segment(text)){
  const sentence=segment.trim();
  if(!sentence)continue;
  const start=index+segment.indexOf(sentence),stop=start+sentence.length;
  if(stop>at&&start<end){
   if(start<at||stop>end){
    flags.add(risk.partial);
    support.add(sentence);
   }
   continue;
  }
  // Candidate sentences remain separate, verbatim and in the same source.
  // Neighbouring text alone is not enough to recommend a second citation.
  if(/(?:不使用|不采用|不包含|不是|并非|禁止|不适用|另一种|\b(?:not|never|neither|another)\b)/iu.test(sentence))continue;
  const follows=start>=end&&/^(?:它|本模型|该|此|这种|(?:[^,]{1,24}, )?(?:it|this|these|they)\b)/iu.test(sentence);
  const named=names.some(name=>sentence.toLowerCase().includes(name.toLowerCase()));
  const method=figure&&/(?:交叉验证|cross.validation)/iu.test(heading)&&fold.test(sentence)&&training.test(sentence)&&validation.test(sentence);
  const use=implementation&&classification.test(heading)&&classification.test(sentence);
  const penalty=missingNorms.some(n=>!citationContext('L'+n,sentence).missingNorms.length);
  if(method||(follows||named)&&(penalty||use))support.add(sentence);
 }
 row.support=[...support].slice(0,2);
}

// A topic is bound through D-id -> exact (book,section) -> global chapter.
// Never infer an ordinal from the local D-number, lesson order or title.
export function auditPublication(sample:Sample,output:StudioBatchOutput):PublicationAudit[]{
 const {courseIndex:index,sources}=sample,scope=sample.coverage.course,record=output.coverage?.course;
 const outline=output.outline??[],parents=new Set(outline.map(t=>t.parent));
 const current=!record||record.digest===scope?.digest&&record.part===scope.part&&
  record.ids.length===scope.ids.length&&record.ids.every((id,i)=>scope.ids[i]===id);
 const order=[...new Set(sources.map(chapterKey))];
 const links=(output.slides??[]).map((_,i)=>slideLessonTopics(output,i));
 const claimIssues=lessonClaimIssues(output);
 return outline.filter(t=>!parents.has(t.id)).map(topic=>{
  const {source,heading,evidence}=topic;
  const {headings,bodies,pages,broken,lesson}=claimsFor(output,topic,links);
  const row:PublicationAudit={topic:topic.id,source,heading,material:'',section:'',chapter:0,points:[],pages,
   matched:false,evidence,before:'',after:'',support:[],flags:[]};
  const matches=sources.filter(s=>s.id===source);
  const input=matches[0];
  const chapters=input?index.chapters.filter(c=>chapterKey(c)===chapterKey(input)):[];
  const chapter=chapters[0];
  if(!current||matches.length!==1||chapters.length!==1||scope?.ids[order.indexOf(chapterKey(input))]!==chapter.id||
     chapter.focus!==undefined&&!chapter.focus.includes(input.text)){
   row.flags.push(risk.source);
   return row;
  }
  row.chapter=chapter.id;
  row.material=input.material;
  row.section=input.section;
  row.points=(index.reviewed?.points??[]).filter(p=>p.chapters.includes(chapter.id)).map(p=>p.name);
  const {text}=input,at=evidence.trim()?text.indexOf(evidence):-1;
  if(at<0||text.lastIndexOf(evidence)!==at){
   row.flags.push(at<0?risk.missing:risk.repeated);
   return row;
  }
  row.matched=true;
  row.before=text.slice(0,at);
  row.after=text.slice(at+evidence.length);
  const flags=new Set<string>();
  context(text,at,row,headings,flags);
  if(broken)flags.add(risk.answer);
  const terms=(index.terms??[]).filter(t=>t.mentions.some(m=>m.chapter===chapter.id));
  // The map contains just the explanation. Check the complete note, even
  // there. A condition stated on the first line qualifies later steps too.
  if(lesson){
    for(const item of claimIssues)if(item.topic===topic.id)flags.add(item.issue);
   for(const line of lessonLines(lesson))bodies.add(line);
    // A slide may omit a secondary concept without contradicting the
    // source. Surface the gap to a reviewer without rejecting the lesson.
    const note=compact([...bodies].join('\n'));
    if(/(?:α|\\alpha)\s*(?:≥|>=|\\geq?)\s*0/u.test(evidence)&&/(?:α|alpha)/iu.test(note)&&
      !/(?:非负|不(?:小|低)于[0零]|≥0|>=0|\\geq?0|0≤)/u.test(note))flags.add(risk.strength);
    if(/\bF[- ]measure\b/iu.test(evidence)&&/weighted harmonic mean/iu.test(evidence)&&
      !/(?:F[值分度指β₁1_]|调和平均|F[- ]?measure)/iu.test(note))flags.add(risk.measure);
   if(teachingCondition([...bodies],evidence))flags.add(risk.qualification);
   for(const field of Object.values(lesson.derivation??{}))bodies.add(field);
   if(derivationIssue(lesson.derivation,evidence))flags.add(risk.derivation);
  }
  const original=lesson?undefined:formulas(evidence);
  for(const parts of [headings,bodies])for(const claim of parts){
   if(compact(claim)===compact(evidence))continue;
   const isHeading=parts===headings;
   const diff=citationDifferences(claim,evidence,terms,isHeading);
   if(diff.quantity)flags.add(risk.quantity);
   if(diff.condition&&!lesson)flags.add(risk.condition);
   if(diff.scope)flags.add(risk.scope);
   if(!original){
    if(diff.norm||lessonFormulaConflict(claim,evidence))flags.add(risk.formula);
    continue;
   }
   const actual=formulas(claim);
   if(diff.norm||[...actual].some(t=>!original.has(t))||
      !isHeading&&[...original].some(t=>!actual.has(t)))flags.add(risk.formula);
  }
  row.flags=[...flags];
  return row;
 });
}
