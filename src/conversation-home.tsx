import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {roomsFor} from './discussion-rooms';
import {MarketConversation} from './market-workspace';
import {RoomComposer,RoomServiceReply} from './room-composer';
import {conversationTargets,favoriteConversationKeys,toggleFavoriteConversation} from './conversation-favorites';
import type {ConversationTarget} from './conversation-favorites';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './conversation-home.css';

type Shared={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[]};
export type ConversationRequest={key:string};

function TargetPicker({targets,selected,onClose,onConfirm}:{targets:ConversationTarget[];selected:string[];onClose:()=>void;onConfirm:(keys:string[])=>void}){
 const [keys,setKeys]=useState(selected),[query,setQuery]=useState('');
 const dialog=useDialogKeyboard(true,onClose);
 const visible=targets.filter(t=>(t.name+' '+(t.detail||'')).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}>
 <div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="conversation-picker-title" ref={dialog}>
 <div className="conversation-dialog-head"><h2 id="conversation-picker-title">选择会话对象</h2><button type="button" onClick={onClose}>关闭</button></div>
 <p>可选择多个资源商品或群聊，进入后逐个切换会话。商品按各自的会话规则计费。</p>
 <input aria-label="搜索会话对象" placeholder="搜索名称或提供者" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="conversation-picker-list">{(['资源商品','课程商品','群聊','历史会话'] as const).map(kind=>{
 const items=visible.filter(t=>t.kind===kind);return items.length>0&&<fieldset key={kind}><legend>{kind}</legend>{items.map(t=><label key={t.key}><input type="checkbox" checked={keys.includes(t.key)} onChange={e=>setKeys(old=>e.target.checked?[...old,t.key]:old.filter(k=>k!==t.key))}/><span>{t.name}{t.detail&&<small> · {t.detail}</small>}</span></label>)}</fieldset>
 })}{!visible.length&&<p>{query?'没有匹配的会话对象。':'暂无可选择的会话对象。'}</p>}</div>
 <div className="conversation-dialog-actions"><span>已选 {keys.length} 项</span><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" onClick={()=>onConfirm(keys)}>确认选择</button></div>
 </div></div>;
}

export function ConversationFavorites({store,user,setStore,platform,onOpen}:Shared&{onOpen:(key:string)=>void}){
 const keys=favoriteConversationKeys(store,user),targets=conversationTargets(store,user,platform);
 const [expanded,setExpanded]=useState(false);
 return <section className="home-panel conversation-favorites"><div className="home-panel-head"><h2><span aria-hidden="true">☆ </span>收藏会话 <span>{keys.length}</span></h2></div>
 {keys.length? <>{(expanded?keys:keys.slice(0,3)).map(key=>{const target=targets.find(t=>t.key===key);return <div className="home-task-row" key={key}><div><b>{target?.name||'会话已不可用'}</b><small>{target?.kind||'权限或资源状态已变更'}</small></div>
 {target&&<button type="button" onClick={()=>onOpen(key)}>打开</button>}<button type="button" className="favorite-remove" onClick={()=>setStore(s=>toggleFavoriteConversation(s,user,platform,key))} aria-label={'取消收藏 '+(target?.name||'不可用会话')}>取消收藏</button></div>})}
 {keys.length>3&&<button type="button" className="text-link" onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'查看全部'} ↓</button>}</>:<p className="home-empty">在会话工作区选择对象并收藏，即可从这里快速打开。</p>}
 </section>;
}

