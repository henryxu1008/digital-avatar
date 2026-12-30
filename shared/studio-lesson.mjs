import {z} from 'zod';
import {arrangeCourse} from './studio-course.mjs';
import {lessonFormulaConflict,lessonIssue} from './studio-lesson-quality.mjs';
import {calculationIssue,misplacedCheck} from './studio-lesson-grounding.mjs';
import {studioEvidenceConflict} from './studio-evidence.mjs';
import {diceCoefficient} from 'dice-coefficient';

const line=max=>z.string().trim().min(1).max(max).regex(/^[^\r\n]+$/u);
const previousStage=z.strictObject({condition:line(24),symbols:line(34),start:line(28),step:line(34),result:line(32)});
const stage=z.strictObject({condition:line(30),symbols:line(42),start:line(36),step:line(41),result:line(48)});
// Leave headroom for a complete expression. Strict decoding can return
// finish_reason=stop after cutting *individual fields* at maxLength.
const fullStage=z.strictObject({condition:line(50),symbols:line(65),start:line(60),step:line(70),result:line(80)});
const guidedStage=fullStage.extend({
 step:line(70).describe('写明为何这样算，至少八个汉字，加上必要的中间算式。不得只列公式或数字。'),
 result:line(80).describe('给出完整结果与解释，保留全部限定条件。有多个比率时分别写名称和完整分式。')
});
const prose=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const repeated=(a,b)=>diceCoefficient(prose(a),prose(b))>=0.92;
const chinese=s=>/[\p{Script=Han}]/u.test(s);

// Preserve contiguous text, including paragraph breaks. Keep boundaries
// deterministic across ICU revisions and never cut a UTF-16 surrogate pair.
export function lessonPassages(text){
 if(text.length<=500)return {A:text};
 const split=Array.from(text);
 let stop=0,end=0;
 for(const char of split){
  if(stop+char.length>500)break;
  stop+=char.length;
  if(/[。！？\n]/u.test(char)||char==='.'&&/\s/u.test(text[stop]))end=stop;
 }
 const at=end>=text.length-500&&end<=text.length-4?end:Math.ceil(text.length/2);
 const pos=/[\uDC00-\uDFFF]/u.test(text[at])?at+1:at;
 const first=text.slice(0,pos).trim(),last=text.slice(pos).trim();
 if(first.length<4||last.length<4)return {A:first.length>=4?first:last};
 return {A:first,B:last};
}

export const moduleKeys=count=>['A','B','C'].slice(0,count>=7?3:count>=4?2:1);
const fields=(ids,make)=>z.strictObject(Object.fromEntries(ids.map(key=>[key,make(key)])));
export function lessonSchema(sources,version=4){
 const ids=sources.map(s=>s.id),keys=moduleKeys(ids.length),id=z.enum(ids);
 // With two books the provider can choose chapters independently, but
 // never two chapters of the same book. Keep older receipts bidirectional.
 const books=[...new Set(sources.map(s=>s.material))];
 const side=i=>version>=7&&books.length===2?z.enum(sources.filter(s=>s.material===books[i]).map(s=>s.id)):id;
 const compare=z.strictObject({left:side(0),right:side(1),axis:line(24),common:line(60),difference:line(76)});
 const group=z.strictObject(version>=10?
  {heading:line(24),comparison:compare.nullable(),question:line(60),answer:line(80),check:id}:
  {heading:line(24),check:id,question:line(60),answer:line(version>=4?80:70),comparison:compare.nullable()});
 const item=z.strictObject({theme:z.enum(keys),passage:z.enum(['A','B']),heading:line(24),
  explain:line(version>=4?68:54),application:line(version>=4?56:42),
  derivation:(version===1?previousStage:version<4?stage:version===7?guidedStage:fullStage).nullable()});
 // Share two schemas across all chapters so single-passage chapters
 // cannot select a nonexistent B, even when they belong to theme B.
 const single=version>=12?item.extend({passage:z.enum(['A'])}):item;
 const header={title:line(28),objective:line(68)},modules=fields(keys,()=>group);
 const lessons=z.strictObject(Object.fromEntries(sources.map(s=>
  [s.id,version>=12&&!lessonPassages(s.text).B?single:item])));
 return z.strictObject(version===9?{...header,lessons,modules}:{...header,modules,lessons});
}

