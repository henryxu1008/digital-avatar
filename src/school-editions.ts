import {useEffect,useRef,useState} from 'react';
import {update} from 'idb-keyval';
import {editionBody,editionPage,editionReceipt,type EditionBody,type EditionContent,type EditionRow} from '../shared/teaching-editions.ts';
import type {Me} from '../shared/teaching-api.ts';
import type {CourseQA,Store,CourseTeachingPlanInput,Course} from './identity.ts';
import {normalizeUpstreamQuestion} from '../shared/upstream-questions.ts';
import type {QuizQuestion} from './course-quiz.ts';
import {actorKey,request,TeachingError,errorMessage} from './remote-teaching/client.ts';
import {teachingDrafts} from './remote-teaching/draft-store.ts';

const endpoint=(id:number)=>'/courses/'+id+'/editions';
const stale=()=>new TeachingError(409,'班级、题库或发布版本已更新，请重新核对。');
export const newEditionId=()=>'teacher-'+crypto.randomUUID();
export function editionTargets(me:Me,id:number,content:EditionContent,selected?:number[]){
 const source=me.courses.find(c=>c.id===id);
 if(!source||me.role!=='教师端')throw stale();
 const peers=me.courses.filter(c=>c.term===source.term&&c.groupId===source.groupId);
 const courses=selected?peers.filter(c=>selected.includes(c.id)):content.kind==='faq'&&content.scope==='class'?[source]:peers;
 if(!courses.length||selected&&selected.length!==courses.length)throw stale();
 return courses.map(({id,rosterVersion,bankVersion})=>({courseId:id,rosterVersion,bankVersion})).sort((a,b)=>a.courseId-b.courseId);
}
export async function listEditions(me:Me,id:number,kind:EditionContent['kind'],signal:AbortSignal){
 const source=me.courses.find(c=>c.id===id);
 if(!source)throw stale();
 let after='';
 const rows:EditionRow[]=[];
 do{
  const result=await request(endpoint(id)+'?kind='+kind+'&catalog=1&after='+encodeURIComponent(after),editionPage,me,signal);
  if(result.bankVersion!==source.bankVersion||result.next&&result.next===after)throw stale();
  rows.push(...result.items);
  after=result.next??'';
 }while(after);
 return rows;
}

// Keep the identifier and payload fingerprint only, never a second answer key.
// Reload and duplicate tabs share the same pending request.
export async function saveEdition(me:Me,id:number,input:EditionBody){
 const parsed=editionBody.safeParse(input);
 if(!parsed.success)throw new TeachingError(400,'发布内容无效，请检查题型、用途或内容长度。');
 const body=parsed.data;
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body))));
 const scope=JSON.stringify(['edition',actorKey(me),id,btoa(String.fromCharCode(...bytes))]);
 let key:string=crypto.randomUUID();
 await update<string>(scope,old=>key=old??key,teachingDrafts);
 const clear=()=>update<string|undefined>(scope,v=>v===key?undefined:v,teachingDrafts);
 let result;
 try{
  result=await request(endpoint(id),editionReceipt,me,undefined,{id:key,command:{kind:'edition',body}});
 }catch(error){
  if(error instanceof TeachingError&&error.status<500){
   await clear();
   throw error;
  }
  result=await request('/edition-receipts/'+key,editionReceipt,me);
 }
 if(result.requestId!==key||result.id!==body.id||result.version!==body.expected+1||result.removed!==body.remove)throw stale();
 await clear();
 window.dispatchEvent(new Event('school-refresh'));
 return result;
}

