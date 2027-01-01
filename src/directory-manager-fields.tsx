import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import type {Store,User,Org} from './identity';
import {queryDirectory,readDirectoryItems,type Section,type ManagedRow} from './directory-management';

export type Access={store:Store;user:User};
export type ManagedFields={
 org:(label:string,value:string,onChange:(id:string)=>void,exclude?:string)=>ReactNode;
 teachers:(ids:string[],onChange:(ids:string[])=>void)=>ReactNode;
 feedback:ReactNode;busy:boolean;
};
type Filter={by?:string;value?:string;text?:string;role?:string;status?:string;access?:string;order?:'newest'|'oldest';limit?:number};
type Results<K extends Section>={rows:ManagedRow<K>[];after?:IDBValidKey;total?:number};
export function directoryError(e:unknown){
 return e instanceof Error&&e.message?e.message:'目录读取失败，请重试。';
}

// Invalidate response and cursor together. A late result must not replace
// another query, account or cursor while an editor is open.
export function usePage<K extends Section>({store,user}:Access,lane:K,filter:Filter,enabled=true){
 const query=JSON.stringify([user.id,lane,filter]);
 const [cursor,setCursor]=useState<{query:string;path:IDBValidKey[]}>({query,path:[]});
 const [retry,setRetry]=useState(0);
 const path=query===cursor.query?cursor.path:[];
 const after=path.at(-1);
 const [result,setResult]=useState<{store:Store;query:string;after?:IDBValidKey;value?:Results<K>;error?:string}>();
 const state=enabled&&result?.store===store&&result.query===query&&result.after===after?result:undefined;
 useEffect(()=>{
  if(!enabled)return;
  let active=true;
  queryDirectory(store,user,lane,{...filter,after}).then(value=>{
   if(active)setResult({store,query,after,value});
  },e=>{if(active)setResult({store,query,after,error:directoryError(e)})});
  return ()=>{active=false};
 },[store,query,after,retry,enabled]);
 const page=state?.value;
 const first=()=>{setCursor({query,path:[]});setRetry(n=>n+1)};
 const navigation=(label='',next='下一页')=><div className="dm-pages">
  <button aria-label={label+'上一页'} type="button" disabled={!path.length} onClick={()=>setCursor({query,path:path.slice(0,-1)})}>上一页</button>
  <span>第 {path.length+1} 页{page?.total!==undefined&&<> · 共 {page.total} 条</>}</span>
  <button aria-label={label+next} type="button" disabled={!page?.after} onClick={()=>page?.after&&setCursor({query,path:[...path,page.after]})}>{next}</button>
 </div>;
 const message=state?.error?<p role="alert">{state.error} <button type="button" onClick={first}>重试</button></p>:
  !state?<span role="status">正在读取目录…</span>:!page?.rows.length?<span className="muted">没有匹配的记录</span>:null;
 return {rows:page?.rows??[],message,navigation,first,ready:!!page};
}

// Resolve one frontier for the entire visible page, sharing each ancestor
// across rows. Never keep profiles or paths from a previous account/page.
export function useOrgPaths({store,user}:Access,ids:string[]){
 const roots=[...new Set(ids.filter(Boolean))].sort();
 const key=JSON.stringify([user.id,...roots]);
 const [loaded,setLoaded]=useState<{store:Store;key:string;paths:Map<string,string>;ancestors:Map<string,Set<string>>;error?:string}>();
 useEffect(()=>{
  if(!roots.length)return;
  let active=true;
  async function resolve(){
   const orgs=new Map<string,Org>(),requested=new Set<string>();
   let level=roots;
   while(level.length&&active){
    level.forEach(id=>requested.add(id));
    const batch=await readDirectoryItems(store,user,'orgs',level);
    const next=new Set<string>();
    for(const {row,id} of batch){
     orgs.set(id,row);
     const parent=row.parentId||'O00';
     if(id!=='O00'&&!requested.has(parent))next.add(parent);
    }
    level=[...next];
   }
   const paths=new Map<string,string>(),ancestors=new Map<string,Set<string>>();
   for(const root of roots){
    let id=root;
    const seen=new Set<string>(),names:string[]=[];
    while(id&&!seen.has(id)){
     seen.add(id);
     const org=orgs.get(id);
     names.push(org?.name||id);
     if(!org||id==='O00')break;
     id=org.parentId||'O00';
    }
    paths.set(root,names.reverse().join(' / '));
    ancestors.set(root,seen);
   }
   if(active)setLoaded({store,key,paths,ancestors});
  }
  void resolve().catch(e=>{if(active)setLoaded({store,key,paths:new Map(),ancestors:new Map(),error:directoryError(e)})});
  return ()=>{active=false};
 },[store,key]);
 return loaded?.store===store&&loaded.key===key?loaded:undefined;
}

