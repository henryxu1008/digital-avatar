import {useEffect,type Dispatch,type SetStateAction} from 'react';
import {learningSchema,meSchema,type Me} from '../shared/teaching-api.ts';
import {actorKey,learningPath,request,TeachingError} from './remote-teaching/client.ts';
import {operationKey,reserveAction,confirmAction} from './school-paid-action.ts';
import {commitSchoolAssignment} from './school-assignments.ts';
import {courseAIChat,CourseGatewayError} from './course-ai-gateway.ts';
import type {Store,CourseChat} from './identity.ts';

export async function schoolAnswers(me:Me,courseId:number,signal:AbortSignal){
 if(me.role!=='学生端'||!me.courses.some(c=>c.id===courseId))throw new TeachingError(403,'课程授权已变更。');
 const page=await request(learningPath(courseId,'questions'),learningSchema,me,signal);
 if(page.courseId!==courseId)throw Error('课程授权已变更。');
 return page.questions.flatMap<CourseChat>(q=>!q.answer||q.studentId!==me.userId?[]:[{
  schoolDiscussionId:q.id,q:q.question,a:q.answer,mode:q.homeworkId?'作业辅导':'课堂答疑',courseId,sources:[],
  homeworkItemId:q.homeworkItem,homeworkWorkId:q.homeworkId,time:Date.parse(q.askedAt)
 }]).reverse();
}
export function useSchoolAnswers(me:Me|undefined,id:number,open:boolean,set:Dispatch<SetStateAction<Store>>){
 useEffect(()=>{
  if(!open||me?.role!=='学生端'||!me.courses.some(c=>c.id===id))return;
  let pending:AbortController|undefined;
  const load=async()=>{
   pending?.abort();const {signal}=pending=new AbortController();
   let turns:CourseChat[];
   try{turns=await schoolAnswers(me,id,signal)}
   catch(e){if(!(e instanceof TeachingError)||![401,403,404].includes(e.status))return;turns=[]}
   if(signal.aborted)return;
   set(store=>{
    if(store.school!==me)return store;
    const owner=store.personal[me.userId];
    const courseChats=[...(owner.courseChats??[]).filter(c=>c.courseId!==id),...turns];
    if(JSON.stringify(owner.courseChats)===JSON.stringify(courseChats))return store;
    return {...store,personal:{...store.personal,[me.userId]:{...owner,courseChats}}};
   });
  };
  const events=['online','focus','school-turn','school-refresh'];
  for(const e of events)window.addEventListener(e,load);
  void load();
  return ()=>{pending?.abort();for(const e of events)window.removeEventListener(e,load)};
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
 try{
  const result=await courseAIChat<{text:string}>('course-ai-chat',{...body,id},signal,onDelta);
  if(!JSON.parse(result.text).answer?.trim())throw Error('请从课程答疑核对回复。');
  await confirmAction(key,id);
 }catch(e){
  if(e instanceof CourseGatewayError&&[400,403,404,413,422].includes(e.status))await confirmAction(key,id);
  throw e;
 }
}
