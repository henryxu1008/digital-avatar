import type {ReactNode} from 'react';
import type {Notice,Store} from './identity';
import {noticeClassIds} from './identity';
import './dashboard-notice-card.css';

export function noticeTime(value?:string,full=false){
 if(!value||!Number.isFinite(Date.parse(value)))return '时间未记录';
 const d=new Date(value),pad=(n:number)=>String(n).padStart(2,'0');
 return (full?d.getFullYear()+'/':'')+pad(d.getMonth()+1)+'/'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes());
}

function NoticeIcon({kind}:{kind:'class'|'time'|'file'}){
 return <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  {kind==='class'?<><path d="m2 7 8-4 8 4-8 4-8-4z"/><path d="M5 9v4c3 3 7 3 10 0V9"/></>:kind==='time'?<><circle cx="10" cy="10" r="7"/><path d="M10 6v4l3 2"/></>:<><path d="M7 10v4a3 3 0 0 0 6 0V6a2 2 0 0 0-4 0v7a1 1 0 0 0 2 0V7"/></>}
 </svg>;
}

export function DashboardNoticeCard({notice:n,store,onRead,menu}:{notice:Notice;store:Store;onRead:()=>void;menu?:ReactNode}){
 const className=noticeClassIds(n).map(id=>store.classes.find(c=>c.id===id)?.name||'授权班级').join('、');
 const author=store.users.find(u=>u.id===n.authorId)?.name||'教师';
 return <article className="dashboard-notice-card cockpit-notice">
  <div className="dashboard-notice-top"><h3 className="cockpit-notice-title">{n.title||'教学通知'}</h3>{menu}</div>
  <p className="cockpit-notice-preview">{n.message}</p>
  <div className="dashboard-notice-meta">
   <span><NoticeIcon kind="class"/>{className} · {author}</span>
   {!!n.media?.length&&<span><NoticeIcon kind="file"/>附件 {n.media.length}</span>}
  </div>
  <div className="dashboard-notice-footer"><time dateTime={n.createdAt}><NoticeIcon kind="time"/>{noticeTime(n.createdAt)}</time><button type="button" className="dashboard-notice-read" onClick={onRead}>查看全文 <span>→</span></button></div>
 </article>;
}
