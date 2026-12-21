import {AttachmentView,PendingAttachment} from './chat-attachments';
import {ComposerTools} from './composer-tools';
import {runtimeValues} from './runtime-settings';
import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {roomsFor,setRoomRole,closeOwnedDiscussion,leaveStudentDiscussion} from './discussion-rooms';
import type {RoomView} from './discussion-rooms';
import {MarketConversation} from './market-workspace';
import {marketSessions,startMarketConversation,updateMarketConversation} from './market-conversations';
import type {MarketConversation as MarketSession} from './market-conversations';
import {enabledServiceCategories} from './service-policy';
import {translate} from './i18n';
import {RoomComposer,RoomServiceReply} from './room-composer';
import {conversationTargets,favoriteConversationKeys,toggleFavoriteConversation,threadKey} from './conversation-favorites';
import type {ConversationTarget} from './conversation-favorites';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {TeacherDiscussionCreate} from './teacher-discussion-create';
import {conversationDrafts} from './conversation-drafts';
import {conversationModels} from './conversation-models';
import {Plus,Star,UsersRound,MessagesSquare,Search,SlidersHorizontal,MessageSquareText,ChevronRight} from 'lucide-react';
import {GeneralConversationPane} from './general-conversation-pane';
import {generalChats,generalKey,updateGeneralChat} from './general-conversation';
import './conversation-home.css';

type Shared={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];leaveGuard?:{current:(()=>boolean)|null}};
type Filter=string;

function RenameConversation({session,onClose,onSave}:{session:Pick<MarketSession,'title'>;onClose:()=>void;onSave:(title:string)=>void}){
 const [title,setTitle]=useState(session.title||'');
 const close=()=>{if(title===(session.title||'')||window.confirm('放弃未保存的名称修改？'))onClose()};
 const dialog=useDialogKeyboard(true,close);
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-conversation-title" ref={dialog}>
  <div className="conversation-dialog-head"><div><h2 id="rename-conversation-title">重命名会话</h2><p>名称仅用于整理你的会话列表。</p></div><button type="button" aria-label="关闭重命名" onClick={close}>×</button></div>
  <form onSubmit={e=>{e.preventDefault();if(title.trim())onSave(title.trim())}}><label className="teacher-discussion-name">会话名称<input data-dialog-initial-focus maxLength={60} value={title} onChange={e=>setTitle(e.target.value)} placeholder="输入会话名称"/></label><div className="conversation-dialog-actions"><button type="button" onClick={close}>取消</button><button type="submit" className="primary" disabled={!title.trim()||title.trim()===session.title}>保存名称</button></div></form>
 </div></div>;
}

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

