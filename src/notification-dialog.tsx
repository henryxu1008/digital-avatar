import {useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {SchoolNoticeMedia} from './school-notice-media';
import type {Me} from '../shared/teaching-api';
import {AnnouncementMediaView} from './announcement-editor';
import type {PlatformAnnouncement} from './service-linkage';
import type {Notice} from './identity';
import {platformVersion,teachingVersion,unreadNotificationCount} from './notification-read';
import type {NotificationVersion} from './notification-read';
import './notification-dialog.css';

function ReadItem({item,reads,onRead,children}:{item:NotificationVersion;reads:Record<string,string>;onRead:(item:NotificationVersion)=>void;children:ReactNode}){
 const ref=useRef<HTMLElement>(null),read=reads[item.key]===item.version;
 const readCallback=useRef(onRead);readCallback.current=onRead;
 useEffect(()=>{
  const el=ref.current;if(!el||read)return;
  if(typeof IntersectionObserver==='undefined'){readCallback.current(item);return}
  let visible=false,timer:ReturnType<typeof setTimeout>|undefined;
  const update=()=>{
   if(timer!==undefined)clearTimeout(timer);timer=undefined;
   if(visible&&document.visibilityState==='visible')timer=setTimeout(()=>{readCallback.current(item);observer.disconnect()},600);
  };
  const observer=new IntersectionObserver(entries=>{visible=entries.some(e=>e.isIntersecting);update()});
  observer.observe(el);document.addEventListener('visibilitychange',update);
  return()=>{observer.disconnect();if(timer!==undefined)clearTimeout(timer);document.removeEventListener('visibilitychange',update)};
 },[item.key,item.version,read]);
 return <article ref={ref} className="notification-item">{children}</article>;
}
export function NotificationDialog({teaching,teachingNotices,announcements,reads,onRead,onReadAll,onClose,teachingTarget,schoolBoard,schoolUnavailable}:{schoolUnavailable?:boolean;schoolBoard?:{mediaMe?:Me;page:number;total:number;unread:number;pending:boolean;ready:boolean;error?:string;refresh:()=>void;changePage:(p:number)=>void};teaching:string[];teachingNotices?:(Notice&{className:string;authorName:string})[];announcements:PlatformAnnouncement[];reads:Record<string,string>;onRead:(item:NotificationVersion)=>void;onReadAll:(items:NotificationVersion[])=>void|Promise<void>;onClose:()=>void;teachingTarget?:number}){
 const teachingItems=teachingNotices?.map(n=>teachingVersion(n.id))||[],platformItems=announcements.map(platformVersion);
 const teachingUnread=unreadNotificationCount(teachingItems,reads),pageUnread=unreadNotificationCount(platformItems,reads),platformUnread=schoolBoard?.unread??pageUnread;
 const [category,setCategory]=useState<'teaching'|'platform'>(()=>teachingTarget!==undefined?'teaching':platformUnread?'platform':teachingUnread?'teaching':announcements.length||!teaching.length?'platform':'teaching');
 const [feedback,setFeedback]=useState('');
 const select=(next:'teaching'|'platform')=>{setCategory(next);setFeedback('')};
 const markAll=async()=>{try{await onReadAll(category==='teaching'?teachingItems:platformItems);setFeedback(schoolBoard&&category==='platform'&&schoolBoard.total>100?'已将显示的通知标为已读':'已将本分类标为已读')}catch{setFeedback('已读回执未确认，请刷新后再试')}};
 const orderedAnnouncements=[...announcements].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 const dialog=useDialogKeyboard(true,onClose);
 const content=useRef<HTMLElement>(null);
 useEffect(()=>{if(teachingTarget!==undefined&&category==='teaching')content.current?.querySelector('[data-notice-id="'+teachingTarget+'"]')?.scrollIntoView({block:'nearest'})},[teachingTarget,category]);
 return <div className="overlay notification-overlay" onClick={onClose}>
  <div className="notification-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="消息通知" onClick={e=>e.stopPropagation()}>
   <div className="notification-header"><div><h2>消息通知</h2><p>查看教学通知与平台公告</p></div><button aria-label="关闭消息" onClick={onClose}>×</button></div>
   <div className="notification-layout">
    <nav className="notification-nav" aria-label="通知类别">
     <button aria-pressed={category==='teaching'} onClick={()=>select('teaching')}>教学通知 {teachingUnread>0&&<span>{teachingUnread}</span>}</button>
     <button aria-pressed={category==='platform'} onClick={()=>select('platform')}>平台公告 {schoolUnavailable||schoolBoard&&!schoolBoard.ready?<span aria-label="公告未读数尚未确认">…</span>:platformUnread>0&&<span>{platformUnread}</span>}</button>
    </nav>
    <section ref={content} key={category} className="notification-content" aria-label={category==='teaching'?'教学通知':'平台公告'}>
     <div className="notification-content-head"><h3>{category==='teaching'?'教学通知':'平台公告'}</h3>
      {(category==='teaching'?teachingUnread:pageUnread)>0&&<button onClick={markAll}>{schoolBoard&&category==='platform'&&schoolBoard.total>100?'本页全部标为已读':'全部标为已读'}</button>}</div>
     {category==='platform'&&schoolUnavailable&&<p role="status">正式公告暂不可用，不显示演示记录。</p>}
     {category==='platform'&&schoolBoard&&<div>{schoolBoard.pending&&<span role="status">正在读取本校公告… </span>}{schoolBoard.error&&<span role="alert">{schoolBoard.error} </span>}<button onClick={schoolBoard.refresh}>刷新公告</button>{schoolBoard.total>100&&<><button disabled={schoolBoard.page===1} onClick={()=>schoolBoard.changePage(schoolBoard.page-1)}>上一页</button>{schoolBoard.page}/{Math.ceil(schoolBoard.total/100)}<button disabled={schoolBoard.page*100>=schoolBoard.total} onClick={()=>schoolBoard.changePage(schoolBoard.page+1)}>下一页</button></>}</div>}
     {feedback&&<p className="notification-feedback" role="status">{feedback}</p>}
     {category==='teaching'?(teachingNotices?.length?teachingNotices.map(n=><ReadItem item={teachingVersion(n.id)} reads={reads} onRead={onRead} key={n.id}>
       <h4 data-notice-id={n.id}>{n.title||'教学通知'}</h4><small>{n.className} · 发布人 {n.authorName}</small>{n.createdAt&&<time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString()}</time>}
       <p>{n.message}</p>{n.media?.map(m=><AnnouncementMediaView key={m.id} item={m}/>)}
      </ReadItem>):teaching.length?teaching.map((n,i)=><article className="notification-item" key={i}><p>{n}</p></article>):<p className="notification-empty">暂无教学通知</p>):
      (orderedAnnouncements.length?orderedAnnouncements.map(a=><ReadItem item={platformVersion(a)} reads={reads} onRead={onRead} key={a.id}>
       <h4>{a.title}</h4>{a.publishedAt&&<time dateTime={a.publishedAt}>{new Date(a.publishedAt).toLocaleString()}</time>}
       <p>{a.content}</p>{schoolBoard?(schoolBoard.mediaMe&&a.schoolFiles?.map(f=><SchoolNoticeMedia key={a.readRevision+f.id} file={f} source={{me:schoolBoard.mediaMe!,id:a.id,version:Number(a.readRevision)}}/>)):!schoolUnavailable&&a.media?.map(m=><AnnouncementMediaView key={m.id} item={m}/>)}
      </ReadItem>):schoolUnavailable||schoolBoard&&!schoolBoard.ready?null:<p className="notification-empty">暂无平台公告</p>)}
    </section>
   </div>
  </div>
 </div>;
}
