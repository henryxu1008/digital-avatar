import {AttachmentView} from './chat-attachments';
import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {roomsFor} from './discussion-rooms';
import {MarketConversation} from './market-workspace';
import {marketSessions,startMarketConversation} from './market-conversations';
import {serviceCategorySettings} from './service-policy';
import {translate} from './i18n';
import {RoomComposer,RoomServiceReply} from './room-composer';
import {conversationTargets,favoriteConversationKeys,toggleFavoriteConversation,threadKey} from './conversation-favorites';
import type {ConversationTarget} from './conversation-favorites';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './conversation-home.css';

type Shared={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[]};
export type ConversationRequest={key:string};
type Filter=string;

function TargetIcon({kind}:{kind:Filter}){
 const paths:Record<Filter,React.ReactNode>={
  '课程教学':<><path d="M4 5h7c2 0 2 2 2 3v12c0-2-1-3-3-3H4zM20 5h-5c-1 0-2 1-2 3v12c0-2 1-3 3-3h4z"/></>,
  '编程开发':<><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16"/></>,
  '学术科研':<><path d="M9 3h6m-5 0v7l-6 9c0 1 1 2 2 2h12c1 0 2-1 2-2l-6-9V3M7 15h10"/></>,
  '学习辅导':<><path d="M3 8l9-4 9 4-9 4-9-4z"/><path d="M7 10v5c3 3 7 3 10 0v-5M21 8v7"/></>,
  '实验实训':<><rect x="4" y="5" width="16" height="14" rx="3"/><path d="m8 12 3 3 5-6"/></>,
  '行业应用':<><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M8 7V4h8v3M3 12h18"/></>,
  '未分类':<><path d="m12 3 9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8"/></>,
  '群聊':<><circle cx="9" cy="8" r="3"/><path d="M3 19c0-4 2-6 6-6s6 2 6 6M16 5c4 0 5 5 2 7M17 14c3 0 4 2 4 5"/></>,
  '全部':null
 };
 return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]||paths['未分类']}</svg>;
}

function TargetPicker({targets,categories,mode,onClose,onConfirm}:{targets:ConversationTarget[];categories:string[];mode:'new'|'choose';onClose:()=>void;onConfirm:(keys:string[])=>void}){
 const [keys,setKeys]=useState<string[]>([]),[query,setQuery]=useState(''),[filter,setFilter]=useState<Filter>('全部');
 const dialog=useDialogKeyboard(true,onClose);
 const options=targets.filter(t=>t.available&&(t.kind==='资源商品'||t.kind==='课程商品'||mode==='choose'&&t.kind==='群聊'));
 const category=(t:ConversationTarget):Filter=>t.kind==='群聊'?'群聊':t.category&&categories.includes(t.category)?t.category:'未分类';
 const visible=options.filter(t=>(filter==='全部'||category(t)===filter)&&(t.name+' '+(t.detail||'')+' '+(t.description||'')+' '+category(t)).toLowerCase().includes(query.trim().toLowerCase()));
 const filters:Filter[]=['全部',...categories,'未分类',...(mode==='choose'?['群聊']:[])];
 function toggle(key:string,checked:boolean){setKeys(old=>mode==='new'?[key]:checked?[...new Set([...old,key])]:old.filter(k=>k!==key))}
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}>
 <div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="conversation-picker-title" ref={dialog}>
 <div className="conversation-dialog-head"><div><h2 id="conversation-picker-title">{mode==='new'?'创建新会话':'选择聊天对象'}</h2><p>{mode==='new'?'选择一个已发布商品，开始独立的新会话。':'从资源广场选择商品，也可选择授权群聊。可一次选择多个。'}</p></div><button type="button" onClick={onClose} aria-label="关闭选择">×</button></div>
 <input aria-label="搜索聊天对象" placeholder="搜索商品名称、能力或分类" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="conversation-filter" aria-label="聊天对象分类">{filters.map(f=><button type="button" key={f} className={filter===f?'selected':''} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{translate(f)}</button>)}</div>
 <div className="conversation-picker-list" aria-label="可选聊天对象">{visible.map(t=><label className={'conversation-option '+(keys.includes(t.key)?'selected':'')} key={t.key}>
 <span className="conversation-option-icon"><TargetIcon kind={category(t)}/></span>
 <span className="conversation-option-copy"><b>{t.name}</b><small>{translate(category(t))}{t.kind==='课程商品'?' · 课程专属':''}</small>{t.description&&<span className="conversation-option-description">{t.description}</span>}</span>
 <input type={mode==='new'?'radio':'checkbox'} name="conversation-target" value={t.key} checked={keys.includes(t.key)} onChange={e=>toggle(t.key,e.target.checked)}/>
 </label>)}{!visible.length&&<p>{query?'没有匹配的结果，请调整搜索词或分类。':'此分类暂无可用对象。'}</p>}</div>
 <div className="conversation-dialog-actions"><span>共 {visible.length} 项 · 已选 {keys.length} 项</span><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={!keys.length} onClick={()=>onConfirm(keys)}>{mode==='new'?'创建会话':'确认选择'}</button></div>
 </div></div>;
}