export function OrgField({store,user,label,value,onChange,exclude}:Access&{
 label:string;value:string;onChange:(id:string)=>void;exclude?:string;
}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState('');
 const name=useOrgPaths({store,user},[value])?.paths.get(value);
 const page=usePage({store,user},'orgs',{text:query.trim()||undefined,status:'启用',limit:8},open);
 const paths=useOrgPaths({store,user},exclude&&open?page.rows.map(r=>r.id):[]);
 const trigger=useRef<HTMLButtonElement>(null),optionsId=useId();
 function close(){setOpen(false);trigger.current?.focus()}
 return <div className="dm-field" data-escape-scope={open?'open':undefined} onKeyDown={e=>{
  if(open&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
 }}>
  <button ref={trigger} type="button" aria-label={label} aria-expanded={open} aria-controls={open?optionsId:undefined} onClick={()=>setOpen(!open)}>{name||value||'选择组织'}{name&&' · '+value} ▾</button>
  {open&&<div id={optionsId} className="dm-options" role="group" aria-label={label} onKeyDown={e=>{
   if(e.key!=='Tab')return;
   // Like the original organization picker, keep keyboard navigation within
   // the open scope, even before IndexedDB rows arrive or a search is empty.
   const items=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled),button:not(:disabled)')).filter(el=>el.getClientRects().length>0);
   if(items.length&&((!e.shiftKey&&e.target===items.at(-1))||(e.shiftKey&&e.target===items[0]))){
    e.preventDefault();e.stopPropagation();items[e.shiftKey?items.length-1:0].focus();
   }
  }}>
   <input autoFocus aria-label="搜索组织" placeholder="搜索组织名称或编号" value={query} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}} onChange={e=>{setQuery(e.target.value);page.first()}}/>
   {page.message}
   {paths?.error&&<p role="alert">{paths.error}</p>}
   {page.rows.filter(({id})=>!exclude||paths?.ancestors.get(id)?.has(exclude)===false).map(({id,row})=><button key={id} type="button" aria-label={label==='上级组织'?row.name:undefined} aria-pressed={id===value} onClick={()=>{onChange(id);close();setQuery('');page.first()}}>{row.name} · {id}</button>)}
   {page.navigation('组织')}
  </div>}
 </div>;
}

const size=12;
export function MemberField({store,user,role,ids,onChange,allowed}:Access&{
 role:'教师端'|'学生端';ids:string[];onChange:(ids:string[])=>void;allowed?:string[];
}){
 const teacher=role==='教师端',label=teacher?'授课教师':'学生';
 const [query,setQuery]=useState(''),[picked,setPicked]=useState(false),[offset,setOffset]=useState(0);
 const [open,setOpen]=useState(!teacher||!!allowed);
 const page=usePage({store,user},'users',{by:'role',value:role,status:'启用',text:query.trim()||undefined,limit:size},open&&!picked&&!allowed);
 const selected=new Set(ids);
 const source=picked?ids:allowed;
 const start=source?Math.min(offset,Math.floor(Math.max(0,source.length-1)/size)*size):0;
 const slice=source?.slice(start,start+size);
 const key=JSON.stringify(slice);
 const [loaded,setLoaded]=useState<{store:Store;key:string;users:User[];error?:string}>();
 useEffect(()=>{
  if(!slice||!open)return;
  let active=true;
  readDirectoryItems(store,user,'users',slice).then(rows=>{
   if(active)setLoaded({store,key,users:rows.map(r=>r.row)});
  },e=>{if(active)setLoaded({store,key,users:[],error:directoryError(e)})});
  return ()=>{active=false};
 },[store,user.id,key,open]);
 const members=loaded?.store===store&&loaded.key===key?loaded:undefined;
 const visible=slice?slice.map(id=>({id,member:members?.users.find(u=>u.id===id)})):page.rows.map(({row,id})=>({id,member:row}));
 return <section className="dm-members">
  {teacher&&!allowed&&<button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>选择授课教师</button>}
  <span> 已选 {ids.length} 人</span>
  {open&&<>
   <div className="actions">
    <button type="button" aria-pressed={!picked} onClick={()=>{setPicked(false);setOffset(0)}}>{teacher?'全部教师':'全部学生'}</button>
    <button type="button" aria-pressed={picked} onClick={()=>{setPicked(true);setOffset(0)}}>{teacher?'已选教师':'已选学生'}</button>
    {!source&&<input aria-label={'搜索'+label} placeholder="姓名、账号、学号或工号" value={query} onChange={e=>{setQuery(e.target.value);page.first()}} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>}
   </div>
   {slice?members?.error?<p role="alert">{members.error}</p>:!members?<p role="status">正在读取目录…</p>:null:page.message}
   <div className="dm-checks" role="group" aria-label={teacher?'授课教师列表':'学生选择列表'}>
    {(!slice||members&&!members.error)&&visible.map(({id,member})=><label key={id}>
     <input type="checkbox" checked={selected.has(id)} disabled={!selected.has(id)&&(!member||member.status!=='启用'||member.role!==role)}
      onChange={e=>onChange(e.target.checked?[...ids,id]:ids.filter(k=>k!==id))}/>
     <span>{member?.name||id}<small>{member?.studentNumber||member?.employeeNumber||id} · {member?.orgId}{member?.status==='停用'&&' · 已停用'}</small></span>
    </label>)}
   </div>
   {source?<div className="dm-pages">
    <button type="button" disabled={!start} onClick={()=>setOffset(start-size)}>上一页</button>
    <span>第 {start/size+1} 页</span>
    <button type="button" disabled={start+size>=source.length} onClick={()=>setOffset(start+size)}>下一页</button>
   </div>:page.navigation(label)}
  </>}
 </section>;
}
