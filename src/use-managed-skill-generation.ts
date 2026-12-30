import {reserveOperation,confirmOperation,readPending} from './operation-receipt.ts';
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
 useEffect(()=>{
  let active=true;
  void readPending(storageKey).then(id=>{
   if(active&&id&&!controller.current)setPending(id);
  }).catch(()=>{});
  return ()=>{active=false;controller.current?.abort()};
 },[storageKey]);
 async function finish(id:string){
  await confirmOperation(storageKey,id);
  remember(null);
 }
 function remember(id:string|null){
  setPending(id);
  try{if(id)sessionStorage.setItem(storageKey,id);else sessionStorage.removeItem(storageKey)}catch{}
 }
 async function generate(request:string,revision:number,receive:(r:ManagedSkillResult)=>void){
  if(controller.current||pending||!request.trim())return;
  const abort=new AbortController();
  controller.current=abort;setBusy(true);setMessage('');setConfigurationChanged(false);
  let id='';
  try{
   const current=await reserveOperation(storageKey);
   id=current.id;remember(id);
   if(current.prior){setMessage('请先核对上一次生成结果。');return}
   recipient.current=receive;
   const result=await generateManagedSkill(request,id,revision,abort.signal);
   await finish(id);receive(result);
  }catch(e){
   if(id&&e instanceof ManagedSkillError&&[400,401,402,403,423,429].includes(e.status))await finish(id);
   if(id&&e instanceof ManagedSkillError&&e.status===409){await finish(id);setConfigurationChanged(true)}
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
    await finish(pending);(recipient.current||fallback)?.(receipt.result);setMessage('已找回本次草稿，未重复扣费。');
   }else setMessage(receipt.state==='pending'?'服务端仍在处理，请稍后查询。':'暂未找到本次结果，请核对用量后结束查询。');
  }catch(e){setMessage(e instanceof Error?e.message:'查询失败，请重试。')}
  finally{controller.current=null;setBusy(false)}
 }
 function stop(){controller.current?.abort()}
 function dismiss(){
  if(busy||!window.confirm('结束查询后可能无法找回草稿。服务端如已完成仍可能扣费，请先核对用量。继续？'))return;
  if(pending)void finish(pending).catch(()=>setMessage('原请求记录未清除。'));setMessage('');recipient.current=null;
 }
 return {busy,pending,message,configurationChanged,generate,check,stop,dismiss};
}
