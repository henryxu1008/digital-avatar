import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User,Classroom} from './identity';
import {classesFor,organizationStatus,saveClass} from './identity';
import {canManageAdminPage} from './admin-roles';
import {classDeletionIssue,removeClass,classRosterAccess} from './class-roster';
import {ClassEditor} from './class-editor';
import {ClassRosterEditor} from './class-roster-editor';
import {ClassImportPanel} from './class-import-panel';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Dialog={type:'detail'|'roster'|'edit'|'delete';id:string}|{type:'create';id:string};
export function ClassManagement({store,user,setStore,notify,page,initialClassId,initialOrg,onBack}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;page:string;initialClassId?:string;initialOrg?:string;onBack?:()=>void}){
 const admin=canManageAdminPage(store,user,'课程与班级');
 const [query,setQuery]=useState(''),[org,setOrg]=useState(initialOrg||'全部组织'),[dialog,setDialog]=useState<Dialog|null>(initialClassId?{type:'detail',id:initialClassId}:null);
 const allowed=classesFor(store,user),orgName=(id:string)=>store.orgs.find(o=>o.id===id)?.name||'未知组织',teacherName=(id:string)=>store.users.find(u=>u.id===id)?.name||'未分配教师';
 const rows=allowed.filter(c=>(org==='全部组织'||c.orgId===org)&&[c.name,c.id,orgName(c.orgId),teacherName(c.teacherId),...store.courses.filter(k=>k.classId===c.id).map(k=>k.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const selected=dialog&&'id' in dialog?allowed.find(c=>c.id===dialog.id):undefined;
 function commit(next:Store,message:string){if(next===store){notify('操作未完成，请检查关联和权限');return false}setStore(next);notify(message);setDialog(null);return true}
 function create(){setDialog({type:'create',id:'C-'+crypto.randomUUID().slice(0,8).toUpperCase()})}
 const editor:Classroom|undefined=dialog?.type==='create'?{id:dialog.id,name:'',orgId:store.orgs.find(o=>o.id===org&&organizationStatus(o)==='启用')?.id||store.orgs.find(o=>organizationStatus(o)==='启用')?.id||'',teacherId:'',studentIds:[]}:dialog?.type==='edit'?selected:undefined;
 return <>
 {onBack&&<button className="back-link" onClick={onBack}>← 返回组织管理</button>}
 <div className="heading"><div><h1>{page}</h1><p>{admin?'建立班级并分配教师，查看课程和学生关联。':'维护所授班级学生名单，查看关联课程。'}</p></div>{admin&&<button className="primary" onClick={create}>新增班级</button>}</div>
 <div className="identity-filters class-search"><select aria-label="班级所属组织" value={org} onChange={e=>setOrg(e.target.value)}><option value="全部组织">全部组织</option>{store.orgs.filter(o=>admin||allowed.some(c=>c.orgId===o.id)).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select><input aria-label="搜索班级" placeholder="搜索班级、课程或教师" value={query} onChange={e=>setQuery(e.target.value)}/>{(query||org!=='全部组织')&&<button onClick={()=>{setQuery('');setOrg('全部组织')}}>清除筛选</button>}</div>
 <div className="cards class-summary-grid">{rows.map(c=><article key={c.id}><div className="class-summary-head"><h3>{c.name}</h3><small>{c.id}</small></div><p>{orgName(c.orgId)} · {teacherName(c.teacherId)}</p>
 <div className="class-summary-stats"><div><strong>{store.courses.filter(k=>k.classId===c.id).length}</strong><small>关联课程</small></div><div><strong>{c.studentIds.length}</strong><small>授权学生</small></div></div>
 <div className="actions"><button onClick={()=>setDialog({type:'detail',id:c.id})}>查看详情</button>{admin&&<button onClick={()=>setDialog({type:'edit',id:c.id})}>编辑班级</button>}{classRosterAccess(store,user,c.id)&&<button className="primary" onClick={()=>setDialog({type:'roster',id:c.id})}>管理学生</button>}{admin&&<button disabled={!!classDeletionIssue(store,c.id)} title={classDeletionIssue(store,c.id)} onClick={()=>setDialog({type:'delete',id:c.id})}>删除</button>}</div>
 </article>)}</div>{!rows.length&&<section className="empty">{allowed.length?'没有匹配的班级':'当前账号没有授权班级'}</section>}
 {editor&&<ClassEditor key={editor.id} store={store} initial={editor} onClose={()=>setDialog(null)} onSave={c=>commit(saveClass(store,user,c),'班级已保存')}/>}
 {dialog?.type==='roster'&&selected&&<ClassRosterEditor key={selected.id} store={store} user={user} classId={selected.id} onClose={()=>setDialog(null)} onSave={s=>commit(s,'学生名单已保存')}/>}
 {dialog?.type==='detail'&&selected&&<ClassDetail store={store} user={user} cls={selected} admin={admin} orgName={orgName} teacherName={teacherName} setStore={s=>setStore(s)} notify={notify} onClose={()=>setDialog(null)} onRoster={()=>setDialog({type:'roster',id:selected.id})} onEdit={()=>setDialog({type:'edit',id:selected.id})} onDelete={()=>setDialog({type:'delete',id:selected.id})}/>}
 {dialog?.type==='delete'&&selected&&<DeleteClass store={store} user={user} cls={selected} onClose={()=>setDialog(null)} onConfirm={()=>commit(removeClass(store,user,selected.id),'班级已删除')}/>}
 </>;
}
function ClassDetail({store,user,cls,admin,orgName,teacherName,setStore,notify,onClose,onRoster,onEdit,onDelete}:{store:Store;user:User;cls:Classroom;admin:boolean;orgName:(id:string)=>string;teacherName:(id:string)=>string;setStore:(s:Store)=>void;notify:(s:string)=>void;onClose:()=>void;onRoster:()=>void;onEdit:()=>void;onDelete:()=>void}){
 const ref=useDialogKeyboard(true,onClose),courses=store.courses.filter(c=>c.classId===cls.id),issue=classDeletionIssue(store,cls.id);
 const [query,setQuery]=useState('');
 const members=cls.studentIds.map(id=>store.users.find(u=>u.id===id)).filter((u):u is User=>!!u).filter(u=>(u.name+' '+u.id).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="modal class-detail-modal" ref={ref} role="dialog" aria-modal="true" aria-label="班级详情">
 <div className="modal-head"><h2>{cls.name}</h2><button onClick={onClose} aria-label="关闭">×</button></div><p>{cls.id} · {orgName(cls.orgId)} · {teacherName(cls.teacherId)}</p>
 <h3>关联课程（{courses.length}）</h3>{courses.length?courses.map(c=><p key={c.id}>{c.name}</p>):<p className="muted">暂无关联课程。教师可在课程管理中创建并选择本班。</p>}
 <h3>授权学生（{cls.studentIds.length}）</h3><input aria-label="搜索班级学生" placeholder="搜索姓名或账号" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="class-member-list">{members.map(u=><p key={u.id}>{u.name} · {u.id}{u.status==='停用'?' · 已停用':''}</p>)}{!members.length&&<p className="muted">暂无匹配的学生。</p>}</div>
 {classRosterAccess(store,user,cls.id)&&<button className="primary" onClick={onRoster}>管理学生</button>}
 <ClassImportPanel store={store} user={user} classId={cls.id} setStore={setStore} notify={notify}/>
 {admin&&<>{issue&&<p className="muted">{issue}</p>}<div className="modal-actions"><button onClick={onEdit}>编辑班级</button><button disabled={!!issue} title={issue} onClick={onDelete}>删除</button></div></>}
 </div></div>;
}
function DeleteClass({store,user,cls,onClose,onConfirm}:{store:Store;user:User;cls:Classroom;onClose:()=>void;onConfirm:()=>void}){
 const ref=useDialogKeyboard(true,onClose),issue=classDeletionIssue(store,cls.id);
 return <div className="overlay"><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="删除班级"><h2>删除班级</h2><p>确定删除「{cls.name}」？此操作不可撤销。</p>{issue&&<p role="alert">{issue}</p>}<div className="modal-actions"><button onClick={onClose}>取消</button><button disabled={!!issue} onClick={onConfirm}>确认删除</button></div></div></div>;
}
