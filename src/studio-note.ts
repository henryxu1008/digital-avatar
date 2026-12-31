import {useLayoutEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import type {Store,User} from './identity.ts';
import type {LearningArtifact} from './learning-artifacts.ts';
import {studioTasksFor} from './studio-tasks.ts';
import {actorKey,request,TeachingError,errorMessage} from './remote-teaching/client.ts';
import {reserveOperation} from './operation-receipt.ts';
import {resourcePath,resourceReceiptSchema,resourceSchema,studioNoteInputSchema} from '../shared/resource-api.ts';
import {applyStudioNote} from './school-private.ts';

type Props={store:Store;user:User;item:LearningArtifact;setStore:Dispatch<SetStateAction<Store>>;
 notify:(text:string)=>void;preview:boolean;current:()=>LearningArtifact|undefined};

// The original button saves a pointer to a durable, completed task. It
// never uploads the displayed cards or tries to generate/settle them again.
export function useStudioNote({store,user,item,setStore,notify,preview,current}:Props){
 const me=store.school,tasks=studioTasksFor(store,user),task=tasks.find(t=>t.id===item.taskId&&t.artifactId===item.id&&
  t.status==='已完成'&&t.kind==='知识卡片与学习笔记'&&t.run?.backend==='queue');
 const id=task?.id,digest=task?.run?.digest,courseId=task?.courseId;
 const scope=useRef<AbortController|null>(null),pending=useRef(false),[busy,setBusy]=useState(false);
 useLayoutEffect(()=>{
  const controller=new AbortController();
  scope.current=controller;pending.current=false;setBusy(false);
  return ()=>{controller.abort();scope.current=null};
 },[me,user.id,user.role,id,digest,courseId]);
 async function save(){
  const controller=scope.current;
  if(!me||preview||pending.current||!current()||!controller)return;
  if(!id||!digest||!courseId||me.userId!==user.id||me.role!==user.role||!store.schoolAssets){
   notify('请先找回原云端任务，再保存学习笔记。');return;
  }
  pending.current=true;setBusy(true);
  const {signal}=controller;
  const assets=store.schoolAssets;
  let action:Awaited<ReturnType<typeof reserveOperation>>|undefined;
  try{
   const body=studioNoteInputSchema.parse({courseId,taskId:id,digest});
   const key=JSON.stringify(['studio-note',actorKey(me),body]);
   action=await reserveOperation(key);
   const intent=action;
   signal.throwIfAborted();
   if(!current())return;
   const send=()=>request(resourcePath+'/studio-note',resourceReceiptSchema,me,signal,{id:intent.id,command:{kind:'studioNote',body}});
   let receipt;
   try{receipt=await send()}
   catch(e){
    if(signal.aborted)throw e;
    if(e instanceof TeachingError&&e.status<500)throw e;
    // The original commit may have succeeded before the connection dropped.
    // A second request with the same ID only reads back that exact note.
    receipt=await send();
   }
   if(receipt.requestId!==intent.id)throw Error('保存回执与原记录不匹配。');
   const note=await request(resourcePath+'/'+receipt.resourceId,resourceSchema,me,signal);
   if(note.resourceId!==receipt.resourceId||note.revision<receipt.revision||!note.canEdit||!note.available||
     note.privateMeta?.kind!=='note'||note.privateMeta.courseId!==courseId||note.privateMeta.studio?.taskId!==id||
     note.privateMeta.studio.digest!==digest)throw Error('保存回执与原记录不匹配。');
   if(signal.aborted||!current())return;
   setStore(s=>s.school===me&&s.schoolAssets===assets&&studioTasksFor(s,user).some(t=>t.id===id&&
    t.artifactId===item.id&&t.run?.digest===digest&&t.status==='已完成')?applyStudioNote(s,note,me):s);
   await intent.confirm();
   if(signal.aborted)return;
   window.dispatchEvent(new Event('school-assets-refresh'));
   notify('已保存至学习笔记');
  }catch(e){
   if(signal.aborted)return;
   if(e instanceof TeachingError&&e.status<500)await action?.confirm().catch(()=>{});
   if(e instanceof TeachingError&&[401,403,404,409].includes(e.status))window.dispatchEvent(new Event('school-assets-refresh'));
   notify(e instanceof TeachingError?errorMessage(e):'尚未确认学习笔记已保存，请联网后核对原任务。');
  }finally{
   if(scope.current===controller){pending.current=false;setBusy(false)}
  }
 }
 return {save,busy};
}
