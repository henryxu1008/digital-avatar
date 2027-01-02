import {useProductPage,useProductPicker} from './product-pages';
import {AttachmentView,PendingAttachment} from './chat-attachments';
import {ComposerTools} from './composer-tools';
import {runtimeValues} from './runtime-settings';
import {Fragment,useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {roomsFor,setRoomRole,closeOwnedDiscussion,leaveStudentDiscussion} from './discussion-rooms';
import type {RoomView} from './discussion-rooms';
import {MarketConversation} from './market-workspace';
import {marketEntries,marketSessions,startMarketConversation,updateMarketConversation} from './market-conversations';
import {marketEnabled} from './service-market-route';
import type {MarketConversation as MarketSession} from './market-conversations';
import {enabledServiceCategories} from './service-policy';
import {translate} from './i18n';
import {RoomComposer,RoomServiceReply} from './room-composer';
import {conversationTargets,favoriteConversationKeys,toggleFavoriteConversation,threadKey} from './conversation-favorites';
import type {ConversationTarget} from './conversation-favorites';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {useSchoolRooms,saveSchoolPreference,manageSchoolGroup} from './school-conversations';
import {TeacherDiscussionCreate} from './teacher-discussion-create';
import {conversationDrafts} from './conversation-drafts';
import {Plus,Star,UsersRound,MessagesSquare,Search,MessageSquareText,ChevronRight} from 'lucide-react';
import {GeneralConversationPane} from './general-conversation-pane';
import {useReplyReadAloud} from './reply-read-aloud';
import {VoiceNotice} from './voice-notice';
import {ConversationVoiceControls} from './conversation-voice-controls';
import {generalChats,generalKey,startPersonalAvatarChat,updateGeneralChat,editGeneralAssistantMessage} from './general-conversation';
import {addKnowledgeEntry,knowledgeAvatarIds,knowledgeFor} from './personal-knowledge';
import {ProfilePhoto} from './profile-photo-field';
import {avatarBlocked} from './avatar-moderation';
import './conversation-home.css';

type Shared={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];leaveGuard?:{current:(()=>boolean)|null}};
import {useChatWindow,useChatDirectory,useChatMatches} from './chat-history';
import {HistoryReadStatus} from './history-list';
type AvatarKnowledgeSaveDraft={chatId:string;avatarId:number;messageId:string;prompt:string;answer:string;baseId:string};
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

function TargetPicker({store,targets,categories,onClose,onConfirm,onBrowse,resourcesOnly}:{store:Store;targets:ConversationTarget[];categories:string[];onClose:()=>void;onConfirm:(keys:string[])=>void;onBrowse?:()=>void;resourcesOnly?:boolean}){
 const [keys,setKeys]=useState<string[]>([]),[query,setQuery]=useState(''),[filter,setFilter]=useState<Filter>('全部');
 const dialog=useDialogKeyboard(true,onClose);
 const catalog=useProductPicker(store,keys,query,filter);
 const options=targets.filter(t=>t.available&&(t.kind==='资源商品'||!resourcesOnly&&t.kind==='课程商品'));
 const category=(t:ConversationTarget):Filter=>t.category&&categories.includes(t.category)?t.category:'未分类';
 const visible=options.filter(t=>catalog.includes(t.key)&&(filter==='全部'||category(t)===filter)&&(t.name+' '+(t.detail||'')+' '+(t.description||'')+' '+category(t)).toLowerCase().includes(query.trim().toLowerCase()));
 const usedCategories=new Set(options.map(category));
 const filters:Filter[]=[...new Set(['全部',...(resourcesOnly&&!catalog.meta?categories.filter(c=>usedCategories.has(c)):categories),...(usedCategories.has('未分类')?['未分类']:[])])];
 function toggle(key:string,checked:boolean){setKeys(old=>checked?[...new Set([...old,key])]:old.filter(k=>k!==key))}
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}>
 <div className="conversation-dialog conversation-target-dialog" role="dialog" aria-modal="true" aria-labelledby="conversation-picker-title" ref={dialog}>
 <div className="conversation-dialog-head"><div><h2 id="conversation-picker-title">选择智能服务</h2><p>从资源广场选择已发布的服务，支持多选。</p></div><button type="button" onClick={onClose} aria-label="关闭选择">×</button></div>
 <input aria-label="搜索智能服务" placeholder="搜索服务名称、能力或分类" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="conversation-filter" aria-label="智能服务分类">{filters.map(f=><button type="button" key={f} className={filter===f?'selected':''} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{translate(f)}</button>)}</div>
 <div className="conversation-picker-list" aria-label="可选智能服务">{visible.map(t=><label className={'conversation-option '+(keys.includes(t.key)?'selected':'')} key={t.key}>
 <span className={'conversation-option-icon '+(t.image?'has-avatar':'')}>{t.image?<img src={t.image} alt=""/>:<TargetIcon kind={category(t)}/>}</span>
 <span className="conversation-option-copy"><b>{t.name}</b><small>{translate(category(t))}{t.kind==='课程商品'?' · 课程专属':''}</small>{t.description&&<span className="conversation-option-description">{t.description}</span>}</span>
 <input type="checkbox" name="conversation-target" value={t.key} checked={keys.includes(t.key)} onChange={e=>toggle(t.key,e.target.checked)}/>
 </label>)}{!visible.length&&<div className="conversation-picker-empty" role="status">
 <b>{translate(query||filter!=='全部'?'暂无匹配的智能服务':'暂无可用的已发布服务')}</b>
 <p>{translate(query||filter!=='全部'?'试试其他关键词或分类。':resourcesOnly?'已通过审核并发布到资源广场的服务会显示在这里。':'智能服务发布后会显示在这里。课程服务需要课程授权及教师发布。')}</p>
 {(query||filter!=='全部')&&<button type="button" onClick={()=>{setQuery('');setFilter('全部')}}>{translate('清除筛选')}</button>}
 {!options.length&&onBrowse&&<button type="button" onClick={onBrowse}>{translate('查看资源广场')}</button>}
 </div>}</div>
 {catalog.pages}
 <div className="conversation-dialog-actions"><span>共 {catalog.meta?catalog.meta.total+visible.filter(t=>!t.key.startsWith('service:')||t.key.startsWith('service:platform:')).length:visible.length} 项 · 已选 {keys.length} 项</span>{keys.length>0&&<button type="button" onClick={()=>setKeys([])}>清空选择</button>}<button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={!keys.length||catalog.pending} onClick={()=>onConfirm(keys.filter(k=>options.some(t=>t.key===k)))}>确认选择</button></div>
 </div></div>;
}

