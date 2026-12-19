import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User,Classroom} from './identity';
import {classesFor,organizationStatus,organizationDescendants,saveClass} from './identity';
import {canManageAdminPage} from './admin-roles';
import {classDeletionIssue,removeClass,classRosterAccess} from './class-roster';
import {OrganizationCascade} from './organization-cascade';
import './class-management.css';
import {ClassEditor} from './class-editor';
import {ClassRosterEditor} from './class-roster-editor';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Dialog={type:'detail'|'roster'|'edit'|'delete';id:string}|{type:'create';id:string};
export function ClassManagement({store,user,setStore,notify,page,initialClassId,initialOrg,onBack}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;page:string;initialClassId?:string;initialOrg?:string;onBack?:()=>void}){
 const admin=canManageAdminPage(store,user,'课程与班级');
 const [query,setQuery]=useState(''),[org,setOrg]=useState(initialOrg||'全部组织'),[includeChildren,setIncludeChildren]=useState(!initialOrg),[dialog,setDialog]=useState<Dialog|null>(initialClassId?{type:'detail',id:initialClassId}:null);
 const allowed=classesFor(store,user),orgName=(id:string)=>store.orgs.find(o=>o.id===id)?.name||'未知组织',teacherName=(id:string)=>store.users.find(u=>u.id===id)?.name||'未分配教师';
 const scope=org==='全部组织'?null:new Set([org,...(includeChildren?organizationDescendants(store,org):[])]);
 const rows=allowed.filter(c=>(!scope||scope.has(c.orgId))&&[c.name,c.id,orgName(c.orgId),teacherName(c.teacherId),...store.courses.filter(k=>k.classId===c.id).map(k=>k.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const selected=dialog&&'id' in dialog?allowed.find(c=>c.id===dialog.id):undefined;
 function commit(next:Store,message:string){if(next===store){notify('操作未完成，请检查关联和权限');return false}setStore(next);notify(message);setDialog(null);return true}
 function create(){setDialog({type:'create',id:'C-'+crypto.randomUUID().slice(0,8).toUpperCase()})}
 const editor:Classroom|undefined=dialog?.type==='create'?{id:dialog.id,name:'',orgId:store.orgs.find(o=>o.id===org&&organizationStatus(o)==='启用')?.id||store.orgs.find(o=>organizationStatus(o)==='启用')?.id||'',teacherId:'',studentIds:[]}:dialog?.type==='edit'?selected:undefined;
 return <div className="class-management">
 {onBack&&<button className="back-link" onClick={onBack}>← 返回组织管理</button>}
 <div className="heading"><div><h1>{page}</h1><p>{admin?'建立班级并分配教师，查看课程和学生关联。':'维护所授班级学生名单，查看关联课程。'}</p></div>{admin&&<button className="primary" onClick={create}>新增班级</button>}</div>
 <section className="class-toolbar" aria-label="班级筛选">
 <OrganizationCascade store={store} value={org==='全部组织'?'':org} allowedIds={admin?undefined:allowed.map(c=>c.orgId)} onChange={id=>{setOrg(id||'全部组织');setIncludeChildren(true)}}/>
 <label className="class-search-field"><span>搜索班级</span><input aria-label="搜索班级" placeholder="班级、课程或教师" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 {org!=='全部组织'&&organizationDescendants(store,org).size>0&&<label className="class-include"><input type="checkbox" checked={includeChildren} onChange={e=>setIncludeChildren(e.target.checked)}/>包含下级组织</label>}
 {(query||org!=='全部组织')&&<button type="button" className="class-reset" onClick={()=>{setQuery('');setOrg('全部组织');setIncludeChildren(true)}}>清除筛选</button>}
 </section>
 <div className="class-results"><span>班级列表</span><small>共 {rows.length} 个班级</small></div>
 <div className="class-card-grid">{rows.map(c=><article className="class-card" key={c.id}>
 <div className="class-card-top"><span className="class-card-icon"><ClassIcon kind="class"/></span><div className="class-card-title"><h3>{c.name}</h3><small>{c.id}</small></div>
 </div>
 <div className="class-card-meta"><p><ClassIcon kind="folder"/><span>{orgName(c.orgId)}</span></p><p><ClassIcon kind="teacher"/><span className={!c.teacherId?'class-unassigned':''}>{teacherName(c.teacherId)}</span></p></div>
 {!c.teacherId&&store.courses.some(k=>k.classId===c.id)&&<p className="class-history-note">已有历史课程，请分配教师后核对维护权限。</p>}
 <div className="class-card-stats"><div><strong>{store.courses.filter(k=>k.classId===c.id).length}</strong><span>关联课程</span></div><div><strong>{c.studentIds.length}</strong><span>授权学生</span></div></div>
 <div className="class-card-actions"><button type="button" onClick={()=>setDialog({type:'detail',id:c.id})}>查看详情</button>
 {admin&&<><button type="button" className="primary" onClick={()=>setDialog({type:'edit',id:c.id})}>编辑班级</button><button type="button" title={classDeletionIssue(store,c.id)||'删除班级'} disabled={!!classDeletionIssue(store,c.id)} onClick={()=>setDialog({type:'delete',id:c.id})}>删除</button></>}
 {!admin&&classRosterAccess(store,user,c.id)&&<button type="button" className="primary" onClick={()=>setDialog({type:'roster',id:c.id})}>管理学生</button>}</div>
 </article>)}</div>{!rows.length&&<section className="empty">{allowed.length?'没有匹配的班级':'当前账号没有授权班级'}</section>}
 {editor&&<ClassEditor key={editor.id} store={store} initial={editor} onClose={()=>setDialog(null)} onSave={c=>commit(saveClass(store,user,c),'班级已保存')}/>}
 {dialog?.type==='roster'&&selected&&<ClassRosterEditor key={selected.id} store={store} user={user} classId={selected.id} onClose={()=>setDialog(null)} onSave={s=>commit(s,'学生名单已保存')}/>}
 {dialog?.type==='detail'&&selected&&<ClassDetail store={store} user={user} cls={selected} admin={admin} orgName={orgName} teacherName={teacherName} setStore={s=>setStore(s)} notify={notify} onClose={()=>setDialog(null)} onRoster={()=>setDialog({type:'roster',id:selected.id})} onEdit={()=>setDialog({type:'edit',id:selected.id})} onDelete={()=>setDialog({type:'delete',id:selected.id})}/>}
 {dialog?.type==='delete'&&selected&&<DeleteClass store={store} user={user} cls={selected} onClose={()=>setDialog(null)} onConfirm={()=>commit(removeClass(store,user,selected.id),'班级已删除')}/>}
 </div>;
}
function ClassDetail({store,user,cls,admin,orgName,teacherName,setStore,notify,onClose,onRoster,onEdit,onDelete}:{store:Store;user:User;cls:Classroom;admin:boolean;orgName:(id:string)=>string;teacherName:(id:string)=>string;setStore:(s:Store)=>void;notify:(s:string)=>void;onClose:()=>void;onRoster:()=>void;onEdit:()=>void;onDelete:()=>void}){
 const ref=useDialogKeyboard(true,onClose),courses=store.courses.filter(c=>c.classId===cls.id),issue=classDeletionIssue(store,cls.id);
 const [query,setQuery]=useState('');
 const members=cls.studentIds.map(id=>store.users.find(u=>u.id===id)).filter((u):u is User=>!!u).filter(u=>(u.name+' '+u.id).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="modal class-detail-modal" ref={ref} role="dialog" aria-modal="true" aria-label="班级详情">
 <div className="modal-head"><h2>{cls.name}</h2><button onClick={onClose} aria-label="关闭">×</button></div><p>{cls.id} · {orgName(cls.orgId)} · {teacherName(cls.teacherId)}</p>
 <h3>关联课程（{courses.length}）</h3>{courses.length?courses.map(c=><p key={c.id}>{c.name} · 创建者 {c.createdBy?store.users.find(u=>u.id===c.createdBy)?.name||c.createdBy:'历史记录未登记'}</p>):<p className="muted">暂无关联课程。教师可在课程管理中创建并选择本班。</p>}
 <h3>授权学生（{cls.studentIds.length}）</h3><input aria-label="搜索班级学生" placeholder="搜索姓名或账号" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="class-member-list">{members.map(u=><p key={u.id}>{u.name} · {u.id}{u.status==='停用'?' · 已停用':''}</p>)}{!members.length&&<p className="muted">暂无匹配的学生。</p>}</div>
 {classRosterAccess(store,user,cls.id)&&<button className="primary" onClick={onRoster}>管理学生</button>}
 {(store.classImports||[]).some(r=>r.classId===cls.id)&&<details className="table-wrap"><summary>历史导入记录</summary>
 {(store.classImports||[]).filter(r=>r.classId===cls.id).map(r=><p key={r.id}>{r.studentIds.length} 人 · {r.status}{r.reason?' · '+r.reason:''}</p>)}
 <p className="muted">学生名单由授课教师在教师端维护。</p></details>}
 {admin&&<>{issue&&<p className="muted">{issue}</p>}<div className="modal-actions"><button onClick={onEdit}>编辑班级</button><button disabled={!!issue} title={issue} onClick={onDelete}>删除</button></div></>}
 </div></div>;
}
function DeleteClass({store,user,cls,onClose,onConfirm}:{store:Store;user:User;cls:Classroom;onClose:()=>void;onConfirm:()=>void}){
 const ref=useDialogKeyboard(true,onClose),issue=classDeletionIssue(store,cls.id);
 return <div className="overlay"><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="删除班级"><h2>删除班级</h2><p>确定删除「{cls.name}」？此操作不可撤销。</p>{issue&&<p role="alert">{issue}</p>}<div className="modal-actions"><button onClick={onClose}>取消</button><button disabled={!!issue} onClick={onConfirm}>确认删除</button></div></div></div>;
}

function ClassIcon({kind}:{kind:'class'|'edit'|'delete'|'folder'|'teacher'}){
 return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
 {kind==='class'?<><path d="m3 8 9-4 9 4-9 4-9-4Z"/><path d="M6 10v6c4 3 8 3 12 0v-6M21 8v8"/></>:kind==='edit'?<><path d="m4 16 11-11 4 4-11 11-5 1 1-5Z"/><path d="m13 7 4 4"/></>:kind==='delete'?<><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v7m4-7v7"/></>:kind==='folder'?<path d="M3 7h7l2 3h9v9H3V7Z"/>:<><circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3-8 8-8s8 3 8 8"/></>}
 </svg>;
}
