import {useEffect,useRef,useState} from 'react';
import type {Me} from '../shared/teaching-api.ts';
import type {Conversation,Room} from '../shared/conversation-api.ts';
import {actorKey,TeachingError} from './remote-teaching/client.ts';
import {readSchoolConversationReceipt,readSchoolRoom,schoolHistory} from './school-conversations.ts';
import {waitForAccount} from './course-ai-gateway.ts';
import {readPointer,recoveryScope,rememberPointer,forgetPointer,dismissPointer} from './recovery-pointer.ts';

type Surface='general'|'group';
export function matchesRecoveryRoom(room:Room,me:Me,surface:Surface,id?:string,avatar?:string){
 if(('avatarTest' in room&&room.avatarTest===true)||(id&&room.conversationId!==id)||room.archivedAt||!room.participants.includes(me.userId))return false;
 if(surface==='group')return !!id&&room.isGroup&&me.courses.some(c=>c.id===room.courseId);
 return !room.isGroup&&room.ownerId===me.userId&&!room.courseId&&!room.discussionId&&room.personalAvatarId===avatar;
}
// Only the original click receives an onReserved callback. Mount/online recovery
// reads a receipt, then a current authorized room. It never calls a command.
export function useSchoolTurnRecovery(me:Me|undefined,surface:Surface,id:string|undefined,avatar:string|undefined,
 apply:(rooms:Room[],detail:Conversation)=>void,notify:(text:string)=>void){
 const scope=me?recoveryScope('school',actorKey(me),surface,id||'new',avatar):undefined;
 const handlers=useRef({scope,apply,notify});handlers.current={scope,apply,notify};
 const [checking,setChecking]=useState(false);
 useEffect(()=>{
  if(!me||!scope){setChecking(false);return}
  const controller=new AbortController(),{signal}=controller;let running=false;
  async function recover(){
   if(running||signal.aborted)return;
   const key=readPointer(scope);if(!key)return;
   running=true;setChecking(true);
   const active=()=>!signal.aborted&&handlers.current.scope===scope&&readPointer(scope)===key;
   try{
    let found=await readSchoolConversationReceipt(me!,key,signal);
    for(const pause of [400,1000,2000]){
     if(found||!active())break;
     await waitForAccount(pause,signal);found=await readSchoolConversationReceipt(me!,key,signal);
    }
    if(!active())return;
    if(!found){handlers.current.notify('上次发送结果待核对，请恢复连接后核对原会话。');return}
    // Reject a stale/corrupt pointer before projecting or navigating.
    if(id&&found.conversationId!==id||surface==='group'&&found.taskId||surface==='general'&&!found.taskId){forgetPointer(scope,key);return}
    const [rooms,detail]=await Promise.all([schoolHistory(me!,signal),readSchoolRoom(me!,found.conversationId,signal)]);
    if(!active())return;
    if(!rooms.some(r=>r.conversationId===found.conversationId)||!matchesRecoveryRoom(detail.room,me!,surface,id,avatar)){forgetPointer(scope,key);return}
    handlers.current.apply(rooms,detail);forgetPointer(scope,key);
   }catch(e){
    if(!active())return;
    if(e instanceof TeachingError&&[401,403,404].includes(e.status))forgetPointer(scope,key);
    handlers.current.notify(e instanceof Error?e.message:'上次发送结果待核对，请恢复连接后核对原会话。');
   }finally{running=false;if(!signal.aborted)setChecking(false)}
  }
  setChecking(false);void recover();window.addEventListener('online',recover);
  return()=>{controller.abort();window.removeEventListener('online',recover)};
 },[me,scope,surface,id,avatar]);
 return {checking,dismiss:()=>dismissPointer(scope),reserve:(key:string)=>rememberPointer(scope,key),complete:(key:string)=>forgetPointer(scope,key)};
}
