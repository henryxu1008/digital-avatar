import {z} from 'zod';
import {normalizeUpstreamQuestion} from '../../shared/upstream-questions.ts';
import {digest} from './digest.ts';
import type {Face} from './disclosure.ts';

export type BankIssue={course:string;id:string;level:'blocked'|'review';reason:string};
export type PriorDisclosure={externalId:string;origin:string;version:number;sourceId:string|null;face:Face};
const section=z.int().positive();
const label=z.string().trim().min(1).refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const key=label.pipe(z.string().max(128));
const version=z.int().positive().max(2147483647);
const values=z.array(label.pipe(z.string().max(200))).max(20).optional();
const body=label.pipe(z.string().max(6000));
const faceSchema=z.object({question:body,options:values,matchingLeft:values,matchingRight:values,materialText:body.optional()});
const source=z.object({id:key,version});
const attempt=faceSchema.extend({courseId:section,questionId:key,version});
const item=faceSchema.extend({sourceQuestion:source.optional(),releaseAnswer:z.boolean().optional()});
const work=z.object({
 courseId:section,status:z.enum(['待提交','待批阅','待发布','已发布']),items:z.array(item).optional()
});
const bank=z.strictObject({
 courseId:section,quizQuestions:z.array(z.unknown()),quizAttempts:z.array(z.unknown()).optional(),
 works:z.array(z.unknown()).optional(),historyComplete:z.boolean().optional()
}).refine(s=>!s.historyComplete||!!(s.quizAttempts&&s.works));
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

// The original single-question publisher put one labelled choice on each
// line. Never substitute the current bank's options for a retired revision.
function legacyChoiceFace(question:string){
 const lines=question.split(/\r?\n/);
 const start=lines.findIndex(line=>/^A\. /.test(line));
 if(start<0)return;
 const choices=lines.slice(start);
 if(start===0||choices.length<2||choices.length>20||
  !choices.every((line,i)=>line.startsWith(String.fromCharCode(65+i)+'. ')))return null;
 return faceSchema.safeParse({question:lines.slice(0,start).join('\n'),options:choices.map(line=>line.slice(3))}).data??null;
}

// Old released works can also be missing a source reference. Derive the
// structured alias on read so previously imported rows and replay digests
// remain unchanged. A labelled list alone never supplies a new answer key.
export function legacyFaces(face:Face):Face[]{
 if(face.options?.length||face.matchingLeft?.length||face.matchingRight?.length)return [face];
 const recovered=legacyChoiceFace(face.question);
 return recovered?[face,{...face,...recovered}]:[face];
}

// Convert explicitly mapped legacy sections only, never infer provenance
// from an ambiguous single-choice row. Both callers use the same projection.
// No student identity, answer, key or grade is kept in the history digest.
export function convertUpstream(input:unknown){
 const issues:BankIssue[]=[],history=new Map<string,PriorDisclosure>();
 if(!object(input)||!Array.isArray(input.courses))return {data:input,issues,prior:[]};
 const courses=input.courses.map(raw=>{
  if(!object(raw)||!('upstream' in raw))return raw;
  const {upstream,...rest}=raw,externalId=key.safeParse(raw.externalId).data??'';
  const note=(id:string,reason:string,level:BankIssue['level']='blocked')=>
   issues.push({course:externalId,id,reason,level});
  const block=bank.safeParse(upstream);
  if(!block.success||!Array.isArray(rest.questions)||!externalId){
   note('上游数据','请核对教学班映射和上游题库格式。声明历史完整时必须同时提供自测记录和试卷。');
   return rest;
  }
  const {courseId,quizQuestions,quizAttempts,works,historyComplete}=block.data;
  function remember(value:unknown,sourceId:string|null,v:number,reason='上游已有自测或公开答案记录，请核对同题试卷。'){
   const face=faceSchema.parse(value),origin='upstream:'+digest([sourceId,v,face]);
   const key=JSON.stringify([externalId,origin]);
   if(history.has(key))return;
   history.set(key,{externalId,origin,sourceId,version:v,face});
   note(sourceId??'历史试卷',reason,'review');
  }
  const questions=[...rest.questions],originals=new Map<string,Face>();
  for(const [i,row] of quizQuestions.entries()){
   const id=key.safeParse(object(row)?row.id:null).data??'#'+(i+1);
   if(!object(row)||row.courseId!==courseId){note(id,'上游题目不属于映射的课程。');continue}
   try{
    const q=normalizeUpstreamQuestion(row);
    originals.set(JSON.stringify([q.id,q.version]),q);
    questions.push(q);
    // A disabled or unlinked exercise may already have been read. Active
    // exercises are recorded by the normal practice disclosure path.
    if(!historyComplete||q.selfTestEnabled&&(!q.enabled||raw.linked===false)){
     remember(q,q.id,q.version,'上游公开历史无法排除，按可能已公开处理。');
    }
   }catch(error){note(id,error instanceof Error&&!(error instanceof z.ZodError)?error.message:'上游题目格式无效。')}
  }
  for(const [i,row] of (quizAttempts??[]).entries()){
   const parsed=attempt.safeParse(row);
   if(!parsed.success||parsed.data.courseId!==courseId){note('自测历史#'+(i+1),'上游自测历史缺少有效的课程、题面、题号或版本。');continue}
   remember(parsed.data,parsed.data.questionId,parsed.data.version);
  }
  for(const [i,row] of (works??[]).entries()){
   const parsed=work.safeParse(row);
   if(!parsed.success||parsed.data.courseId!==courseId){note('试卷历史#'+(i+1),'上游试卷归属或快照无效。');continue}
   if(parsed.data.status!=='已发布')continue;
   const items=parsed.data.items?.length?parsed.data.items:[item.safeParse(row).data];
   for(const q of items){
    if(!q){note('试卷历史#'+(i+1),'上游已发布试卷缺少可核实的题面。');continue}
    if(q.releaseAnswer===false)continue;
    const ref=q.sourceQuestion;
    remember(q,ref?.id??null,ref?.version??0);
    if(!parsed.data.items?.length&&ref&&!q.options?.length){
     const original=originals.get(JSON.stringify([ref.id,ref.version]));
     const recovered=original??legacyChoiceFace(q.question);
     if(recovered)remember(recovered,ref.id,ref.version);
     else if(recovered===null)note(ref.id,'无法确认旧试卷分行选项，请补充原版本的结构化题面。');
    }
   }
  }
  return {...rest,questions};
 });
 // Reordering a set of historical disclosures must not invalidate a replay.
 return {data:{...input,courses},issues,prior:[...history.values()].sort((a,b)=>
  a.origin<b.origin?-1:a.origin>b.origin?1:a.externalId<b.externalId?-1:a.externalId>b.externalId?1:0)};
}