function TargetPicker({targets,categories,onClose,onConfirm,onBrowse,resourcesOnly}:{targets:ConversationTarget[];categories:string[];onClose:()=>void;onConfirm:(keys:string[])=>void;onBrowse?:()=>void;resourcesOnly?:boolean}){
 const [keys,setKeys]=useState<string[]>([]),[query,setQuery]=useState(''),[filter,setFilter]=useState<Filter>('全部');
 const dialog=useDialogKeyboard(true,onClose);
 const options=targets.filter(t=>t.available&&(t.kind==='资源商品'||!resourcesOnly&&t.kind==='课程商品'));
 const category=(t:ConversationTarget):Filter=>t.category&&categories.includes(t.category)?t.category:'未分类';
 const visible=options.filter(t=>(filter==='全部'||category(t)===filter)&&(t.name+' '+(t.detail||'')+' '+(t.description||'')+' '+category(t)).toLowerCase().includes(query.trim().toLowerCase()));
 const usedCategories=new Set(options.map(category));
 const filters:Filter[]=[...new Set(['全部',...(resourcesOnly?categories.filter(c=>usedCategories.has(c)):categories),...(usedCategories.has('未分类')?['未分类']:[])])];
 function toggle(key:string,checked:boolean){setKeys(old=>checked?[...new Set([...old,key])]:old.filter(k=>k!==key))}
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}>
 <div className="conversation-dialog conversation-target-dialog" role="dialog" aria-modal="true" aria-labelledby="conversation-picker-title" ref={dialog}>
 <div className="conversation-dialog-head"><div><h2 id="conversation-picker-title">选择智能服务</h2><p>从资源广场选择已发布的服务，支持多选。</p></div><button type="button" onClick={onClose} aria-label="关闭选择">×</button></div>
 <input aria-label="搜索智能服务" placeholder="搜索服务名称、能力或分类" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="conversation-filter" aria-label="智能服务分类">{filters.map(f=><button type="button" key={f} className={filter===f?'selected':''} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{translate(f)}</button>)}</div>
 <div className="conversation-picker-list" aria-label="可选智能服务">{visible.map(t=><label className={'conversation-option '+(keys.includes(t.key)?'selected':'')} key={t.key}>
 <span className="conversation-option-icon"><TargetIcon kind={category(t)}/></span>
 <span className="conversation-option-copy"><b>{t.name}</b><small>{translate(category(t))}{t.kind==='课程商品'?' · 课程专属':''}</small>{t.description&&<span className="conversation-option-description">{t.description}</span>}</span>
 <input type="checkbox" name="conversation-target" value={t.key} checked={keys.includes(t.key)} onChange={e=>toggle(t.key,e.target.checked)}/>
 </label>)}{!visible.length&&<div className="conversation-picker-empty" role="status">
 <b>{translate(query||filter!=='全部'?'暂无匹配的智能服务':'暂无可用的已发布服务')}</b>
 <p>{translate(query||filter!=='全部'?'试试其他关键词或分类。':resourcesOnly?'已通过审核并发布到资源广场的服务会显示在这里。':'智能服务发布后会显示在这里。课程服务需要课程授权及教师发布。')}</p>
 {(query||filter!=='全部')&&<button type="button" onClick={()=>{setQuery('');setFilter('全部')}}>{translate('清除筛选')}</button>}
 {!options.length&&onBrowse&&<button type="button" onClick={onBrowse}>{translate('查看资源广场')}</button>}
 </div>}</div>
 <div className="conversation-dialog-actions"><span>共 {visible.length} 项 · 已选 {keys.length} 项</span>{keys.length>0&&<button type="button" onClick={()=>setKeys([])}>清空选择</button>}<button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={!keys.length} onClick={()=>onConfirm(keys.filter(k=>options.some(t=>t.key===k)))}>确认选择</button></div>
 </div></div>;
}

