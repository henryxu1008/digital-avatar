import {reviews,reviewed,type ReviewStep} from '../shared/teaching-editions.ts';
import {readSchoolWork,refreshedWorks} from './school-assignments.ts';
import type {ReviewRow,ReviewRecord} from './study-review.ts';
import type {Work} from './identity.ts';
import {useEffect,useRef,type Dispatch,type SetStateAction} from 'react';
import {interventionsSchema,studySummarySchema,type InterventionSummary,type InterventionCommand,type Me,type StudyReport,type Interventions} from '../shared/teaching-api.ts';
import type {Store,StudyIntervention} from './identity.ts';
import {errorMessage,request,TeachingError} from './remote-teaching/client.ts';
import {commitSchoolAssignment} from './school-assignments.ts';
import {readSchoolPractice} from './school-practice.ts';

export type SchoolStudy={reports:Record<number,StudyReport>;resources:Record<number,Interventions['resources']>};
const stale=()=>new TeachingError(409,'学情或干预记录已变化，请刷新后重新核对。');

export async function readCourseStudy(me:Me,id:number,days:number,signal:AbortSignal){
 const result=await request('/courses/'+id+'/study?view=summary&days='+days,studySummarySchema,me,signal);
 if(result.courseId!==id||result.days!==days||me.role==='学生端'&&result.students.some(s=>s.studentId!==me.userId))throw stale();
 return result;
}

export function useSchoolStudy(me:Me|undefined,page:string,set:Dispatch<SetStateAction<Store>>,notify:(m:string)=>void,works:Work[]){
 const summaries=useRef(works);summaries.current=works;
 useEffect(()=>{
  if(!me||me.role==='管理端')return;
  const learner=me.role==='学生端',home=page.endsWith('驾驶舱');
  const practice=page==='我的学情';
  const records=practice||page==='教学干预'||home&&learner&&me.courses.some(s=>s.pendingInterventions>0);
  const report=page==='学情分析'||home&&!learner;
  if(!records&&!report)return;
  let controller:AbortController;
  const read=async()=>{
   controller?.abort();
   const {signal}=controller=new AbortController();
   const tasks:InterventionSummary[]=[],reports:SchoolStudy['reports']={},resources:SchoolStudy['resources']={};
   const latest:Awaited<ReturnType<typeof readSchoolPractice>>[]=[];
   const reviewRecords:Record<string,ReviewRecord>=Object.create(null),papers:Work[]=[];
   try{
    for(const {id} of me.courses){
     if(report)reports[id]=await readCourseStudy(me,id,30,signal);
     if(practice){
      latest.push(await readSchoolPractice(me,id,signal,true));
      const progress=await request('/courses/'+id+'/review-progress',reviews,me,signal);
      if(progress.courseId!==id)throw stale();
      for(const entry of progress.items)reviewRecords[entry.id]=entry;
      for(const work of summaries.current){
       if(work.courseId!==id||work.status!=='已发布'||work.score>=100||work.items)continue;
       papers.push(await readSchoolWork(me,work,signal));
      }
     }
     if(records){
      for(let offset=1;;offset++){
       const data=await request('/courses/'+id+'/interventions?pageSize=100&page='+offset,interventionsSchema,me,signal);
       if(data.courseId!==id||data.page!==offset||data.items.some(t=>t.courseId!==id||learner&&t.studentId!==me.userId))throw stale();
       resources[id]=data.resources;
       tasks.push(...data.items);
       if(offset*data.pageSize>=data.total)break;
       if(!data.items.length)throw stale();
      }
     }
    }
    if(signal.aborted)return;
    set(prev=>prev.school!==me?prev:{...prev,schoolStudy:{reports,resources},
     ...(records?{studyInterventions:tasks.map(t=>({...t,material:t.resourceTitle}))}:{}),
     ...(practice?{quizQuestions:latest.flatMap(r=>r.questions),quizAttempts:latest.flatMap(r=>r.attempts),
      works:refreshedWorks(papers,prev.works),personal:{...prev.personal,[me.userId]:{...prev.personal[me.userId],reviewRecords}}}:{})});
   }catch(e){
    if(signal.aborted)return;
    if(e instanceof TeachingError&&[401,403,404].includes(e.status))window.dispatchEvent(new Event('school-refresh'));
    notify(errorMessage(e));
   }
  };
  void read();
  const events=['online','pageshow','school-study-refresh'];
  for(const ev of events)window.addEventListener(ev,read);
  const refresh=()=>{if(document.visibilityState==='visible')void read()};
  document.addEventListener('visibilitychange',refresh);
  return ()=>{
   controller?.abort();
   for(const ev of events)window.removeEventListener(ev,read);
   document.removeEventListener('visibilitychange',refresh);
  };
 },[me,page]);
}
export async function saveSchoolReview(store:Store,row:ReviewRow,step:ReviewStep['step'],notify:(m:string)=>void){
 const me=store.school;
 if(!me||me.role!=='学生端')return false;
 try{
  const prior=store.personal[me.userId]?.reviewRecords?.[row.id] as ReviewRecord&{revision:number}|undefined;
  const q=store.quizQuestions?.find(x=>x.courseId===row.courseId&&x.id===row.quizId&&x.version===row.quizVersion);
  const w=store.works.find(w=>w.courseId===row.courseId&&w.id===row.workId) as Work&{revision:number}|undefined;
  const source:ReviewStep['source']|undefined=q?.schoolPractice?{kind:'quiz',id:q.id,version:q.version,attempt:q.schoolPractice.revision}:
    w&&row.workItemId?{kind:'work',id:w.id,item:row.workItemId,revision:w.revision}:undefined;
  if(!source)throw stale();
  const id=crypto.randomUUID(),body:ReviewStep={step,source,expected:prior?.revision??0};
  const path='/courses/'+row.courseId+'/review-progress';
  try{
   const item=await request(path,reviewed,me,undefined,{id,command:{kind:'reviewProgress',body}});
   if(item.id!==row.id||item.revision!==body.expected+1)throw stale();
  }catch(e){
   if(e instanceof TeachingError&&e.status<500)throw e;
   const found=(await request(path,reviews,me)).items.find(i=>i.id===row.id);
   if(!found||found.revision!==body.expected+1||!!found.reviewedAt!==(step==='finish'))throw stale();
  }
  window.dispatchEvent(new Event('school-study-refresh'));
  return true;
 }catch(e){notify(errorMessage(e));return false}
}

