import {Graph,alg} from '@dagrejs/graphlib';
import {z} from 'zod';
import {studioEvidenceConflict} from './studio-evidence.mjs';
export const coursePartSize=12;
const part=id=>Math.ceil(id/coursePartSize);
const location=id=>'第'+part(id)+'册第'+((id-1)%coursePartSize+1)+'项';

// Keep the archived wording stable. Only a question explicitly naming both
// lessons can establish a pair of citations when rendering an old deck.
export function chapterQuestion(kind,members,evidence,group=0){
 const first=members[0].heading,last=members.at(-1).heading;
 const text=kind==='course'?'“'+first+'”和“'+last+'”分别属于哪个模块？':
  members.length===1?'怎样用本节原文说明“'+first+'”？':
  '“'+first+'”与“'+last+'”分别说明什么？两者有什么联系？';
 if(!studioEvidenceConflict(text,evidence))return {text,compares:members.length>1};
 return {text:kind==='course'?'按本课讲解顺序，开篇和收尾的章节分别属于哪个模块？':
  '本课第'+['一','二','三'][group]+'组章节围绕哪个主题展开？',compares:false};
}

// A transition identifies where to read, never an unverified fact from a
// hidden chapter. Neither adjacent position nor a shared term implies need.
export function courseBridge(course,members,evidence){
 if(!course?.part)return;
 const current=course.part;
 const local=new Map(members.map(t=>[t.ordinal,t]));
 const links=course.links.filter(([a,b])=>part(a)!==part(b)&&
  (local.has(a)||local.has(b)));
 const rank=['requires','repeat','reference','concept'];
 links.sort((a,b)=>rank.indexOf(a[2])-rank.indexOf(b[2]));
 const prompt=(later)=>{
  const edge=links.find(([a,b])=>later?Math.max(part(a),part(b))>current:Math.min(part(a),part(b))<current);
  if(!edge){
   const next=later&&current<Math.ceil(course.total/coursePartSize);
   if(!next&&(later||current===1))return {text:''};
   const {ordinal,heading}=next?members.at(-1):members[0];
   const text=next?'学完“'+heading+'”后可继续阅读第'+(current+1)+'册。':'接续第'+(current-1)+'册，从“'+heading+'”开始。';
   return {text,ordinal};
  }
  const [a,b,kind]=edge,here=local.has(b)?b:a,there=here===b?a:b;
  const name='“'+local.get(here).heading+'”所在章节';
  const other=location(there);
  const text=kind==='requires'? here===b?'学习'+name+'前，先复习'+other+'。':other+'会用到'+name+'的知识。':
   kind==='repeat'?here===b?name+'与'+other+'有重复，可侧重新内容。':other+'将回顾'+name+'的内容。':
   kind==='reference'?here===b?name+'引用了'+other+'。':other+'引用了'+name+'。':
   name+'与'+other+'有共同概念，可对照阅读。';
  return {text,ordinal:here};
 };
 const before=prompt(false),after=prompt(true);
 for(const rows of [[before,after],[before]]){
  const text=rows.map(row=>row.text).join('');
  if(text&&text.length<=80&&!studioEvidenceConflict(text,evidence))
   return {text,ordinals:[...new Set(rows.map(row=>row.ordinal).filter(Boolean))]};
 }
 return {text:'本册为第'+current+'册，请结合全课程大纲核对前后章节。',ordinals:[]};
}

// The private course catalogue never travels to the gateway. The slice
// contains positions in the current sources and ordinal links only. All
// offsets refer to UTF-16 code units, as do the existing V2 source limits.
const positive=z.number().int().positive();
const offset=z.number().int().min(0).max(700);
const position=z.tuple([positive,offset,offset]);
const schema=z.strictObject({
 version:z.union([z.literal(1),z.literal(2)]),digest:z.string().regex(/^[0-9a-f]{64}$/),total:positive,
 part:z.number().int().nonnegative(),ids:z.array(positive).min(1).max(coursePartSize),
 links:z.array(z.tuple([positive,positive,z.enum(['requires','reference','repeat','concept'])])).max(144),
 focus:z.array(position).max(coursePartSize),
 repeats:z.array(z.tuple([positive,offset,offset,positive])).max(120),
 revisit:z.array(positive).min(1).max(coursePartSize).optional()
});

