import {useEffect,useRef,useState} from 'react';
import {get,update} from 'idb-keyval';
import {z} from 'zod';
import {teachingDrafts} from './draft-store.ts';
import {actorKey,base,errorMessage,request,TeachingError} from './client.ts';
import type {Me,TeachingCourse} from '../../shared/teaching-api.ts';
import {resourceReviewSchema,resourceReviewReceiptSchema,resourceReviewInputSchema,reviewPath,
 type ResourceReviewData,type ResourceReviewInput} from '../../shared/resource-review.ts';
import './private-avatars.css';

type Props={me:Me;course:TeachingCourse;tick?:number};
const entrySchema=z.strictObject({
 stamp:z.uuid(),input:resourceReviewInputSchema.extend({body:z.string().max(100000)}),pending:z.uuid().optional(),
});
type Entry=z.infer<typeof entrySchema>;
const pane={maxHeight:'24dvh',overflow:'auto',whiteSpace:'pre-wrap',padding:'10px',background:'var(--tint)'} as const;

function Editor({me,course,tick,close}:Props&{close:()=>void}){
 const path=reviewPath(course.id),key=location.origin+base+path+'/'+actorKey(me);
 const dialog=useRef<HTMLDialogElement>(null),latest=useRef<Entry|undefined>(undefined);
 const [data,setData]=useState<ResourceReviewData>(),[entry,setEntry]=useState<Entry>();
 const [selected,setSelected]=useState(''),[reload,setReload]=useState(0);
 const [issue,setIssue]=useState(''),[notice,setNotice]=useState(''),[blocked,setBlocked]=useState(false);
 const [ack,setAck]=useState(''),[retry,setRetry]=useState(false),[busy,setBusy]=useState(false);
 const [saving,setSaving]=useState(false);
 const [orphan,setOrphan]=useState<string>();
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>{
  const node=dialog.current!;
  node.showModal();
  return ()=>{controller.current?.abort();node.close()};
 },[]);
 // Restore a local draft only after confirming its source is still available.
 useEffect(()=>{
  if(busy)return;
  const read=new AbortController(),{signal}=read;
  controller.current=read;
  async function load(){
   const before=latest.current;
   const saved=blocked?before:entrySchema.optional().parse(await get(key,teachingDrafts));
   const id=saved?.input.resourceId??selected;
   const response=await request(path+(id?'?resourceId='+encodeURIComponent(id):''),resourceReviewSchema,me,signal)
    .catch(e=>{
     if(!signal.aborted&&e instanceof TeachingError&&e.status===404&&saved&&!saved.pending)
      setOrphan(saved.stamp);
     throw e;
    });
   if(signal.aborted)return;
   if(latest.current===before&&(!before||saved?.stamp===before.stamp)){
    latest.current=saved;setEntry(saved);
   }
   setOrphan(undefined);setData(response);
  }
  void load().catch(e=>{
   if(signal.aborted)return;
   setData(undefined);setIssue(errorMessage(e));
  });
  return ()=>read.abort();
 },[path,key,tick,selected,reload,busy,blocked]);

 async function dropOrphan(stamp:string){
  // Explicitly discard only this inaccessible, unsent local copy. A pending
  // command or another tab's newer draft must remain intact for reconciliation.
  try{
   await update<Entry|undefined>(key,stored=>{
    if(stored?.stamp!==stamp||stored.pending)throw Error('Draft changed');
    return undefined;
   },teachingDrafts);
   latest.current=undefined;setEntry(undefined);setOrphan(undefined);
   setSelected('');setIssue('');setReload(n=>n+1);
  }catch{setIssue('本机草稿已变化，请关闭后重新核对。')}
 }

 async function persist(input?:ResourceReviewInput,pending?:string){
  const before=latest.current,next=input?{stamp:crypto.randomUUID(),input,pending}:undefined;
  latest.current=next;setEntry(next);setSaving(true);
  try{
   await update<Entry|undefined>(key,previous=>{
    if(before?.stamp!==previous?.stamp)throw Error('Draft changed');
    return next;
   },teachingDrafts);
   return true;
  }catch{
   setBlocked(true);setIssue('其他标签页已更新或本机存储不可用。请复制文字后重新打开。');
   return false;
  }finally{if(latest.current===next)setSaving(false)}
 }

 const {current,review}=data??{},revision=review?.revision??0;
 const source=current&&{resourceId:current.resourceId,expectedRevision:revision,
  baseVersion:current.version,body:review?.body??current.content,reviewed:false};
 const value=entry?.input??source;
 const changed=!!current&&!!value&&(value.baseVersion!==current.version||
  value.expectedRevision!==revision||!!review&&review.baseVersion!==current.version);
 const version=current?.resourceId+'/'+current?.version+'/'+revision;
 const pending=entry?.pending;
 async function submit(check=false){
  if(!source||!value||busy||blocked)return;
  const id=pending??crypto.randomUUID();
  const body=pending?value:{...source,body:value.body,reviewed:changed&&ack===version};
  if(!pending&&changed&&!body.reviewed)return;
  setBusy(true);setIssue('');setNotice('');setRetry(false);
  controller.current?.abort();
  const send=new AbortController();controller.current=send;
  try{
   if(!await persist(body,id)||send.signal.aborted)return;
   const receipt=await request(check?path+'/receipts/'+id:path,resourceReviewReceiptSchema,me,send.signal,
    check?undefined:{id,command:{kind:'resourceReview',body}});
   if(receipt.requestId!==id||receipt.resourceId!==body.resourceId||receipt.revision!==body.expectedRevision+1)
    throw Error('Unexpected receipt');
   if(!await persist())return;
   setData(undefined);setAck('');setSelected(receipt.resourceId);
   setNotice('个人修订已保存 · 版本 '+receipt.revision);
  }catch(e){
   if(send.signal.aborted)return;
   if(e instanceof TeachingError&&check&&e.status===404){
    setRetry(true);setIssue('尚未查到回执，请用原编号重试。');
   }else if(e instanceof TeachingError&&!check&&[400,409,413].includes(e.status)){
    if(await persist(body)){setData(undefined);setAck('');setIssue(errorMessage(e))}
   }else{
    if(e instanceof TeachingError&&[401,403,404].includes(e.status))setData(undefined);
    setIssue('提交结果待核对，请重新连接后核对回执。');
   }
  }finally{setBusy(false)}
 }

 return <dialog ref={dialog} className="av-dialog" aria-label="教务资料复核" onCancel={e=>{e.preventDefault();close()}}>
  <div className="rt-row rt-end"><h2>教务资料复核</h2><button onClick={close}>关闭</button></div>
  <p>{course.name} · {course.className}　仅本人可见，保存修订不会更改教务原件或发布给学生。</p>
  {issue&&<p role="alert">{issue}</p>}{notice&&<p role="status">{notice}</p>}
  {!data&&!issue&&<p>正在读取教务资料…</p>}
  {!data&&issue&&<div className="rt-row">
   <button disabled={busy||blocked} onClick={()=>{setIssue('');setSelected('');setReload(n=>n+1)}}>重新核对</button>
   {orphan&&<button disabled={busy||blocked} onClick={()=>void dropOrphan(orphan)}>放弃失效资料的本机草稿</button>}
  </div>}
  {data&&!current&&<p>当前教学班暂无可复核资料。</p>}
  {current&&value&&<>
   <label>选择教务资料<select disabled={busy||!!entry||blocked} value={current.resourceId} onChange={e=>{
    setData(undefined);setSelected(e.target.value);setIssue('');setNotice('');setAck('');
   }}>{data!.resources.map(r=><option key={r.resourceId} value={r.resourceId}>{r.title}</option>)}</select></label>
   <h3>当前教务版本 {current.version}</h3>
   <pre style={pane}>{current.content}</pre>
   {review&&<small>个人修订 {revision} · 基于教务版本 {review.baseVersion}</small>}
   {changed&&<>
    <p role="alert">教务资料或个人修订已变化，请对照后选择保留内容。</p>
    {entry&&review&&value.expectedRevision!==revision&&<>
     <h3>另一台设备保存的版本</h3><pre style={pane}>{review.body}</pre>
    </>}
   </>}
   <label>我的修订<textarea aria-label="我的修订" rows={6} maxLength={100000} disabled={busy||blocked||!!pending}
    value={value.body} onChange={e=>{setNotice('');void persist({...value,body:e.target.value})}}/></label>
   {entry&&!blocked&&<small>{pending?'提交待核对':saving?'正在保存本机草稿…':'本机修订草稿'}</small>}
   {changed&&!pending&&<label className="av-confirm">
    <input type="checkbox" checked={ack===version} onChange={e=>setAck(e.target.checked?version:'')}/>
    已对照当前版本，确认以新版本为基础保留我的修订。
   </label>}
   <div className="rt-row">
    {pending?<>
     <button disabled={busy||blocked} onClick={()=>void submit(true)}>核对修订回执</button>
     {retry&&<button disabled={busy||blocked} onClick={()=>void submit()}>用原编号重试</button>}
    </>:<>
     <button className="rt-primary" disabled={busy||blocked||!value.body.trim()||changed&&ack!==version}
      onClick={()=>void submit()}>保存个人修订</button>
     {entry&&<button disabled={busy||blocked} onClick={()=>{setAck('');setIssue('');void persist()}}>放弃本机草稿</button>}
    </>}
   </div>
  </>}
 </dialog>;
}

export default function ResourceReview(props:Props){
 const [open,setOpen]=useState(false);
 if(props.me.role!=='教师端'||props.course.phase!=='进行中')return null;
 return <>
  <button aria-haspopup="dialog" onClick={()=>setOpen(true)}>教务资料复核</button>
  {open&&<Editor key={actorKey(props.me)+'/'+props.course.id} {...props} close={()=>setOpen(false)}/>}
 </>;
}
