import {useEffect,useId,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import type {Store} from './identity';
import {useChatMatches,useChatDirectory} from './chat-history';
import {HistoryReadStatus} from './history-list';
import {Archive,ArrowRight,MessageSquare,MessageSquareText,Plus,Search,X} from 'lucide-react';
import './visitor-conversation.css';
import type {MarketConversation,MarketEntry} from './market-conversations';

function dayGroup(value:string){
 const date=new Date(value),today=new Date(),yesterday=new Date(today);
 yesterday.setDate(today.getDate()-1);
 if(date.toDateString()===today.toDateString())return '今天';
 if(date.toDateString()===yesterday.toDateString())return '昨天';
 return '更早';
}
export function VisitorConversationEmpty({unavailable,hasHistory,onBrowse}:{unavailable:boolean;hasHistory:boolean;onBrowse:()=>void}){
 return <div className="visitor-conversation-empty">
  <div className="visitor-conversation-empty-content">
   <span className="visitor-conversation-empty-icon" aria-hidden="true"><MessageSquareText size={26} strokeWidth={1.7}/></span>
   <h2>{unavailable?'资源已不可用':hasHistory?'选择会话继续':'开启新会话'}</h2>
   <p>{unavailable?'该资源可能已下架或授权已失效，可前往资源广场选择其他服务。':hasHistory?'从会话列表继续交流，或前往资源广场选择智能服务。':'从资源广场选择智能服务，开始你的第一次对话。'}</p>
   <button type="button" className="visitor-conversation-browse" onClick={onBrowse}>浏览资源广场 <ArrowRight size={16} aria-hidden="true"/></button>
  </div>
 </div>;
}
export function VisitorSessionList({store,sessions,entries,query,onQuery,selectedId,onSelect,onUpdate,onNew,canNew,feedback,failure}:{store:Store;failure?:()=>void;feedback?:ReactNode;sessions:MarketConversation[];entries:MarketEntry[];query:string;onQuery:(q:string)=>void;selectedId?:string;onSelect:(c:MarketConversation)=>void;onUpdate:(id:string,change:{title?:string;archived?:boolean})=>Promise<boolean>|void;onNew?:()=>void;canNew:boolean}){
 const [archived,setArchived]=useState(false),[editing,setEditing]=useState(''),[title,setTitle]=useState(''),[menu,setMenu]=useState('');
 const root=useRef<HTMLElement>(null),bodyId=useId();
 const [expanded,setExpanded]=useState(()=>!window.matchMedia('(max-width:760px)').matches);
 useEffect(()=>{
  if(!menu)return;
  const outside=(e:PointerEvent)=>{if(!(e.target as Element).closest('.market-session-menu, .market-session-menu-trigger'))setMenu('')};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMenu('');root.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()}};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)};
 },[menu]);
 const matches=useChatMatches(store,sessions[0]?.principalId,query,'market');
 const rows=sessions.filter(c=>!!c.archivedAt===archived).map(c=>{
  const entry=entries.find(e=>e.key===c.agentKey),resource=entry?.name||'已下架资源';
  const name=c.title||resource,summary=c.messages.filter(m=>m.role==='用户').at(-1)?.text||'尚未发送消息';
  return {c,name,resource,image:entry?.image,summary};
 }).filter(r=>matches.data?.has(r.c.id)||(r.name+' '+r.resource).toLowerCase().includes(query.trim().toLowerCase()))
  .sort((a,b)=>Date.parse(b.c.updatedAt)-Date.parse(a.c.updatedAt));
 const directory=useChatDirectory(rows,JSON.stringify([sessions[0]?.principalId,query,archived]));
 return <aside ref={root} className="market-session-list" aria-label="会话列表"><div className="market-list-heading"><h2>会话列表</h2><button className="market-list-toggle" type="button" aria-expanded={expanded} aria-controls={bodyId} onClick={()=>setExpanded(!expanded)}>{expanded?'收起列表':'展开列表'}</button></div>
  <div id={bodyId} className={'market-list-body '+(expanded?'expanded':'collapsed')}>
  {onNew&&(canNew||sessions.length>0)&&<button className="market-new-session" type="button" title={canNew?'为当前资源新建会话':'从资源广场选择会话对象'} onClick={()=>{setArchived(false);setEditing('');setExpanded(false);onNew()}}><Plus size={16} aria-hidden="true"/> 新建会话</button>}
  <div className="market-session-search"><Search size={16} aria-hidden="true"/><input aria-label="搜索会话" placeholder="搜索会话或内容" value={query} onChange={e=>onQuery(e.target.value)}/>{query&&<button className="market-search-clear" type="button" aria-label="清除搜索" onClick={()=>onQuery('')}><X size={15}/></button>}</div>
  <div className="market-session-tabs" aria-label="会话状态">
   <button type="button" aria-pressed={!archived} onClick={()=>{setArchived(false);setEditing('');setMenu('')}}><MessageSquare size={15} aria-hidden="true"/>最近会话</button>
   <button type="button" aria-pressed={archived} onClick={()=>{setArchived(true);setEditing('');setMenu('')}}><Archive size={15} aria-hidden="true"/>已归档</button>
  </div>
  {(['今天','昨天','更早'] as const).map(group=>{const items=directory.items.filter(r=>dayGroup(r.c.updatedAt)===group);return items.length>0&&<section key={group} className="market-session-group"><h3>{group}</h3>{items.map(({c,name,summary,image})=><div className="market-session-item" key={c.id}>
   {editing===c.id?<form className="market-session-edit" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();setEditing('')}}} onSubmit={async e=>{e.preventDefault();if(title.trim()&&await onUpdate(c.id,{title})!==false)setEditing(active=>active===c.id?'':active)}}><input aria-label="会话名称" autoFocus maxLength={60} value={title} onChange={e=>setTitle(e.target.value)}/><button disabled={!title.trim()}>保存</button><button type="button" onClick={()=>setEditing('')}>取消</button></form>:<>
   <button type="button" aria-current={selectedId===c.id?'true':undefined} className={selectedId===c.id?'selected':''} onClick={()=>{setMenu('');setExpanded(false);onSelect(c)}}>
    <span className={'market-session-icon '+(image?'has-avatar':'')} aria-hidden="true">{image?<img src={image} alt=""/>:<MessageSquare size={15}/>}</span><span className="market-session-copy"><b>{name}</b><small>{summary}</small>
    <time dateTime={c.updatedAt}>{group==='更早'?new Date(c.updatedAt).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'}):new Date(c.updatedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}</time></span>
   </button>
   <button className="market-session-menu-trigger" type="button" aria-label={name+'的会话操作'} aria-expanded={menu===c.id} onClick={()=>setMenu(menu===c.id?'':c.id)}>⋯</button>
   {menu===c.id&&<div className="market-session-menu">
    <button type="button" onClick={()=>{setTitle(name);setEditing(c.id);setMenu('')}}>重命名</button>
    <button type="button" onClick={()=>{if(archived||window.confirm('归档此会话？历史记录和计费记录将保留。')){onUpdate(c.id,{archived:!archived});setMenu('')}}}>{archived?'恢复会话':'归档'}</button>
   </div>}</>}
  </div>)}</section>})}
  {directory.status}<HistoryReadStatus {...(failure?{failed:true,retry:failure,loading:false}:matches)}/>
  {!matches.loading&&!rows.length&&<div className="market-list-empty"><MessageSquare size={20} aria-hidden="true"/><p>{query?'没有匹配的会话':archived?'暂无归档会话':'暂无会话记录'}</p><small>{query?'试试其他关键词。':archived?'归档的会话会显示在这里。':'开始对话后，记录会自动保存。'}</small></div>}
  </div>
  {feedback&&<div className="market-sidebar-feedback">{feedback}</div>}
 </aside>;
}
