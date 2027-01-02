import {useEffect,type Dispatch,type SetStateAction} from 'react';
import {learningSchema,meSchema,type Me} from '../shared/teaching-api.ts';
import {actorKey,learningPath,request,TeachingError} from './remote-teaching/client.ts';
import {operationKey,reserveAction,confirmAction} from './school-paid-action.ts';
import {commitSchoolAssignment} from './school-assignments.ts';
import {courseAIChat,CourseGatewayError} from './course-ai-gateway.ts';
import {courseChatReceipt} from '../shared/course-chat-recovery.ts';
import {rememberCourseTurn,pendingCourseTurn,forgetCourseTurn,observeCourseReceipt} from './school-course-pending.ts';
import type {Store,CourseChat} from './identity.ts';

export async function schoolAnswers(me:Me,courseId:number,signal:AbortSignal,discussionId?:string){
 if(me.role!=='学生端'||!me.courses.some(c=>c.id===courseId))throw new TeachingError(403,'课程授权已变更。');
 const page=await request(learningPath(courseId,'questions',1,discussionId),learningSchema,me,signal);
 if(page.courseId!==courseId)throw Error('课程授权已变更。');
 return page.questions.flatMap<CourseChat>(q=>!q.answer||q.studentId!==me.userId?[]:[{
  schoolDiscussionId:q.id,q:q.question,a:q.answer,mode:q.homeworkId?'作业辅导':'课堂答疑',courseId,sources:[],
  homeworkItemId:q.homeworkItem,homeworkWorkId:q.homeworkId,time:Date.parse(q.askedAt)
 }]).reverse();
}
export function useSchoolAnswers(me:Me|undefined,id:number,open:boolean,set:Dispatch<SetStateAction<Store>>){
 useEffect(()=>{
  if(!open||me?.role!=='学生端'||!me.courses.some(c=>c.id===id))return;
  let pending:AbortController|undefined,watch:AbortController|undefined,selected:string|undefined;
  const load=async(exact?:string)=>{
   pending?.abort();const {signal}=pending=new AbortController();
   let turns:CourseChat[],ok=true;
   try{
    turns=await schoolAnswers(me,id,signal);
    if(exact&&!turns.some(t=>t.schoolDiscussionId===exact))turns.unshift(...await schoolAnswers(me,id,signal,exact));
   }catch(e){if(!(e instanceof TeachingError)||![401,403,404].includes(e.status))return false;turns=[];ok=false}
   if(signal.aborted)return false;
   set(store=>{
    if(store.school!==me)return store;
    const owner=store.personal[me.userId];if(!owner)return store;
    const courseChats=[...(owner.courseChats??[]).filter(c=>c.courseId!==id),...turns];
    if(JSON.stringify(owner.courseChats)===JSON.stringify(courseChats))return store;
    return {...store,personal:{...store.personal,[me.userId]:{...owner,courseChats}}};
   });
   return ok&&(!exact||turns.some(t=>t.schoolDiscussionId===exact));
  };
  const refresh=()=>{
   watch?.abort();const guard=watch=new AbortController();
   void load(selected);
   const p=pendingCourseTurn(me,id);if(!p)return;
   observeCourseReceipt(async signal=>{
    if(pendingCourseTurn(me,id)?.id!==p.id)return true;
    let receipt;
    try{receipt=await request('/courses/'+id+'/chat-receipts/'+p.id,courseChatReceipt,me,signal)}
    catch(e){if(!signal.aborted&&e instanceof TeachingError&&[401,403].includes(e.status)){forgetCourseTurn(me,id,p.id);void load();return true}throw e}
    if(signal.aborted||receipt.state!=='complete')return false;
    selected=receipt.discussionId;
    if(!await load(selected)||signal.aborted)return false;
    if(p.action)await confirmAction(p.action,p.id);
    if(!signal.aborted)forgetCourseTurn(me,id,p.id);
    return true;
   },guard.signal);
  };
  const events=['online','focus','school-turn','school-refresh'];
  for(const e of events)window.addEventListener(e,refresh);
  refresh();
  return ()=>{watch?.abort();pending?.abort();for(const e of events)window.removeEventListener(e,refresh)};
 },[me,id,open,set]);
}
export async function publishedAnswer(me:Me,courseId:number,question:string){
 if(question.length>300)return false;
 const key=operationKey(me,'faq',{courseId,question});
 const questionId=await reserveAction(key,crypto.randomUUID());
 try{
  await commitSchoolAssignment(me,{kind:'ask',courseId,body:{question,questionId,publishedOnly:true}},{courseId},questionId);
  await confirmAction(key,questionId);
  return true;
 }catch(e){
  if(e instanceof TeachingError&&e.status===422&&e.message==='没有匹配的已发布标准问答。'){
   await confirmAction(key,questionId);return false;
  }
  throw e;
 }
}
export async function schoolStudyTurn(me:Me,body:{courseId:number;modelId:number;revision:number;input:string},
 signal:AbortSignal,onDelta:(s:string)=>void){
 const fresh=await request('/me?workspace=upstream',meSchema,undefined,signal);
 const original=me.courses.find(c=>c.id===body.courseId),now=fresh.courses.find(c=>c.id===body.courseId);
 if(actorKey(me)!==actorKey(fresh)||!original||!now||original.bankVersion!==now.bankVersion||original.rosterVersion!==now.rosterVersion)
  throw Error('班级、题库或发布版本已更新，请重新核对。');
 const key=operationKey(me,'course-ai-chat',body);
 const id=await reserveAction(key,crypto.randomUUID());
 rememberCourseTurn(me,body.courseId,id,key,signal);
 try{
  const result=await courseAIChat<{text:string}>('course-ai-chat',{...body,id},signal,onDelta);
  if(!JSON.parse(result.text).answer?.trim())throw Error('请从课程答疑核对回复。');
  await confirmAction(key,id);forgetCourseTurn(me,body.courseId,id);
 }catch(e){
  if(e instanceof CourseGatewayError&&[400,403,404,413,422].includes(e.status)){await confirmAction(key,id);forgetCourseTurn(me,body.courseId,id)}
  throw e;
 }
}
