import {useEffect,useRef,useState} from 'react';
import type {Me} from '../shared/teaching-api.ts';
import type {TeacherTask} from '../shared/teacher-tasks.ts';
import {readTeacherReceipt,readTeacherTasks} from './school-teacher-tasks';
import {errorMessage} from './remote-teaching/client';

function answer(raw:string){
 try{
  const data=JSON.parse(raw);
  return [data.answer,data.lesson,data.review,...(Array.isArray(data.quizzes)?data.quizzes.map((q:{question?:string})=>q?.question):[])]
   .filter((s):s is string=>typeof s==='string'&&!!s.trim()).join('\n\n')||raw;
 }catch{return raw}
}
export function SchoolTeacherReceipts({me,courseId}:{me:Me;courseId:number}){
 const [open,setOpen]=useState(false),[rows,setRows]=useState<TeacherTask[]>([]),[message,setMessage]=useState('');
 const [raw,setRaw]=useState('');
 const operation=useRef<AbortController|undefined>(undefined);
 const cancel=()=>{operation.current?.abort();operation.current=undefined};
 async function load(){
  cancel();const controller=operation.current=new AbortController();setMessage('');setRaw('');setRows([]);
  try{const page=await readTeacherTasks(me,courseId,controller.signal);if(!controller.signal.aborted)setRows(page.items)}
  catch(e){if(!controller.signal.aborted)setMessage(errorMessage(e))}
 }
 async function read(row:TeacherTask){
  cancel();const controller=operation.current=new AbortController();setMessage('');setRaw('');
  try{
   const result=await readTeacherReceipt(me,courseId,row,controller.signal);
   if(controller.signal.aborted)return;
   if(result.state==='complete')setRaw(result.result.text);
   setMessage(result.state==='complete'?answer(result.result.text)+'\n实际用量：'+result.result.points+' 积分':
    result.state==='pending'?'原任务仍在处理中。':result.state==='not-sent'?'原任务尚未提交给模型，可重新发起同一问题。':'原任务没有可核对的回执，不会重新发送。');
  }catch(e){if(!controller.signal.aborted)setMessage(errorMessage(e))}
 }
 useEffect(()=>{
  if(!open)return;
  const changed=()=>{void load()};
  changed();window.addEventListener('focus',changed);window.addEventListener('school-teacher-tasks',changed);
  return ()=>{cancel();window.removeEventListener('focus',changed);window.removeEventListener('school-teacher-tasks',changed)};
 },[open,me,courseId]);
 return <div className="teach-school-receipts">
  <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>核对教学任务</button>
  {open&&<section aria-label="教学任务回执"><small>最近 30 笔；核对原任务不会再次生成或扣费。</small>
   {!rows.length&&!message&&<p>暂无可核对的教学任务。</p>}
   {rows.map(r=><p key={r.id}><button type="button" disabled={r.expired} onClick={()=>void read(r)}>{r.mode} · {new Date(r.createdAt).toLocaleString()}{r.expired?' · 回执已过期':''}</button></p>)}
   {raw&&<details><summary>查看完整原回执</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{raw}</pre></details>}
   {message&&<p role="status" style={{whiteSpace:'pre-wrap'}}>{message}</p>}</section>}
 </div>;
}
