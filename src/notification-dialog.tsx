import {useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {AnnouncementMediaView} from './announcement-editor';
import type {PlatformAnnouncement} from './service-linkage';
import type {Notice} from './identity';
import './notification-dialog.css';

export function NotificationDialog({teaching,teachingNotices,announcements,onClose}:{teaching:string[];teachingNotices?:(Notice&{className:string})[];announcements:PlatformAnnouncement[];onClose:()=>void}){
 const [category,setCategory]=useState<'teaching'|'platform'>(()=>announcements.length||!teaching.length?'platform':'teaching');
 const dialog=useDialogKeyboard(true,onClose);
 return <div className="overlay notification-overlay" onClick={onClose}>
  <div className="notification-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="消息通知" onClick={e=>e.stopPropagation()}>
   <div className="notification-header"><div><h2>消息通知</h2><p>查看教学通知与平台公告</p></div><button aria-label="关闭消息" onClick={onClose}>×</button></div>
   <div className="notification-layout">
    <nav className="notification-nav" aria-label="通知类别">
     <button aria-pressed={category==='teaching'} onClick={()=>setCategory('teaching')}>教学通知 <span>{teaching.length}</span></button>
     <button aria-pressed={category==='platform'} onClick={()=>setCategory('platform')}>平台公告 <span>{announcements.length}</span></button>
    </nav>
    <section className="notification-content" aria-label={category==='teaching'?'教学通知':'平台公告'}>
     <h3>{category==='teaching'?'教学通知':'平台公告'}</h3>
     {category==='teaching'?(teachingNotices?.length?teachingNotices.map(n=><article className="notification-item" key={n.id}>
       <h4>{n.title||'教学通知'}</h4><small>{n.className}</small>{n.createdAt&&<time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString()}</time>}
       <p>{n.message}</p>{n.media?.map(m=><AnnouncementMediaView key={m.id} item={m}/>)}
      </article>):teaching.length?teaching.map((n,i)=><article className="notification-item" key={i}><p>{n}</p></article>):<p className="notification-empty">暂无教学通知</p>):
      (announcements.length?announcements.map(a=><article className="notification-item" key={a.id}>
       <h4>{a.title}</h4>{a.publishedAt&&<time dateTime={a.publishedAt}>{new Date(a.publishedAt).toLocaleString()}</time>}
       <p>{a.content}</p>{a.media?.map(m=><AnnouncementMediaView key={m.id} item={m}/>)}
      </article>):<p className="notification-empty">暂无平台公告</p>)}
    </section>
   </div>
  </div>
 </div>;
}