export function useSchoolEditions(me:Me|undefined,id:number|undefined,kind:EditionContent['kind'],notice:(message:string)=>void){
 const [snapshot,set]=useState<{key:string;rows:EditionRow[]}>();
 const handler=useRef(notice);
 handler.current=notice;
 const course=me?.courses.find(c=>c.id===id);
 const key=me&&course?JSON.stringify([actorKey(me),course.id,course.bankVersion,course.rosterVersion,kind]):'';
 const inflight=useRef(false);
 useEffect(()=>{
  if(!me||!course||!id)return;
  let controller:AbortController;
  const read=()=>{
   controller?.abort();
   const {signal}=controller=new AbortController();
   void listEditions(me,id,kind,signal).then(rows=>{
    if(!signal.aborted)set({key,rows});
   },e=>{
    if(!signal.aborted){
     set(undefined);
     if(e instanceof TeachingError&&e.status===409)window.dispatchEvent(new Event('school-refresh'));
     else handler.current(errorMessage(e));
    }
   });
  };
  read();
  window.addEventListener('online',read);
  return ()=>{controller?.abort();window.removeEventListener('online',read)};
 },[key]);
 return {
  rows:key&&snapshot?.key===key?snapshot.rows:[],
  async commit(initial:Me|undefined,item:string,expected:number,content:EditionContent,remove=false,selected?:number[],resolve?:string[]){
   if(!me||!id||!initial||inflight.current)return false;
   inflight.current=true;
   try{
    const previous=snapshot?.rows.find(row=>row.id===item);
    const withdraw=content.kind==='material'&&selected&&!remove?previous?.targets.filter(target=>!selected.includes(target)):undefined;
    const affected=withdraw?.length?[...selected!,...withdraw]:selected;
    const targets=editionTargets(initial,id,content,affected);
    if(actorKey(initial)!==actorKey(me)||JSON.stringify(targets)!==JSON.stringify(editionTargets(me,id,content,affected)))throw stale();
    if(!targets.some(t=>t.courseId===id)&&expected)throw stale();
    await saveEdition(me,expected?id:targets[0].courseId,{id:item,expected,remove,targets,content,...(withdraw?.length?{withdraw}:{}),...(resolve?.length?{resolve}:{})});
    if(resolve?.length)window.dispatchEvent(new Event('school-qa-requests'));
    return true;
   }catch(e){handler.current(errorMessage(e));return false}
   finally{inflight.current=false}
  }
 };
}
export async function saveSchoolPlans(me:Me,plans:CourseTeachingPlanInput[],preference?:Course){
 const changes=plans.map(p=>{
  const section=me.courses.find(s=>s.id===p.expected?.courseId);
  if(!section||p.startNow||p.existingCourseId!==undefined||p.classId!=='course:'+section.id||
   p.expected?.groupId!==section.groupId||p.expected.start!==(section.plan?.start??'')||
   p.expected.end!==(section.plan?.end??'')||p.expected.revision!==(section.plan?.revision??0))throw stale();
  const muted=preference?preference.teachingReminderMuted:section.plan?.muted;
  const snoozed=preference?preference.teachingReminderSnoozed:section.plan?.snoozed;
  return {courseId:section.id,revision:p.expected.revision,start:p.start,end:p.end,muted:muted??[],snoozed};
 }).sort((a,b)=>a.courseId-b.courseId);
 if(!changes.length)throw stale();
 const targets=changes.map(({courseId})=>{
  const {rosterVersion,bankVersion}=me.courses.find(s=>s.id===courseId)!;
  return {courseId,rosterVersion,bankVersion};
 });
 await saveEdition(me,targets[0].courseId,{id:'teaching-plan',expected:0,remove:false,targets,content:{kind:'plan',changes}});
 // Applying the acknowledged revision keeps a reopened dialog current even if
 // the workspace refresh is still in flight. Never overwrite a newer snapshot.
 return (store:Store):Store=>{
  if(store.school!==me)return store;
  const applied=new Map(changes.map(({courseId,revision,...value})=>[courseId,{...value,revision:revision+1}]));
  return {...store,school:{...me,courses:me.courses.map(c=>applied.has(c.id)?{...c,plan:applied.get(c.id)}:c)},
   courses:store.courses.map(c=>{
    const plan=applied.get(c.id);
    return plan?{...c,teachingStartDate:plan.start,teachingEndDate:plan.end,
     teachingReminderMuted:plan.muted,teachingReminderSnoozed:plan.snoozed}:c;
   })};
 };
}
export function saveSchoolReminder(me:Me,course:Course){
 const revision=me.courses.find(c=>c.id===course.id)?.plan?.revision??0;
 const start=course.teachingStartDate??'',end=course.teachingEndDate??'';
 return saveSchoolPlans(me,[{classId:course.classId,start,end,expected:{
  courseId:course.id,groupId:course.courseGroupId??null,start,end,revision
 }}],course);
}
export function bankRows(store:Store,courseId:number,rows:EditionRow[]):Store{
 if(!store.school)return store;
 const course=store.courses.find(c=>c.id===courseId);
 const quizQuestions:QuizQuestion[]=rows.flatMap<QuizQuestion>(row=>{
  if(row.content.kind==='bank-label'){
   const {kind:_,...label}=row.content;
   const eligible=store.school?.courses.find(c=>c.id===courseId)?.questions.some(q=>q.id===row.id&&!q.disclosure);
   return [{...label,id:row.id,version:row.version,courseId,enabled:true,
    assignmentEnabled:label.assignmentEnabled&&!!eligible,options:[],correct:-1,explanation:''}];
  }
  if(row.content.kind!=='quiz')return [];
  const q=row.content.question;
  return [{...q,courseId,courseGroupId:course?.courseGroupId,options:q.options??[],correct:q.correct??q.correctAnswers?.[0]??0}];
 });
 return {...store,quizQuestions};
}
export function editionQuestion(q:QuizQuestion,id:string,version:number):EditionContent{
 return {kind:'quiz',question:normalizeUpstreamQuestion({...q,id,version})};
}
export function faqRows(store:Store,courseId:number,rows:EditionRow[]):Store{
 if(!store.school)return store;
 const courseQA:CourseQA[]=rows.flatMap(({content,author,createdAt,history,id,version})=>{
  if(content.kind!=='faq')return [];
  return [{...content,id,version,courseId,courseGroupId:content.scope==='course'?store.courses.find(c=>c.id===courseId)?.courseGroupId:undefined,
   updatedBy:author,updatedAt:createdAt,history:history??[]}];
 });
 return {...store,courseQA};
}
