import {useState} from 'react';
import type {Store,User} from './identity';
import {ProfilePhoto} from './profile-photo-field';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onOpenDiscussion?:(id:string)=>void};

export function ClassGroupPanel({store,user,onOpenDiscussion}:Props){
 const [query,setQuery]=useState('');
 const discussions=(store.discussionRooms||[])
  .filter(room=>room.ownerId===user.id&&room.origin==='personal'&&!room.closedAt)
  .map(room=>{
   const members=room.studentIds.filter(id=>id!==user.id).map(id=>store.users.find(person=>person.id===id)).filter((person):person is User=>!!person);
   const meta=store.schoolRooms?.find(r=>r.conversationId===room.id);
   const preview=meta?.groupPreview;
   const lastMessage=preview?preview.last?{q:preview.last,attachment:undefined}:undefined:room.messages.at(-1);
   return {room,members,lastMessage,count:preview?.count??room.messages.length,
    updateOnly:!!preview&&!preview.createdAt,updated:meta?.updatedAt||room.messages.at(-1)?.time||room.createdAt};
  })
  .filter(({room,members})=>[room.name,...members.flatMap(person=>[person.name,person.id])].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  .sort((a,b)=>b.updated.localeCompare(a.updated));

 return <section className="session-link-page" aria-labelledby="session-link-title">
  <header className="session-link-header">
   <div className="session-link-heading-block"><span className="session-link-eyebrow">协作空间 · 会话工作区</span><div className="session-link-heading-line"><h2 id="session-link-title">讨论分组</h2><span className="session-link-total">{discussions.length} 个</span></div><p>每个分组对应一个讨论会话，成员和消息在会话工作区管理。</p></div>
   <label className="session-link-search"><span aria-hidden="true">⌕</span><input aria-label="搜索讨论会话" placeholder="搜索会话或成员" value={query} onChange={event=>setQuery(event.target.value)}/></label>
  </header>
  <div className="session-link-list" aria-live="polite" tabIndex={0} aria-label="讨论分组列表">
   {discussions.length?discussions.map(({room,members,lastMessage,count,updateOnly})=><article className="session-link-card" key={room.id}>
    <div className="session-link-card-head"><div className="session-link-mark" aria-hidden="true">组</div><div className="session-link-heading"><div className="session-link-title-row"><h3>{room.name||'未命名讨论'}</h3><span className="session-link-state"><i/>会话已关联</span></div><div className="session-link-meta"><span>{members.length} 位成员</span><span>{count} 条消息</span><time dateTime={room.createdAt}>{updateOnly?'更新于':'创建于'} {new Date(room.createdAt).toLocaleString(document.documentElement.lang,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})}</time></div></div></div>
    <section className="session-link-members"><h4>参与成员 <span>{members.length}</span></h4>{members.length?<div className="session-link-member-list">{members.map(person=><span className="session-link-member" key={person.id}><ProfilePhoto className="session-link-member-avatar" photo={person.profilePhoto} name={person.name}/><span>{person.name}</span></span>)}</div>:<p>暂无其他成员</p>}</section>
    {lastMessage&&<section className="session-link-last-message"><h4>最近消息</h4><p>{lastMessage.q||'发送了附件'}{lastMessage.attachment&&<small> · 含附件</small>}</p></section>}
    <footer className="session-link-card-foot"><span>分组成员与会话内容保持关联</span><button className="session-link-open" type="button" onClick={()=>onOpenDiscussion?.(room.id)} disabled={!onOpenDiscussion}>进入会话 <span aria-hidden="true">↗</span></button></footer>
   </article>):<div className="session-link-empty"><span className="session-link-empty-icon" aria-hidden="true">组</span><h3>{query?'没有找到匹配的分组':'还没有讨论分组'}</h3><p>{query?'试试其他分组名称或成员姓名。':'在会话工作区创建小组讨论后，会自动成为分组并显示在这里。'}</p></div>}
  </div>
 </section>;
}
