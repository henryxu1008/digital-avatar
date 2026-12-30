import {useEffect,useState} from 'react';
import {conversationTaskSchema,tasksPath,type ConversationTask} from '../../shared/conversation-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {schoolSession} from '../school-session.ts';
import {errorMessage,request,TeachingError} from './client.ts';

type Stream={task?:ConversationTask;error?:string;paused?:boolean};
// A fresh document reconstructs the stream from authorized events. During a
// network interruption retain the last acknowledged cursor, never a POST.
export function useConversationStream(me:Me,taskId:string){
 const [snapshot,set]=useState<Stream>({});
 const [revision,reload]=useState(0);
 useEffect(()=>{
  const controller=new AbortController(),signal=schoolSession?.guardRead(controller.signal)??controller.signal;
  let timer:number|undefined,prior:ConversationTask|undefined,backoff=400;
  set({});
  async function poll(){
   timer=undefined;
   if(signal.aborted)return;
   try{
    const after=prior?.lastSeq??0;
    const task=await request(tasksPath+'/'+taskId+'?after='+after,conversationTaskSchema,me,signal);
    if(signal.aborted)return;
    if(task.taskId!==taskId)throw Error('Unexpected task');
    if(task.status==='revoked'){
     set({task:{...task,events:[]}});
     return;
    }
    // Do not skip a gap or append the same delta twice.
    if(task.events.some((e,i)=>e.seq!==after+i+1)||task.lastSeq!==after+task.events.length)
     throw Error('Unexpected task cursor');
    prior={...task,events:[...(prior?.events??[]),...task.events]};
    set({task:prior});
    backoff=400;
    if(task.status==='running'||task.status==='queued')timer=window.setTimeout(poll,400);
   }catch(e){
    if(signal.aborted)return;
    if(e instanceof TeachingError&&e.status<500&&e.status!==429){
     set({error:errorMessage(e)});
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
 },[me,taskId,revision]);
 return {...snapshot,retry:()=>reload(r=>r+1)};
}
