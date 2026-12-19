import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {roomsFor,sendRoomMessage} from './discussion-rooms';
import {marketEntries,marketSessions,courseServiceEntry} from './market-conversations';
import {courseIds} from './identity';
import {MarketConversation} from './market-workspace';
import {RoomComposer,RoomServiceReply} from './room-composer';
import './conversation-home.css';

export function ConversationHome({store,user,setStore,platform,initialRoomId,onGroups,onCatalog}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];initialRoomId?:string;onGroups:()=>void;onCatalog:()=>void}){
 const rooms=roomsFor(store,user,platform).filter(r=>r.valid),products=marketEntries(store,platform);
 const courseProducts=courseIds(store,user).flatMap(id=>{const entry=courseServiceEntry(store,user,id);return entry?[entry]:[]});
 const drafts=useRef(new Map<string,{text:string;product:string}>());
 const roomDrafts=useRef(new Map<string,{text:string;key:string}>());
 const [selection,setSelection]=useState(()=>initialRoomId&&rooms.some(r=>r.id===initialRoomId)?'room:'+initialRoomId:'');

 const log=useRef<HTMLDivElement>(null),room=rooms.find(r=>'room:'+r.id===selection),product=[...products,...courseProducts].find(p=>p.key===selection);
 const history=marketSessions(store,{userId:user.id}).filter(c=>![...products,...courseProducts].some(p=>p.key===c.agentKey));
 const historical=history.find(c=>c.agentKey===selection);
 useEffect(()=>{if(selection&&!room&&!product&&!historical){setSelection('')}},[selection,!!room,!!product,!!historical]);
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[selection,room?.messages.length]);
 return <section className="home-ai-entry conversation-home"><div className="home-ai-heading"><div><h2>会话工作区</h2><p>选择已有群聊或已发布的商品开展交流。</p></div><span className="home-hero-mark" aria-hidden="true">◈</span></div>
 <div className="conversation-home-controls"><label>会话对象<select value={selection} onChange={e=>{setSelection(e.target.value)}}><option value="">请选择群聊或商品</option>
 {rooms.length>0&&<optgroup label="已有群聊">{rooms.map(r=><option key={r.id} value={'room:'+r.id}>{r.name}</option>)}</optgroup>}
 {products.length>0&&<optgroup label="已发布商品">{products.map(p=><option key={p.key} value={p.key}>{p.name} · {p.providerName||p.kind}{p.ownerId===user.id?'（本人）':''}</option>)}</optgroup>}
 {courseProducts.length>0&&<optgroup label="课程专属商品">{courseProducts.map(p=><option key={p.key} value={p.key}>{p.name} · {p.providerName||p.kind}{p.ownerId===user.id?'（本人）':''}</option>)}</optgroup>}
 {history.length>0&&<optgroup label="历史会话">{history.map(c=><option key={c.id} value={c.agentKey}>{store.serviceUsage?.find(x=>x.sessionId===c.id)?.productName||'历史会话'}</option>)}</optgroup>}
 </select></label><div className="conversation-home-links"><button type="button" onClick={onGroups}>管理群聊</button><button type="button" onClick={onCatalog}>管理我的商品</button></div></div>
 {room?<><div ref={log} className="home-chat-history" role="log" aria-label="群聊记录">{room.messages.length?room.messages.map(m=><div key={m.id} className={m.senderId===user.id?'home-chat-user':'home-room-other'}><small>{room.people.find(p=>p.id===m.senderId)?.name||'成员'}</small><div>{m.q}</div><RoomServiceReply message={m}/></div>):<p className="home-chat-empty">群聊暂无消息，发送第一条消息开始交流。</p>}</div>
 <RoomComposer key={room.id} store={store} user={user} platform={platform} setStore={setStore} roomId={room.id} drafts={roomDrafts.current}/></>:
 product||historical?<div className="conversation-home-market"><MarketConversation key={selection} drafts={drafts.current} store={store} setStore={setStore} platform={platform} principal={{userId:user.id}} entryKey={selection}/></div>:
 <div className="home-chat-history"><div className="home-chat-empty"><h3>选择会话开始交流</h3><p>群聊用于成员交流。商品会话按输入和输出 Token 扣除积分，使用本人商品也计费。</p></div></div>}
 </section>
}
