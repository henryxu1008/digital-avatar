import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User,Org} from './identity';
import {isFull,saveOrganization,organizationStatus,organizationParent,organizationDescendants,organizationReferenceIssue,setOrganizationStatus,removeOrganization} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './organization-manager.css';

function orgPath(store:Store,id:string):string{
 const names:string[]=[],seen=new Set<string>();let current=store.orgs.find(o=>o.id===id);
 while(current&&!seen.has(current.id)){seen.add(current.id);names.unshift(current.name);const parent=organizationParent(store,current);current=store.orgs.find(o=>o.id===parent)}
 return names.join(' / ');
}
function orgRows(store:Store):{org:Org;depth:number}[]{
 const rows:{org:Org;depth:number}[]=[],seen=new Set<string>();
 function visit(o:Org,depth:number){if(seen.has(o.id))return;seen.add(o.id);rows.push({org:o,depth});store.orgs.filter(x=>organizationParent(store,x)===o.id).forEach(x=>visit(x,depth+1))}
 store.orgs.filter(o=>!organizationParent(store,o)).forEach(o=>visit(o,0));store.orgs.forEach(o=>{if(!seen.has(o.id))visit(o,0)});return rows;
}
type Dialog={type:'edit'|'detail'|'delete';id:string}|{type:'create'};
export function OrganizationManager({store,user,setStore,notify,onRecords}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onRecords:(page:"用户管理"|"课程与班级",id:string)=>void}){
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('全部'),[dialog,setDialog]=useState<Dialog|null>(null);
 const full=isFull(user),rows=orgRows(store).filter(({org:o})=>(filter==='全部'||organizationStatus(o)===filter)&&[o.id,o.name,orgPath(store,o.id)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const selected=dialog&&'id' in dialog?store.orgs.find(o=>o.id===dialog.id):undefined;
 const commit=(next:Store,message:string)=>{if(next===store){notify('操作未完成，请检查组织关联和权限');return false}setStore(next);notify(message);setDialog(null);return true};
 return <><div className="heading"><div><h1>组织管理</h1><p>维护组织层级及用户、班级所属关系。</p></div>{full&&<button className="primary" onClick={()=>setDialog({type:'create'})}>新增组织</button>}</div>
 <section className="table-wrap organization-manager"><div className="identity-filters"><input aria-label="搜索组织" placeholder="搜索组织名称、编号或路径" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="组织状态" value={filter} onChange={e=>setFilter(e.target.value)}>{['全部','启用','停用'].map(x=><option key={x}>{x}</option>)}</select>{(query||filter!=='全部')&&<button onClick={()=>{setQuery('');setFilter('全部')}}>清除筛选</button>}</div>
 <table><thead><tr><th>组织名称</th><th>组织编号</th><th>用户数</th><th>班级数</th><th>状态</th><th>操作</th></tr></thead><tbody>{rows.map(({org:o,depth})=><tr key={o.id}><td><span className="organization-name" style={{paddingInlineStart:Math.min(depth,8)*16}}>{o.name}{o.id==='O00'&&<small> · 根组织</small>}</span></td><td>{o.id}</td><td>{store.users.filter(u=>u.orgId===o.id).length}</td><td>{store.classes.filter(c=>c.orgId===o.id).length}</td><td>{organizationStatus(o)}</td><td><div className="actions"><button onClick={()=>setDialog({type:'detail',id:o.id})}>详情</button>{full&&<><button onClick={()=>setDialog({type:'edit',id:o.id})}>编辑</button><button disabled={!!organizationReferenceIssue(store,o.id)} title={organizationReferenceIssue(store,o.id)} onClick={()=>setDialog({type:'delete',id:o.id})}>删除</button></>}</div></td></tr>)}</tbody></table>
 {!rows.length&&<p className="empty">没有匹配的组织。</p>}</section>
 {(dialog?.type==='create'||dialog?.type==='edit'&&selected)&&<OrganizationEditor key={selected?.id||'new'} store={store} initial={dialog.type==='edit'?selected:undefined} onClose={()=>setDialog(null)} onSave={o=>commit(saveOrganization(store,user,o),'组织已保存')}/>}
 {dialog?.type==='detail'&&selected&&<OrganizationDetail key={selected.id} store={store} user={user} org={selected} onRecords={page=>onRecords(page,selected.id)} onChild={id=>setDialog({type:"detail",id})} onClose={()=>setDialog(null)} onEdit={()=>setDialog({type:'edit',id:selected.id})} onDelete={()=>setDialog({type:'delete',id:selected.id})} onStatus={status=>commit(setOrganizationStatus(store,user,selected.id,status),'组织已'+status)}/>}
 {dialog?.type==='delete'&&selected&&<DeleteOrganization org={selected} issue={organizationReferenceIssue(store,selected.id)} onClose={()=>setDialog(null)} onConfirm={()=>commit(removeOrganization(store,user,selected.id),'组织已删除')}/>}
 </>;
}
function OrganizationEditor({store,initial,onClose,onSave}:{store:Store;initial?:Org;onClose:()=>void;onSave:(o:Org)=>boolean}){
 const [draft,setDraft]=useState<Org>(()=>initial||{id:'O-'+crypto.randomUUID().slice(0,8).toUpperCase(),name:'',parentId:'O00'}),[error,setError]=useState('');
 const dirty=!!initial?(draft.name.trim()!==initial.name.trim()||(draft.id==='O00'?undefined:draft.parentId||organizationParent(store,draft))!==organizationParent(store,initial)):!!draft.name||draft.parentId!=='O00';
 const close=()=>{if(!dirty||window.confirm('放弃尚未保存的组织信息？'))onClose()};
 const ref=useDialogKeyboard(true,close),excluded=organizationDescendants(store,draft.id);
 const parents=orgRows(store).map(r=>r.org).filter(o=>o.id!==draft.id&&!excluded.has(o.id)&&(organizationStatus(o)==='启用'||o.id===draft.parentId));
 function save(){if(!draft.name.trim()){setError('请填写组织名称。');return}if(store.orgs.some(o=>o.id!==draft.id&&o.name.trim()===draft.name.trim())){setError('该组织名称已存在，请使用其他名称。');return}if(onSave({...draft,name:draft.name.trim()}))return;setError('保存失败，请检查组织名称是否重复、上级组织和权限。')}
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label={initial?'编辑组织':'新增组织'}>
 <div className="modal-head"><h2>{initial?'编辑组织':'新增组织'}</h2><button onClick={close} aria-label="关闭">×</button></div>
 <form onSubmit={e=>{e.preventDefault();save()}}><label className="field">组织名称<input maxLength={80} required value={draft.name} onChange={e=>{setDraft({...draft,name:e.target.value});setError('')}}/></label>
 {draft.id!=='O00'&&<label className="field">上级组织<select value={draft.parentId||organizationParent(store,draft)||''} onChange={e=>{setDraft({...draft,parentId:e.target.value});setError('')}}>{parents.map(o=><option key={o.id} value={o.id}>{orgPath(store,o.id)}{organizationStatus(o)==='停用'?'（已停用）':''}</option>)}</select></label>}
 {error&&<p role="alert">{error}</p>}<div className="modal-actions"><button type="button" onClick={close}>取消</button><button className="primary" disabled={!dirty||!draft.name.trim()}>保存</button></div></form>
 </div></div>;
}
function OrganizationDetail({store,user,org,onClose,onEdit,onDelete,onStatus,onRecords,onChild}:{store:Store;user:User;org:Org;onRecords:(page:"用户管理"|"课程与班级")=>void;onChild:(id:string)=>void;onClose:()=>void;onEdit:()=>void;onDelete:()=>void;onStatus:(s:'启用'|'停用')=>boolean}){
 const ref=useDialogKeyboard(true,onClose),full=isFull(user),status=organizationStatus(org),issue=organizationReferenceIssue(store,org.id),disableIssue=organizationReferenceIssue(store,org.id,true);
 const parentId=organizationParent(store,org),parentBlocked=!!parentId&&!store.orgs.some(o=>o.id===parentId&&organizationStatus(o)==='启用');
 const children=store.orgs.filter(o=>organizationParent(store,o)===org.id),users=store.users.filter(u=>u.orgId===org.id),classes=store.classes.filter(c=>c.orgId===org.id);
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="modal organization-detail" ref={ref} role="dialog" aria-modal="true" aria-label="组织详情">
 <div className="modal-head"><h2>组织详情</h2><button onClick={onClose} aria-label="关闭">×</button></div>
 <h3>{org.name}</h3><p className="muted">{org.id} · {status}</p><p>组织路径 · {orgPath(store,org.id)}</p>
 <h3>下级组织（{children.length}）</h3>{children.length?children.map(o=><p key={o.id}><button type="button" className="organization-link" onClick={()=>onChild(o.id)}>{o.name}</button> · {organizationStatus(o)}</p>):<p className="muted">暂无下级组织。</p>}
 <h3>直属用户（{users.length}）</h3>{users.length?users.map(u=><p key={u.id}>{u.name} · {u.role} · {u.status}</p>):<p className="muted">暂无直属用户。</p>}
 <h3>直属班级（{classes.length}）</h3>{classes.length?classes.map(c=><p key={c.id}>{c.name} · {c.teacherId?'已分配教师':'未分配教师'} · {c.studentIds.length} 名学生</p>):<p className="muted">暂无直属班级。</p>}
 {full&&<><div className="organization-record-links"><button onClick={()=>onRecords("用户管理")}>查看直属用户</button><button onClick={()=>onRecords("课程与班级")}>查看直属班级</button></div>{status==='停用'&&parentBlocked&&<p className="muted">请先启用上级组织。</p>}{issue&&<p className="muted">{issue}</p>}<div className="modal-actions"><button onClick={onEdit}>编辑</button><button disabled={org.id==='O00'||status==='启用'&&!!disableIssue||status==='停用'&&parentBlocked} title={status==='启用'?disableIssue:parentBlocked?'请先启用上级组织。':undefined} onClick={()=>{const next=status==='启用'?'停用':'启用';if(window.confirm('确定'+next+'该组织？'))onStatus(next)}}>{status==='启用'?'停用':'启用'}</button><button disabled={!!issue} title={issue} onClick={onDelete}>删除</button></div></>}
 </div></div>;
}
function DeleteOrganization({org,issue,onClose,onConfirm}:{org:Org;issue?:string;onClose:()=>void;onConfirm:()=>boolean}){
 const ref=useDialogKeyboard(true,onClose);
 return <div className="overlay"><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="删除组织"><h2>删除组织</h2><p>确定删除「{org.name}」？此操作不可撤销，操作记录将保留。</p>{issue&&<p role="alert">{issue}</p>}<div className="modal-actions"><button onClick={onClose}>取消</button><button disabled={!!issue} onClick={onConfirm}>确认删除</button></div></div></div>;
}
