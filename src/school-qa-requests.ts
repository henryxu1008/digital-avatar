import {useEffect,type Dispatch,type SetStateAction} from 'react';
import type {Me} from '../shared/teaching-api.ts';
import {editionReceipt,qaRequestPage,type QARequestBody} from '../shared/teaching-editions.ts';
import type {Store} from './identity.ts';
import type {CourseQARequest} from './course-qa-requests.ts';
import {normalizeCourseQAQuestion} from './identity.ts';
import {confirmAction,operationKey,reserveAction} from './school-paid-action.ts';
import {request,TeachingError} from './remote-teaching/client.ts';
import {editionTargets,listEditions,saveEdition} from './school-editions.ts';

const path=(id:number)=>'/courses/'+id+'/qa-requests';
const stale=()=>new TeachingError(409,'学生疑问或授课范围已更新，请重新核对。');
const refresh=()=>window.dispatchEvent(new Event('school-qa-requests'));

export async function readSchoolQARequests(me:Me,id:number,signal:AbortSignal){
 const base=me.courses.find(x=>x.id===id);
 if(!base)throw stale();
 const rows:CourseQARequest[]=[];
 let after='';
 do{
  const search=new URLSearchParams();if(after)search.set('after',after);if(me.role==='学生端')search.set('reply','summary');
  const response=await request(path(id)+(search.size?'?'+search:''),qaRequestPage,me,signal);
  if(response.courseId!==id||response.next&&response.next===after)throw stale();
  for(const row of response.items){
   const section=me.courses.find(x=>x.id===row.courseId);
   if(!section||section.groupId!==base.groupId||section.term!==base.term)throw stale();
   if(me.role==='学生端'?(!row.turnId||row.courseId!==id):(!row.peer||!!row.turnId))throw stale();
   rows.push({...row,studentId:row.peer??me.userId,turnTime:0,canShare:response.canShare});
  }
  after=response.next??'';
 }while(after);
 return rows;
}

// Recheck the original request against the current publication on every open.
export async function readSchoolQAReply(me:Me,courseId:number,id:string,publication:string,version:number,signal:AbortSignal){
 if(me.role!=='学生端'||!me.courses.some(c=>c.id===courseId))throw stale();
 const page=await request(path(courseId)+'?reply='+encodeURIComponent(id),qaRequestPage,me,signal);
 const row=page.items[0];
 if(page.courseId!==courseId||page.items.length!==1||row.courseId!==courseId||row.id!==id||
    !row.turnId||!row.handledAt||row.published?.id!==publication||row.published.version!==version||!row.published.answer)
  throw stale();
 return row.published.answer;
}

export function useSchoolQARequests(me:Me|undefined,id:number,active:boolean,set:Dispatch<SetStateAction<Store>>){
 useEffect(()=>{
  if(!me||!active||me.role==='管理端'||!me.courses.some(x=>x.id===id))return;
  let controller:AbortController;
  const read=async()=>{
   controller?.abort();
   const {signal}=controller=new AbortController();
   let rows:CourseQARequest[];
   try{rows=await readSchoolQARequests(me,id,signal)}
   catch(e){
    if(signal.aborted)return;
    if(e instanceof TeachingError&&[401,403,404].includes(e.status))window.dispatchEvent(new Event('school-refresh'));
    rows=[];
   }
   if(!signal.aborted)set(s=>s.school!==me||JSON.stringify(s.courseQARequests)===JSON.stringify(rows)?s:{...s,courseQARequests:rows});
  };
  void read();
  const events=['online','focus','school-qa-requests','school-turn'];
  for(const event of events)window.addEventListener(event,read);
  const timer=setInterval(()=>{if(!document.hidden)void read()},30000);
  return ()=>{
   controller.abort();
   clearInterval(timer);
   for(const event of events)window.removeEventListener(event,read);
  };
 },[me,id,active,set]);
}

// A review of the very same student submissions is one billable operation,
 // including after a device switch. The gateway checks the full input digest.
export async function qaDraftId(ids:string[]){
 if(!ids.length||new Set(ids).size!==ids.length)throw stale();
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([...ids].sort())));
 return 'qa-'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function verifyQAQueue(me:Me,courseId:number,ids:string[],question:string,signal:AbortSignal){
 if(me.role!=='教师端')throw stale();
 const rows=await readSchoolQARequests(me,courseId,signal);
 if(!ids.length||ids.some(id=>!rows.some(r=>r.id===id&&normalizeCourseQAQuestion(r.question)===normalizeCourseQAQuestion(question))))throw stale();
}

export async function saveSchoolQARequest(me:Me,courseId:number,body:QARequestBody){
 const scope=operationKey(me,'qa-request',{courseId,body});
 const id=await reserveAction(scope,crypto.randomUUID());
 const post=()=>request(path(courseId),editionReceipt,me,undefined,{id,command:{kind:'qaRequest',body}});
 try{
  // Reconcile a lost reply with exactly the same operation and request ID.
  const result=await post().catch(e=>{if(e instanceof TeachingError&&e.status<500)throw e;return post()});
  if(result.requestId!==id||result.id!==id||result.removed!==(body.action==='withdraw'))throw stale();
  await confirmAction(scope,id);
 }catch(e){
  if(e instanceof TeachingError&&e.status<500)await confirmAction(scope,id);
  throw e;
 }finally{refresh()}
}

// The teacher reviews a concrete list of request IDs. Withdrawals, additions
// or target changes cannot silently turn this into a different publication.
export async function publishReviewedQA(store:Store,source:number,ids:string[],question:string,answer:string){
 const me=store.school;
 if(!me||me.role!=='教师端'||!ids.length)throw stale();
 const rows=(store.courseQARequests??[]).filter(r=>!r.handledAt&&ids.includes(r.id));
 if(rows.length!==ids.length)throw stale();
 const courseId=rows.some(r=>r.courseId===source)?source:rows[0].courseId;
 const scope=rows.every(r=>r.canShare)?'course':'class';
 if(scope==='class'&&rows.some(r=>r.courseId!==courseId))throw new TeachingError(403,'请关闭合并班级，再按班级审核发布。');
 const bank=await listEditions(me,courseId,'faq',new AbortController().signal);
 const old=bank.find(r=>r.content.kind==='faq'&&r.content.scope===scope&&
  normalizeCourseQAQuestion(r.content.question)===normalizeCourseQAQuestion(question));
 if(old?.readOnly)throw new TeachingError(409,'教务问答只读，请先核对或单独标记处理。');
 const content={kind:'faq' as const,scope:scope as 'course'|'class',question,answer,enabled:true,
  tags:old?.content.kind==='faq'?old.content.tags:[]};
 try{
  await saveEdition(me,courseId,{id:old?.id??'teacher-'+ids[0],expected:old?.version??0,
   remove:false,content,targets:editionTargets(me,courseId,content),resolve:ids});
 }finally{refresh()}
}
