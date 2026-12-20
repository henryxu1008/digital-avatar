import {useEffect,useRef,useState} from 'react';
import {generateManagedSkill,managedSkillReceipt,ManagedSkillError} from './managed-skill-client';
import type {ManagedSkillResult} from './managed-skill-client';

// A stopped request can still finish on the server. Keep its identifier for recovery.
export function useManagedSkillGeneration(scope:string){
 const storageKey='managed-skill-pending:'+scope;
 const [busy,setBusy]=useState(false),[configurationChanged,setConfigurationChanged]=useState(false),[pending,setPending]=useState<string|null>(()=>{
  try{return sessionStorage.getItem(storageKey)}catch{return null}
 }),[message,setMessage]=useState('');
 const controller=useRef<AbortController|null>(null);
 const recipient=useRef<((result:ManagedSkillResult)=>void)|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[]);
 function remember(id:string|null){
  setPending(id);
  try{if(id)sessionStorage.setItem(storageKey,id);else sessionStorage.removeItem(storageKey)}catch{}
 }
 async function generate(request:string,revision:number,receive:(r:ManagedSkillResult)=>void){
  if(controller.current||pending||!request.trim())return;
  const id=crypto.randomUUID(),abort=new AbortController();
  controller.current=abort;recipient.current=receive;remember(id);setBusy(true);setMessage('');setConfigurationChanged(false);
  try{
   const result=await generateManagedSkill(request,id,revision,abort.signal);
   remember(null);receive(result);
  }catch(e){
   if(e instanceof ManagedSkillError&&[400,401,402,403,423,429,502].includes(e.status))remember(null);
   if(e instanceof ManagedSkillError&&e.status===409){remember(null);setConfigurationChanged(true)}
   setMessage(abort.signal.aborted?'已停止等待。服务端可能仍在处理，请查询本次结果。':
    e instanceof Error?e.message:'生成失败，请查询本次结果。');
  }finally{controller.current=null;setBusy(false)}
 }
 async function check(fallback?:(result:ManagedSkillResult)=>void){
  if(!pending||controller.current)return;
  const abort=new AbortController();controller.current=abort;setBusy(true);setMessage('');
  try{
   const receipt=await managedSkillReceipt(pending,abort.signal);
   if(receipt.state==='complete'&&receipt.result){
    remember(null);(recipient.current||fallback)?.(receipt.result);setMessage('已找回本次草稿，未重复扣费。');
   }else setMessage(receipt.state==='pending'?'服务端仍在处理，请稍后查询。':'暂未找到本次结果，请核对用量后结束查询。');
  }catch(e){setMessage(e instanceof Error?e.message:'查询失败，请重试。')}
  finally{controller.current=null;setBusy(false)}
 }
 function stop(){controller.current?.abort()}
 function dismiss(){
  if(busy||!window.confirm('结束查询后可能无法找回草稿。服务端如已完成仍可能扣费，请先核对用量。继续？'))return;
  remember(null);setMessage('');recipient.current=null;
 }
 return {busy,pending,message,configurationChanged,generate,check,stop,dismiss};
}
