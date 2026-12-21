import {useState} from 'react';
import type {Notice,User,Store} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {AnnouncementMediaView} from './announcement-editor';

function noticeTime(value?:string,full=false){
 if(!value||!Number.isFinite(Date.parse(value)))return '时间未记录';
 return new Intl.DateTimeFormat('zh-CN',{...(full?{year:'numeric' as const}:{}),month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));
}

export function TeachingNoticeList({notices,store,user,onWithdraw}:{notices:Notice[];store:Store;user:User;onWithdraw:(id:number)=>void}){
 const [expanded,setExpanded]=useState(false),[selected,setSelected]=useState<number|null>(null),[confirm,setConfirm]=useState<number|null>(null);
 const active=notices.find(n=>n.id===selected),pending=notices.find(n=>n.id===confirm&&n.authorId===user.id);
 const close=()=>{setSelected(null);setConfirm(null);setExpanded(false)};
 const dialog=useDialogKeyboard(!!(active||pending||expanded),close);
 const className=(n:Notice)=>store.classes.find(c=>c.id===n.classId)?.name||'授权班级';
 const author=(n:Notice)=>store.users.find(u=>u.id===n.authorId)?.name||n.authorId;
 return <>
 <div className="teaching-notice-list">
 {notices.slice(0,3).map(n=><article className="cockpit-notice" key={n.id}>
  <h3 className="cockpit-notice-title">{n.title||'教学通知'}</h3>
  <p className="cockpit-notice-preview">{n.message}</p>
  <div className="cockpit-notice-actions">
   <button className="text-link" onClick={()=>setSelected(n.id)}>查看全文 →</button>
   {n.authorId===user.id&&<details className="cockpit-notice-menu" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}><summary aria-label={'通知操作 · '+(n.title||'教学通知')}>⋯</summary>
    <button onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setConfirm(n.id)}}>撤回通知</button>
   </details>}
  </div>
  <div className="cockpit-notice-meta"><span>{className(n)} · {author(n)}</span><time dateTime={n.createdAt}>{noticeTime(n.createdAt)}</time>{!!n.media?.length&&<span>附件 {n.media.length} 个</span>}</div>
 </article>)}
 </div>
 {!notices.length&&<p className="muted">暂无教学通知。</p>}
 {notices.length>3&&<button className="text-link cockpit-notice-all" aria-haspopup="dialog" onClick={()=>setExpanded(true)}>查看全部通知 →</button>}
 {(active||pending||expanded)&&<div className="overlay" onClick={close}><div className="modal teaching-notice-reader" ref={dialog} role="dialog" aria-modal="true" aria-label={pending?'确认撤回通知':active?'教学通知详情':'全部教学通知'} onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>{pending?'确认撤回通知':active?'教学通知详情':'全部教学通知'}</h2><button aria-label="关闭" onClick={close}>×</button></div>
  {pending?<><p>撤回后学生将无法继续查看此通知。确定撤回「{pending.title||'教学通知'}」？</p>
   <div className="modal-actions"><button onClick={close}>取消</button><button className="danger" onClick={()=>{onWithdraw(pending.id);close()}}>确认撤回</button></div></>
   :active?<><h3>{active.title||'教学通知'}</h3><p className="cockpit-notice-meta">{className(active)} · {author(active)} · {noticeTime(active.createdAt,true)}</p>
    <div className="teaching-notice-body">{active.message}</div>
    {active.media?.map(m=><AnnouncementMediaView key={m.id} item={m}/>)}
    <div className="modal-actions"><button onClick={expanded?()=>setSelected(null):close}>{expanded?'返回通知列表':'关闭'}</button></div></>
   :<div className="teaching-notice-directory">{notices.map(n=><button key={n.id} onClick={()=>setSelected(n.id)}><b>{n.title||'教学通知'}</b><span>{className(n)} · {author(n)} · {noticeTime(n.createdAt,true)}</span></button>)}</div>}
 </div></div>}
 </>;
}
