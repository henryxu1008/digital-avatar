import {useEffect,useLayoutEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {CloudDownload} from 'lucide-react';
import {flushSync} from 'react-dom';
import {flushLearningWrites,isCurrentStore} from './local-persistence';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import {SESSION_KEY,scopedState,type Store,type User} from './identity';
import {listStudioRecords,loadStudioRecord,restoreStudioRecord} from './studio-library';
import {studioTasksFor} from './studio-tasks';
import {CourseGatewayError} from './course-ai-gateway';
import type {StudioSummary} from '../shared/studio-batch.mjs';
import {studioDeckActionKey,confirmAction} from './school-paid-action';
import './studio-library.css';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void;courseId?:number};
const states={waiting:'排队中',running:'生成中',failed:'失败',completed:'已完成'};

export function StudioLibrary({store,user,setStore,notify,courseId}:Props){
 const courses=scopedState(store,user).courses;
 const [chosen,choose]=useState<number>(),selected=courseId??chosen??courses[0]?.id;
 const [rows,show]=useState<StudioSummary[]|null>(null),[next,setNext]=useState<string>();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const pending=useRef<AbortController|null>(null);
 const latest=useRef(store);
 useLayoutEffect(()=>{latest.current=store},[store]);
 const close=()=>{
  pending.current?.abort();pending.current=null;show(null);setNext(undefined);setBusy(false);setError('');
 };
 useEffect(()=>()=>{pending.current?.abort()},[user.id,user.role]);
 async function request(action:(signal:AbortSignal)=>Promise<void>){
  pending.current?.abort();
  const controller=new AbortController();pending.current=controller;
  setBusy(true);setError('');
  try{
   if(store.school?latest.current.school!==store.school||store.school.userId!==user.id:sessionStorage.getItem(SESSION_KEY)!==user.id)throw Error('请重新登录原账号。');
   await action(controller.signal);
  }catch(e){
   if(controller.signal.aborted)return;
   setError(e instanceof CourseGatewayError&&[400,503].includes(e.status)?'云端生成记录暂不可用，请确认后台服务已启用。':
    e instanceof Error?e.message:'找回失败，请稍后重试。');
  }finally{if(pending.current===controller){pending.current=null;setBusy(false)}}
 }
 function list(id:number,before?:string){
  if(!before){show([]);setNext(undefined)}
  void request(async signal=>{
   const page=await listStudioRecords(user.id,id,signal,before);
   signal.throwIfAborted();
   if(!Array.isArray(page.rows)||page.rows.some(row=>row.courseId!==id))throw Error('云端课程记录不匹配。');
   show(previous=>before&&previous?[...previous,...page.rows]:page.rows);setNext(page.next);
  });
 }
 function recover(row:StudioSummary){
  void request(async signal=>{
   const record=await loadStudioRecord(user.id,row.courseId,row.id,signal);
   const selection=record.plan.document?.coverage.selection;
   if(record.plan.kind!==row.kind||record.plan.count!==row.count||record.plan.goal!==row.goal||
    row.selection&&(row.selection.part!==selection?.part||row.selection.available!==selection?.available))
    throw Error('云端生成记录与原任务不匹配。');
   if(!store.school)await flushLearningWrites();
   signal.throwIfAborted();
   if(store.school?latest.current.school!==store.school||store.school.userId!==user.id:sessionStorage.getItem(SESSION_KEY)!==user.id)throw Error('请重新登录原账号。');
   const local=latest.current;
   if(!local.school&&!isCurrentStore(local))throw Error('本地记录不可用，请刷新后核对。');
   const nextStore=restoreStudioRecord(local,user,record);
   if(nextStore===local){
    if(!studioTasksFor(local,user).some(t=>t.id===record.id&&t.run?.digest===record.digest))
     throw Error('请先同步课程及来源列表，再找回任务。');
    notify('本机已有这条生成记录。');
   }else{
    // Like the task runner, wait for the IndexedDB transaction before
    // reporting success or refreshing the wallet.
    flushSync(()=>setStore(nextStore));
    if(!store.school)await flushLearningWrites();
    signal.throwIfAborted();
    if(remoteAccountCredits)creditsChanged();
    notify('已找回生成记录。');
   }
   // A submitting browser may have reloaded before its original receipt
   // arrived. Recover the exact local claim from the authenticated archived
   // plan/context. Confirming a different device's ID cannot retire another
   // operation; confirmAction checks the same immutable ID.
   if(local.school&&record.state==='completed'&&record.artifact){
    const claim=studioDeckActionKey(local.school,record.plan,record.context);
    if(claim)await confirmAction(claim,record.id);
   }
   close();
  });
 }
 if(!selected||!courses.some(c=>c.id===selected))return null;
 return <>
  <div className={'studio-library-heading'+(courseId?' wb-generation-heading':'')}>
   {courseId&&<h3>生成记录</h3>}
   <button type="button" aria-expanded={rows!==null} onClick={()=>rows?close():list(selected)}>
    <CloudDownload size={15} aria-hidden="true"/>{rows?'收起云端记录':'找回云端任务'}
   </button>
  </div>
  {rows&&<section className="studio-library" aria-label="云端生成记录" aria-busy={busy}>
   {!courseId&&<select aria-label="查找课程" value={selected} onChange={event=>{
    const id=Number(event.target.value);choose(id);list(id);
   }}>{courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>}
   <p>找回本课程的后台自测题、闪卡、思维导图和课件。找回不会重新生成或扣费。</p>
   {rows.map(row=><div className="studio-library-row" key={row.id}>
    <div><b>{row.kind}{row.selection&&<> · {row.selection.part?<>分册 {row.selection.part}</>:'全书概览'}</>} · {states[row.state]}</b>{row.goal&&<span>{row.goal}</span>}
     <small>{new Date(row.createdAt).toLocaleString()} · {row.saved}/{row.count}</small></div>
    <button type="button" disabled={busy} onClick={()=>recover(row)}>找回</button>
   </div>)}
   {error?<p role="alert">{error}</p>:busy?<p role="status">正在读取云端记录…</p>:!rows.length&&<p>本课程暂无云端生成记录。</p>}
   {next&&<button type="button" disabled={busy} onClick={()=>list(selected,next)}>加载更早的任务</button>}
   {error&&<button type="button" disabled={busy} onClick={()=>list(selected)}>重新查询</button>}
  </section>}
 </>;
}
