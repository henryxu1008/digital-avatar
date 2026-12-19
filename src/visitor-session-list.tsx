import {useEffect,useId,useRef,useState} from 'react';
import type {MarketConversation,MarketEntry} from './market-conversations';

function dayGroup(value:string){
 const date=new Date(value),today=new Date(),yesterday=new Date(today);
 yesterday.setDate(today.getDate()-1);
 if(date.toDateString()===today.toDateString())return '今天';
 if(date.toDateString()===yesterday.toDateString())return '昨天';
 return '更早';
}
export function VisitorSessionList({sessions,entries,query,onQuery,selectedId,onSelect,onUpdate,onNew,canNew}:{sessions:MarketConversation[];entries:MarketEntry[];query:string;onQuery:(q:string)=>void;selectedId?:string;onSelect:(c:MarketConversation)=>void;onUpdate:(id:string,change:{title?:string;archived?:boolean})=>void;onNew?:()=>void;canNew:boolean}){
 const [archived,setArchived]=useState(false),[editing,setEditing]=useState(''),[title,setTitle]=useState(''),[menu,setMenu]=useState('');
 const root=useRef<HTMLElement>(null),bodyId=useId();
 const [expanded,setExpanded]=useState(!selectedId&&!canNew);
 useEffect(()=>{
  if(!menu)return;
  const outside=(e:PointerEvent)=>{if(!(e.target as Element).closest('.market-session-menu, .market-session-menu-trigger'))setMenu('')};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMenu('');root.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()}};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)};
 },[menu]);
 const rows=sessions.filter(c=>!!c.archivedAt===archived).map(c=>{
  const resource=entries.find(e=>e.key===c.agentKey)?.name||'已下架资源';
  const name=c.title||resource,summary=c.messages.filter(m=>m.role==='用户').at(-1)?.text||'尚未发送消息';
  return {c,name,resource,summary};
 }).filter(r=>(r.name+' '+r.resource+' '+r.c.messages.map(m=>m.text).join(' ')).toLowerCase().includes(query.trim().toLowerCase()))
  .sort((a,b)=>Date.parse(b.c.updatedAt)-Date.parse(a.c.updatedAt));
 return <aside ref={root} className="market-session-list"><div className="market-list-heading"><h2>我的会话</h2><button className="market-list-toggle" type="button" aria-expanded={expanded} aria-controls={bodyId} onClick={()=>setExpanded(!expanded)}>{expanded?'收起列表':'展开列表'}</button></div>
  <div id={bodyId} className={'market-list-body '+(expanded?'expanded':'collapsed')}>
  {onNew&&canNew&&<button className="market-new-session" type="button" title="为当前资源新建对话" onClick={()=>{setArchived(false);setEditing('');setExpanded(false);onNew()}}><span aria-hidden="true">＋</span> 新建对话</button>}
  <label className="market-session-search"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input aria-label="搜索会话" placeholder="搜索会话" value={query} onChange={e=>onQuery(e.target.value)}/></label>
  <button className="market-archive-filter" type="button" aria-pressed={archived} onClick={()=>{setArchived(!archived);setEditing('');setMenu('')}}>{archived?'返回最近会话':'归档会话'}</button>
  {(['今天','昨天','更早'] as const).map(group=>{const items=rows.filter(r=>dayGroup(r.c.updatedAt)===group);return items.length>0&&<section key={group} className="market-session-group"><h3>{group}</h3>{items.map(({c,name,summary})=><div className="market-session-item" key={c.id}>
   {editing===c.id?<form className="market-session-edit" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();setEditing('')}}} onSubmit={e=>{e.preventDefault();if(title.trim()){onUpdate(c.id,{title});setEditing('')}}}><input aria-label="会话名称" autoFocus maxLength={60} value={title} onChange={e=>setTitle(e.target.value)}/><button disabled={!title.trim()}>保存</button><button type="button" onClick={()=>setEditing('')}>取消</button></form>:<>
   <button type="button" aria-current={selectedId===c.id?'true':undefined} className={selectedId===c.id?'selected':''} onClick={()=>{setMenu('');setExpanded(false);onSelect(c)}}>
    <span className="market-session-icon" aria-hidden="true">▤</span><span className="market-session-copy"><b>{name}</b><small>{summary}</small></span>
    <time dateTime={c.updatedAt}>{group==='更早'?new Date(c.updatedAt).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'}):new Date(c.updatedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}</time>
   </button>
   <button className="market-session-menu-trigger" type="button" aria-label={name+'的会话操作'} aria-expanded={menu===c.id} onClick={()=>setMenu(menu===c.id?'':c.id)}>⋯</button>
   {menu===c.id&&<div className="market-session-menu">
    <button type="button" onClick={()=>{setTitle(name);setEditing(c.id);setMenu('')}}>重命名</button>
    <button type="button" onClick={()=>{if(archived||window.confirm('归档此会话？历史记录和计费记录将保留。')){onUpdate(c.id,{archived:!archived});setMenu('')}}}>{archived?'恢复会话':'归档'}</button>
   </div>}</>}
  </div>)}</section>})}
  {!rows.length&&<p className="visitor-section-hint">{query?'没有匹配的会话':archived?'暂无归档会话':'暂无会话'}</p>}
  {query&&<button className="market-clear-search" type="button" onClick={()=>onQuery('')}>清除搜索</button>}
  </div>
 </aside>;
}
