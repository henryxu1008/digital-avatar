import {Graph,alg} from '@dagrejs/graphlib';
import {courseOrder} from '../shared/studio-course.mjs';
import {options} from '../shared/studio-passages.mjs';

const instructions='本次为全课程大纲中的一个范围。course.ids 与章节顺序一一对应，links 记录[来源序号,使用序号,关系]。'+
 'requires 表示前置知识，reference 是章节引用，concept 只表示概念重现，repeat 表示有重复原句。不要把后三者视为先修。'+
 '优先选择 focus 推荐的原文编号，但应跳过缺少必要语境的句子。已讲概念选择新用法、新条件或例题，避免重复定义。'+
 '仅按本次引文拟标题，不写其他分册的标题和编号。';

export function courseContext(course){
 if(!course)return {};
 const {ids,links,part,total}=course;
 return {course:{ids,links,part,total,order:courseOrder(course),...(course.revisit?{revisit:course.revisit}:{})}};
}
export const courseInstructions=course=>course?instructions+(course.revisit?
 'course.revisit 的章节已讲过相同知识点，保留章节并优先选新条件、应用或练习，避免重复介绍概念。':''):'';

// Exclude duplicate evidence BEFORE the model selects a reference. When
// every usable fact is repeated, keep the chapter and label it a review.
export function selectCourseChoices(chapter,course,sentences){
 if(!course)return;
 const index=Number(chapter.id.slice(1))-1;
 chapter.ordinal=course.ids[index];
 if(course.revisit?.includes(chapter.ordinal))chapter.review=true;
 const range=c=>{
  const source=chapter.sources.find(s=>s.id===c.source);
  const start=source.text.indexOf(c.evidence);
  return [Number(c.source.slice(1)),start,start+c.evidence.length];
 };
 const novel=c=>{
  const [n,start,end]=range(c);
  return !course.repeats.some(([source,a,b])=>source===n&&a<end&&start<b);
 };
 // A run of recaps can exhaust all ten slots before the first new fact.
 // Look behind that cap before classifying the whole chapter as a review.
 let fresh=chapter.choices.filter(novel);
 if(!fresh.length)fresh=options(chapter,sentences,novel);
 if(fresh.length)chapter.choices=fresh;
 else if(chapter.choices.length)chapter.review=true;
 for(const c of chapter.choices){
  const [n,start,end]=range(c);
  if(course.focus.some(([source,a,b])=>source===n&&start===a&&end===b))chapter.focus=c.ref;
 }
}

// Group order follows explicit dependencies, never citations. A -> B -> A
// between modules can still be a valid chapter DAG. Interleave those
// modules in chapter order, keeping each parent before its own leaves.
export function arrangeCourse(course,chapters,keys,members){
 if(!course)return {keys,members};
 const byId=new Map(chapters.map((c,i)=>[course.ids[i],members[i]]));
 const graph=new Graph().setNodes(keys);
 for(const [from,to,kind] of course.links){
  const a=byId.get(from)?.theme,b=byId.get(to)?.theme;
  if(kind==='requires'&&a&&b&&a!==b)graph.setEdge(a,b);
 }
 const ordered=courseOrder(course).map(id=>byId.get(id));
 if(!alg.isAcyclic(graph))return {keys:[...new Set(ordered.map(t=>t.theme))],members:ordered,interleave:true};
 const aligned=graph.edges().every(e=>keys.indexOf(e.v)<keys.indexOf(e.w));
 return {keys:aligned?keys:alg.topsort(graph),members:ordered};
}