function PersonalAvatarPicker({avatars,onClose,onConfirm,initialId}:{avatars:Avatar[];onClose:()=>void;onConfirm:(avatar:Avatar)=>void;initialId?:number}){
 const [query,setQuery]=useState(''),[selected,setSelected]=useState<number|null>(initialId??null);
 const dialog=useDialogKeyboard(true,onClose);
 const visible=avatars.filter(a=>(a.name+' '+a.intro).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}>
  <div className="conversation-dialog conversation-target-dialog personal-avatar-picker" role="dialog" aria-modal="true" aria-labelledby="personal-avatar-picker-title" ref={dialog}>
   <div className="conversation-dialog-head"><div><h2 id="personal-avatar-picker-title">选择个人分身</h2><p>选择已创建的分身直接开始对话，无需发布或通过资源审核。</p></div><button type="button" onClick={onClose} aria-label="关闭个人分身选择">×</button></div>
   <input aria-label="搜索个人分身" placeholder="搜索分身名称或介绍" value={query} onChange={e=>setQuery(e.target.value)}/>
   <div className="conversation-picker-list" aria-label="已创建的个人分身">{visible.map(avatar=><label className={'conversation-option '+(selected===avatar.id?'selected':'')} key={avatar.id}>
    <span className={'conversation-option-icon '+(avatar.image?'has-avatar':'')}>{avatar.image?<img src={avatar.image} alt=""/>:<TargetIcon kind="学习辅导"/>}</span>
    <span className="conversation-option-copy"><b>{avatar.name}</b><small>个人分身 · 仅本人使用</small>{avatar.intro&&<span className="conversation-option-description">{avatar.intro}</span>}</span><input type="checkbox" checked={selected===avatar.id} aria-label={'选择 '+avatar.name} onChange={()=>setSelected(old=>old===avatar.id?null:avatar.id)}/>
   </label>)}{!visible.length&&<div className="conversation-picker-empty" role="status"><b>{query?'没有匹配的个人分身':'还没有可用的个人分身'}</b><p>{query?'试试其他名称或关键词。':'先在分身管理中创建个人分身，再回来选择。'}</p></div>}</div>
   <div className="conversation-dialog-actions"><span>已创建 {avatars.length} 个可用分身 · 已选 {selected===null?0:1} 个</span><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={selected===null||!avatars.some(a=>a.id===selected)} onClick={()=>{const avatar=avatars.find(a=>a.id===selected);if(avatar)onConfirm(avatar)}}>进入会话</button></div>
  </div>
 </div>;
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
 const visible=groups.filter(g=>(source==='all'||g.source===source)&&(g.name+' '+g.className+' '+g.courses+' '+g.ownerName+' '+g.people.map(p=>p.name).join(' ')).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="conversation-dialog teaching-group-dialog" role="dialog" aria-modal="true" aria-labelledby="teaching-group-title" ref={dialog}>
  <div className="conversation-dialog-head"><div className="teaching-group-title"><span className="teaching-group-mark"><UsersRound size={21}/></span><div><span className="teaching-group-eyebrow">协作学习</span><h2 id="teaching-group-title">小组讨论</h2><p>{user.role==='学生端'?'查看已有小组，或发起新的同学讨论。':'选择已有讨论小组。'}</p></div></div><div className="teaching-group-head-actions">{user.role==='学生端'&&onCreate&&<button type="button" className="primary teaching-group-head-create" onClick={onCreate}><Plus size={15}/> 创建小组</button>}<button type="button" onClick={onClose} aria-label="关闭小组讨论">×</button></div></div>
  <div className="teaching-group-body"><section className="teaching-group-browser" aria-label="已有小组">{user.role==='学生端'&&<div className="conversation-filter" role="tablist" aria-label="小组来源">{([['all','全部'],['student','学生创建'],['teacher','教师创建']] as const).map(([key,label])=><button key={key} type="button" role="tab" aria-selected={source===key} className={source===key?'selected':''} onClick={()=>setSource(key)}>{label} · {groups.filter(g=>key==='all'||g.source===key).length}</button>)}</div>}
  <label className="teaching-group-search"><Search size={17} aria-hidden="true"/><input aria-label="搜索讨论或同学" placeholder="搜索小组、同学、班级或创建者" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="清空搜索" onClick={()=>setQuery('')}>×</button>}</label>
  <div className="conversation-picker-list teaching-group-list">{visible.map(g=><button type="button" className="teaching-group-option" key={g.id} onClick={()=>onOpen(g.id)}>
   <span className="conversation-option-icon"><TargetIcon kind="群聊"/></span><span className="conversation-option-copy"><b>{g.name}</b><small>{g.source==='teacher'?'教师创建':'学生创建'} · {g.ownerName==='我'?'我创建':g.ownerName+' 创建'} · {g.people.length} 位成员{g.className?' · '+g.className:''}{g.courses?' · '+g.courses:''}</small>{query&&g.people.some(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()))&&<small className="teaching-group-match">成员匹配：{g.people.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase())).map(p=>p.name).join('、')}</small>}</span><span aria-hidden="true">→</span>
  </button>)}{!visible.length&&<div className="conversation-picker-empty" role="status"><b>{query?'没有匹配的小组':'暂无小组'}</b><p>{query?'试试同学姓名或其他关键词。':source==='teacher'?'教师创建的小组会在授权后显示。':user.role==='学生端'?'创建小组后，可以邀请同学一起讨论。':'创建小组后即可在这里查看。'}</p>{query&&<button type="button" onClick={()=>setQuery('')}>清除搜索</button>}</div>}</div><p className="teaching-group-total">当前显示 {visible.length} 个小组</p></section>
  </div>
  <div className="conversation-dialog-actions">{onManage&&<button type="button" onClick={onManage}>管理教学分组</button>}{user.role!=='学生端'&&onCreate&&<button type="button" className="primary" onClick={onCreate}>创建小组</button>}<button type="button" onClick={onClose}>关闭</button></div>
 </div></div>;
}

