import {AttachmentView} from './chat-attachments';
import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {roomsFor,setRoomRole} from './discussion-rooms';
import type {RoomView} from './discussion-rooms';
import {MarketConversation} from './market-workspace';
import {marketSessions,startMarketConversation} from './market-conversations';
import {enabledServiceCategories} from './service-policy';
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

function TargetPicker({targets,categories,mode,onClose,onConfirm,onBrowse}:{targets:ConversationTarget[];categories:string[];mode:'new'|'choose';onClose:()=>void;onConfirm:(keys:string[])=>void;onBrowse?:()=>void}){
 const [keys,setKeys]=useState<string[]>([]),[query,setQuery]=useState(''),[filter,setFilter]=useState<Filter>('全部');
 const dialog=useDialogKeyboard(true,onClose);
 const options=targets.filter(t=>t.available&&(t.kind==='资源商品'||t.kind==='课程商品'));
 const category=(t:ConversationTarget):Filter=>t.category&&categories.includes(t.category)?t.category:'未分类';
 const visible=options.filter(t=>(filter==='全部'||category(t)===filter)&&(t.name+' '+(t.detail||'')+' '+(t.description||'')+' '+category(t)).toLowerCase().includes(query.trim().toLowerCase()));
 const usedCategories=new Set(options.map(category));
 const filters:Filter[]=[...new Set(['全部',...categories,...(usedCategories.has('未分类')?['未分类']:[])])];
 function toggle(key:string,checked:boolean){setKeys(old=>mode==='new'?[key]:checked?[...new Set([...old,key])]:old.filter(k=>k!==key))}
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}>
 <div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="conversation-picker-title" ref={dialog}>
 <div className="conversation-dialog-head"><div><h2 id="conversation-picker-title">{mode==='new'?'创建新会话':'选择聊天对象'}</h2><p>{mode==='new'?'选择一个已发布商品，开始独立的新会话。':'从资源广场选择聊天对象，可一次选择多个。'}</p></div><button type="button" onClick={onClose} aria-label="关闭选择">×</button></div>
 <input aria-label="搜索聊天对象" placeholder="搜索商品名称、能力或分类" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="conversation-filter" aria-label="聊天对象分类">{filters.map(f=><button type="button" key={f} className={filter===f?'selected':''} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{translate(f)}</button>)}</div>
 <div className="conversation-picker-list" aria-label="可选聊天对象">{visible.map(t=><label className={'conversation-option '+(keys.includes(t.key)?'selected':'')} key={t.key}>
 <span className="conversation-option-icon"><TargetIcon kind={category(t)}/></span>
 <span className="conversation-option-copy"><b>{t.name}</b><small>{translate(category(t))}{t.kind==='课程商品'?' · 课程专属':''}</small>{t.description&&<span className="conversation-option-description">{t.description}</span>}</span>
 <input type={mode==='new'?'radio':'checkbox'} name="conversation-target" value={t.key} checked={keys.includes(t.key)} onChange={e=>toggle(t.key,e.target.checked)}/>
 </label>)}{!visible.length&&<div className="conversation-picker-empty" role="status">
 <b>{translate(query||filter!=='全部'?'暂无匹配的聊天对象':'暂无可用的已发布商品')}</b>
 <p>{translate(query||filter!=='全部'?'试试其他关键词或分类。':'资源商品发布后会显示在这里。课程商品需要课程授权及教师发布。')}</p>
 {(query||filter!=='全部')&&<button type="button" onClick={()=>{setQuery('');setFilter('全部')}}>{translate('清除筛选')}</button>}
 {!options.length&&onBrowse&&<button type="button" onClick={onBrowse}>{translate('查看资源广场')}</button>}
 </div>}</div>
 <div className="conversation-dialog-actions"><span>共 {visible.length} 项 · 已选 {keys.length} 项</span><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={!keys.length} onClick={()=>onConfirm(keys)}>{mode==='new'?'创建会话':'确认选择'}</button></div>
 </div></div>;
}

