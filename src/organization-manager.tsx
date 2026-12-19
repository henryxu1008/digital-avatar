import {translate} from './i18n';
import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User,Org} from './identity';
import {isFull,saveOrganization} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function OrganizationManager({store,user,setStore,notify}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void}){
 const [query,setQuery]=useState(''),[draft,setDraft]=useState<Org|null>(null);
 const full=isFull(user),rows=store.orgs.filter(o=>(o.id+' '+o.name).toLowerCase().includes(query.trim().toLowerCase()));
 return <><div className="heading"><div><h1>组织管理</h1><p>维护用户与班级所属组织。</p></div>{full&&<button className="primary" onClick={()=>setDraft({id:'O-'+crypto.randomUUID().slice(0,8).toUpperCase(),name:''})}>新增组织</button>}</div>
 <section className="table-wrap"><div className="identity-filters"><input aria-label="搜索组织" placeholder="搜索组织名称或编号" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button onClick={()=>setQuery('')}>清除搜索</button>}</div>
 <table><thead><tr><th>组织编号</th><th>组织名称</th><th>用户数</th><th>班级数</th>{full&&<th>操作</th>}</tr></thead><tbody>{rows.map(o=><tr key={o.id}><td>{o.id}</td><td>{o.name}</td><td>{store.users.filter(u=>u.orgId===o.id).length}</td><td>{store.classes.filter(c=>c.orgId===o.id).length}</td>{full&&<td><button onClick={()=>setDraft(o)}>修改名称</button></td>}</tr>)}</tbody></table>
 {!rows.length&&<p className="empty">没有匹配的组织。</p>}</section>
 {draft&&<OrganizationEditor key={draft.id} initial={draft} existing={store.orgs.some(o=>o.id===draft.id)} onClose={()=>setDraft(null)} onSave={value=>{const next=saveOrganization(store,user,value);if(next===store)return false;setStore(next);notify('组织已保存');setDraft(null);return true}} store={store}/>}
 </>;
}
function OrganizationEditor({initial,existing,onClose,onSave,store}:{initial:Org;existing:boolean;onClose:()=>void;onSave:(o:Org)=>boolean;store:Store}){
 const [name,setName]=useState(initial.name),[error,setError]=useState('');
 const close=()=>{if(name===initial.name||window.confirm('放弃尚未保存的组织信息？'))onClose()};
 const dialog=useDialogKeyboard(true,close);
 function save(){
  if(!name.trim()){setError('请填写组织名称。');return}
  if(store.orgs.some(o=>o.id!==initial.id&&o.name.trim()===name.trim())){setError('组织名称已存在。');return}
  if(!onSave({...initial,name:name.trim()}))setError('未保存，请检查权限和组织信息。');
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label={existing?'修改组织':'新增组织'}>
 <div className="modal-head"><h2>{existing?'修改组织':'新增组织'}</h2><button aria-label="关闭" onClick={close}>×</button></div>
 <form onSubmit={e=>{e.preventDefault();save()}}><label className="field">组织名称<input maxLength={80} value={name} onChange={e=>{setName(e.target.value);setError('')}}/></label>
 {error&&<p role="alert">{translate(error)}</p>}<div className="modal-actions"><button type="button" onClick={close}>取消</button><button className="primary" disabled={name===initial.name}>保存</button></div></form>
 </div></div>;
}
