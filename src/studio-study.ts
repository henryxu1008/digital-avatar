import {useEffect,useRef,type Dispatch,type SetStateAction} from 'react';
import type {StudioStudyReceipt} from '../shared/studio-batch.mjs';
import type {Store,User} from './identity.ts';
import type {LearningArtifact} from './learning-artifacts.ts';
import {courseAIGateway,CourseGatewayError} from './course-ai-gateway.ts';
import {applyStudioStudy} from './studio-library.ts';
import {studioTasksFor,updateStudioProgress} from './studio-tasks.ts';
import {operationKey,reserveAction,confirmAction} from './school-paid-action.ts';

type Change=Parameters<typeof updateStudioProgress>[3];
export type StudyResult='saved'|'changed'|'failed';
type Props={store:Store;user:User;item:LearningArtifact;setStore:Dispatch<SetStateAction<Store>>;
 notify:(text:string)=>void;preview:boolean;current:()=>LearningArtifact|undefined};

export function useStudioStudy({store,user,item,setStore,notify,preview,current}:Props){
 const me=store.school;
 const task=me&&!preview&&['自测题','记忆闪卡'].includes(item.kind)&&
  studioTasksFor(store,user).find(t=>t.id===item.taskId&&t.artifactId===item.id&&t.status==='已完成');
 const digest=task&&task.run?.backend==='queue'?task.run.digest:undefined;
 const {taskId:id,courseId}=item;
 const pending=useRef(false);
 const scope=useRef<AbortController|null>(null);
 const available=me&&me.userId===user.id&&me.role===user.role&&id&&digest&&courseId;

 async function sync(signal:AbortSignal,edit?:{value:Change;expectedRevision:number}):Promise<StudyResult>{
  if(!available||!me||!id||!digest||!courseId)return 'failed';
  const target={op:'study',ownerId:user.id,courseId,id,digest};
  try{
   const intent=edit&&{...edit.value,expectedRevision:edit.expectedRevision};
   const key=intent&&operationKey(me,'studio-study',{...target,...intent});
   const requestId=key&&await reserveAction(key,crypto.randomUUID());
   signal.throwIfAborted();
   if(!current())return 'failed';
   const receipt=await courseAIGateway<StudioStudyReceipt>('course-ai-studio-batch',{
    ...target,change:intent&&{...intent,requestId}
   },signal);
   const progress=receipt.studyProgress;
   if(receipt.id!==id||receipt.digest!==digest||receipt.requestId!==requestId||
    !progress||!Number.isSafeInteger(progress.revision)||progress.revision<0||
    edit&&progress.revision<=edit.expectedRevision)throw Error('未收到匹配的学习进度回执，请联网后重新核对。');
   if(signal.aborted||!current())return 'failed';
   setStore(s=>applyStudioStudy(s,user,me,id,digest,progress));
   if(key&&requestId)void confirmAction(key,requestId).catch(()=>{});
   if(edit?.value.answers)notify('自测结果已保存');
   return 'saved';
  }catch(e){
   if(signal.aborted||!current())return 'failed';
   if(e instanceof CourseGatewayError&&[401,403,404].includes(e.status))
    setStore(s=>applyStudioStudy(s,user,me,id,digest));
   notify(e instanceof CourseGatewayError?e.message:'尚未确认学习进度，请联网后核对。');
   if(edit&&e instanceof CourseGatewayError&&e.status===409)
    return await sync(signal)==='saved'?'changed':'failed';
   return 'failed';
  }
 }

 useEffect(()=>{
  if(!available)return;
  const controller=new AbortController();
  scope.current=controller;
  const read=()=>{if(!pending.current)void sync(controller.signal)};
  read();
  window.addEventListener('focus',read);
  window.addEventListener('online',read);
  return ()=>{
   controller.abort();scope.current=null;
   window.removeEventListener('focus',read);
   window.removeEventListener('online',read);
  };
 },[me,user.id,user.role,id,courseId,digest,available]);

 return async(value:Change,expectedRevision=item.studyProgress?.revision??0):Promise<StudyResult>=>{
  if(preview||pending.current||!current())return 'failed';
  if(!me){
   setStore(s=>updateStudioProgress(s,user,item.id,value));
   if(value.answers)notify('自测结果已保存');
   return 'saved';
  }
  if(!available||!scope.current){notify('请先找回原云端任务，再保存学习进度。');return 'failed'}
  pending.current=true;
  try{return await sync(scope.current.signal,{value,expectedRevision})}
  finally{pending.current=false}
 };
}