export function lessonLines({explain,application,derivation:d}){
 if(!d)return [explain,application];
 const context=d.condition+' · '+d.symbols,work=d.start+' → '+d.step;
 if(work.length>80&&context.length<=80&&d.step.length+d.result.length+3<=80)
  return [explain,context,d.start,d.step+' → '+d.result,application];
 return [explain,context,work,d.result,application];
}

// Check prose before joining it with an arrow or a neighbouring clause.
// Formulas and short labels do not have to end in a full stop.
export function unfinishedLessonText(text){
 const s=text.trim().replace(/[。.!！]$/u,'');
 return /(?:[，,；;：:、=÷×+∖→]|因为|因此|所以|从而|例如|以及|可以得到|为了|而后者|前者|[与且]|(?:所以|因为)[^，。；]{0,8}[未的]|第[a-z\d]+|leave\s+one)$/iu.test(s);
}

export function comparisonLines(c){
 return ['对照｜'+c.axis,'共同点｜'+c.common,'区别｜'+c.difference];
}

// The topic keeps its original V2 primary quote. Only an intact comparison
// can borrow the other child's evidence. Never expand the whole branch.
export function comparisonTopics(outline,c){
 const [group,left,right]=[c.topic,c.left,c.right].map(id=>outline.find(t=>t.id===id));
 if(!group||!left||!right||left.parent!==group.id||right.parent!==group.id||
   left.source===right.source||left.source!==group.source||left.evidence!==group.evidence||
   group.text!==comparisonLines(c).join(' ')||outline.some(t=>t.parent===left.id||t.parent===right.id))return;
 return [left,right];
}

function comparisonIssue(c,left,right){
 if(![c.axis,c.common,c.difference].every(chinese)||prose(c.axis).length<2||
    [c.common,c.difference].some(t=>prose(t).length<8||[left,right].some(r=>prose(r.evidence).includes(prose(t))))||
    repeated(c.common,c.difference)||!/(?:而|则|侧重|相比|前者|后者|分别|不同|但|区别)/u.test(c.difference))
  return '跨教材对比缺少有依据的共同点或区别';
 const conflict=(text,evidence)=>studioEvidenceConflict(text,evidence)||lessonFormulaConflict(text,evidence);
 // A union of both quotes would accept a reversed L1/L2 attribution.
 const sides=c.difference.match(/前者(.+?)后者(.+)/u)??
  c.difference.match(/^(.+?)(?:[，,]?(?:而|但是|但)|[；;]|[，,](?=[^，,。]{1,18}则))(.+)$/u);
 if(!sides&&lessonFormulaConflict(c.difference,''))return '数学对比请按前者和后者分别说明公式';
 if(sides&&(conflict(sides[1],left.evidence)||conflict(sides[2],right.evidence))||
    conflict([c.common,c.difference].join('\n'),left.evidence+'\n'+right.evidence))
  return '跨教材对比中的数值、单位或公式与对应引文不符';
}

// Both generation protocols check a chapter before projecting it. The
// layered protocol also calls this before settling that chapter's receipt.
export function lessonChapterIssue(lesson,evidence,passages,members){
 const issue=lessonIssue(lesson,evidence,passages)||calculationIssue(lesson.derivation,evidence);
 if(issue)return issue;
 const step=lesson.derivation?.step;
 if([lesson.explain,lesson.application,...Object.values(lesson.derivation??{})].some(unfinishedLessonText)||
   step?.length===fullStage.shape.step.maxLength&&!/[。.!！?？]$/u.test(step))
  return '本章讲解或推导在句中截断';
 if(members.some(r=>repeated(r.explain,lesson.explain)||repeated(r.application,lesson.application)))
  return '章节讲解或应用重复，请重新编排';
 const lines=lessonLines(lesson);
 if(lines.some(s=>s.length>80)||lines.join('').length>240)return '本章讲解与推导超出一页容量';
}