async function command(me:Me,action:InterventionCommand,id:string|undefined,notify:(m:string)=>void){
 try{
  await commitSchoolAssignment(me,action,{courseId:action.courseId},id);
  window.dispatchEvent(new Event('school-study-refresh'));
  return true;
 }catch(e){
  notify(errorMessage(e));
  if(e instanceof TeachingError&&e.status===409)window.dispatchEvent(new Event('school-study-refresh'));
  return false;
 }
}

type Suggestion=Pick<StudyIntervention,'studentId'|'kind'|'message'|'material'|'parentId'|'courseId'>;
export async function publishSuggestion(store:Store,input:Suggestion,id:string,notify:(m:string)=>void){
 const me=store.school,course=me?.courses.find(c=>c.id===input.courseId);
 if(!me||!course||me.role!=='教师端')return false;
 const {courseId,message,kind,studentId,parentId,material}=input;
 const resource=material?store.schoolStudy?.resources[courseId]?.find(r=>r.title===material):undefined;
 if(material&&!resource){notify('课程资料已更新，请核对后重新选择。');return false}
 return command(me,{kind:'intervene',courseId,body:{
  adviceOnly:true,interventionId:id,rosterVersion:course.rosterVersion,kind,message:message.trim(),
  ...(studentId==='全部'?{wholeClass:true as const}:{studentId}),...(parentId?{parentId}:{}),
  ...(resource?{resource:{id:resource.id,version:resource.version}}:{}),
 }},id,notify);
}
export async function replySuggestion(store:Store,id:string,feedback:string,notify:(m:string)=>void){
 const me=store.school;
 const item=store.studyInterventions?.find(t=>t.id===id) as InterventionSummary|undefined;
 if(!me||!item||me.role!=='学生端'||item.studentId!==me.userId)return false;
 if(!item.adviceOnly&&(!item.learnedAt||item.point&&!item.retestedAt)){
  notify('请核对干预进度，并按顺序完成各项任务。');return false;
 }
 return command(me,{kind:'feedback',courseId:item.courseId,body:{itemId:item.id,expectedRevision:item.revision,feedback:feedback.trim()}},undefined,notify);
}