function TeachingGroupPicker({store,rooms,onClose,onOpen,onManage}:{store:Store;rooms:ReturnType<typeof roomsFor>;onClose:()=>void;onOpen:(id:string)=>void;onManage?:()=>void}){
 const [query,setQuery]=useState('');
 const dialog=useDialogKeyboard(true,onClose);
 const groups=rooms.filter(r=>r.valid&&r.origin==='class').map(r=>{
  const group=store.studentGroups?.find(g=>g.id===r.classGroupId),cls=store.classes.find(c=>c.id===group?.classId);
  const courses=store.courses.filter(c=>c.classId===cls?.id).map(c=>c.name).join('、');
  return {...r,className:cls?.name||'授权班级',courses};
 });
 const visible=groups.filter(g=>(g.name+' '+g.className+' '+g.courses).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="teaching-group-title" ref={dialog}>
  <div className="conversation-dialog-head"><div><h2 id="teaching-group-title">小组讨论</h2><p>选择已授权的教学分组，进入对应讨论。</p></div><button type="button" onClick={onClose} aria-label="关闭小组讨论">×</button></div>
  <input aria-label="搜索教学分组" placeholder="搜索分组、班级或课程" value={query} onChange={e=>setQuery(e.target.value)}/>
  <div className="conversation-picker-list teaching-group-list">{visible.map(g=><button type="button" className="teaching-group-option" key={g.id} onClick={()=>onOpen(g.id)}>
   <span className="conversation-option-icon"><TargetIcon kind="群聊"/></span><span className="conversation-option-copy"><b>{g.name}</b><small>{g.className} · {g.people.length} 位成员{g.courses?' · '+g.courses:''}</small></span><span aria-hidden="true">→</span>
  </button>)}{!visible.length&&<div className="conversation-picker-empty" role="status"><b>{query?'没有匹配的分组':'暂无授权教学分组'}</b><p>{query?'请尝试其他关键词。':'教师可在班级管理中配置教学分组。'}</p>{query&&<button type="button" onClick={()=>setQuery('')}>清除搜索</button>}</div>}</div>
  <div className="conversation-dialog-actions"><span>共 {visible.length} 个分组</span>{onManage&&<button type="button" onClick={onManage}>管理教学分组</button>}<button type="button" onClick={onClose}>关闭</button></div>
 </div></div>;
}

function GroupMembersDialog({room,store,user,platform,setStore,onClose}:{room:RoomView;onClose:()=>void}&Shared){
 const dialog=useDialogKeyboard(true,onClose);
 const [editing,setEditing]=useState<string|null>(null),[value,setValue]=useState(''),[feedback,setFeedback]=useState('');
 function save(){
  if(!editing||!value.trim())return;
  const key='user:'+editing,next=setRoomRole(store,user,platform,room.id,key,value);
  if(next===store){setFeedback('角色未保存，请检查当前授权。');return}
  setStore(s=>setRoomRole(s,user,platform,room.id,key,value));setEditing(null);setFeedback('角色分工已保存。');
 }
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="group-members-title" ref={dialog}>
  <div className="conversation-dialog-head"><div><h2 id="group-members-title">小组成员</h2><p>{room.name} · {room.people.length} 位成员</p></div><button type="button" aria-label="关闭小组成员" onClick={onClose}>×</button></div>
  <div className="conversation-picker-list teaching-member-list">{room.people.map(p=><div className="teaching-member" key={p.id}>
   <div><b>{p.name}</b><small>{p.role}{p.id===user.id?' · 本人':''}</small></div>
   {room.canAssignRoles&&editing!==p.id&&<button type="button" onClick={()=>{setEditing(p.id);setValue(p.role);setFeedback('')}}>设置分工</button>}
   {editing===p.id&&room.canAssignRoles&&<form onSubmit={e=>{e.preventDefault();save()}}><label>角色分工<input aria-label="角色分工" maxLength={60} value={value} onChange={e=>setValue(e.target.value)}/></label><button type="button" onClick={()=>setEditing(null)}>取消</button><button type="submit" className="primary" disabled={!value.trim()||value.trim()===p.role}>保存</button></form>}
  </div>)}</div>
  {room.canAssignRoles&&<p className="muted">分工用于展示讨论职责，成员权限由班级分组决定。</p>}
  {feedback&&<p role="status">{feedback}</p>}
  <div className="conversation-dialog-actions"><button type="button" onClick={onClose}>关闭</button></div>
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

export function ConversationHome({store,user,setStore,platform,initialRoomId,requestedTarget,onBrowse,onManageGroups}:Shared&{initialRoomId?:string;requestedTarget?:ConversationRequest;onBrowse?:()=>void;onManageGroups?:()=>void}){
 const targets=conversationTargets(store,user,platform),rooms=roomsFor(store,user,platform).filter(r=>r.valid);
 const favorites=favoriteConversationKeys(store,user),sessions=marketSessions(store,{userId:user.id});
 const drafts=useRef(new Map<string,{text:string;product:string}>()),roomDrafts=useRef(new Map<string,{text:string;key:string}>());
 const [selection,setSelection]=useState(()=>initialRoomId&&rooms.some(r=>r.id===initialRoomId)?'room:'+initialRoomId:sessions[0]?threadKey(sessions[0].id):'');
 const [selected,setSelected]=useState<string[]>(()=>selection?[selection]:[]);
 const [picker,setPicker]=useState<'new'|'choose'|'groups'|null>(null),[notice,setNotice]=useState(''),[showHelp,setShowHelp]=useState(false),[showMembers,setShowMembers]=useState(false);
 const section=useRef<HTMLElement>(null),log=useRef<HTMLDivElement>(null);
 const session=selection.startsWith('thread:')?sessions.find(c=>threadKey(c.id)===selection):undefined;
 const entryKey=session?.agentKey||selection;
 const room=rooms.find(r=>'room:'+r.id===selection),target=targets.find(t=>t.key===selection);
 function activate(key:string){setSelection(key);if(key)setSelected(old=>[key,...old.filter(k=>k!==key)]);setNotice('');setShowHelp(false);setShowMembers(false)}
 useEffect(()=>{
  if(requestedTarget&&targets.some(t=>t.key===requestedTarget.key)){
   setSelection(requestedTarget.key);setSelected(old=>[requestedTarget.key,...old.filter(k=>k!==requestedTarget.key)]);
   section.current?.scrollIntoView({block:'nearest',behavior:'smooth'});
  }
 },[requestedTarget]);
 useEffect(()=>{
  const valid=new Set(targets.map(t=>t.key));
  setSelected(old=>old.every(k=>valid.has(k))?old:old.filter(k=>valid.has(k)));
  if(selection&&!valid.has(selection)){
   if(selection.startsWith('room:'))roomDrafts.current.delete(selection.slice(5));
   setSelection('');setShowMembers(false);setNotice('当前会话授权已变更，请重新选择。');
  }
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

 const recent=[...new Set([...selected,...sessions.map(c=>threadKey(c.id)),...rooms.filter(r=>r.messages.length).map(r=>'room:'+r.id)])].filter(k=>targets.some(t=>t.key===k));
 const [query,setQuery]=useState('');
 const rows=recent.map(key=>{
  const t=targets.find(t=>t.key===key)!;
  const c=sessions.find(c=>threadKey(c.id)===key),r=rooms.find(r=>'room:'+r.id===key);
  const time=c?.updatedAt||r?.messages.at(-1)?.time||r?.createdAt||'';
  const preview=r?.messages.at(-1)?.q||c?.messages.at(-1)?.text||t.detail||translate(t.kind);
  return {key,t,time,preview};
 }).filter(r=>(r.t.name+' '+r.preview+' '+r.t.kind).toLowerCase().includes(query.trim().toLowerCase()))
 .sort((a,b)=>b.time.localeCompare(a.time));
 const day=(time:string)=>{const d=new Date(time);if(!Number.isFinite(d.getTime()))return '历史会话';const now=new Date(),y=new Date();y.setDate(now.getDate()-1);return d.toDateString()===now.toDateString()?'今天':d.toDateString()===y.toDateString()?'昨天':d.toLocaleDateString('zh-CN',{year:'numeric',month:'numeric',day:'numeric'})};
 const groups=[...new Set(rows.map(r=>day(r.time)))];
 return <section ref={section} className="home-ai-entry conversation-home chat-workspace">
 <div className="home-ai-heading"><div className="conversation-title"><h2>会话工作区</h2></div><button type="button" className="text-link" aria-expanded={showHelp} onClick={()=>setShowHelp(!showHelp)}>{showHelp?'收起说明':'使用说明'}</button></div>
 {showHelp&&<p className="conversation-help">新建会话会创建独立记录。选择聊天对象可继续已有会话。小组讨论进入已授权的教学分组。点击列表旁的星标可收藏会话，商品调用按规则扣除积分。</p>}
 <div className="chat-workspace-layout">
 <div className="chat-session-list" role="region" aria-label="会话列表">
 <h3>会话</h3>
 <button type="button" className="primary chat-new" onClick={()=>setPicker('new')}><span aria-hidden="true">＋ </span>新建会话</button>
 <button type="button" className="chat-groups" onClick={()=>setPicker('groups')}><TargetIcon kind="群聊"/>小组讨论</button>
 <button type="button" className="chat-choose" onClick={()=>setPicker('choose')}>选择聊天对象</button>
 <input type="search" aria-label="搜索会话" placeholder="搜索会话" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="chat-session-scroll">
 {groups.map(group=><div className="chat-session-group" key={group}><h4>{translate(group)}</h4>
 {rows.filter(r=>day(r.time)===group).map(r=><div className={'chat-session-row '+(selection===r.key?'active':'')} role="group" aria-label={r.t.name} key={r.key}><button type="button" className="chat-session-open" aria-pressed={selection===r.key} onClick={()=>activate(r.key)}>
 <span className="conversation-option-icon"><TargetIcon kind={r.t.kind==='群聊'?'群聊':r.t.category||'学习辅导'}/></span>
 <span className="chat-session-copy"><b>{r.t.name}</b>{r.t.kind==='群聊'&&<span className="chat-group-label">{rooms.find(g=>'room:'+g.id===r.key)?.origin==='class'?'小组讨论':'群聊'}</span>}<small>{r.preview}</small></span>
 {r.time&&Number.isFinite(new Date(r.time).getTime())&&<time className="chat-session-time" dateTime={r.time}>{day(r.time)==='今天'?new Date(r.time).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit',hour12:false}):new Date(r.time).toLocaleDateString(document.documentElement.lang,{month:'2-digit',day:'2-digit'})}</time>}
 </button><button type="button" className="chat-row-favorite" aria-label={favorites.includes(r.key)?'取消收藏':'收藏会话'} aria-pressed={favorites.includes(r.key)} onClick={()=>setStore(s=>toggleFavoriteConversation(s,user,platform,r.key))}>{favorites.includes(r.key)?'★':'☆'}</button></div>)}</div>)}
 {!rows.length&&<p className="chat-list-empty">{query?'没有匹配的会话。':'暂无会话，选择聊天对象开始交流。'}</p>}
 </div></div>
 <div className="chat-workspace-pane">
 <div className="chat-pane-head"><span className="conversation-option-icon"><TargetIcon kind={room?'群聊':target?.category||'学习辅导'}/></span>
 <div><h3>{target?.name||'聊天窗口'}</h3><p>{target?(room?'授权群聊':target.available?(target.detail||target.kind):'历史记录 · 仅供查看'):'请选择聊天对象或新建会话'}</p></div>
 {room?.origin==='class'&&<button type="button" className="chat-members-button" onClick={()=>setShowMembers(true)}>查看成员</button>}
 </div>
 {notice&&<p role="alert">{notice}</p>}
 {room?<><div ref={log} className="home-chat-history" role="log" aria-label="群聊记录">{room.messages.length?room.messages.map(m=><div key={m.id} className={m.senderId===user.id?'home-chat-user':'home-room-other'}><small>{room.people.find(p=>p.id===m.senderId)?.name||'成员'}</small><div>{m.q}{m.attachment&&<AttachmentView attachment={m.attachment}/>}</div><RoomServiceReply message={m}/></div>):<p className="home-chat-empty">群聊暂无消息，发送第一条消息开始交流。</p>}</div>
 <RoomComposer key={room.id} store={store} user={user} platform={platform} setStore={setStore} roomId={room.id} drafts={roomDrafts.current}/></>:
 target?<div className="conversation-home-market"><MarketConversation key={selection} drafts={drafts.current} store={store} setStore={setStore} platform={platform} principal={{userId:user.id}} entryKey={entryKey} sessionId={session?.id}/></div>:
 <div className="chat-pane-empty"><h3>开始一次对话</h3><p>从左侧选择聊天对象或授权小组。</p></div>}
 </div></div>
 {picker==='groups'?<TeachingGroupPicker store={store} rooms={rooms} onClose={()=>setPicker(null)} onOpen={id=>{activate('room:'+id);setPicker(null)}} onManage={user.role==='教师端'&&onManageGroups?()=>{setPicker(null);onManageGroups()}:undefined}/>:picker&&<TargetPicker targets={targets} categories={enabledServiceCategories(store)} mode={picker} onClose={()=>setPicker(null)} onConfirm={confirm} onBrowse={onBrowse?()=>{setPicker(null);onBrowse()}:undefined}/>}
 {showMembers&&room&&<GroupMembersDialog key={room.id} room={room} store={store} user={user} platform={platform} setStore={setStore} onClose={()=>setShowMembers(false)}/>}
 </section>;
}