export function ConversationFavorites({store,user,setStore,platform,onOpen}:Shared&{onOpen:(key:string)=>void}){
 const keys=favoriteConversationKeys(store,user),targets=conversationTargets(store,user,platform);
 const [expanded,setExpanded]=useState(false);
 return <section className="home-panel conversation-favorites"><div className="home-panel-head"><h2><span aria-hidden="true">☆ </span>收藏会话 <span>{keys.length}</span></h2></div>
 {keys.length? <>{(expanded?keys:keys.slice(0,3)).map(key=>{const target=targets.find(t=>t.key===key);return <div className="home-task-row" key={key}><div><b>{target?.name||'会话已不可用'}</b><small>{target?.kind==='历史会话'?'商品会话':target?.kind||'权限或资源状态已变更'}</small></div>
 {target&&<button type="button" onClick={()=>onOpen(key)}>打开</button>}<button type="button" className="favorite-remove" onClick={()=>setStore(s=>toggleFavoriteConversation(s,user,platform,key))} aria-label={'取消收藏 '+(target?.name||'不可用会话')}>取消收藏</button></div>})}
 {keys.length>3&&<button type="button" className="text-link" onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'查看全部'} ↓</button>}</>:<p className="home-empty">在会话工作区收藏后，可从这里快速打开。</p>}
 </section>;
}

