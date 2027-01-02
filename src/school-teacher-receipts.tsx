import {useEffect,useRef,useState} from 'react';
import type {Me} from '../shared/teaching-api.ts';
import type {TeacherTask} from '../shared/teacher-tasks.ts';
import {readTeacherReceipt,readTeacherTask,readTeacherTasks} from './school-teacher-tasks';
import {errorMessage,TeachingError} from './remote-teaching/client';
import {CourseGatewayError} from './course-ai-gateway';
import {forgetCourseTurn,observeCourseReceipt,pendingCourseTurn} from './school-course-pending';

function answer(raw:string){
 try{
  const data=JSON.parse(raw);
  return [data.answer,data.lesson,data.review,...(Array.isArray(data.quizzes)?data.quizzes.map((q:{question?:string})=>q?.question):[])]
   .filter((s):s is string=>typeof s==='string'&&!!s.trim()).join('\n\n')||raw;
 }catch{return raw}
}
export function SchoolTeacherReceipts({me,courseId}:{me:Me;courseId:number}){
 const [resumeId,setResumeId]=useState(()=>pendingCourseTurn(me,courseId)?.id);
 const [open,setOpen]=useState(!!resumeId),[rows,setRows]=useState<TeacherTask[]>([]),[message,setMessage]=useState('');
 const [raw,setRaw]=useState('');
 const operation=useRef<AbortController|undefined>(undefined);
 const cancel=()=>{operation.current?.abort();operation.current=undefined};
 async function load(){
  cancel();const controller=operation.current=new AbortController();setMessage('');setRaw('');setRows([]);
  try{const page=await readTeacherTasks(me,courseId,controller.signal);if(!controller.signal.aborted)setRows(page.items)}
  catch(e){if(!controller.signal.aborted)setMessage(errorMessage(e))}
 }
 function show(result:Awaited<ReturnType<typeof readTeacherReceipt>>){
  setRaw(result.state==='complete'?result.result.text:'');
  setMessage(result.state==='complete'?answer(result.result.text)+'\n实际用量：'+result.result.points+' 积分':
   result.state==='pending'?'原任务仍在处理中。':result.state==='not-sent'?'原任务尚未提交给模型，可重新发起同一问题。':'原任务没有可核对的回执，不会重新发送。');
 }
 const select=(row:TeacherTask)=>{setResumeId(row.id)};
 useEffect(()=>{
  if(!open)return;
  const reopen=()=>{
   if(!resumeId){void load();return}
   cancel();setRows([]);setRaw('');setMessage('');
   const controller=operation.current=new AbortController();
   observeCourseReceipt(async signal=>{
    try{
     const {items}=await readTeacherTasks(me,courseId,signal);
     if(signal.aborted)return true;
     setRows(items);const row=items.find(x=>x.id===resumeId)??await readTeacherTask(me,courseId,resumeId,signal);
     if(signal.aborted)return true;
     if(row.expired||row.id!==resumeId){forgetCourseTurn(me,courseId,resumeId);setMessage('原任务不可访问或回执已过期。');return true}
     const result=await readTeacherReceipt(me,courseId,row,signal);
     if(signal.aborted)return true;
     show(result);if(result.state==='complete')forgetCourseTurn(me,courseId,resumeId);
     return result.state==='complete'||(result.state!=='pending'&&pendingCourseTurn(me,courseId)?.id!==resumeId);
    }catch(e){
     if(signal.aborted)return true;
     setRaw('');setMessage(errorMessage(e));
     if((e instanceof TeachingError||e instanceof CourseGatewayError)&&[401,403,404,409].includes(e.status)){
      forgetCourseTurn(me,courseId,resumeId);return true;
     }
     return false;
    }
   },controller.signal);
  };
  reopen();
  const events=['focus','online','school-refresh','school-teacher-tasks'];
  for(const event of events)window.addEventListener(event,reopen);
  return ()=>{cancel();for(const event of events)window.removeEventListener(event,reopen)};
 },[open,me,courseId,resumeId]);
 return <div className="teach-school-receipts">
  <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>核对教学任务</button>
  {open&&<section aria-label="教学任务回执"><small>最近 30 笔；核对原任务不会再次生成或扣费。</small>
   {!rows.length&&!message&&<p>暂无可核对的教学任务。</p>}
   {rows.map(r=><p key={r.id}><button type="button" disabled={r.expired} onClick={()=>{if(resumeId===r.id)window.dispatchEvent(new Event('school-teacher-tasks'));else select(r)}}>{r.mode} · {new Date(r.createdAt).toLocaleString()}{r.expired?' · 回执已过期':''}</button></p>)}
   {raw&&<details><summary>查看完整原回执</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{raw}</pre></details>}
   {message&&<p role="status" style={{whiteSpace:'pre-wrap'}}>{message}</p>}</section>}
 </div>;
}
