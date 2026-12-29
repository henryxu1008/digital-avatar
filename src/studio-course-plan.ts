import {coursePartSize,type CourseIndex,type CourseWindow} from '../shared/studio-course.mjs';
import {options} from '../shared/studio-passages.mjs';
import type {StudioSource} from '../shared/studio-batch.mjs';
import {textId} from './learning-summary.ts';
import {createCourseIndex} from './studio-course-index.ts';
import {createCourseRepeats} from './studio-course-repeats.ts';
import {createSemanticTerms} from './studio-semantic-terms.ts';

const sentences=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'sentence'}):undefined;
const words=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):undefined;
const scope=(material:string,section:string)=>JSON.stringify([material,section]);
const part=(id:number)=>Math.ceil(id/coursePartSize);
const title=(s:string)=>s.replace(/^(?:第\s*[\d一二三四五六七八九十百千零〇两]+\s*[章节]|(?:chapter\s+)?\d+(?:\.\d+)*\b)[\s.:：、-]*/iu,'')
 .replace(/\s*·\s*第\s*\d+(?:[–-]\d+)?\s*页$/u,'').trim();
const generic=/^(?:实现|简洁实现|错误|问题|限制|基础|练习|应用|方法|案例|示例|介绍|使用|课程|内容|学习|第一部分|第二部分|Python|chapter|section)$/iu;

// A shared term is a reading aid only. It cannot establish an equivalent
// claim or a prerequisite. Match whole title terms, not arbitrary substrings.
function terms(label:string){
 const name=title(label),all=new Set<string>();
 // Some tokenizers split a short compound such as 解释器 into two words.
 for(const term of name.split(/的|[与和、]|\s+/u))if(term.length>=2&&term.length<=12&&/^\p{L}+$/u.test(term)&&!generic.test(term))all.add(term);
 if(name.length>=2&&name.length<=16&&/^\p{L}+$/u.test(name)&&!generic.test(name))all.add(name);
 if(words)for(const {segment,isWordLike} of words.segment(name)){
  if(isWordLike&&segment.length>=3&&segment.length<=24&&/^\p{L}+$/u.test(segment)&&!generic.test(segment))all.add(segment);
 }
 return [...all].slice(0,6);
}