export function ConversationHome({store,user,setStore,platform,initialRoomId,requestedTarget}:Shared&{initialRoomId?:string;requestedTarget?:ConversationRequest}){
 const targets=conversationTargets(store,user,platform),rooms=roomsFor(store,user,platform).filter(r=>r.valid);
 const favorites=favoriteConversationKeys(store,user),sessions=marketSessions(store,{userId:user.id});
 const drafts=useRef(new Map<string,{text:string;product:string}>()),roomDrafts=useRef(new Map<string,{text:string;key:string}>());
 const [selection,setSelection]=useState(()=>initialRoomId&&rooms.some(r=>r.id===initialRoomId)?'room:'+initialRoomId:'');
 const [selected,setSelected]=useState<string[]>(()=>selection?[selection]:[]);
 const [picker,setPicker]=useState<'new'|'choose'|null>(null),[expanded,setExpanded]=useState(false),[notice,setNotice]=useState(''),[showHelp,setShowHelp]=useState(false);
 const section=useRef<HTMLElement>(null),log=useRef<HTMLDivElement>(null);
 const session=selection.startsWith('thread:')?sessions.find(c=>threadKey(c.id)===selection):undefined;
 const entryKey=session?.agentKey||selection;
 const room=rooms.find(r=>'room:'+r.id===selection),target=targets.find(t=>t.key===selection);
 function activate(key:string){setSelection(key);if(key)setSelected(old=>[key,...old.filter(k=>k!==key)]);setNotice('');setShowHelp(false)}
 useEffect(()=>{
  if(requestedTarget&&targets.some(t=>t.key===requestedTarget.key)){
   setSelection(requestedTarget.key);setSelected(old=>[requestedTarget.key,...old.filter(k=>k!==requestedTarget.key)]);
   section.current?.scrollIntoView({block:'nearest',behavior:'smooth'});
  }
 },[requestedTarget]);
 useEffect(()=>{
  const valid=new Set(targets.map(t=>t.key));
  setSelected(old=>old.every(k=>valid.has(k))?old:old.filter(k=>valid.has(k)));
  if(selection&&!valid.has(selection))setSelection('');
 },[targets.map(t=>t.key).join('|'),selection]);
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[selection,room?.messages.length]);
 function confirm(keys:string[]){
  let next=store;const opened:string[]=[];
  for(const key of keys){
   if(key.startsWith('room:')){opened.push(key);continue}
   const existing=picker==='choose'?marketSessions(next,{userId:user.id}).find(c=>c.agentKey===key):undefined;
   if(existing){opened.push(threadKey(existing.id));continue}
   const result=startMarketConversation(next,{userId:user.id},platform,key);
   if(result.id){next=result.store;opened.push(threadKey(result.id))}
  }
  if(next!==store)setStore(next);
  if(opened.length){setSelection(opened[0]);setSelected(old=>[...new Set([...opened,...old])]);setNotice('');setShowHelp(false)}
  else setNotice('所选对象已不可用，请重新选择。');
  setPicker(null);
 }

 const recent=[...new Set([...selected,...sessions.map(c=>threadKey(c.id))])].filter(k=>targets.some(t=>t.key===k));
 const favoriteKey=session?threadKey(session.id):selection;
 return <section ref={section} className={'home-ai-entry conversation-home '+(!target?'is-welcome':'')}><div className="home-ai-heading"><div className="conversation-title"><span className="conversation-title-icon" aria-hidden="true">▤</span><h2>会话工作区</h2></div><button type="button" className="text-link" aria-expanded={showHelp} aria-controls="conversation-help" onClick={()=>setShowHelp(!showHelp)}>{showHelp?'收起说明':'使用说明'}</button></div>
 {showHelp&&<p id="conversation-help" className="conversation-help">选择商品可继续已有会话，或创建独立的新会话。群聊消息对群成员可见，商品调用按规则扣除积分。语音转写后可编辑，确认后再发送。</p>}
 {target&&<div className="conversation-home-controls">
 <button type="button" onClick={()=>activate('')}>返回会话首页</button>
 <button type="button" className="primary" onClick={()=>setPicker('new')}>创建新会话</button>
 {target&&<button type="button" aria-pressed={!!favoriteKey&&favorites.includes(favoriteKey)} onClick={()=>setStore(s=>toggleFavoriteConversation(s,user,platform,favoriteKey))}>{favorites.includes(favoriteKey)?'取消收藏':'收藏会话'}</button>}
 {selection&&<button type="button" onClick={()=>setPicker('choose')}>选择聊天对象</button>}
 </div>}
 {target&&recent.length>0&&<div className="conversation-recent"><div className="conversation-recent-head"><span>最近会话</span>{recent.length>6&&<button type="button" onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'查看全部'}</button>}</div>
 <div className="conversation-selected" aria-label="最近会话">{(expanded?recent:recent.slice(0,6)).map(key=><div key={key} className={selection===key?'active':''}><button type="button" aria-pressed={selection===key} onClick={()=>activate(key)}>{targets.find(t=>t.key===key)?.name||'会话'}{key.startsWith('thread:')&&<small> · {new Date(sessions.find(c=>threadKey(c.id)===key)?.updatedAt||0).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}</small>}</button></div>)}</div></div>}
 {notice&&<p role="alert">{notice}</p>}
 {room?<><div ref={log} className="home-chat-history" role="log" aria-label="群聊记录">{room.messages.length?room.messages.map(m=><div key={m.id} className={m.senderId===user.id?'home-chat-user':'home-room-other'}><small>{room.people.find(p=>p.id===m.senderId)?.name||'成员'}</small><div>{m.q}{m.attachment&&<AttachmentView attachment={m.attachment}/>}</div><RoomServiceReply message={m}/></div>):<p className="home-chat-empty">群聊暂无消息，发送第一条消息开始交流。</p>}</div>
 <RoomComposer key={room.id} store={store} user={user} platform={platform} setStore={setStore} roomId={room.id} drafts={roomDrafts.current}/></>:
 target?<div className="conversation-home-market"><MarketConversation key={selection} drafts={drafts.current} store={store} setStore={setStore} platform={platform} principal={{userId:user.id}} entryKey={entryKey} sessionId={session?.id}/></div>:
 <><div className="home-chat-history conversation-welcome"><div className="home-chat-empty"><span className="welcome-chat-art" aria-hidden="true"><svg viewBox="0 0 100 72" fill="none"><rect x="8" y="27" width="49" height="31" rx="12" fill="#e3d8ff"/><path d="m18 55 0 10 13-10" fill="#e3d8ff"/><rect x="35" y="8" width="57" height="38" rx="15" fill="#a57af4"/><path d="m73 43 12 10-2-13" fill="#a57af4"/><g fill="white"><circle cx="51" cy="27" r="3"/><circle cx="64" cy="27" r="3"/><circle cx="77" cy="27" r="3"/></g></svg></span><h3>开始一次新对话</h3><p>{user.role==='教师端'?'选择商品或群聊，开展教学交流。':'选择商品或群聊，开展学习交流。'}</p><button type="button" className="primary" onClick={()=>setPicker('choose')}>选择聊天对象</button></div></div>
 <div className="welcome-secondary"><button type="button" className="text-link" onClick={()=>setPicker('new')}>创建新会话</button></div>
 {recent.length>0&&<div className="welcome-recent"><div className="conversation-recent-head"><strong>最近会话</strong>{recent.length>3&&<button type="button" onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'查看全部'}</button>}</div>
 {(expanded?recent:recent.slice(0,3)).map(key=><button className="welcome-recent-row" key={key} onClick={()=>activate(key)}><span className="conversation-option-icon"><TargetIcon kind={targets.find(t=>t.key===key)?.category||'群聊'}/></span><span>{targets.find(t=>t.key===key)?.name||'会话'}<small>{targets.find(t=>t.key===key)?.detail||'会话记录'}</small></span><span aria-hidden="true">›</span></button>)}</div>}</>}
 {picker&&<TargetPicker targets={targets} categories={serviceCategorySettings(store).map(c=>c.name)} mode={picker} onClose={()=>setPicker(null)} onConfirm={confirm}/>}
 </section>;
}
