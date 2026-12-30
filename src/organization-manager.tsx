import {useSchoolDirectory} from './school-directory';
import type {SchoolDirectoryPage} from '../shared/teaching-api';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {Dispatch,ReactNode,SetStateAction} from 'react';
import type {Store,User,Org} from './identity';
import {isFull,saveOrganization,organizationStatus,organizationParent,organizationDescendants,organizationReferenceIssue,setOrganizationStatus,removeOrganization} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {classTeacherIds} from './class-teachers';
import {organizationDisplayRows,organizationTreeRows,organizationPathItems,organizationPath} from './organization-tree';
import {OrganizationPicker} from './organization-picker';
import {translate} from './i18n';
import './organization-manager.css';

const orgPath=organizationPath;
type Dialog={type:'edit'|'detail'|'delete';id:string}|{type:'create'};
export type OrganizationView={query:string;filter:string;expanded:string[];limit:number;scrollTop:number;scrollLeft:number};
function OrganizationIcon({root,branch}:{root:boolean;branch:boolean}){
 return <span className={'organization-node-icon '+(root?'root':branch?'branch':'leaf')} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{root?<><path d="m3 9 9-5 9 5-9 5-9-5Z"/><path d="M6 11v6l6 3 6-3v-6"/></>:<path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>}</svg></span>;
}
export function OrganizationManager({store,user,setStore,notify,onRecords,initialView}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;initialView?:OrganizationView;onRecords:(page:"用户管理"|"课程与班级",id:string,view:OrganizationView)=>void}){
 const [query,setQuery]=useState(initialView?.query||''),[filter,setFilter]=useState(initialView?.filter||'全部'),[dialog,setDialog]=useState<Dialog|null>(null);
 const [expanded,setExpanded]=useState<Set<string>>(()=>new Set(initialView?.expanded||organizationTreeRows(store).filter(r=>r.depth<(store.orgs.length>30?1:2)).map(r=>r.org.id)));
 const [limit,setLimit]=useState(initialView?.limit||50);
 const tableRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(initialView&&tableRef.current){tableRef.current.scrollTop=initialView.scrollTop;tableRef.current.scrollLeft=initialView.scrollLeft}},[]);
 const openRecords=(page:"用户管理"|"课程与班级",id:string)=>onRecords(page,id,{query,filter,expanded:[...expanded],limit,scrollTop:tableRef.current?.scrollTop||0,scrollLeft:tableRef.current?.scrollLeft||0});
 const [revealId,setRevealId]=useState('');
 const tree=useMemo(()=>organizationTreeRows(store),[store]);
 const {rows,matchCount,searching}=useMemo(()=>organizationDisplayRows(store,expanded,query,filter),[store,expanded,query,filter]);
 const counts=useMemo(()=>{
  const users=new Map<string,number>(),classes=new Map<string,number>(),parents=new Set<string>();
  store.users.forEach(u=>users.set(u.orgId,(users.get(u.orgId)||0)+1));
  store.classes.forEach(c=>classes.set(c.orgId,(classes.get(c.orgId)||0)+1));
  tree.forEach(r=>{if(r.parentId)parents.add(r.parentId)});
  return {users,classes,parents};
 },[store,tree]);
 const school=!!store.school,full=!school&&isFull(user);
 const directory=useSchoolDirectory(store,user,'组织管理');
 const toggle=(id:string)=>setExpanded(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next});
 const resetLimit=()=>setLimit(50);
 const selected=dialog&&'id' in dialog?store.orgs.find(o=>o.id===dialog.id):undefined;
 useEffect(()=>{
  if(!revealId)return;
  const row=document.querySelector<HTMLElement>('[data-organization-id="'+CSS.escape(revealId)+'"]');
  if(row){row.scrollIntoView({block:'nearest'});setRevealId('')}
 },[revealId,store,limit,expanded]);
 const commit=(next:Store,message:string)=>{if(school||next===store){notify('操作未完成，请检查组织关联和权限');return false}
  if(dialog?.type==='create'||dialog?.type==='edit'){
   const changed=dialog.type==='create'?next.orgs.find(o=>!store.orgs.some(old=>old.id===o.id)):next.orgs.find(o=>o.id===dialog.id);
   if(changed){
    const path=organizationPathItems(next,changed.id),opened=new Set([...expanded,...path.map(o=>o.id)]);
    const visible=organizationDisplayRows(next,opened,'','全部').rows,index=visible.findIndex(r=>r.org.id===changed.id);
    setExpanded(opened);setQuery('');setFilter('全部');setLimit(Math.max(50,Math.ceil((index+1)/50)*50));setRevealId(changed.id);
   }
  }
  setStore(next);notify(message);setDialog(null);return true};
 return <div className="organization-page"><div className="heading"><div><h1>组织管理</h1><p>{school?'校方仅提供学校节点和名册统计。':'维护组织层级及用户、班级所属关系。'}</p></div>{full&&<button className="primary" onClick={()=>setDialog({type:'create'})}><span aria-hidden="true">＋</span> 新增组织</button>}</div>
 <section className="organization-manager">
 <div className="organization-panel-heading"><div><h2>组织架构</h2><p>{school?directory.message||'当前学校名册。':'按层级查看组织及其直属用户、班级。'}</p></div></div>
 <div className="identity-filters"><input aria-label="搜索组织" placeholder="搜索组织名称、编号或路径" value={query} onChange={e=>{setQuery(e.target.value);resetLimit()}}/><label>状态<select aria-label="组织状态" value={filter} onChange={e=>{setFilter(e.target.value);resetLimit()}}>{['全部','启用','停用'].map(x=><option key={x}>{x}</option>)}</select></label>{(query||filter!=='全部')&&<button onClick={()=>{setQuery('');setFilter('全部');resetLimit()}}>清除筛选</button>}</div>
 <div className="organization-toolbar"><span>{translate(searching?'匹配组织数':'组织总数')} <b>{searching?matchCount:store.orgs.length}</b><small> · {translate('用户数和班级数均为直属统计')}</small></span>
 {!school&&!searching&&<div><button onClick={()=>{setExpanded(new Set(tree.map(r=>r.org.id)));resetLimit()}}>{translate('展开全部')}</button><button onClick={()=>{setExpanded(new Set());resetLimit()}}>{translate('收起全部')}</button></div>}</div>
 <p className="organization-scroll-hint">{translate('左右滑动查看完整表格')}</p>
 <div className="organization-table-scroll" ref={tableRef} tabIndex={0} aria-label={translate('组织架构表，可横向滚动')}>
 <table><thead><tr><th scope="col">{translate('组织名称 / 层级')}</th><th scope="col">{translate('组织编号')}</th><th scope="col">{translate('直属用户')}</th><th scope="col">{translate('直属班级')}</th><th scope="col">{translate('状态')}</th><th scope="col">{translate('操作')}</th></tr></thead>
 <tbody>{rows.slice(0,limit).map(({org:o,depth,path,isMatch})=><tr key={o.id} data-organization-id={o.id}>
 <td><div className="organization-tree-name" style={{paddingInlineStart:Math.min(depth,8)*20}}>
 {counts.parents.has(o.id)&&!searching?<button className="organization-toggle" aria-label={translate(expanded.has(o.id)?'收起组织':'展开组织')+' '+o.name} aria-expanded={expanded.has(o.id)} onClick={()=>toggle(o.id)}>{expanded.has(o.id)?'▾':'▸'}</button>:<span className="organization-tree-spacer" aria-hidden="true">{depth?'·':'◇'}</span>}
 <OrganizationIcon root={depth===0} branch={counts.parents.has(o.id)}/><div><strong className="organization-name" title={path}>{o.name}</strong><small>{depth===0?translate('根组织'):translate('组织层级')+' '+(depth+1)}{searching&&!isMatch?' · '+translate('上级路径'):''}</small></div></div></td>
 <td>{o.id}</td><td>{school?directory.data?.total??'—':counts.users.get(o.id)||0}</td><td>{school?directory.data?.counts.classes??'—':counts.classes.get(o.id)||0}</td><td><span className={'organization-status '+(organizationStatus(o)==='停用'?'inactive':'')}>{organizationStatus(o)}</span></td>
 <td><div className="actions"><button disabled={school&&!directory.data} onClick={()=>setDialog({type:'detail',id:o.id})}>详情</button>{full&&<><button onClick={()=>setDialog({type:'edit',id:o.id})}>编辑</button><button disabled={!!organizationReferenceIssue(store,o.id)} title={organizationReferenceIssue(store,o.id)} onClick={()=>setDialog({type:'delete',id:o.id})}>删除</button></>}</div></td>
 </tr>)}</tbody></table></div>
 {!rows.length&&<p className="empty">没有匹配的组织。</p>}
 {rows.length>limit&&<div className="organization-more"><button onClick={()=>setLimit(n=>n+50)}>显示更多（剩余 {rows.length-limit}）</button></div>}
 </section>
 {full&&(dialog?.type==='create'||dialog?.type==='edit'&&selected)&&<OrganizationEditor key={selected?.id||'new'} store={store} initial={dialog.type==='edit'?selected:undefined} onClose={()=>setDialog(null)} onSave={o=>commit(saveOrganization(store,user,o),'组织已保存')}/>}
 {dialog?.type==='detail'&&selected&&(!school||directory.data)&&<OrganizationDetail schoolCounts={directory.data?.counts} key={selected.id} store={store} user={user} org={selected} onRecords={page=>openRecords(page,selected.id)} onChild={id=>setDialog({type:"detail",id})} onClose={()=>setDialog(null)} onEdit={()=>setDialog({type:'edit',id:selected.id})} onDelete={()=>setDialog({type:'delete',id:selected.id})} onStatus={status=>commit(setOrganizationStatus(store,user,selected.id,status),'组织已'+status)}/>}
 {full&&dialog?.type==='delete'&&selected&&<DeleteOrganization org={selected} issue={organizationReferenceIssue(store,selected.id)} onClose={()=>setDialog(null)} onConfirm={()=>commit(removeOrganization(store,user,selected.id),'组织已删除')}/>}
 </div>;
}
export function OrganizationEditor({store,initial,onClose,onSave,managed}:{managed?:import('./directory-manager-fields').ManagedFields;store:Store;initial?:Org;onClose:()=>void;onSave:(o:Org)=>boolean}){
 const [draft,setDraft]=useState<Org>(()=>initial||{id:'O-'+crypto.randomUUID().slice(0,8).toUpperCase(),name:'',parentId:'O00'}),[error,setError]=useState('');
 const dirty=!!initial?(draft.name.trim()!==initial.name.trim()||(draft.id==='O00'?undefined:draft.parentId||organizationParent(store,draft))!==organizationParent(store,initial)):!!draft.name||draft.parentId!=='O00';
 const close=()=>{if(!dirty||window.confirm('放弃尚未保存的组织信息？'))onClose()};
 const ref=useDialogKeyboard(true,close);
 const parents=useMemo(()=>{
  const excluded=organizationDescendants(store,draft.id);
  return organizationTreeRows(store).map(r=>r.org).filter(o=>o.id!==draft.id&&!excluded.has(o.id)&&(organizationStatus(o)==='启用'||o.id===draft.parentId)).map(o=>o.id);
 },[store,draft.id,draft.parentId]);
 function save(){if(!draft.name.trim()){setError('请填写组织名称。');return}if(store.orgs.some(o=>o.id!==draft.id&&o.name.trim()===draft.name.trim())){setError('该组织名称已存在，请使用其他名称。');return}if(onSave({...draft,name:draft.name.trim()}))return;setError('保存失败，请检查组织名称是否重复、上级组织和权限。')}
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label={initial?'编辑组织':'新增组织'}>
 <div className="modal-head"><h2>{initial?'编辑组织':'新增组织'}</h2><button onClick={close} aria-label="关闭">×</button></div>
 <form onSubmit={e=>{e.preventDefault();save()}}><label className="field">组织名称<input maxLength={80} required value={draft.name} onChange={e=>{setDraft({...draft,name:e.target.value});setError('')}}/></label>
 {draft.id!=='O00'&&<div className="field"><span>上级组织</span>{managed?managed.org('上级组织',draft.parentId||'O00',parentId=>setDraft({...draft,parentId}),draft.id):<OrganizationPicker store={store} label="上级组织" value={draft.parentId||organizationParent(store,draft)||''} allowedIds={parents} onChange={id=>{setDraft({...draft,parentId:id});setError('')}}/>}</div>}
 {managed?.feedback}{error&&<p role="alert">{error}</p>}<div className="modal-actions"><button type="button" onClick={close}>取消</button><button className="primary" disabled={managed?.busy||!dirty||!draft.name.trim()}>保存</button></div></form>
 </div></div>;
}
function OrganizationDetail({store,user,org,onClose,onEdit,onDelete,onStatus,onRecords,onChild,schoolCounts}:{schoolCounts?:SchoolDirectoryPage['counts'];store:Store;user:User;org:Org;onRecords:(page:"用户管理"|"课程与班级")=>void;onChild:(id:string)=>void;onClose:()=>void;onEdit:()=>void;onDelete:()=>void;onStatus:(s:'启用'|'停用')=>boolean}){
 const ref=useDialogKeyboard(true,onClose),full=!store.school&&isFull(user),status=organizationStatus(org),issue=organizationReferenceIssue(store,org.id),disableIssue=organizationReferenceIssue(store,org.id,true);
 const parentId=organizationParent(store,org),parentBlocked=!!parentId&&!store.orgs.some(o=>o.id===parentId&&organizationStatus(o)==='启用');
 const children=store.orgs.filter(o=>organizationParent(store,o)===org.id),users=store.users.filter(u=>u.orgId===org.id),classes=store.classes.filter(c=>c.orgId===org.id);
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="modal organization-detail" ref={ref} role="dialog" aria-modal="true" aria-label="组织详情">
 <div className="modal-head"><h2>组织详情</h2><button onClick={onClose} aria-label="关闭">×</button></div>
 <h3>{org.name}</h3><p className="muted">{org.id} · {status}</p><p>组织路径 · {orgPath(store,org.id)}</p>
 {!store.school&&<OrganizationRelatedList title="下级组织" empty="暂无下级组织。" items={children.map(o=><p key={o.id}><button type="button" className="organization-link" onClick={()=>onChild(o.id)}>{o.name}</button> · {organizationStatus(o)}</p>)}/>}
 <OrganizationRelatedList title="直属用户" count={schoolCounts&&schoolCounts.admins+schoolCounts.teachers+schoolCounts.students} empty={schoolCounts?'在用户管理中查看完整名册。':'暂无直属用户。'} items={store.school?[]:users.map(u=><p key={u.id}>{u.name} · {u.role} · {u.status}</p>)}/>
 <OrganizationRelatedList title="直属班级" count={schoolCounts?.classes} empty={schoolCounts?'校方提供班级数量。':'暂无直属班级。'} items={store.school?[]:classes.map(c=><p key={c.id}>{c.name} · {classTeacherIds(c).length?'已分配 '+classTeacherIds(c).length+' 位教师':'未分配教师'} · {c.studentIds.length} 名学生</p>)}/>
 {(full||schoolCounts)&&<><div className="organization-record-links"><button onClick={()=>onRecords("用户管理")}>查看直属用户</button>{full&&<button onClick={()=>onRecords("课程与班级")}>查看直属班级</button>}</div></>}{full&&<>{status==='停用'&&parentBlocked&&<p className="muted">请先启用上级组织。</p>}{issue&&<p className="muted">{issue}</p>}<div className="modal-actions"><button onClick={onEdit}>编辑</button><button disabled={org.id==='O00'||status==='启用'&&!!disableIssue||status==='停用'&&parentBlocked} title={status==='启用'?disableIssue:parentBlocked?'请先启用上级组织。':undefined} onClick={()=>{const next=status==='启用'?'停用':'启用';if(window.confirm('确定'+next+'该组织？'))onStatus(next)}}>{status==='启用'?'停用':'启用'}</button><button disabled={!!issue} title={issue} onClick={onDelete}>删除</button></div></>}
 </div></div>;
}
function OrganizationRelatedList({title,empty,items,count}:{count?:number;title:string;empty:string;items:ReactNode[]}){
 const [limit,setLimit]=useState(20);
 return <div><h3>{title}（{count??items.length}）</h3>{items.length?items.slice(0,limit):<p className="muted">{empty}</p>}
 {items.length>limit&&<button type="button" className="organization-list-more" onClick={()=>setLimit(n=>n+20)}>显示更多（剩余 {items.length-limit}）</button>}</div>;
}
function DeleteOrganization({org,issue,onClose,onConfirm}:{org:Org;issue?:string;onClose:()=>void;onConfirm:()=>boolean}){
 const ref=useDialogKeyboard(true,onClose);
 return <div className="overlay"><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="删除组织"><h2>删除组织</h2><p>确定删除「{org.name}」？此操作不可撤销，操作记录将保留。</p>{issue&&<p role="alert">{issue}</p>}<div className="modal-actions"><button onClick={onClose}>取消</button><button disabled={!!issue} onClick={onConfirm}>确认删除</button></div></div></div>;
}
