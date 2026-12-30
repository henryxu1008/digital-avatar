import {z} from 'zod';
import {arrangeCourse,courseOrder} from './studio-course.mjs';
import {lessonChapterIssue,lessonLines,lessonPassages,lessonSchema,moduleKeys,unfinishedLessonText} from './studio-lesson.mjs';
import {layeredDerivationIssue,lessonClaimIssues,needsDerivation} from './studio-lesson-quality.mjs';
import {studioEvidenceConflict} from './studio-evidence.mjs';

const fields=(keys,make)=>Object.fromEntries(keys.map(k=>[k,make(k)]));
const compact=s=>s.normalize('NFKC').replace(/\s+/gu,'');
const duplicates=lines=>new Set(lines.map(compact)).size!==lines.length;
const reserved=['带着问题学习','学习检查与解答'];
const headings=plan=>[plan.title,...Object.values(plan.modules),...reserved];

// Strict decoding can close a JSON string at its limit and still report
// a normal stop. Inspect prose at each boundary, before paying for it.
// Enum values such as D1 are routing keys, never learner-facing text.
function proseIssue(schema,value,path=[]){
 if(value===null)return;
 if(schema instanceof z.ZodNullable)return proseIssue(schema.unwrap(),value,path);
 if(schema instanceof z.ZodObject){
  for(const [key,field] of Object.entries(schema.shape)){
   const issue=proseIssue(field,value[key],[...path,key]);
   if(issue)return issue;
  }
 }
 if(!(schema instanceof z.ZodString))return;
 const name=path.join('.');
 if(/\p{Cc}/u.test(value))return name+' 中含不可见控制字符，请改用普通文本和 Unicode 公式';
 if(/(?:^|[^a-z0-9])D[1-9]\d?(?:章|节|中|的|所述|[：:、])/iu.test(value))
  return name+' 中出现内部章节编号，请直接写知识点名称';
 if(unfinishedLessonText(value)||value.length===schema.maxLength&&!/[。.!！?？]$/u.test(value))
  return name+' 可能在句中截断，请缩短并完整收尾';
}

function opening(plan,{course,sources}){
 // compileLesson anchors the introduction to the first *presented*
 // chapter, which need not be the first one in receipt order.
 const order=arrangeCourse(course,sources,Object.keys(plan.modules),sources.map(s=>({...s,theme:plan.themes[s.id]})));
 return order.interleave?order.members[0]:order.members.find(row=>row.theme===order.keys[0]);
}

function planIssue(plan,input){
 const {sources}=input;
 if(duplicates(headings(plan)))return '教学计划中的课程与各模块标题应互不相同';
 const groups=Object.keys(plan.modules).map(k=>sources.filter(s=>plan.themes[s.id]===k));
 if(groups.some(group=>!group.length))return '教学计划中每个模块至少需要一章';
 const cross=rows=>new Set(rows.map(s=>s.material)).size>1;
 if(cross(sources)&&!groups.some(cross))return '请把不同教材的相关章节编入同一模块以便对照';
 if(!Object.keys(selections(opening(plan,input),plan)).length)
  return '课程标题或导学问题含具体测量值，请改为贯穿全课的概念问题';
}

function selections(s,intro){
 const texts=Object.entries(lessonPassages(s.text)).filter(([,t])=>
  compact(t).length>=4&&s.text.indexOf(t)===s.text.lastIndexOf(t)&&
  (!intro||!studioEvidenceConflict(intro.title+'\n'+intro.objective,t)));
 return Object.fromEntries(texts);
}

export function layeredMaterialsIssue(sources){
 return sources.some(s=>!Object.keys(selections(s)).length)?'本章没有可唯一定位的原文片段':null;
}

function chapterSchema(template,passages){
 const math=Object.values(passages).map(needsDerivation);
 const derivation=template.shape.derivation;
 return template.omit({theme:true}).extend({passage:z.enum(Object.keys(passages)),
  derivation:math.every(Boolean)?derivation.unwrap():math.some(Boolean)?derivation:z.null()});
}

function groupsFor(sources,plan,template){
 return fields(Object.keys(plan.modules),key=>{
  const rows=sources.filter(s=>plan.themes[s.id]===key);
  // Keep a fixed left book for this module, including courses with more
  // than two books. The right set never includes the left material.
  const first=rows[0].material;
  const left=rows.filter(s=>s.material===first).map(s=>s.id);
  const right=rows.filter(s=>s.material!==first).map(s=>s.id);
  const comparison=right.length?template.shape.comparison.unwrap().extend({
   left:z.enum(left),right:z.enum(right)
  }).nullable():z.null();
  const schema=template.omit({heading:true}).extend({comparison,check:z.enum(rows.map(s=>s.id))});
  return {left,right,schema};
 });
}