function GroupMembersDialog({room,store,user,platform,setStore,onClose,onEdit,onExited,busy}:{room:RoomView;onClose:()=>void;onEdit?:()=>void;onExited:()=>void;busy:boolean}&Shared){
 const dialog=useDialogKeyboard(true,onClose);
 const [editing,setEditing]=useState<string|null>(null),[value,setValue]=useState(''),[feedback,setFeedback]=useState(''),[confirmAction,setConfirmAction]=useState<'leave'|'close'|null>(null);
 const current=store.schoolRooms?.find(r=>r.conversationId===room.id);
 const [opened,setOpened]=useState(current);
 const [writing,setWriting]=useState(false);
 const owned=room.origin==='personal'&&room.productKeys!==undefined&&(!store.school||!!opened);
 const canClose=owned&&room.canManage,canLeave=owned&&!room.canManage&&user.role==='学生端'&&
  (store.school?opened?.ownerRole:store.users.find(x=>x.id===room.ownerId)?.role)==='学生端';
 async function remote(change:'close'|'leave'|{accountId:string;label:string}){
  if(!store.school||!opened||writing)return;
  setWriting(true);setFeedback('');
  try{
   await manageSchoolGroup(store.school,opened,change);
   if(typeof change==='string')onExited();
   else onClose();
  }catch(e){setFeedback(e instanceof Error?e.message:'请核对小组授权与成员。');setConfirmAction(null)}
  finally{setWriting(false)}
 }
 const services=store.school?[]:room.productKeys?.map(key=>marketEntries(store,platform).find(item=>item.key===key)||{key,name:key,providerName:'服务当前不可用',image:undefined})||[];
 function exit(){
  if(!confirmAction||busy||writing)return;
  if(store.school)return void remote(confirmAction);
  const next=confirmAction==='close'?closeOwnedDiscussion(store,user,platform,room.id):leaveStudentDiscussion(store,user,platform,room.id);
  if(next===store){setFeedback('操作失败，请检查小组权限。');setConfirmAction(null);return}
  setStore(next);onExited();
 }
 function save(){
  if(!editing||!value.trim())return;
  if(store.school)return void remote({accountId:editing.slice(5),label:value.trim()});
  const key=editing,next=setRoomRole(store,user,platform,room.id,key,value);
  if(next===store){setFeedback('角色未保存，请检查当前授权。');return}
  setStore(s=>setRoomRole(s,user,platform,room.id,key,value));setEditing(null);setFeedback('角色分工已保存。');
 }
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="conversation-dialog group-members-dialog" inert={writing} role="dialog" aria-modal="true" aria-labelledby="group-members-title" ref={dialog}>
  <div className="conversation-dialog-head"><div><span className="group-members-eyebrow">协作空间</span><h2 id="group-members-title">小组成员</h2><p>{room.name}</p></div><span className="group-members-count">{room.people.length} 位成员{room.agentViews.length?` · ${room.agentViews.length} 个智能体`:''}{services.length?` · ${services.length} 项服务`:''}</span><button type="button" aria-label="关闭小组成员" onClick={onClose}>×</button></div>
  <div className="conversation-picker-list teaching-member-list">{room.people.map(p=>{const person=store.users.find(x=>x.id===p.id),isEditing=editing==='user:'+p.id;return <div className={'teaching-member'+(isEditing?' is-editing':'')} key={p.id}>
   <span className="group-member-avatar" aria-hidden="true">{person?.profilePhoto?<img src={person.profilePhoto} alt=""/>:p.name.slice(0,1)}</span>
   <div className="group-member-identity"><b>{p.name}{p.id===user.id&&<span className="group-member-self">本人</span>}</b><small>{p.role}</small></div>
   {room.canAssignRoles&&editing!=='user:'+p.id&&<button type="button" className="group-member-edit" onClick={()=>{setOpened(current);setEditing('user:'+p.id);setValue(p.role);setFeedback('')}}>设置分工</button>}
   {editing==='user:'+p.id&&room.canAssignRoles&&<form className="group-member-role-form" onSubmit={e=>{e.preventDefault();save()}}><label>讨论分工<input data-dialog-initial-focus aria-label="角色分工" maxLength={60} value={value} onChange={e=>setValue(e.target.value)} placeholder="例如：资料整理、主持讨论"/></label><button type="button" onClick={()=>setEditing(null)}>取消</button><button type="submit" className="primary" disabled={!value.trim()||value.trim()===p.role}>保存</button></form>}
  </div>})}</div>
  {!!room.agentViews.length&&<section className="group-members-ai-section"><div className="group-members-section-heading"><h3>智能体成员</h3><span>{room.agentViews.length} 个</span></div>{room.agentViews.map(agent=><div className={'teaching-member group-ai-member'+(editing===agent.id?' is-editing':'')} key={agent.id}><span className="group-member-avatar group-ai-avatar" aria-hidden="true">{agent.image?<img src={agent.image} alt=""/>:agent.glyph||'AI'}</span><div className="group-member-identity"><b>{agent.name}<span className="group-member-ai-tag">智能体</span></b><small>{room.roles[agent.id]||'讨论伙伴'}</small></div>{room.origin!=='class'&&(room.canManage||agent.addedBy===user.id)&&editing!==agent.id&&<button type="button" className="group-member-edit" onClick={()=>{setEditing(agent.id);setValue(room.roles[agent.id]||'讨论伙伴');setFeedback('')}}>设置分工</button>}{editing===agent.id&&<form className="group-member-role-form" onSubmit={e=>{e.preventDefault();save()}}><label>讨论分工<input aria-label="角色分工" maxLength={60} value={value} onChange={e=>setValue(e.target.value)} placeholder="例如：概念讲解、案例分析"/></label><button type="button" onClick={()=>setEditing(null)}>取消</button><button type="submit" className="primary" disabled={!value.trim()||value.trim()===(room.roles[agent.id]||'讨论伙伴')}>保存</button></form>}</div>)}</section>}
  {store.school&&<p className="group-services-hint" role="status">{translate(store.schoolRooms?.find(r=>r.conversationId===room.id)?.groupCapabilityNotice||'小组仅发送文字消息，不调用付费市场商品。')}</p>}{services.length>0&&<section className="group-members-ai-section"><div className="group-members-section-heading"><h3>小组可用智能服务</h3><span>{services.length} 项</span></div><p className="group-services-hint">在群聊发送区选择服务后即可调用，回复会展示给小组成员。</p><div className="group-services-list">{services.map(service=><div className="group-service-row" key={service.key}><span className="group-service-mark" aria-hidden="true">{service.image?<img src={service.image} alt=""/>:service.name.slice(0,1)||'AI'}</span><div><b>{service.name}</b><small>{service.providerName||'智能服务'}</small></div><span className="group-service-status">{service.providerName==='服务当前不可用'?'不可用':'可调用'}</span></div>)}</div></section>}
  {confirmAction&&<div className="group-members-confirm" role="alert"><div><b>{confirmAction==='close'?'解散这个小组？':'退出这个小组？'}</b><p>{confirmAction==='close'?'成员将无法继续访问小组及其讨论。此操作无法撤销。':'退出后将无法继续查看小组讨论，需要创建者重新邀请。'}</p></div><div><button type="button" onClick={()=>setConfirmAction(null)}>返回</button><button type="button" className="danger" onClick={exit} disabled={busy}>{busy?'处理中…':confirmAction==='close'?'确认解散':'确认退出'}</button></div></div>}
  {feedback&&<p className="group-members-feedback" role="status">{feedback}</p>}
  {!confirmAction&&<div className="conversation-dialog-actions group-members-actions">{canClose&&<button type="button" className="danger-quiet" disabled={busy} onClick={()=>{setOpened(current);setConfirmAction('close')}}>解散小组</button>}{canLeave&&<button type="button" className="danger-quiet" disabled={busy} onClick={()=>{setOpened(current);setConfirmAction('leave')}}>退出小组</button>}{onEdit&&<button type="button" disabled={busy} onClick={onEdit}>编辑小组</button>}<button type="button" className="primary" onClick={onClose}>关闭</button></div>}
 </div></div>;
}

