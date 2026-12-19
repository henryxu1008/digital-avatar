import {useEffect,useRef,useState} from 'react';
import type {Store} from './identity';
import {organizationStatus} from './identity';
import {organizationPath,organizationPathItems,organizationTreeRows} from './organization-tree';
import {translate} from './i18n';
import './organization-picker.css';

type Props={store:Store;value:string;onChange:(id:string)=>void;label:string;allowAll?:boolean;disabled?:boolean};
export function OrganizationPicker({store,value,onChange,label,allowAll=false,disabled=false}:Props){
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[collapsed,setCollapsed]=useState<string[]>([]);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),search=useRef<HTMLInputElement>(null);
 const rows=organizationTreeRows(store),term=query.trim().toLowerCase();
 useEffect(()=>{
  if(!open)return;
  search.current?.focus();
  function outside(e:PointerEvent){if(!root.current?.contains(e.target as Node)){setOpen(false);setQuery('')}}
  document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);
 },[open]);
 function close(focus=false){setOpen(false);setQuery('');if(focus)trigger.current?.focus()}
 function pick(id:string){onChange(id);close(true)}
 const visible=rows.filter(({org})=>term?organizationPath(store,org.id).toLowerCase().includes(term)||org.id.toLowerCase().includes(term):!organizationPathItems(store,org.id).slice(0,-1).some(o=>collapsed.includes(o.id)));
 return <div className="org-picker" ref={root} data-escape-scope={open?'open':undefined} onBlur={e=>{if(open&&e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget as Node))close()}} onKeyDown={e=>{if(e.key==='Escape'&&open){e.stopPropagation();close(true)}}}>
  <button ref={trigger} type="button" className="org-picker-trigger" aria-label={translate(label)} title={value?organizationPath(store,value):undefined} aria-expanded={open} disabled={disabled} onClick={()=>{setOpen(!open);setQuery('')}}>
   <span>{value?organizationPath(store,value)||translate('请选择组织'):allowAll?translate('全部组织'):translate('请选择组织')}</span><span aria-hidden="true">⌄</span>
  </button>
  {open&&<div className="org-picker-popover">
   <input ref={search} aria-label={translate('搜索组织')} placeholder={translate('搜索组织名称或路径')} value={query} onChange={e=>setQuery(e.target.value)}/>
   <div className="org-picker-options">
    {allowAll&&!term&&<button type="button" className={'org-picker-option'+(!value?' selected':'')} onClick={()=>pick('')}>{translate('全部组织')}</button>}
    {visible.map(({org,depth})=>{
     const children=rows.some(r=>r.parentId===org.id),inactive=organizationStatus(org)!=='启用';
     return <div className="org-picker-row" key={org.id} style={{paddingInlineStart:Math.min(depth,10)*16}}>
      {children&&!term?<button type="button" className="org-picker-expand" aria-label={translate(collapsed.includes(org.id)?'展开组织':'收起组织')+' '+org.name} aria-expanded={!collapsed.includes(org.id)} onClick={()=>setCollapsed(v=>v.includes(org.id)?v.filter(id=>id!==org.id):[...v,org.id])}>{collapsed.includes(org.id)?'▸':'▾'}</button>:<span className="org-picker-spacer"/>}
      <button type="button" className={'org-picker-option'+(value===org.id?' selected':'')} disabled={inactive&&!allowAll&&value!==org.id} onClick={()=>pick(org.id)}>{org.name}{inactive&&<small> · {translate('停用')}</small>}</button>
     </div>
    })}
    {!visible.length&&<p className="org-picker-empty">{translate('没有匹配的组织')}</p>}
   </div>
  </div>}
 </div>;
}