export function createCoursePlan(semantic=false){
 const glossary=semantic?createSemanticTerms():undefined;
 const index=createCourseIndex(),duplicates=createCourseRepeats();
 const concepts:NonNullable<CourseIndex['concepts']>=[],introduced=new Map<string,number>();
 const anchors=new Map<number,string>(),ordinals=new Map<string,number>();
 // Keep only the best candidate fragment for the current range. No
 // previously read file or full collection of chunks is retained.
 const preferred=new Map<number,string>();
 let count=0;
 function add(material:string,section:string,texts:string[],chunks:string[],selected:boolean){
  const id=++count;
  index.add({material,section,texts});
  glossary?.add(id,section,texts);
  if(id<=20_000)duplicates.add(id,texts);
  if(selected)ordinals.set(scope(material,section),id);
  const keywords=terms(section);
  const candidates=chunks.slice(0,3);
  if(chunks.length>3)candidates.push(chunks.at(-1)!);
  if(words&&part(id)>1&&introduced.size){
   const hits=new Map<number,string>();
   const body=section+'\n'+candidates.join('\n');
   // Segmenter may split a compound like 线性回归 into two words.
   let previous='';
   for(const {segment,isWordLike} of words.segment(body)){
    if(!isWordLike){previous='';continue}
    for(const term of [segment,previous+segment]){
     const from=introduced.get(term);
     if(!from||part(from)>=part(id))continue;
     if((hits.get(from)?.length??0)<term.length)hits.set(from,term);
    }
    previous=segment;
   }
   for(const [from,term] of [...hits].sort((a,b)=>b[1].length-a[1].length).slice(0,3))
    concepts.push({from,to:id,term:structuredClone(term)});
  }
  for(const term of keywords)if(!introduced.has(term))introduced.set(structuredClone(term),id);
  if(!sentences)return;
  const choices=candidates.flatMap((text,i)=>options({id:'C'+id,sources:[{id:String(i),text}]},sentences));
  const score=({source,evidence:t}:typeof choices[number])=>
   (duplicates.owner(id,t)?-100:0)+Number(keywords.some(k=>t.includes(k)))*6+
   Number(/(?:称为|等价|指的是|用于|提供了|是指|通过|如果.{1,30}则|可以用|调用|应当|必须|不得)/u.test(t))*2+
   Number(t.length>=15&&t.length<=105)*3+Number(/[。.!！]$/u.test(t))*2-
   Number(/^(?:本[节章]|下文|图\s*\d|上述|我们将|首先|例如|第\s*\d+|另一方面|至此|前文|更妙的是|正如)/u.test(t))*4-
   Number(/^(?:改编自|摘自|来源|引自|\[\d+\]|参考文献)|https?:/u.test(t))*20-
   Number(/[{}\\]/u.test(t))*1.5-Number(source)*2.4;
  // Compute each quotation's normalization and overlap exactly once.
  let best:typeof choices[number]|undefined,bestScore=-10;
  for(const candidate of choices){
   const value=score(candidate);
   if(value>bestScore){best=candidate;bestScore=value}
  }
  if(best){
   anchors.set(id,structuredClone(best.evidence));
   if(selected)preferred.set(id,structuredClone(candidates[Number(best.source)]));
  }
 }
 function finish(sources:StudioSource[],volume:number){
  const {chapters,links}=index.finish();
  for(const row of chapters)row.focus=anchors.get(row.id);
  const courseIndex:CourseIndex={chapters,links,concepts,repeats:duplicates.finish()};
  if(glossary){
   courseIndex.terms=glossary.finish();
   courseIndex.inferred=glossary.uses(courseIndex);
  }
  const ids=sources.map(s=>ordinals.get(scope(s.material,s.section))!);
  const course:CourseWindow={version:glossary?2:1,digest:textId(JSON.stringify(courseIndex)),total:count,part:volume,
   ids:[...new Set(ids)],links:[],focus:[],repeats:[]};
  const selected=new Set(ids);
  const connections:CourseWindow['links']=[
   ...links.map(({from,to,kind}):CourseWindow['links'][number]=>[from,to,kind]),
   ...courseIndex.repeats.map(({from,to}):CourseWindow['links'][number]=>[from,to,'repeat']),
   ...concepts.map(({from,to}):CourseWindow['links'][number]=>[from,to,'concept'])
  ];
  // Bound both directions even for a foundation chapter referenced by
  // thousands of other chapters. Incoming edges have priority.
  const incoming=connections.filter(([,to])=>selected.has(to));
  const outgoing=connections.filter(([from,to])=>selected.has(from)&&!selected.has(to));
  course.links=[...incoming,...outgoing].slice(0,144);
  const anchored=new Set<number>();
  for(const [i,s] of sources.entries()){
   const id=ids[i],chunk=preferred.get(id);
   if(count>coursePartSize&&chunk&&!sources.some((t,j)=>ids[j]===id&&t.text===chunk))s.text=chunk;
   const focus=anchors.get(id),at=focus?s.text.indexOf(focus):-1;
   if(focus&&at>=0&&!anchored.has(id)){
    course.focus.push([i+1,at,at+focus.length]);
    anchored.add(id);
   }
   if(!sentences||course.repeats.length>=120)continue;
   for(const {index:start,segment} of sentences.segment(s.text)){
    const owner=duplicates.owner(id,segment);
    if(!owner)continue;
    course.repeats.push([i+1,start,start+segment.length,owner]);
    if(course.repeats.length>=120)break;
   }
  }
  return {course,courseIndex};
 }
 return {add,finish};
}
