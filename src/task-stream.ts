import {useEffect,useState} from 'react';
import type {ConversationTask} from '../shared/conversation-api.ts';
import {schoolSession} from './school-session.ts';

export function checkTaskCursor(task:ConversationTask,taskId:string,after:number){
 if(task.taskId!==taskId||task.events.some((e,i)=>e.seq!==after+i+1)||task.lastSeq!==after+task.events.length)
  throw Error('Unexpected task cursor');
}
type Stream<T>={task?:T;error?:string;paused?:boolean};
// A fresh document reconstructs the stream from authorized events. During a
// network interruption retain the last acknowledged cursor, never a POST.
export function useTaskStream<T extends ConversationTask>(taskId:string,
 read:(after:number,signal:AbortSignal)=>Promise<T>,terminalIssue:(error:unknown)=>string|undefined){
 const [snapshot,set]=useState<Stream<T>>({});
 const [revision,reload]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  const signal=schoolSession?.active?schoolSession.guardRead(controller.signal):controller.signal;
  let timer:number|undefined,prior:T|undefined,backoff=400;
  set({});
  async function poll(){
   timer=undefined;
   if(signal.aborted)return;
   try{
    const after=prior?.lastSeq??0;
    const task=await read(after,signal);
    if(signal.aborted)return;
    if(task.taskId!==taskId)throw Error('Unexpected task');
    if(task.status==='revoked'){
     set({task:{...task,events:[]}});
     return;
    }
    // Do not skip a gap or append the same delta twice.
    checkTaskCursor(task,taskId,after);
    prior={...task,events:[...(prior?.events??[]),...task.events]};
    set({task:prior});
    backoff=400;
    if(task.status==='running'||task.status==='queued')timer=window.setTimeout(poll,400);
    // Reconciliation may finish on a different worker after the connection
    // has recovered. Only advance the existing cursor, never resubmit.
    else if(task.status==='uncertain')timer=window.setTimeout(poll,5000);
   }catch(e){
    if(signal.aborted)return;
    const error=terminalIssue(e);
    if(error){
     set({error});
     return;
    }
    set({task:prior,paused:true});
    backoff=Math.min(backoff*2,8000);
    timer=window.setTimeout(poll,backoff);
   }
  }
  function resume(){if(timer!==undefined){clearTimeout(timer);timer=undefined;void poll()}}
  void poll();
  window.addEventListener('online',resume);
  return ()=>{controller.abort();window.clearTimeout(timer);window.removeEventListener('online',resume)};
 },[read,terminalIssue,taskId,revision]);
 return {...snapshot,retry:()=>reload(r=>r+1)};
}