function TeachingGroupPicker({store,user,rooms,onClose,onOpen,onManage,onCreate}:{store:Store;user:User;rooms:ReturnType<typeof roomsFor>;onClose:()=>void;onOpen:(id:string)=>void;onManage?:()=>void;onCreate?:()=>void}){
 const [query,setQuery]=useState(''),[source,setSource]=useState<'all'|'student'|'teacher'>('all');
 const dialog=useDialogKeyboard(true,onClose);
 const groups=rooms.filter(r=>r.valid&&(r.origin==='class'||r.origin==='personal'&&r.productKeys!==undefined)).map(r=>{
  const group=store.studentGroups?.find(g=>g.id===r.classGroupId),cls=store.classes.find(c=>c.id===group?.classId);
  const courses=store.courses.filter(c=>c.classId===cls?.id).map(c=>c.name).join('、');
  const owner=store.users.find(u=>u.id===r.ownerId),source=r.origin==='class'||owner?.role==='教师端'?'teacher':'student';
  return {...r,source,ownerName:r.ownerId===user.id?'我':owner?.name||'教师',className:cls?.name||'',courses};
 });
 const visible=groups.filter(g=>(source==='all'||g.source===source)&&(g.name+' '+g.className+' '+g.courses+' '+g.ownerName).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="teaching-group-title" ref={dialog}>
  <div className="conversation-dialog-head"><div><h2 id="teaching-group-title">小组讨论</h2><p>{user.role==='学生端'?'创建学生小组，或进入教师创建的讨论。':'选择已有讨论小组。'}</p></div><button type="button" onClick={onClose} aria-label="关闭小组讨论">×</button></div>
  {user.role==='学生端'&&<div className="conversation-filter" role="tablist" aria-label="小组来源">{([['all','全部'],['student','学生创建'],['teacher','教师创建']] as const).map(([key,label])=><button key={key} type="button" role="tab" aria-selected={source===key} className={source===key?'selected':''} onClick={()=>setSource(key)}>{label} · {groups.filter(g=>key==='all'||g.source===key).length}</button>)}</div>}
  <input aria-label="搜索讨论小组" placeholder="搜索小组、班级、课程或创建者" value={query} onChange={e=>setQuery(e.target.value)}/>
  <div className="conversation-picker-list teaching-group-list">{visible.map(g=><button type="button" className="teaching-group-option" key={g.id} onClick={()=>onOpen(g.id)}>
   <span className="conversation-option-icon"><TargetIcon kind="群聊"/></span><span className="conversation-option-copy"><b>{g.name}</b><small>{g.source==='teacher'?'教师创建':'学生创建'} · {g.ownerName==='我'?'我创建':g.ownerName+' 创建'} · {g.people.length} 位成员{g.className?' · '+g.className:''}{g.courses?' · '+g.courses:''}</small></span><span aria-hidden="true">→</span>
  </button>)}{!visible.length&&<div className="conversation-picker-empty" role="status"><b>{query?'没有匹配的小组':'暂无小组'}</b><p>{query?'请尝试其他关键词。':source==='teacher'?'教师创建的小组会在授权后显示。':user.role==='学生端'?'可以创建小组，邀请同班同学讨论。':'创建小组后即可在这里查看。'}</p>{query&&<button type="button" onClick={()=>setQuery('')}>清除搜索</button>}</div>}</div>
  <div className="conversation-dialog-actions"><span>共 {visible.length} 个分组</span>{onManage&&<button type="button" onClick={onManage}>管理教学分组</button>}{onCreate&&<button type="button" className="primary" onClick={onCreate}>创建小组</button>}<button type="button" onClick={onClose}>关闭</button></div>
 </div></div>;
}

function GroupMembersDialog({room,store,user,platform,setStore,onClose,onEdit,onExited,busy}:{room:RoomView;onClose:()=>void;onEdit?:()=>void;onExited:()=>void;busy:boolean}&Shared){
 const dialog=useDialogKeyboard(true,onClose);
 const [editing,setEditing]=useState<string|null>(null),[value,setValue]=useState(''),[feedback,setFeedback]=useState(''),[confirmAction,setConfirmAction]=useState<'leave'|'close'|null>(null);
 const owned=room.origin==='personal'&&room.productKeys!==undefined;
 const canClose=owned&&room.canManage,canLeave=owned&&!room.canManage&&user.role==='学生端'&&store.users.find(x=>x.id===room.ownerId)?.role==='学生端';
 function exit(){
  if(!confirmAction||busy)return;
  const next=confirmAction==='close'?closeOwnedDiscussion(store,user,platform,room.id):leaveStudentDiscussion(store,user,platform,room.id);
  if(next===store){setFeedback('操作失败，请检查小组权限。');setConfirmAction(null);return}
  setStore(next);onExited();
 }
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
  {room.canAssignRoles&&<p className="muted">分工用于展示讨论职责。{room.origin==='class'?'成员权限由班级分组决定。':'成员权限由小组成员名单和当前账号状态决定。'}</p>}
  {confirmAction&&<div className="conversation-picker-empty" role="alert"><b>{confirmAction==='close'?'确定解散小组？':'确定退出小组？'}</b><p>{confirmAction==='close'?'所有成员将无法继续访问此小组。':'退出后将无法查看讨论记录，需由创建者重新添加。'}</p><button type="button" onClick={()=>setConfirmAction(null)}>取消</button> <button type="button" className="primary" onClick={exit} disabled={busy}>确认{confirmAction==='close'?'解散':'退出'}</button></div>}
  {feedback&&<p role="status">{feedback}</p>}
  <div className="conversation-dialog-actions">{!confirmAction&&canClose&&<button type="button" disabled={busy} onClick={()=>setConfirmAction('close')}>解散小组</button>}{!confirmAction&&canLeave&&<button type="button" disabled={busy} onClick={()=>setConfirmAction('leave')}>退出小组</button>}{onEdit&&<button type="button" disabled={busy||!!confirmAction} onClick={onEdit}>编辑小组</button>}<button type="button" onClick={onClose}>关闭</button></div>
 </div></div>;
}

export function ConversationHome({store,user,setStore,platform,initialRoomId,onBrowse,onManageGroups,standalone=false,leaveGuard}:Shared&{initialRoomId?:string;onBrowse?:()=>void;onManageGroups?:()=>void;standalone?:boolean}){
 const targets=conversationTargets(store,user,platform),rooms=roomsFor(store,user,platform).filter(r=>r.valid);
 const favorites=favoriteConversationKeys(store,user),sessions=marketSessions(store,{userId:user.id});
 const drafts=conversationDrafts(user.id);
 const freshWorkspace=useRef(standalone);
 const [newDraft,setNewDraft]=useState(()=>drafts.fresh?.text||'');
 const [newFile,setNewFile]=useState<File|null>(()=>drafts.fresh?.file||null),[newListening,setNewListening]=useState(false);
 const [generalDrafts,setGeneralDrafts]=useState<Record<string,{text:string;file:File|null;listening:boolean}>>(()=>Object.fromEntries([...drafts.general].map(([key,d])=>[key,{text:d.text,file:d.file||null,listening:false}])));
 useEffect(()=>{for(const [key,d] of Object.entries(generalDrafts)){if(d.text.trim()||d.file)drafts.general.set(key,{text:d.text,file:d.file||undefined});else drafts.general.delete(key)}},[drafts,generalDrafts]);
 const attachmentLimitMB=runtimeValues(store.runtimeConfig).attachmentLimitMB;
 const hasNewContent=!!newDraft.trim()||!!newFile;
 useEffect(()=>{if(hasNewContent)drafts.fresh={text:newDraft,file:newFile||undefined};else delete drafts.fresh},[drafts,newDraft,newFile,hasNewContent]);
 const [modelId,setModelId]=useState<number|undefined>(()=>{
  try{const saved=sessionStorage.getItem('conversation-model:'+user.id);if(saved&&/^\d+$/.test(saved)&&Number.isSafeInteger(Number(saved)))return Number(saved)}catch{}
  return undefined;
 });
 const [modelBusy,setModelBusy]=useState(false);
 useEffect(()=>{try{if(modelId===undefined)sessionStorage.removeItem('conversation-model:'+user.id);else sessionStorage.setItem('conversation-model:'+user.id,String(modelId))}catch{}},[modelId,user.id]);
 const availableModels=conversationModels(store,{userId:user.id});
 const [transferredDraft,setTransferredDraft]=useState<{key:string;text:string}|null>(null);
 const [focusNew,setFocusNew]=useState(0);
 const newComposer=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{if(focusNew)newComposer.current?.focus()},[focusNew]);
 const [selection,setSelection]=useState(()=>{const latest=sessions.find(c=>!c.archivedAt),general=generalChats(store,user).find(c=>!c.archivedAt);return standalone||drafts.fresh?'':initialRoomId&&rooms.some(r=>r.id===initialRoomId)?'room:'+initialRoomId:general&&(!latest||general.updatedAt>latest.updatedAt)?generalKey(general.id):latest?threadKey(latest.id):''});
 useEffect(()=>{if(transferredDraft&&selection===transferredDraft.key)setTransferredDraft(null)},[transferredDraft,selection]);
 const [selected,setSelected]=useState<string[]>(()=>selection?[selection]:[]);
 const [picker,setPicker]=useState<'choose'|'groups'|'create-group'|'edit-group'|'rename'|null>(null),[notice,setNotice]=useState(''),[showHelp,setShowHelp]=useState(false),[showMembers,setShowMembers]=useState(false),[favoritesOnly,setFavoritesOnly]=useState(false),[showArchived,setShowArchived]=useState(false);
 const [mobileListOpen,setMobileListOpen]=useState(false);
 const section=useRef<HTMLElement>(null),log=useRef<HTMLDivElement>(null);
 const session=selection.startsWith('thread:')?sessions.find(c=>threadKey(c.id)===selection):undefined;
 const general=generalChats(store,user).find(c=>generalKey(c.id)===selection);
 const generalDraft=generalDrafts[selection]||{text:'',file:null,listening:false};
 function updateGeneralDraft(change:Partial<typeof generalDraft>){setGeneralDrafts(old=>({...old,[selection]:{...(old[selection]||{text:'',file:null,listening:false}),...change}}))}
 const entryKey=session?.agentKey||selection;
 const room=rooms.find(r=>'room:'+r.id===selection),target=targets.find(t=>t.key===selection);
 const canLeaveRequest=()=>!modelBusy||window.confirm('当前回复正在生成。离开将停止等待，服务商可能已产生费用。是否继续？');
 useEffect(()=>{if(!modelBusy||!leaveGuard)return;const guard=()=>window.confirm('当前回复正在生成。离开将停止等待，服务商可能已产生费用。是否继续？');leaveGuard.current=guard;return()=>{if(leaveGuard.current===guard)leaveGuard.current=null}},[modelBusy,leaveGuard]);
 useEffect(()=>{if(!modelBusy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[modelBusy]);
 function leaveNewDraft(){
  if(selection||(!hasNewContent&&!newListening))return true;
  if(!window.confirm('当前新会话有未发送内容。切换会话将清空这些内容，是否继续？'))return false;
  setNewDraft('');setNewFile(null);setFocusNew(n=>n+1);setNewListening(false);return true;
 }
 function activate(key:string,keepFilter=false,guarded=false){if(key!==selection&&!guarded&&(!canLeaveRequest()||!leaveNewDraft()))return false;freshWorkspace.current=false;setSelection(key);if(key)setSelected(old=>[key,...old.filter(k=>k!==key)]);if(!keepFilter){setFavoritesOnly(false);setQuery('')}setNotice('');setShowHelp(false);setShowMembers(false);setMobileListOpen(false);return true}
 function newConversation(){
  if(!canLeaveRequest())return;
  if((hasNewContent||newListening)&&!window.confirm('当前新会话有未发送内容，是否清空并重新开始？'))return;
  freshWorkspace.current=true;
  setNewDraft('');setNewFile(null);setTransferredDraft(null);setFocusNew(n=>n+1);
  setSelected(old=>old.filter(k=>{
   const c=sessions.find(s=>threadKey(s.id)===k);
   return !c||c.messages.length>0||favorites.includes(k)||drafts.products.has(c.id);
  }));
  setSelection('');setPicker(null);setNotice('');setShowHelp(false);setShowMembers(false);
  setFavoritesOnly(false);setQuery('');setShowArchived(false);setMobileListOpen(false);
 }
 function openFavorites(){
  const compact=(section.current?.clientWidth||Infinity)<=620;
  if(compact&&favoritesOnly&&!mobileListOpen){setMobileListOpen(true);return}
  const next=!favoritesOnly;setFavoritesOnly(next);setQuery('');setMobileListOpen(compact&&next);setShowMembers(false);
  setNotice('');
 }
 useEffect(()=>{
  const valid=new Set(targets.map(t=>t.key));
  setSelected(old=>old.every(k=>valid.has(k))?old:old.filter(k=>valid.has(k)));
  if(selection&&!valid.has(selection)){
   if(selection.startsWith('room:'))drafts.rooms.delete(selection.slice(5));
   if(selection.startsWith('thread:'))drafts.products.delete(selection.slice(7));
   setSelection('');setShowMembers(false);setNotice('当前会话授权已变更，请重新选择。');
  }
 },[targets.map(t=>t.key).join('|'),selection]);
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[selection,room?.messages.length]);
 function confirm(keys:string[]){
  if(!canLeaveRequest())return;
  if(newListening){setNotice('请先停止语音输入。');return}
  const first=keys[0];
  if(hasNewContent&&first?.startsWith('room:')&&drafts.rooms.has(first.slice(5))&&!window.confirm('此群聊已有未发送草稿，是否用当前内容替换？'))return;
  let next=store;const opened:string[]=[];
  for(const key of keys){
   if(key.startsWith('room:')){opened.push(key);continue}
   const existing=picker==='choose'&&!freshWorkspace.current&&!hasNewContent?marketSessions(next,{userId:user.id}).find(c=>c.agentKey===key&&!c.archivedAt):undefined;
   if(existing){opened.push(threadKey(existing.id));continue}
   const result=startMarketConversation(next,{userId:user.id},platform,key);
   if(result.id){next=result.store;opened.push(threadKey(result.id))}
  }
  if(next!==store)setStore(next);
  if(opened.length){if(hasNewContent){const key=opened[0];if(key.startsWith('room:'))drafts.rooms.set(key.slice(5),{text:newDraft,key:'',file:newFile||undefined});else if(key.startsWith('thread:'))drafts.products.set(key.slice(7),{text:newDraft,product:'',file:newFile||undefined});setTransferredDraft({key,text:newDraft});setNewDraft('');setNewFile(null)}freshWorkspace.current=false;setSelection(opened[0]);setSelected(old=>[...new Set([...opened,...old])]);setFavoritesOnly(false);setQuery('');setNotice('');setShowHelp(false);setMobileListOpen(false)}
  else setNotice('所选对象已不可用，请重新选择。');
  setPicker(null);
 }

 const recent=[...new Set([...selected,...sessions.map(c=>threadKey(c.id)),...rooms.filter(r=>r.messages.length||r.productKeys!==undefined).map(r=>'room:'+r.id),...favorites])].filter(k=>{
  const c=sessions.find(s=>threadKey(s.id)===k),g=generalChats(store,user).find(c=>generalKey(c.id)===k);
  return targets.some(t=>t.key===k)&&(!c||c.messages.length>0||selected.includes(k)||selection===k||favorites.includes(k)||drafts.products.has(c.id))&&
   (!favoritesOnly||favorites.includes(k))&&(showArchived||favoritesOnly||!(c?.archivedAt||g?.archivedAt));
 });
 const [query,setQuery]=useState('');
 const rows=recent.map(key=>{
  const t=targets.find(t=>t.key===key)!;
  const c=sessions.find(c=>threadKey(c.id)===key),r=rooms.find(r=>'room:'+r.id===key);
  const g=generalChats(store,user).find(c=>generalKey(c.id)===key);
  const time=c?.updatedAt||g?.updatedAt||r?.messages.at(-1)?.time||r?.createdAt||'';
  const preview=g?.messages.filter(m=>m.role==='user').at(-1)?.text||r?.messages.at(-1)?.q||c?.messages.slice().reverse().find(m=>m.role==='用户')?.text||c?.messages.at(-1)?.text||t.detail||translate(t.kind);
  return {key,t,time,preview,archived:!!(c?.archivedAt||g?.archivedAt)};
 }).filter(r=>(r.t.name+' '+r.preview+' '+r.t.kind).toLowerCase().includes(query.trim().toLowerCase()))
 .sort((a,b)=>b.time.localeCompare(a.time));
 const day=(time:string)=>{const d=new Date(time);if(!Number.isFinite(d.getTime()))return '历史会话';const now=new Date(),y=new Date();y.setDate(now.getDate()-1);return d.toDateString()===now.toDateString()?'今天':d.toDateString()===y.toDateString()?'昨天':d.toLocaleDateString('zh-CN',{year:'numeric',month:'numeric',day:'numeric'})};
 const groups=[...new Set(rows.map(r=>day(r.time)))];
 return <section ref={section} className="home-ai-entry conversation-home chat-workspace">
 <div className="home-ai-heading"><div className="conversation-title"><h2>会话工作区</h2></div><button type="button" className="text-link" aria-expanded={showHelp} onClick={()=>setShowHelp(!showHelp)}>{showHelp?'收起说明':'使用说明'}</button></div>
 {showHelp&&<p className="conversation-help">可直接输入问题，也可选择智能服务。聊天记录自动保留在最近会话，点击记录即可继续，星标可收藏。对话按规则扣除积分。</p>}
 <div className="chat-workspace-layout">
 <div className="chat-session-list" role="region" aria-label="会话列表" data-mobile-list-open={mobileListOpen}>
 <div className="chat-list-heading"><h3>会话</h3><button type="button" className="chat-mobile-list-toggle" aria-expanded={mobileListOpen} onClick={()=>setMobileListOpen(!mobileListOpen)}>{mobileListOpen?'收起列表':'搜索与历史'}</button></div>
 <button type="button" className="primary chat-new" onClick={newConversation}><Plus size={18} aria-hidden="true"/>新建会话</button>
 <nav className="chat-list-nav" aria-label="会话操作">
 <button type="button" className="chat-favorite-nav" aria-label="查看收藏会话" aria-pressed={favoritesOnly} onClick={openFavorites}><Star size={17} aria-hidden="true"/>收藏会话</button>
 <button type="button" className="chat-groups" onClick={()=>setPicker(user.role==='教师端'?'create-group':'groups')}><UsersRound size={17} aria-hidden="true"/>小组讨论</button>
 <button type="button" className="chat-choose" onClick={()=>{if(newListening){setNotice('请先停止语音输入。');return}setPicker('choose')}}><MessagesSquare size={17} aria-hidden="true"/>选择智能服务<ChevronRight className="chat-nav-chevron" size={14} aria-hidden="true"/></button>
 </nav>
 <label className="chat-model-select"><span className="chat-sidebar-label"><SlidersHorizontal size={14} aria-hidden="true"/>选择模型</span><select aria-label="选择模型" disabled={modelBusy||!availableModels.length&&modelId===undefined} value={modelId??''} onChange={e=>setModelId(e.target.value?Number(e.target.value):undefined)}>
 <option value="">平台自动选择</option>{modelId!==undefined&&!availableModels.some(m=>m.id===modelId)&&<option value={modelId}>所选模型已不可用</option>}
 {availableModels.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
 <small>{modelBusy?'本轮完成后可切换模型。':modelId===undefined?(availableModels.length?'由平台匹配模型':'暂无已定价的可选模型，请联系管理员。'):availableModels.find(m=>m.id===modelId)?.pointRates?('输入 '+availableModels.find(m=>m.id===modelId)!.pointRates!.inputRate+' / 输出 '+availableModels.find(m=>m.id===modelId)!.pointRates!.outputRate+' 积分 / 1000 Token。'): '所选模型已不可用，请重新选择。'}</small></label>
 <div className="chat-session-search"><Search size={15} aria-hidden="true"/><input type="search" aria-label={favoritesOnly?'搜索收藏':'搜索会话'} placeholder={favoritesOnly?'搜索收藏':'搜索会话'} value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="清除会话搜索" onClick={()=>setQuery('')}>×</button>}</div>
 {!favoritesOnly&&(sessions.some(c=>c.archivedAt)||generalChats(store,user).some(c=>c.archivedAt))&&<label className="chat-archive-filter"><input type="checkbox" checked={showArchived} onChange={e=>{setShowArchived(e.target.checked);if(!e.target.checked&&(session?.archivedAt||general?.archivedAt))setSelection('')}}/> 显示已归档</label>}
 <div className="chat-session-scroll">
 {favoritesOnly?<div className="chat-recent-heading"><h4>收藏的会话 <span>{favorites.filter(k=>targets.some(t=>t.key===k)).length}</span></h4><p>点击记录继续聊天</p></div>:<div className="chat-recent-heading"><h4>最近会话</h4><p>自动保存 · 点击继续</p></div>}
 {groups.map(group=><div className="chat-session-group" key={group}><h4>{translate(group)}</h4>
 {rows.filter(r=>day(r.time)===group).map(r=><div className={'chat-session-row '+(selection===r.key?'active':'')} role="group" aria-label={r.t.name} key={r.key}><button type="button" className="chat-session-open" aria-pressed={selection===r.key} onClick={()=>activate(r.key,favoritesOnly)}>
 <span className="conversation-option-icon"><TargetIcon kind={r.t.kind==='群聊'?'群聊':r.t.category||'学习辅导'}/></span>
 <span className="chat-session-copy"><b>{r.t.name}</b>{r.archived&&<span className="chat-group-label">已归档</span>}{r.t.kind==='群聊'&&<span className="chat-group-label">{rooms.find(g=>'room:'+g.id===r.key)?.origin==='class'||rooms.find(g=>'room:'+g.id===r.key)?.productKeys!==undefined?'小组讨论':'群聊'}</span>}<small>{r.preview}</small></span>
 {r.time&&Number.isFinite(new Date(r.time).getTime())&&<time className="chat-session-time" dateTime={r.time}>{day(r.time)==='今天'?new Date(r.time).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit',hour12:false}):new Date(r.time).toLocaleDateString(document.documentElement.lang,{month:'2-digit',day:'2-digit'})}</time>}
 </button><button type="button" className="chat-row-favorite" aria-label={favorites.includes(r.key)?'取消收藏':'收藏会话'} aria-pressed={favorites.includes(r.key)} onClick={()=>setStore(s=>toggleFavoriteConversation(s,user,platform,r.key))}>{favorites.includes(r.key)?'★':'☆'}</button></div>)}</div>)}
 {!rows.length&&<div className="chat-list-empty" role="status"><MessageSquareText size={21} aria-hidden="true"/><b>{query?'没有匹配的会话':favoritesOnly?'暂无收藏会话':'暂无最近会话'}</b><span>{query?'试试其他关键词':favoritesOnly?'在会话旁点击星标即可收藏':'发送消息后会显示在这里'}</span></div>}
 </div></div>
 <div className="chat-workspace-pane">
 <div className="chat-pane-head"><span className="conversation-option-icon"><TargetIcon kind={room?'群聊':target?.category||'学习辅导'}/></span>
 <div><h3>{general?'通用对话':target?.name||'聊天窗口'}</h3>{general?<p>平台自动匹配模型</p>:target&&<p>{room?'授权群聊':target.available?(target.detail||target.kind):'历史记录 · 仅供查看'}</p>}</div>
 {target&&selection&&<button type="button" className="chat-favorite-current" aria-label={favorites.includes(selection)?'取消收藏当前会话':'收藏当前会话'} aria-pressed={favorites.includes(selection)} onClick={()=>setStore(s=>toggleFavoriteConversation(s,user,platform,selection))}>{favorites.includes(selection)?'★ 已收藏':'☆ 收藏'}</button>}
 {room&&<button type="button" className="chat-members-button" onClick={()=>setShowMembers(true)}>{room.canManage&&user.role==='学生端'?'成员管理':'查看成员'}</button>}
 {session&&!session.archivedAt&&<details className="chat-session-actions"><summary>会话管理</summary><div><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setPicker('rename')}}>重命名</button><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setStore(s=>updateMarketConversation(s,{userId:user.id},session.id,{archived:true}));setSelection('');setNotice('会话已归档，可通过显示已归档查看。')}}>归档会话</button></div></details>}
 {general&&!general.archivedAt&&<details className="chat-session-actions"><summary>会话管理</summary><div><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setPicker('rename')}}>重命名</button><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setStore(s=>updateGeneralChat(s,user,general.id,{archived:true}));setSelection('');setNotice('会话已归档，可通过显示已归档查看。')}}>归档会话</button></div></details>}
 {general?.archivedAt&&<button type="button" onClick={()=>setStore(s=>updateGeneralChat(s,user,general.id,{archived:false}))}>恢复会话</button>}
 </div>
 {notice&&<p role="alert">{notice}</p>}
 {room?<><div ref={log} className="home-chat-history" role="log" aria-label="群聊记录">{room.messages.length?room.messages.map(m=><div key={m.id} className={m.senderId===user.id?'home-chat-user':'home-room-other'}><small>{room.people.find(p=>p.id===m.senderId)?.name||'成员'}</small><div>{m.q}{m.attachment&&<AttachmentView attachment={m.attachment}/>}</div><RoomServiceReply message={m}/></div>):<p className="home-chat-empty">群聊暂无消息，发送第一条消息开始交流。</p>}</div>
 <RoomComposer key={room.id} store={store} user={user} platform={platform} setStore={setStore} roomId={room.id} drafts={drafts.rooms} preferredModelId={modelId} onBusyChange={setModelBusy}/></>:
 general?<GeneralConversationPane key={general.id} store={store} user={user} setStore={setStore} id={general.id} preferredModelId={modelId} onBusyChange={setModelBusy} onCreated={()=>{updateGeneralDraft({text:'',file:null,listening:false})}} draft={generalDraft.text} setDraft={text=>updateGeneralDraft({text})} file={generalDraft.file} setFile={file=>updateGeneralDraft({file})} listening={generalDraft.listening} setListening={listening=>updateGeneralDraft({listening})}/>:
 target?<div className="conversation-home-market"><MarketConversation key={selection} initialText={transferredDraft?.key===selection?transferredDraft.text:undefined} drafts={drafts.products} store={store} setStore={setStore} platform={platform} principal={{userId:user.id}} entryKey={entryKey} sessionId={session?.id} preferredModelId={modelId} onBusyChange={setModelBusy}/></div>:
 <GeneralConversationPane key={'fresh:'+focusNew} focusOnMount store={store} user={user} setStore={setStore} preferredModelId={modelId} onBusyChange={setModelBusy} onCreated={id=>{freshWorkspace.current=false;const key=generalKey(id);setSelection(key);setSelected(old=>[key,...old.filter(k=>k!==key)]);setNotice('')}} draft={newDraft} setDraft={setNewDraft} file={newFile} setFile={setNewFile} listening={newListening} setListening={setNewListening}/>}
 </div></div>
 {picker==='rename'&&(session||general)?<RenameConversation key={(session||general)!.id} session={(session||general)!} onClose={()=>setPicker(null)} onSave={title=>{if(session)setStore(s=>updateMarketConversation(s,{userId:user.id},session.id,{title}));else if(general)setStore(s=>updateGeneralChat(s,user,general.id,{title}));setPicker(null)}}/>:(picker==='create-group'||picker==='edit-group'&&room)?<TeacherDiscussionCreate key={picker==='edit-group'?room?.id:'new'} room={picker==='edit-group'?room:undefined} store={store} user={user} platform={platform} setStore={setStore} onClose={()=>setPicker(null)} onExisting={()=>setPicker('groups')} onBeforeCreate={()=>canLeaveRequest()&&leaveNewDraft()} onCreated={id=>{activate('room:'+id,false,true);setPicker(null)}}/>:picker==='groups'?<TeachingGroupPicker store={store} user={user} rooms={rooms} onClose={()=>setPicker(null)} onOpen={id=>{if(activate('room:'+id))setPicker(null)}} onManage={user.role==='教师端'&&onManageGroups?()=>{setPicker(null);onManageGroups()}:undefined} onCreate={()=>setPicker('create-group')}/>: picker==='choose'&&<TargetPicker targets={targets} categories={enabledServiceCategories(store)} resourcesOnly={user.role==='教师端'} onClose={()=>setPicker(null)} onConfirm={confirm} onBrowse={onBrowse?()=>{if(newListening){setNotice('请先停止语音输入。');return}setPicker(null);onBrowse()}:undefined}/>}
 {showMembers&&room&&<GroupMembersDialog key={room.id} busy={modelBusy} onExited={()=>{setShowMembers(false);setSelection('');setNotice('小组会话已关闭或退出。')}} room={room} store={store} user={user} platform={platform} setStore={setStore} onEdit={room.canManage&&room.productKeys!==undefined?()=>{setShowMembers(false);setPicker('edit-group')}:undefined} onClose={()=>setShowMembers(false)}/>}
 </section>;
}
