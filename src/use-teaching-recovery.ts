import {useEffect,useState} from 'react';
import type {RefObject} from 'react';
import type {Store,User} from './identity';
import type {GrsaiResult} from './grsai-client';
import {commitTeachingTurn,isTeachingTurnCommitted} from './teaching-intelligence';
import {lookupTeachingReceipt} from './teaching-ai-client';
import {clearTeachingRequest,pendingTeachingRequest,sameAttempt,teachingRequestKey,withTeachingLock} from './teaching-turn-recovery';
import type {TeachingRequest,PendingTeachingRequest} from './teaching-turn-recovery';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import {persistEditorStore} from './local-persistence';

// The journal is independent of the Store snapshot. If a competing writer
// wins, the next page can still recover the original result against that store.
export function useTeachingRecovery(user:User,courseId:number,current:RefObject<Store>,setStore:(s:Store)=>void,mounted?:(s:Store)=>Store){
 const key=teachingRequestKey(user.id,courseId);
 const read=()=>pendingTeachingRequest(localStorage,user.id,courseId);
 const [pending,setPending]=useState(false);
 const [reviewed,setReviewed]=useState<{request:PendingTeachingRequest;settled:boolean}>();
 function refresh(){
  try{
   const request=read();
   setPending(!!request);
   setReviewed(old=>old&&sameAttempt(request,old.request)?old:undefined);
  }catch{setPending(true);setReviewed(undefined)}
 }
 useEffect(()=>{
  refresh();
  const changed=(event:StorageEvent)=>{if(event.key===null||event.key===key){setReviewed(undefined);refresh()}};
  window.addEventListener('storage',changed);
  return ()=>window.removeEventListener('storage',changed);
 },[key]);

 async function finish(request:TeachingRequest,result:GrsaiResult,signal?:AbortSignal){
  return withTeachingLock(user.id,courseId,()=>{
   signal?.throwIfAborted();
   const store=current.current;
   if(!isTeachingTurnCommitted(store,user,request)){
    const next=commitTeachingTurn(store,user,{...request,result},{remoteAccountCredits});
    if(next===store){
     const saved=read();
     if(saved?.id===request.id)setReviewed({request:saved,settled:true});
     throw Error('模型已返回，课程权限、资料、模型或积分已变化。请核对用量，避免重复发送。');
    }
    const updated=mounted?.(next)??next;
    persistEditorStore(updated,mounted?.(store)??store);
    current.current=next;
    setStore(updated);
   }
   // A crash after persisting but before clearing is safe: the same usage ID
   // and conversation are recognized on the next read.
   clearTeachingRequest(localStorage,request);
   setReviewed(undefined);refresh();
   return current.current.personal[user.id].courseChats?.find(m=>m.teachingRequestId===request.id)?.teachingResult;
  }).finally(()=>{if(remoteAccountCredits)creditsChanged()});
 }
 async function reconcile(signal:AbortSignal){
  const request=read();
  if(!request){refresh();return {state:'empty'} as const}
  setReviewed(undefined);
  if(isTeachingTurnCommitted(current.current,user,request)){
   await withTeachingLock(user.id,courseId,()=>clearTeachingRequest(localStorage,request));
   refresh();return {state:'complete',request} as const;
  }
  const receipt=await lookupTeachingReceipt(request,signal);
  signal.throwIfAborted();
  if(receipt.state==='complete'){
   await finish(request,receipt.result,signal);
   return {state:'complete',request} as const;
  }
  if(receipt.state==='unknown'&&sameAttempt(read(),request))setReviewed({request,settled:false});
  return {state:receipt.state,request} as const;
 }
 async function dismiss(){
  if(!reviewed||!window.confirm('请先核对平台用量。清除此记录将无法继续恢复，重新发送可能再次扣费。确认清除？'))return;
  const {request,settled}=reviewed;
  setReviewed(undefined);
  const latest=await lookupTeachingReceipt(request,new AbortController().signal);
  if(latest.state==='pending'||latest.state==='complete'&&!settled)
   throw Error('请求状态已更新，请重新核对回执。');
  await withTeachingLock(user.id,courseId,()=>{
   if(!sameAttempt(read(),request))throw Error('请求状态已更新，请重新核对回执。');
   clearTeachingRequest(localStorage,request);
  });
  refresh();
 }
 return {read,pending,refresh,finish,reconcile,dismiss,reviewed};
}
