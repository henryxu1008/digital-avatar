import {coursePartSize,type CourseIndex,type SemanticPair} from '../shared/studio-course.mjs';
import {matchesAcronymUse} from './studio-semantic-terms.ts';
import {resolvedPair,reviewedTerm} from './studio-reviewed-course.ts';
import {reviewCoursePair} from './studio-relation-review.ts';

export type CourseConnection={from:number;to:number;kind:'requires'|'reference'|'repeat'|'concept';evidence?:string;term?:string;confirmed?:boolean};
type Chapter=CourseIndex['chapters'][number];

// Only the exporter supplies Markdown structure. In particular a line from
// the source document must not create a new heading, child or embedded image.
export function markdownInline(value:string){
 return value.replace(/[\s\p{Cc}]+/gu,' ').trim()
  .replace(/&/gu,'&amp;').replace(/</gu,'&lt;').replace(/>/gu,'&gt;')
  .replace(/[\\\x60*_[\]{}#!|~$]/gu,'\\$&')
  .replace(/^[-+=]/u,'\\$&').replace(/^(\d+)([.)])(?=\s|$)/u,'$1\\$2');
}

export function coursePosition(chapter:Chapter,format='第{part}册第{item}项'){
 const item=(chapter.id-1)%coursePartSize+1;
 return format.replace('{part}',String(chapter.part)).replace('{item}',String(item));
}

// Both the viewer and the export follow the source order, even when a deck
// introduces topics in another order. Only index edges touching the open part
// in the viewer, and build the complete adjacency list once for a download.
export function courseConnections(index:CourseIndex,part?:number){
 const result=new Map<number,CourseConnection[]>();
 function add(link:CourseConnection){
  const from=index.chapters[link.from-1],to=index.chapters[link.to-1];
  if(!from||!to||link.from===link.to)return;
  for(const chapter of [from,to]){
   if(part&&chapter.part!==part)continue;
   const list=result.get(chapter.id)??[];
   list.push(link);result.set(chapter.id,list);
  }
 }
 const confirmed=new Set(index.reviewed?.prerequisites.map(([a,b])=>a+'/'+b));
 for(const link of index.links)add(link.kind==='requires'&&confirmed.has(link.from+'/'+link.to)?
  {from:link.from,to:link.to,kind:link.kind,confirmed:true}:link);
 for(const link of index.repeats)add({...link,kind:'repeat'});
 for(const link of index.concepts??[])add({...link,kind:'concept'});
 return result;
}

export function courseSuggestions(index:CourseIndex,semantic:SemanticPair[]=[],vectors:SemanticPair[]=[]){
 const matchesUse=({kind,uses,term,left}:SemanticPair)=>kind!=='infer'||!uses||matchesAcronymUse(uses,term+'\n'+left);
 const local=(index.inferred??[]).filter(p=>matchesUse(p)&&!resolvedPair(index,p));
 const links=new Set(local.map(p=>[p.from,p.to].sort().join('/')));
 // A paid receipt contains the proposed pairs. Only this private projection
 // can compare their scope with aliases across the entire course. Never
 // reinterpret a reference to an API name as a definition of its variants.
 const implementation=/(?:\bis implemented (?:in|by|as) [\w.]+|(?:参见|实现见|详见)\s*[\w.]+)[.。]?$/iu;
 const shown=semantic.filter(p=>{
  if(!index.chapters[p.from-1]||!index.chapters[p.to-1]||!matchesUse(p)||resolvedPair(index,p))return false;
  if(p.kind!=='same'&&links.has([p.from,p.to].sort().join('/')))return false;
  if(implementation.test(p.left)||implementation.test(p.right))return false;
  if(p.kind!=='same')return true;
  const a=p.left.toLowerCase(),b=p.right.toLowerCase();
  for(const topic of index.terms??[]){
   if(!topic.mentions.some(m=>m.chapter===p.from)||!topic.mentions.some(m=>m.chapter===p.to))continue;
   const names=[topic.name,...topic.aliases].map(n=>n.toLowerCase());
   if(names.some(n=>a.includes(n))&&names.some(n=>b.includes(n)))continue;
   for(const phrase of names){
    const words=phrase.split(' ');
    if(words.length<3)continue;
    const broader=words.slice(1).join(' ');
    if(a.includes(phrase)&&b.includes(broader)||b.includes(phrase)&&a.includes(broader))return false;
   }
  }
  return true;
 });
 // A local nearest neighbour is only a reading suggestion. An API reference
 // may be useful here even when it cannot support a model's equivalence claim.
 const pairs=[...local,...shown];
 for(const p of vectors){
  if(p.kind!=='related'||p.from===p.to||!index.chapters[p.from-1]||!index.chapters[p.to-1]||resolvedPair(index,p))continue;
  if(!pairs.some(t=>t.from===p.from&&t.to===p.to||t.to===p.from&&t.from===p.to))pairs.push(p);
 }
 return pairs;
}

export function courseMarkdown(index:CourseIndex,suggestions:SemanticPair[]=[],vectors:SemanticPair[]=[]):string{
 const semantic=courseSuggestions(index,suggestions,vectors);
 const {chapters}=index;
 if(chapters.some((chapter,i)=>chapter.id!==i+1||chapter.part!==Math.floor(i/coursePartSize)+1))
  throw Error('课程大纲编号无效。');
 const lines=['# 全课程大纲','',
  '范围：本机所选资料的全部 '+chapters.length+' 个章节或页面，共 '+Math.ceil(chapters.length/coursePartSize)+' 册。各项按原始资料顺序编号，包含本次生成范围之外的章节。','',
  '前后册反映阅读顺序。先修关系标明教师确认或教材依据，重复回顾与共同概念不表示先修关系。',''];
 const connections=courseConnections(index);
 for(const chapter of chapters){
  if((chapter.id-1)%coursePartSize===0)lines.push('## 第'+chapter.part+'册','');
  // Anchor headings consist solely of validated ordinal numbers and fixed
  // text. Neither a filename nor a model-supplied title becomes a link URL.
  lines.push('### '+coursePosition(chapter),'',
   '- 章节：'+markdownInline(chapter.section),'- 资料：'+markdownInline(chapter.material));
  if(chapter.focus)lines.push('- 本章重点：'+markdownInline(chapter.focus));
  for(const link of connections.get(chapter.id)??[]){
   const incoming=link.to===chapter.id;
   const target=chapters[(incoming?link.from:link.to)-1],location=coursePosition(target);
   const label=link.kind==='requires'?(incoming?'先修章节':'以本章为先修'):
    link.kind==='reference'?(incoming?'本章引用':'引用本章'):
    link.kind==='repeat'?(incoming?'重复回顾 · 首讲':'后续回顾'):'共同概念';
   lines.push('- '+label+(link.term?'「'+markdownInline(link.term)+'」':'')+'：['+location+'](#'+location+') · '+markdownInline(target.section));
   if(link.confirmed)lines.push('  - 教师已确认先修关系');
   else if(link.evidence)lines.push('  - 依据（'+coursePosition(chapters[link.to-1])+'）：'+markdownInline(link.evidence));
  }
  lines.push('');
 }
 const cite=(id:number,evidence:string)=>{
  const chapter=chapters[id-1];
  if(!chapter)return;
  const address=coursePosition(chapter);
  lines.push('- ['+address+'](#'+address+') · '+markdownInline(chapter.material)+' · '+markdownInline(chapter.section),
   '  - '+markdownInline(evidence));
 };
 if(index.terms?.length){
  lines.push('## 知识点与别名','');
  for(const term of index.terms){
   const {name,aliases,mentions}=term;
   lines.push('### '+markdownInline(name),'');
   const point=reviewedTerm(index,term);
   if(point){
    lines.push('教师已确认','');
    if(point.description)lines.push('定义 · '+markdownInline(point.description),'');
    if(point.conditions)lines.push('适用条件 · '+markdownInline(point.conditions),'');
    if(point.counterexample)lines.push('反例 · '+markdownInline(point.counterexample),'');
   }
   if(aliases.length)lines.push('别名 · '+aliases.map(markdownInline).join('、'),'');
   for(const row of mentions)cite(row.chapter,row.evidence);
   lines.push('');
  }
 }
 if(semantic.length){
  lines.push('## 关系建议 · 待核实','','以下关系供对照阅读，不改变已确认的先修顺序。','');
  for(const row of semantic){
   const label=row.kind==='same'?'可能同义':row.kind==='infer'?'隐含先修':'相关概念';
   lines.push('### '+label+' · '+markdownInline(row.reason),'');
   lines.push('证据复核 · '+markdownInline(reviewCoursePair(index,row).reason),'');
   if(row.uses)lines.push('后文使用的术语 · '+markdownInline(row.uses),'');
   cite(row.from,row.left);cite(row.to,row.right);
   lines.push('');
  }
 }
 return lines.join('\n');
}