export function ConversationHome({store,user,setStore,platform,initialRoomId,initialAvatarId,onInitialAvatarHandled,onBrowse,onManageGroups,standalone=false,leaveGuard}:Shared&{initialRoomId?:string;initialAvatarId?:number;onInitialAvatarHandled?:()=>void;onBrowse?:()=>void;onManageGroups?:()=>void;standalone?:boolean}){
 const targets=conversationTargets(store,user,platform),rooms=roomsFor(store,user,platform).filter(r=>r.valid);
 const [schoolDraftAvatarId,setSchoolDraftAvatarId]=useState<number>();
 const personalAvatars=(store.personal[user.id]?.avatars||[]).filter(a=>!avatarBlocked(store,user.id,a.id));
 const favorites=favoriteConversationKeys(store,user),sessions=marketSessions(store,{userId:user.id});
 const drafts=conversationDrafts(user.id);
 const draftPersona=personalAvatars.find(a=>a.id===schoolDraftAvatarId);
 const freshWorkspace=useRef(standalone);
 const [newDraft,setNewDraft]=useState(()=>drafts.fresh?.text||'');
 const [newFile,setNewFile]=useState<File|null>(()=>drafts.fresh?.file||null),[newListening,setNewListening]=useState(false);
 const [generalDrafts,setGeneralDrafts]=useState<Record<string,{text:string;file:File|null;listening:boolean}>>(()=>Object.fromEntries([...drafts.general].map(([key,d])=>[key,{text:d.text,file:d.file||null,listening:false}])));
 useEffect(()=>{for(const [key,d] of Object.entries(generalDrafts)){if(d.text.trim()||d.file)drafts.general.set(key,{text:d.text,file:d.file||undefined});else drafts.general.delete(key)}},[drafts,generalDrafts]);
 const attachmentLimitMB=runtimeValues(store.runtimeConfig).attachmentLimitMB;
 const hasNewContent=!!newDraft.trim()||!!newFile;
 useEffect(()=>{if(hasNewContent)drafts.fresh={text:newDraft,file:newFile||undefined};else delete drafts.fresh},[drafts,newDraft,newFile,hasNewContent]);
 // Clear obsolete manual selections from earlier sessions.
 useEffect(()=>{try{sessionStorage.removeItem('conversation-model:'+user.id)}catch{}},[user.id]);
 const [modelBusy,setModelBusy]=useState(false);
 const [transferredDraft,setTransferredDraft]=useState<{key:string;text:string}|null>(null);
 const [focusNew,setFocusNew]=useState(0);
 const newComposer=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{if(focusNew)newComposer.current?.focus()},[focusNew]);
 const [selection,setSelection]=useState(()=>{const latest=sessions.find(c=>!c.archivedAt),general=generalChats(store,user).find(c=>!c.archivedAt);return initialRoomId&&rooms.some(r=>r.id===initialRoomId)?'room:'+initialRoomId:standalone||drafts.fresh?'':general&&(!latest||general.updatedAt>latest.updatedAt)?generalKey(general.id):latest?threadKey(latest.id):''});
 const [knowledgeSaveDraft,setKnowledgeSaveDraft]=useState<AvatarKnowledgeSaveDraft|null>(null);
 useEffect(()=>{if(transferredDraft&&selection===transferredDraft.key)setTransferredDraft(null)},[transferredDraft,selection]);
 const [selected,setSelected]=useState<string[]>(()=>selection?[selection]:[]);
 const [picker,setPicker]=useState<'choose'|'personal-avatars'|'groups'|'create-group'|'edit-group'|'rename'|null>(null),[notice,setNotice]=useState(''),[showHelp,setShowHelp]=useState(false),[showMembers,setShowMembers]=useState(false),[favoritesOnly,setFavoritesOnly]=useState(false),[showArchived,setShowArchived]=useState(false);
 const [mobileListOpen,setMobileListOpen]=useState(false),[marketVoiceHost,setMarketVoiceHost]=useState<HTMLDivElement|null>(null);
 const section=useRef<HTMLElement>(null),log=useRef<HTMLDivElement>(null);
 useSchoolRooms(store.school,selection,setStore);
 async function preference(key:string,change:{favorite?:boolean;title?:string;archived?:boolean}){
  const me=store.school;
  const room=store.schoolRooms?.find(r=>key===(r.isGroup?'room:':'general:')+r.conversationId);
  if(!me||!room)return;
  try{
   await saveSchoolPreference(me,room,change);
   if(change.archived)setSelection('');
   setNotice('');setPicker(null);
  }catch(e){setNotice(e instanceof Error?e.message:'保存失败。')}
 }
 function favorite(key:string){
  if(store.school)return void preference(key,{favorite:!favorites.includes(key)});
  setStore(s=>toggleFavoriteConversation(s,user,platform,key));
 }
 const session=selection.startsWith('thread:')?sessions.find(c=>threadKey(c.id)===selection):undefined;
 const general=generalChats(store,user).find(c=>generalKey(c.id)===selection);
 const avatarKnowledgeBases=general?.avatarId===undefined?[]:knowledgeFor(store,user).filter(base=>knowledgeAvatarIds(store,user,base.id).includes(general.avatarId!));
 function queueAvatarKnowledgeSave(prompt:string,answer:string,messageId:string){
  if(!general||general.avatarId===undefined){setNotice('当前会话没有关联个人分身，无法保存为分身知识。');return}
  const bases=knowledgeFor(store,user).filter(base=>knowledgeAvatarIds(store,user,base.id).includes(general.avatarId!));
  if(!bases.length){setNotice('当前分身还没有关联知识库，请先在分身管理中关联知识库。');return}
  setKnowledgeSaveDraft({chatId:general.id,avatarId:general.avatarId,messageId,prompt,answer,baseId:bases[0].id});
 }
 function saveAvatarKnowledge(){
  const draft=knowledgeSaveDraft;if(!draft)return;
  const avatar=store.personal[user.id]?.avatars.find(item=>item.id===draft.avatarId),base=knowledgeFor(store,user).find(item=>item.id===draft.baseId);
  if(!avatar||!base||!knowledgeAvatarIds(store,user,base.id).includes(draft.avatarId)){setNotice('分身或知识库关联已变化，请重新选择。');setKnowledgeSaveDraft(null);return}
  let next=editGeneralAssistantMessage(store,user,draft.chatId,draft.messageId,draft.answer);
  next=addKnowledgeEntry(next,user,base.id,{sourceType:'手工文本',title:(draft.prompt.trim().slice(0,88)||'会话补充')+' · 分身知识',content:`问题：\n${draft.prompt.trim()}\n\n确认答案：\n${draft.answer.trim()}`});
  if(next===store){setNotice('这条内容可能已存在，或会话已变化；没有重复写入。');return}
  setStore(next);setKnowledgeSaveDraft(null);setNotice(`已保存到「${base.name}」，该分身后续会检索这条知识。`);
 }
 const newlyCreatedVoiceScope=useRef<string|undefined>(undefined);
 const chatHistory=useChatWindow(store,general,selection===newlyCreatedVoiceScope.current);
 const reader=useReplyReadAloud(chatHistory.playback,{scope:selection||'new',preferenceKey:user.id,newlyCreatedScope:newlyCreatedVoiceScope.current});
 const paneReader={...reader,notice:null};
 const generalDraft=generalDrafts[selection]||{text:'',file:null,listening:false};
 function updateGeneralDraft(change:Partial<typeof generalDraft>){setGeneralDrafts(old=>({...old,[selection]:{...(old[selection]||{text:'',file:null,listening:false}),...change}}))}
 const entryKey=session?.agentKey||selection;
 const room=rooms.find(r=>'room:'+r.id===selection),target=targets.find(t=>t.key===selection);
 const pins=[...new Set([entryKey,...room?.productKeys??[],...favorites,...sessions.map(c=>c.agentKey)]
  .filter(k=>k.startsWith('service:')&&!k.startsWith('service:platform:')))].slice(0,32);
 useProductPage(store,!marketEnabled&&!picker&&pins.length?{kind:'service',keys:pins}:undefined);
 const canLeaveRequest=()=>!modelBusy||window.confirm('当前回复会继续在后台生成，返回会话后可查看。是否离开？');
 useEffect(()=>{if(!modelBusy||!leaveGuard)return;const guard=()=>window.confirm('当前回复会继续在后台生成，返回会话后可查看。是否离开？');leaveGuard.current=guard;return()=>{if(leaveGuard.current===guard)leaveGuard.current=null}},[modelBusy,leaveGuard]);
 useEffect(()=>{if(!modelBusy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[modelBusy]);
 function leaveNewDraft(){
  if(selection||(!hasNewContent&&!newListening))return true;
  if(!window.confirm('当前新会话有未发送内容。切换会话将清空这些内容，是否继续？'))return false;
  setNewDraft('');setNewFile(null);setFocusNew(n=>n+1);setNewListening(false);return true;
 }
 function activate(key:string,keepFilter=false,guarded=false){if(key!==selection&&!guarded&&(!canLeaveRequest()||!leaveNewDraft()))return false;freshWorkspace.current=false;newlyCreatedVoiceScope.current=undefined;setSelection(key);if(key)setSelected(old=>[key,...old.filter(k=>k!==key)]);if(!keepFilter){setFavoritesOnly(false);setQuery('')}setNotice('');setShowHelp(false);setShowMembers(false);setMobileListOpen(false);return true}
 function newConversation(){
  if(!canLeaveRequest())return;
  if((hasNewContent||newListening)&&!window.confirm('当前新会话有未发送内容，是否清空并重新开始？'))return;
  setSchoolDraftAvatarId(undefined);freshWorkspace.current=true;newlyCreatedVoiceScope.current=undefined;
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
  if(opened.length){if(hasNewContent){const key=opened[0];if(key.startsWith('room:'))drafts.rooms.set(key.slice(5),{text:newDraft,file:newFile||undefined});else if(key.startsWith('thread:'))drafts.products.set(key.slice(7),{text:newDraft,product:'',file:newFile||undefined});setTransferredDraft({key,text:newDraft});setNewDraft('');setNewFile(null)}freshWorkspace.current=false;setSelection(opened[0]);setSelected(old=>[...new Set([...opened,...old])]);setFavoritesOnly(false);setQuery('');setNotice('');setShowHelp(false);setMobileListOpen(false)}
  else setNotice('所选对象已不可用，请重新选择。');
  setPicker(null);
 }
 function confirmPersonalAvatar(avatar:Avatar){
  if(!canLeaveRequest()||!leaveNewDraft())return;
  if(store.school){
   if(!avatar.school){setNotice('该分身尚未保存到校园服务。');return}
   const existing=generalChats(store,user).find(c=>!c.archivedAt&&c.schoolAvatarId===avatar.school!.avatarId);
   if(existing){activate(generalKey(existing.id),false,true);setSchoolDraftAvatarId(undefined)}
   else{setSelection('');setSchoolDraftAvatarId(avatar.id);setFocusNew(n=>n+1);setNewDraft('');setNewFile(null);freshWorkspace.current=true;setMobileListOpen(false)}
   setPicker(null);return;
  }
  const result=startPersonalAvatarChat(store,user,avatar.id);
  if(!result){setNotice('个人分身不可用，请刷新后重试。');setPicker(null);return}
  setStore(result.store);freshWorkspace.current=false;
  const key=generalKey(result.id);
  setGeneralDrafts(old=>old[key]?old:{...old,[key]:{text:'',file:null,listening:false}});
  setSelection(key);setSelected(old=>[key,...old.filter(k=>k!==key)]);
  setFavoritesOnly(false);setQuery('');setNotice('');setShowHelp(false);setMobileListOpen(false);setPicker(null);
 }
 useEffect(()=>{
  if(initialAvatarId===undefined)return;
  const avatar=personalAvatars.find(item=>item.id===initialAvatarId);
  if(avatar)confirmPersonalAvatar(avatar);else setNotice('个人分身不可用，请重新选择。');
  onInitialAvatarHandled?.();
 },[initialAvatarId]);

 const byThread=new Map(sessions.map(c=>[threadKey(c.id),c])),byGeneral=new Map(generalChats(store,user).map(c=>[generalKey(c.id),c]));
 const byRoom=new Map(rooms.map(r=>['room:'+r.id,r])),byTarget=new Map(targets.map(t=>[t.key,t]));
 const recent=[...new Set([...selected,...sessions.map(c=>threadKey(c.id)),...generalChats(store,user).filter(c=>store.school||c.messages.length>0).map(c=>generalKey(c.id)),...rooms.filter(r=>r.messages.length||r.productKeys!==undefined).map(r=>'room:'+r.id),...favorites])].filter(k=>{
  const c=byThread.get(k),g=byGeneral.get(k);
  return byTarget.has(k)&&(!c||c.messages.length>0||selected.includes(k)||selection===k||favorites.includes(k)||drafts.products.has(c.id))&&
   (!favoritesOnly||favorites.includes(k))&&(showArchived||favoritesOnly||!(c?.archivedAt||g?.archivedAt));
 });
 const [query,setQuery]=useState('');
 const generalMatches=useChatMatches(store,user.id,query,'general'),marketMatches=useChatMatches(store,user.id,query,'market');
 const rows=recent.map(key=>{
  const t=byTarget.get(key)!;
  const c=byThread.get(key),r=byRoom.get(key);
  const g=byGeneral.get(key);
  const time=c?.updatedAt||g?.updatedAt||r?.messages.at(-1)?.time||r?.createdAt||'';
  const preview=g?.messages.filter(m=>m.role==='user').at(-1)?.text||r?.messages.at(-1)?.q||c?.messages.slice().reverse().find(m=>m.role==='用户')?.text||c?.messages.at(-1)?.text||t.detail||translate(t.kind);
  return {key,t,time,preview,matched:g&&generalMatches.data?.has(g.id)||c&&marketMatches.data?.has(c.id),archived:!!(c?.archivedAt||g?.archivedAt)};
 }).filter(r=>r.matched||(r.t.name+' '+r.preview+' '+r.t.kind).toLowerCase().includes(query.trim().toLowerCase()))
 .sort((a,b)=>b.time.localeCompare(a.time));
 const day=(time:string)=>{const d=new Date(time);if(!Number.isFinite(d.getTime()))return '历史会话';const now=new Date(),y=new Date();y.setDate(now.getDate()-1);return d.toDateString()===now.toDateString()?'今天':d.toDateString()===y.toDateString()?'昨天':d.toLocaleDateString('zh-CN',{year:'numeric',month:'numeric',day:'numeric'})};
 const directory=useChatDirectory(rows,JSON.stringify([user.id,query,showArchived,favoritesOnly]));
 const groups=[...new Set(directory.items.map(r=>day(r.time)))];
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
 <button type="button" className="chat-choose" onClick={()=>{
  if(newListening){setNotice('请先停止语音输入。');return}
  if(marketEnabled){
   if(!canLeaveRequest()||!leaveNewDraft())return;
   if(onBrowse)onBrowse();else window.location.assign('/?market');
   return;
  }
  setPicker('choose');
 }}><MessagesSquare size={17} aria-hidden="true"/>选择智能服务<ChevronRight className="chat-nav-chevron" size={14} aria-hidden="true"/></button>
 <button type="button" className="chat-choose chat-personal-avatar" onClick={()=>{if(newListening){setNotice('请先停止语音输入。');return}setPicker('personal-avatars')}}><MessagesSquare size={17} aria-hidden="true"/>选择个人分身<ChevronRight className="chat-nav-chevron" size={14} aria-hidden="true"/></button>
 </nav>
 <div className="chat-session-search"><Search size={15} aria-hidden="true"/><input type="search" aria-label={favoritesOnly?'搜索收藏':'搜索会话'} placeholder={favoritesOnly?'搜索收藏':'搜索会话'} value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="清除会话搜索" onClick={()=>setQuery('')}>×</button>}</div>
 {!favoritesOnly&&(sessions.some(c=>c.archivedAt)||generalChats(store,user).some(c=>c.archivedAt))&&<label className="chat-archive-filter"><input type="checkbox" checked={showArchived} onChange={e=>{setShowArchived(e.target.checked);if(!e.target.checked&&(session?.archivedAt||general?.archivedAt))setSelection('')}}/> 显示已归档</label>}
 <div className="chat-session-scroll">
 {favoritesOnly?<div className="chat-recent-heading"><h4>收藏的会话 <span>{favorites.filter(k=>targets.some(t=>t.key===k)).length}</span></h4><p>点击记录继续聊天</p></div>:<div className="chat-recent-heading"><h4>最近会话</h4><p>自动保存 · 点击继续</p></div>}
 <HistoryReadStatus {...generalMatches}/><HistoryReadStatus {...marketMatches}/>
 {groups.map(group=><div className="chat-session-group" key={group}><h4>{translate(group)}</h4>
 {directory.items.filter(r=>day(r.time)===group).map(r=><div className={'chat-session-row '+(selection===r.key?'active ':'')+(r.t.kind==='群聊'?'is-group':'')} role="group" aria-label={r.t.name} key={r.key}><button type="button" className="chat-session-open" aria-pressed={selection===r.key} onClick={()=>activate(r.key,favoritesOnly)}>
 <span className={'conversation-option-icon '+(r.t.image?'has-avatar':'')}>{r.t.image?<img src={r.t.image} alt=""/>:<TargetIcon kind={r.t.kind==='群聊'?'群聊':r.t.category||'学习辅导'}/>}</span>
 <span className="chat-session-copy"><b>{r.t.name}</b>{r.archived&&<span className="chat-group-label chat-archived-label">已归档</span>}{r.t.kind==='群聊'&&<span className="chat-group-label chat-kind-label">{rooms.find(g=>'room:'+g.id===r.key)?.origin==='class'||rooms.find(g=>'room:'+g.id===r.key)?.productKeys!==undefined?'小组讨论':'群聊'}</span>}<small>{r.preview}</small></span>
 {r.time&&Number.isFinite(new Date(r.time).getTime())&&<time className="chat-session-time" dateTime={r.time}>{day(r.time)==='今天'?new Date(r.time).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit',hour12:false}):new Date(r.time).toLocaleDateString(document.documentElement.lang,{month:'2-digit',day:'2-digit'})}</time>}
 </button><button type="button" className="chat-row-favorite" disabled={modelBusy} aria-label={favorites.includes(r.key)?'取消收藏':'收藏会话'} aria-pressed={favorites.includes(r.key)} onClick={()=>favorite(r.key)}>{favorites.includes(r.key)?'★':'☆'}</button></div>)}</div>)}
 {directory.status}
 {!generalMatches.loading&&!marketMatches.loading&&!rows.length&&<div className="chat-list-empty" role="status"><MessageSquareText size={21} aria-hidden="true"/><b>{query?'没有匹配的会话':favoritesOnly?'暂无收藏会话':'暂无最近会话'}</b><span>{query?'试试其他关键词':favoritesOnly?'在会话旁点击星标即可收藏':'发送消息后会显示在这里'}</span></div>}
 </div></div>
 <div className="chat-workspace-pane">
 <div className="chat-pane-head"><span className={'conversation-option-icon '+((target?.image||general?.avatarId!==undefined)?'has-avatar':'')}>{general?.avatarId!==undefined&&store.personal[user.id]?.avatars.find(a=>a.id===general.avatarId)?.image?<img src={store.personal[user.id]?.avatars.find(a=>a.id===general.avatarId)?.image} alt=""/>:target?.image?<img src={target.image} alt=""/>:<TargetIcon kind={room?'群聊':target?.category||'学习辅导'}/>}</span>
 <div><h3>{!selection&&schoolDraftAvatarId!==undefined?(draftPersona?.name||'个人分身不可用'):general?.avatarId!==undefined?store.personal[user.id]?.avatars.find(a=>a.id===general.avatarId)?.name||general.title:general||!target&&!room?translate('智能对话'):target?.name||'聊天窗口'}</h3>{general&&<p>{general.avatarId===undefined?'智能对话':'个人分身对话 · 按实际 Token 计费'}</p>}{!general&&target&&<p>{room?'授权群聊':target.available?(target.detail||target.kind):'历史记录 · 仅供查看'}</p>}</div>
 {(general||!target&&!room)&&<ConversationVoiceControls reader={reader}/>}
 {target&&entryKey.startsWith('service:')&&<div ref={setMarketVoiceHost} className="chat-pane-voice-slot"/>}
 {target&&selection&&<button type="button" className="chat-favorite-current" disabled={modelBusy} aria-label={favorites.includes(selection)?'取消收藏当前会话':'收藏当前会话'} aria-pressed={favorites.includes(selection)} onClick={()=>favorite(selection)}>{favorites.includes(selection)?'★ 已收藏':'☆ 收藏'}</button>}
 {room&&<button type="button" className="chat-members-button" onClick={()=>setShowMembers(true)}>{room.canManage&&user.role==='学生端'?'成员管理':'查看成员'}</button>}
 {session&&!session.archivedAt&&<details className="chat-session-actions"><summary>会话管理</summary><div><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setPicker('rename')}}>重命名</button><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setStore(s=>updateMarketConversation(s,{userId:user.id},session.id,{archived:true}));setSelection('');setNotice('会话已归档，可通过显示已归档查看。')}}>归档会话</button></div></details>}
 {general&&!general.archivedAt&&<details className="chat-session-actions"><summary>会话管理</summary><div><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setPicker('rename')}}>重命名</button><button type="button" disabled={modelBusy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');if(store.school)return void preference(selection,{archived:true});setStore(s=>updateGeneralChat(s,user,general.id,{archived:true}));setSelection('');setNotice('会话已归档，可通过显示已归档查看。')}}>归档会话</button></div></details>}
 {general?.archivedAt&&<button type="button" onClick={()=>store.school?void preference(selection,{archived:false}):setStore(s=>updateGeneralChat(s,user,general.id,{archived:false}))}>恢复会话</button>}
 </div>
 {reader.notice&&<VoiceNotice key={reader.notice.kind} notice={reader.notice} onDismiss={reader.dismissNotice}/>}
 {notice&&<p role="alert">{notice}</p>}
   {room?<><div ref={log} className="home-chat-history home-room-history" role="log" aria-label="群聊记录">{room.messages.length?room.messages.map(m=>{const sender=store.users.find(u=>u.id===m.senderId),senderName=room.people.find(p=>p.id===m.senderId)?.name||sender?.name||'成员',replyImage=m.serviceReply&&(marketEntries(store,platform).find(e=>e.key===m.serviceReply?.serviceKey||e.name===m.serviceReply?.name)?.image||room.agentViews.find(a=>a.name===m.serviceReply?.name)?.image||platform.find(a=>a.name===m.serviceReply?.name)?.image);return <Fragment key={m.id}><div className={'home-room-message '+(m.senderId===user.id?'own':'')}><div className="home-room-sender"><ProfilePhoto className="home-room-avatar" photo={sender?.profilePhoto} name={senderName}/><span className="home-room-sender-name">{senderName}</span></div><div className="home-room-message-content"><div className="home-room-message-meta"><time dateTime={m.time}>{new Date(m.time).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit',hour12:false})}</time></div><div className="home-room-bubble">{m.q}{m.attachment&&<AttachmentView attachment={m.attachment}/>}</div></div></div>{m.serviceReply&&<RoomServiceReply message={m} fallbackImage={replyImage}/>}</Fragment>}):<p className="home-chat-empty">群聊暂无消息，发送第一条消息开始交流。</p>}</div>
 <RoomComposer key={room.id} store={store} user={user} platform={platform} setStore={setStore} roomId={room.id} drafts={drafts.rooms} onBusyChange={setModelBusy}/></>:
 general?<GeneralConversationPane history={chatHistory} reader={paneReader} key={general.id} store={store} user={user} setStore={setStore} id={general.id} personaAvatar={general.avatarId===undefined?undefined:store.personal[user.id]?.avatars.find(a=>a.id===general.avatarId)} onBusyChange={setModelBusy} onCreated={()=>{}} onSaveResponse={store.school||general.avatarId===undefined?undefined:queueAvatarKnowledgeSave} draft={generalDraft.text} setDraft={text=>updateGeneralDraft({text})} file={generalDraft.file} setFile={file=>updateGeneralDraft({file})} listening={generalDraft.listening} setListening={listening=>updateGeneralDraft({listening})}/>:
 target?<div className="conversation-home-market"><MarketConversation key={selection} initialText={transferredDraft?.key===selection?transferredDraft.text:undefined} drafts={drafts.products} store={store} setStore={setStore} platform={platform} principal={{userId:user.id}} entryKey={entryKey} sessionId={session?.id} onBusyChange={setModelBusy} hideFeedback embeddedWorkspace managedPlatform={target.kind==='资源商品'||entryKey.startsWith('service:')} voiceControlsHost={marketVoiceHost}/></div>:
 <GeneralConversationPane reader={paneReader} key={'fresh:'+focusNew} personaAvatar={draftPersona} personaRequired={schoolDraftAvatarId!==undefined} focusOnMount store={store} user={user} setStore={setStore} onBusyChange={setModelBusy} onCreated={(id,remaining)=>{setSchoolDraftAvatarId(undefined);freshWorkspace.current=false;const key=generalKey(id);newlyCreatedVoiceScope.current=key;setGeneralDrafts(old=>({...old,[key]:{...remaining,listening:false}}));setNewDraft('');setNewFile(null);setSelection(key);setSelected(old=>[key,...old.filter(k=>k!==key)]);setNotice('')}} draft={newDraft} setDraft={setNewDraft} file={newFile} setFile={setNewFile} listening={newListening} setListening={setNewListening}/>}
 </div></div>
 {picker==='rename'&&(session||general)?<RenameConversation key={(session||general)!.id} session={(session||general)!} onClose={()=>setPicker(null)} onSave={title=>{if(store.school&&general)return void preference(selection,{title});if(session)setStore(s=>updateMarketConversation(s,{userId:user.id},session.id,{title}));else if(general)setStore(s=>updateGeneralChat(s,user,general.id,{title}));setPicker(null)}}/>:(picker==='create-group'||picker==='edit-group'&&room)?<TeacherDiscussionCreate key={picker==='edit-group'?room?.id:'new'} room={picker==='edit-group'?room:undefined} store={store} user={user} platform={platform} setStore={setStore} onClose={()=>setPicker(null)} onExisting={()=>setPicker('groups')} onBeforeCreate={()=>canLeaveRequest()&&leaveNewDraft()} onCreated={id=>{activate('room:'+id,false,true);setPicker(null)}}/>:picker==='groups'?<TeachingGroupPicker store={store} user={user} rooms={rooms} onClose={()=>setPicker(null)} onOpen={id=>{if(activate('room:'+id))setPicker(null)}} onManage={user.role==='教师端'&&onManageGroups?()=>{setPicker(null);onManageGroups()}:undefined} onCreate={()=>setPicker('create-group')}/>:picker==='personal-avatars'?<PersonalAvatarPicker avatars={personalAvatars} initialId={general?.avatarId} onClose={()=>setPicker(null)} onConfirm={confirmPersonalAvatar}/>:picker==='choose'&&<TargetPicker store={store} targets={targets} categories={enabledServiceCategories(store)} resourcesOnly={user.role==='教师端'} onClose={()=>setPicker(null)} onConfirm={confirm} onBrowse={onBrowse?()=>{if(newListening){setNotice('请先停止语音输入。');return}setPicker(null);onBrowse()}:undefined}/>}
 {showMembers&&room&&<GroupMembersDialog key={room.id} busy={modelBusy} onExited={()=>{setShowMembers(false);setSelection('');setNotice('小组会话已关闭或退出。')}} room={room} store={store} user={user} platform={platform} setStore={setStore} onEdit={room.canManage&&room.productKeys!==undefined?()=>{setShowMembers(false);setPicker('edit-group')}:undefined} onClose={()=>setShowMembers(false)}/>}
 {knowledgeSaveDraft&&<div className="conversation-dialog-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setKnowledgeSaveDraft(null)}}><div className="conversation-dialog" role="dialog" aria-modal="true" aria-labelledby="avatar-knowledge-save-title"><div className="conversation-dialog-head"><div><h2 id="avatar-knowledge-save-title">补充到分身知识库</h2><p>确认后的回复会成为该分身可检索的知识，不会改动模型参数。</p></div><button type="button" aria-label="关闭" onClick={()=>setKnowledgeSaveDraft(null)}>×</button></div><label className="field">目标知识库<select value={knowledgeSaveDraft.baseId} onChange={event=>setKnowledgeSaveDraft(current=>current?{...current,baseId:event.target.value}:current)}>{avatarKnowledgeBases.map(base=><option key={base.id} value={base.id}>{base.name}</option>)}</select></label><div className="conversation-knowledge-save-preview"><b>问题</b><p>{knowledgeSaveDraft.prompt}</p><b>确认答案</b><p>{knowledgeSaveDraft.answer}</p></div><div className="conversation-dialog-actions"><span>保存后该分身即可检索这条内容</span><button type="button" onClick={()=>setKnowledgeSaveDraft(null)}>取消</button><button type="button" className="primary" disabled={!avatarKnowledgeBases.some(base=>base.id===knowledgeSaveDraft.baseId)} onClick={saveAvatarKnowledge}>保存到知识库</button></div></div></div>}
 </section>;
}