export function ConversationHome({store,user,setStore,platform,initialRoomId,requestedTarget}:Shared&{initialRoomId?:string;requestedTarget?:ConversationRequest}){
 const targets=conversationTargets(store,user,platform),rooms=roomsFor(store,user,platform).filter(r=>r.valid);
 const favorites=favoriteConversationKeys(store,user);
 const drafts=useRef(new Map<string,{text:string;product:string}>()),roomDrafts=useRef(new Map<string,{text:string;key:string}>());
 const [selection,setSelection]=useState(()=>initialRoomId&&rooms.some(r=>r.id===initialRoomId)?'room:'+initialRoomId:'');
 const [selected,setSelected]=useState<string[]>(()=>selection?[selection]:[]);
 const [picker,setPicker]=useState(false);
 const section=useRef<HTMLElement>(null),log=useRef<HTMLDivElement>(null);
 const room=rooms.find(r=>'room:'+r.id===selection),target=targets.find(t=>t.key===selection);
 function activate(key:string){setSelection(key);if(key)setSelected(old=>old.includes(key)?old:[...old,key])}
 useEffect(()=>{
  if(requestedTarget&&targets.some(t=>t.key===requestedTarget.key)){
   setSelection(requestedTarget.key);setSelected(old=>old.includes(requestedTarget.key)?old:[...old,requestedTarget.key]);
   section.current?.scrollIntoView({block:'nearest',behavior:'smooth'});
  }
 },[requestedTarget]);
 useEffect(()=>{
  const valid=new Set(targets.map(t=>t.key));
  setSelected(old=>old.every(k=>valid.has(k))?old:old.filter(k=>valid.has(k)));
  if(selection&&!valid.has(selection))setSelection('');
 },[targets.map(t=>t.key).join('|'),selection]);
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[selection,room?.messages.length]);
 function confirm(keys:string[]){setSelected(keys);if(!keys.includes(selection))setSelection(keys[0]||'');setPicker(false)}
 function remove(key:string){const next=selected.filter(k=>k!==key);setSelected(next);if(selection===key)setSelection(next[0]||'')}
 return <section ref={section} className="home-ai-entry conversation-home"><div className="home-ai-heading"><div><h2>会话工作区</h2><p>选择群聊或资源广场商品开展交流，可添加多个会话并切换。</p></div><span className="home-hero-mark" aria-hidden="true">◈</span></div>
 <div className="conversation-home-controls"><label>会话对象<select aria-label="会话对象" value={selection} onChange={e=>activate(e.target.value)}><option value="">请选择群聊或商品</option>
 {(['群聊','资源商品','课程商品','历史会话'] as const).map(kind=>{const items=targets.filter(t=>t.kind===kind);return items.length>0&&<optgroup key={kind} label={kind}>{items.map(t=><option key={t.key} value={t.key}>{t.name}{t.detail?' · '+t.detail:''}</option>)}</optgroup>})}
 </select></label><div className="conversation-home-links"><button type="button" onClick={()=>setPicker(true)}>选择多个会话</button><button type="button" disabled={!target} aria-pressed={!!selection&&favorites.includes(selection)} onClick={()=>setStore(s=>toggleFavoriteConversation(s,user,platform,selection))}>{favorites.includes(selection)?'取消收藏':'收藏会话'}</button></div></div>
 {selected.length>0&&<div className="conversation-selected" aria-label="已选会话">{selected.map(key=><div key={key} className={selection===key?'active':''}><button type="button" aria-pressed={selection===key} onClick={()=>activate(key)}>{targets.find(t=>t.key===key)?.name||'会话'}</button><button type="button" aria-label={'移出工作区 '+(targets.find(t=>t.key===key)?.name||'会话')} onClick={()=>remove(key)}>×</button></div>)}</div>}
 {room?<><div ref={log} className="home-chat-history" role="log" aria-label="群聊记录">{room.messages.length?room.messages.map(m=><div key={m.id} className={m.senderId===user.id?'home-chat-user':'home-room-other'}><small>{room.people.find(p=>p.id===m.senderId)?.name||'成员'}</small><div>{m.q}</div><RoomServiceReply message={m}/></div>):<p className="home-chat-empty">群聊暂无消息，发送第一条消息开始交流。</p>}</div>
 <RoomComposer key={room.id} store={store} user={user} platform={platform} setStore={setStore} roomId={room.id} drafts={roomDrafts.current}/></>:
 target?<div className="conversation-home-market"><MarketConversation key={selection} drafts={drafts.current} store={store} setStore={setStore} platform={platform} principal={{userId:user.id}} entryKey={selection}/></div>:
 <><div className="home-chat-history"><div className="home-chat-empty"><h3>选择会话开始交流</h3><p>群聊用于成员交流。商品会话按输入和输出 Token 扣除积分，使用本人商品也计费。</p></div></div>
 <div className="conversation-empty-compose"><textarea aria-label="会话消息" placeholder="请先选择群聊或商品" disabled/><button type="button" className="primary" disabled>发送</button></div></>}
 {picker&&<TargetPicker targets={targets} selected={selected} onClose={()=>setPicker(false)} onConfirm={confirm}/>}
 </section>;
}