export function orderedCourse({version,digest,total,part,ids,links,focus,repeats,revisit}){
 return {version,digest,total,part,ids,links,focus,repeats,...(revisit?{revisit}:{})};
}
function dependencies({ids,links}){
 const g=new Graph().setNodes(ids.map(String));
 for(const [from,to,kind] of links)if(kind==='requires')g.setEdge(String(from),String(to));
 return g;
}
export function courseOrder(window){
 const graph=new Graph().setNodes(window.ids.map(String));
 let ordered=true;
 for(const [from,to,kind] of window.links)if(kind==='requires'&&window.ids.includes(from)&&window.ids.includes(to)){
  graph.setEdge(String(from),String(to));
  if(from>to)ordered=false;
 }
 return ordered?window.ids.slice():alg.topsort(graph).map(Number);
}
export function courseWindowIssue(window,sources){
 const issue='全课程大纲与本次生成范围不匹配';
 if(!schema.safeParse(window).success)return issue;
 const {total,part,ids,links,focus,repeats}=window;
 if(window.revisit&&(window.version!==2||new Set(window.revisit).size!==window.revisit.length||
    window.revisit.some(id=>!ids.includes(id))))return issue;
 const groups=new Map();
 const chapter=sources.map(s=>{
  const key=JSON.stringify([s.material,s.section]);
  if(!groups.has(key))groups.set(key,ids[groups.size]);
  return groups.get(key);
 });
 if(total<=coursePartSize&&(window.version===1||part!==0))return issue;
 const first=part?(part-1)*coursePartSize+1:1;
 if(groups.size!==ids.length||ids.length!==Math.min(coursePartSize,total-first+1)||
  ids.some((id,i)=>id>total||(part?id!==first+i:i>0&&id<=ids[i-1])))return issue;
 const edges=new Set();
 for(const [from,to,kind] of links){
  const key=from+'-'+to+'-'+kind;
  if(from>total||to>total||from===to||!ids.includes(from)&&!ids.includes(to)||edges.has(key)||
    (kind==='repeat'||kind==='concept')&&Math.ceil(from/coursePartSize)>=Math.ceil(to/coursePartSize))return issue;
  edges.add(key);
 }
 if(!alg.isAcyclic(dependencies(window)))return '全课程大纲存在循环先修关系';
 const valid=([source,start,end])=>{
  const s=sources[source-1]?.text;
  return s&&start<end&&end<=s.length&&s.slice(start,end).trim().length>=4&&
   !/[\uD800-\uDBFF]$/u.test(s.slice(0,start))&&!/[\uDC00-\uDFFF]/u.test(s[end]??'');
 };
 const seen=new Set();
 for(const range of focus){
  const id=chapter[range[0]-1];
  if(!valid(range)||seen.has(id))return issue;
  seen.add(id);
 }
 for(const range of repeats){
  if(!valid(range)||Math.ceil(range[3]/coursePartSize)>=Math.ceil(chapter[range[0]-1]/coursePartSize))return issue;
 }
 return null;
}

export function courseGuidance(course){
 if(!course)return '';
 return (course.revisit?'course.revisit 列出的章节复用已讲知识，请简短回顾，突出本章新增应用和适用条件。':'')+
  '课程大纲 course.ids 按当前资料章节顺序列出全课程序号，每12章一册。'+
  'links 的每项为[来源章,当前章,关系]。requires 才是有依据的先修，按先修顺序讲解。reference 为原文引用，concept 表示共同概念，repeat 表示前册已出现相同表述。'+
  '优先讲解新用法，重复内容仅作回顾。用本册原文衔接前后册，不臆造范围外的章节名、事实或依赖。'+
  'focus 是建议的[片段序号,起点,终点]，repeats 末位是首讲章号。只在导航中说明跨册位置，事实须来自本章。';
}

// Check actual lecture order, not material order or the cover's citation.
// An ordinary V2 response can cover only a subset. Missing chapters are
// reported by coverage; only dependencies with both ends present apply.
export function courseLessonIssue(course,chapters,outline,slides){
 if(!course)return null;
 const parents=new Set(outline.map(t=>t.parent));
 const leaves=new Map();
 for(const t of outline)if(!parents.has(t.id)){
  const i=chapters.findIndex(c=>c.sources.some(s=>s.id===t.source));
  if(i>=0)leaves.set(t.id,course.ids[i]);
 }
 const order=slides?slides.slice(1,-1).map(row=>row.topic):outline.map(t=>t.id);
 const seen=new Map();
 for(const [i,topic] of order.entries()){
  const id=leaves.get(topic);
  if(id&&!seen.has(id))seen.set(id,i);
 }
 for(const [from,to,kind] of course.links)if(kind==='requires'&&seen.has(from)&&seen.has(to)&&seen.get(from)>seen.get(to))
  return '知识点讲解顺序与本册已核实的先修关系不一致';
 return null;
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