// Model output contains no writable citations, graph edges, page numbers
// or topic ids. Rebuild them from the same versioned request on every read.
export function compileLesson(input,value){
 const {sources,course}=input;
 const checked=lessonSchema(sources).safeParse(value);
 if(!checked.success)return {issue:'教学讲解的章节、问题或推导字段不完整'};
 const {title,objective,modules,lessons}=checked.data;
 const keys=Object.keys(modules),cross=new Set(sources.map(s=>s.material)).size>1;
 const members=[],passages=sources.map(s=>s.text);
 for(const s of sources){
  const lesson=lessons[s.id],evidence=lessonPassages(s.text)[lesson.passage];
  if(!evidence||s.text.indexOf(evidence)!==s.text.lastIndexOf(evidence))return {issue:'讲解的原文无法唯一定位'};
  const issue=lessonChapterIssue(lesson,evidence,passages,members);
  if(issue)return {issue};
  members.push({...lesson,source:s.id,material:s.material,evidence});
 }
 const bySource=new Map(members.map(r=>[r.source,r]));
 if(keys.some(key=>!members.some(r=>r.theme===key)))return {issue:'每个教学模块至少需要一章'};
 const order=arrangeCourse(course,sources,keys,members);
 const groups=order.keys.map(key=>({key,rows:order.members.filter(row=>row.theme===key)}));
 const sequence=order.interleave?order.members:groups.flatMap(g=>g.rows);
 const outline=[],slides=[],teaching={lessons:[],comparisons:[]},parents=new Map(),topics=new Map();
 function add(parent,heading,text,ref,bullets){
  const id='K'+(outline.length+1);
  outline.push({id,parent,heading,text,source:ref.source,evidence:ref.evidence});
  slides.push({topic:id,type:'concept',heading,bullets});
  return id;
 }
 const root=add(null,title,objective,sequence[0],[objective]);
 for(const row of sequence){
  const {theme,heading,explain,application,derivation}=row;
  const group=modules[theme];
  if(!parents.has(theme)){
   const c=group.comparison;
   if([group.answer,...(c?[c.common,c.difference]:[])].some(unfinishedLessonText))
    return {issue:'学习检查或跨教材对比在句中截断'};
   if(c){
    const left=bySource.get(c.left),right=bySource.get(c.right);
    if(left.theme!==theme||right.theme!==theme||left.material===right.material)
     return {issue:'教材对比必须使用本模块中两本不同教材的章节'};
    const issue=comparisonIssue(c,left,right);
    if(issue)return {issue};
   }
   const bullets=c?comparisonLines(c):[group.question];
   // A standalone module question belongs to its assessed chapter. The
   // first chapter in teaching order may have a completely different topic.
   const parent=add(root,group.heading,bullets.join(' '),bySource.get(c?.left??group.check),bullets);
   parents.set(theme,parent);
  }
  const topic=add(parents.get(theme),heading,explain,row,lessonLines(row));
  topics.set(row.source,topic);
  teaching.lessons.push({topic,explain,application,...(derivation?{derivation}:{})});
 }
 const review=[];
 for(const {key,rows} of groups){
  const {comparison:c,check,question,answer}=modules[key];
  const at=bySource.get(check);
  if(misplacedCheck(question,answer,at,members))return {issue:'学习检查的问题和答案引用了另一章，请核对出题章节'};
  if(!rows.length||at.theme!==key||!/[？?]$/u.test(question)||!chinese(answer)||!chinese(question)||
     repeated(question,answer)||prose(at.evidence).includes(prose(answer))||
     lessonFormulaConflict(answer,at.evidence)||review.some(q=>repeated(q.question,question)||repeated(q.answer,answer)))
   return {issue:'模块学习检查必须包含本模块问题和独立解答'};
  review.push({topic:topics.get(check),question,answer});
  if(c)teaching.comparisons.push({...c,topic:parents.get(key),left:topics.get(c.left),right:topics.get(c.right)});
 }
 if(cross&&!teaching.comparisons.length)return {issue:'多教材讲解缺少跨书对照'};
 const ids=review.map(r=>r.topic);
 const overview=(type,heading,field)=>({type,heading,topic:ids[0],bulletTopics:ids,bullets:review.map(r=>r[field])});
 slides.unshift(overview('objective','带着问题学习','question'));
 slides.push(overview('summary','学习检查与解答','answer'));
 return {document:{outline,slides},teaching};
}

// No second inference or settlement. The map is a view of verified lessons.
export function lessonMap(output){
 if(!output.teaching||output.kind!=='课件PPT'||!output.slides)throw Error('教学讲解记录不完整');
 const {outline,slides,cards,teaching,coverage}=output;
 const ids=outline.map(t=>t.id);
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const mapped=outline.map(({id,parent,text})=>{
  const card=cards[slides.findIndex(s=>s.topic===id&&s.type==='concept')];
  return {...card,text,parent:parent===null?null:ids.indexOf(parent)};
 });
 return {kind:'思维导图',outline,nodes,cards:mapped,coverage,teaching};
}