function decode(schema,raw){
 if(typeof raw!=='string'||raw.length>100000)return;
 try{return schema.safeParse(JSON.parse(raw)).data}catch{return}
}

// Reconstruct the chapter sequence and every model-writable key from the
// approved request. The worker verifies each receipt digest in order. The
// current step never accepts a second copy of a paid chapter or the plan.
export function layeredStep(input){
 const {sources,course,layer}=input;
 const {index,prior}=layer;
 if(!Number.isInteger(index)||index<0||index>sources.length+1||!Array.isArray(prior)||prior.length!==index)
  throw Error('分层讲解步骤与已有回执不匹配');
 const keys=moduleKeys(sources.length),ids=sources.map(s=>s.id);
 const base=lessonSchema(sources).shape,template=base.modules.shape.A;
 const schema=z.strictObject({title:base.title,objective:base.objective,
  modules:z.strictObject(fields(keys,()=>template.shape.heading)),
  themes:z.strictObject(fields(ids,()=>base.lessons.shape.D1.shape.theme))});
 if(!index){
  const issue=layeredMaterialsIssue(sources);
  if(issue)throw Error(issue);
  return {phase:'plan',schema};
 }
 const plan=decode(schema,prior[0]);
 if(!plan||planIssue(plan,input))throw Error('教学计划回执无效');
 const order=courseOrder(course).map(n=>sources[course.ids.indexOf(n)]);
 const first=opening(plan,input).id;
 const lessons={};
 for(const [i,s] of order.entries()){
  const passages=selections(s,s.id===first?plan:null);
  if(!Object.keys(passages).length)throw Error('本章没有可唯一定位的原文片段');
  const schema=chapterSchema(base.lessons.shape[s.id],passages);
  if(index===i+1)return {phase:'chapter',source:s.id,chapter:s,plan,lessons,passages,schema};
  const lesson=decode(schema,prior[i+1]);
  if(!lesson)throw Error('章节回执无效');
  lessons[s.id]={theme:plan.themes[s.id],...lesson};
 }
 const groups=groupsFor(sources,plan,template);
 return {phase:'synthesis',plan,lessons,groups,
  schema:z.strictObject({modules:z.strictObject(fields(keys,k=>groups[k].schema))})};
}

function chapterIssue({chapter,passages,plan,lessons},lesson,sources){
 const evidence=passages[lesson.passage],previous=Object.values(lessons);
 // With a choice of both prose and mathematical passages the schema
 // alone cannot require a derivation conditionally on the selected one.
 if(lesson.derivation&&!needsDerivation(evidence))return '所选片段没有计算依据，推导应填 null';
 if(duplicates([...headings(plan),...previous.map(l=>l.heading),lesson.heading]))return '本章标题与课程、模块或已讲章节重复';
 const issue=layeredDerivationIssue(lesson,evidence)||lessonChapterIssue(lesson,evidence,sources.map(s=>s.text),previous);
 if(issue)return issue;
 const lines=lessonLines(lesson);
 if(duplicates(lines))return '本章讲解和各步骤要点不能重复';
 if(studioEvidenceConflict([lesson.heading,...lines].join('\n'),evidence))return '讲解中的数值或单位与引文不符';
 const topic=chapter.id;
 return lessonClaimIssues({outline:[{id:topic,heading:lesson.heading,evidence}],
  teaching:{lessons:[{topic,...lesson}]}})[0]?.issue;
}

export function readLayeredStep(input,raw){
 let step;
 try{step=layeredStep(input)}catch{return {issue:'分层讲解缺少有效的前序回执'};}
 const data=decode(step.schema,raw);
 if(!data)return {issue:'分层讲解字段不完整，或引用了本步骤之外的章节和片段'};
 const truncated=proseIssue(step.schema,data);
 if(truncated)return {issue:truncated};
 const text=JSON.stringify(data);
 if(step.phase==='synthesis'){
  const {plan,lessons}=step;
  const modules=fields(Object.keys(plan.modules),k=>({heading:plan.modules[k],...data.modules[k]}));
  const assembled=JSON.stringify({title:plan.title,objective:plan.objective,modules,lessons});
  // The caller validates this immutable projection with readOutlineResult.
  return {issue:null,text,assembled};
 }
 const issue=step.phase==='plan'?planIssue(data,input):chapterIssue(step,data,input.sources);
 return issue?{issue}:{issue:null,text};
}
