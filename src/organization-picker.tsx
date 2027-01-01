import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {CSSProperties} from 'react';
import type {Store} from './identity';
import {organizationStatus} from './identity';
import {organizationPath,organizationPathItems,organizationTreeRows} from './organization-tree';
import {translate} from './i18n';
import './organization-picker.css';

type Props={store:Store;value:string;onChange:(id:string)=>void;label:string;allowAll?:boolean;disabled?:boolean;allowedIds?:string[];portal?:boolean};
export function OrganizationPicker({store,value,onChange,label,allowAll=false,disabled=false,allowedIds,portal=false}:Props){
 const [open,setOpen]=useState(false),[query,setQuery]=useState('');
 const [popoverStyle,setPopoverStyle]=useState<CSSProperties>();
 const rows=useMemo(()=>organizationTreeRows(store),[store]);
 const [collapsed,setCollapsed]=useState<string[]>(()=>{
  if(rows.length<=30)return [];
  const selected=new Set(organizationPathItems(store,value).map(o=>o.id));
  return rows.filter(r=>r.depth>=1&&!selected.has(r.org.id)).map(r=>r.org.id);
 });
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),search=useRef<HTMLInputElement>(null),popover=useRef<HTMLDivElement>(null);
 const term=query.trim().toLowerCase();
 const tree=useMemo(()=>{
  const allowed=allowedIds?new Set(allowedIds):null,include=new Set<string>(),ancestors:typeof rows=[];
  const children=new Set<string>();
  for(const row of rows){
   ancestors.length=row.depth;ancestors.push(row);
   if(row.parentId)children.add(row.parentId);
   if(!allowed||allowed.has(row.org.id))for(const a of ancestors)include.add(a.org.id);
  }
  const visible:typeof rows=[],openAtDepth:boolean[]=[];
  const closed=new Set(collapsed),names:string[]=[];
  for(const row of rows){
   names.length=row.depth;names.push(row.org.name);
   const path=term?names.join(' / '):'';
   const show=include.has(row.org.id)&&(term?path.toLowerCase().includes(term)||row.org.id.toLowerCase().includes(term):row.depth===0||openAtDepth[row.depth-1]);
   if(show)visible.push(row);
   openAtDepth[row.depth]=show&&!closed.has(row.org.id);openAtDepth.length=row.depth+1;
  }
  return {visible,children,allowed};
 },[rows,store,allowedIds,collapsed,term]);
 useEffect(()=>{
  if(!open)return;
  search.current?.focus();
  function position(){
   if(!portal||!trigger.current)return;
   const rect=trigger.current.getBoundingClientRect(),spaceBelow=window.innerHeight-rect.bottom-12,spaceAbove=rect.top-12,opensAbove=spaceBelow<230&&spaceAbove>spaceBelow,available=Math.max(120,Math.min(320,opensAbove?spaceAbove:spaceBelow)),width=Math.min(Math.max(rect.width,300),window.innerWidth-16),left=Math.max(8,Math.min(rect.left,window.innerWidth-width-8));
   setPopoverStyle({position:'fixed',zIndex:10000,left,top:opensAbove?Math.max(8,rect.top-available-5):rect.bottom+5,width,maxHeight:available});
  }
  function outside(e:PointerEvent){const target=e.target as Node;if(!root.current?.contains(target)&&!popover.current?.contains(target)){setOpen(false);setQuery('')}}
  position();
  document.addEventListener('pointerdown',outside);window.addEventListener('resize',position);window.addEventListener('scroll',position,true);
  return()=>{document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true)};
 },[open,portal]);
 function close(focus=false){setOpen(false);setQuery('');if(focus)trigger.current?.focus()}
 function pick(id:string){onChange(id);close(true)}
 const {visible,children,allowed}=tree;
 const menu=<div className="org-picker-popover" role={portal?'dialog':undefined} aria-label={portal?translate(label):undefined} data-escape-scope={open?'open':undefined} onKeyDown={e=>{
  if(!portal)return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);return}
  if(e.key!=='Tab')return;
  const items=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled),button:not(:disabled)')).filter(el=>el.getClientRects().length>0);
  if(items.length&&((!e.shiftKey&&document.activeElement===items.at(-1))||(e.shiftKey&&document.activeElement===items[0]))){e.preventDefault();items[e.shiftKey?items.length-1:0].focus()}
 }} ref={popover} style={portal?popoverStyle:undefined}>
  <input ref={search} aria-label={translate('搜索组织')} placeholder={translate('搜索组织名称或路径')} value={query} onChange={e=>setQuery(e.target.value)}/>
  <div className="org-picker-options" style={portal&&popoverStyle?{maxHeight:Math.max(70,(Number(popoverStyle.maxHeight)||240)-65)}:undefined}>
   {allowAll&&!term&&<button type="button" className={'org-picker-option'+(!value?' selected':'')} onClick={()=>pick('')}>{translate('全部组织')}</button>}
   {visible.map(({org,depth})=>{
    const hasChildren=children.has(org.id),inactive=organizationStatus(org)!=='启用';
    return <div className="org-picker-row" key={org.id} style={{paddingInlineStart:Math.min(depth,10)*14}}>
     {hasChildren&&!term?<button type="button" className="org-picker-expand" aria-label={translate(collapsed.includes(org.id)?'展开组织':'收起组织')+' '+org.name} aria-expanded={!collapsed.includes(org.id)} onClick={()=>setCollapsed(v=>v.includes(org.id)?v.filter(id=>id!==org.id):[...v,org.id])}>{collapsed.includes(org.id)?'▸':'▾'}</button>:<span className="org-picker-spacer"/>}
     <button type="button" className={'org-picker-option'+(value===org.id?' selected':'')} disabled={!!allowed&&!allowed.has(org.id)||inactive&&!allowAll&&value!==org.id} onClick={()=>pick(org.id)}>{org.name}{inactive&&<small> · {translate('停用')}</small>}</button>
    </div>
   })}
   {!visible.length&&<p className="org-picker-empty">{translate('没有匹配的组织')}</p>}
  </div>
 </div>;
 return <div className="org-picker" ref={root} data-escape-scope={open?'open':undefined} onBlur={e=>{const target=e.relatedTarget as Node|null;if(open&&target&&!e.currentTarget.contains(target)&&!popover.current?.contains(target))close()}} onKeyDown={e=>{if(e.key==='Escape'&&open){e.stopPropagation();close(true)}}}>
  <button ref={trigger} type="button" className="org-picker-trigger" aria-label={translate(label)} title={value?organizationPath(store,value):undefined} aria-expanded={open} disabled={disabled} onClick={()=>{
   if(!open&&value){const path=new Set(organizationPathItems(store,value).map(o=>o.id));setCollapsed(old=>old.filter(id=>!path.has(id)))}
   setOpen(!open);setQuery('');
  }}>
   <span>{value?organizationPath(store,value)||translate('请选择组织'):allowAll?translate('全部组织'):translate('请选择组织')}</span><span aria-hidden="true">⌄</span>
  </button>
  {open&&(portal?createPortal(menu,document.body):menu)}
 </div>;
}
