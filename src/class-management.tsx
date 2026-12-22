import {CommunityRosterSync} from './community-roster-sync';
import {publicationServerMode} from './community-publication-client';
import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User,Classroom} from './identity';
import {classesFor,organizationStatus,organizationDescendants,saveClass,courseIds,courseTeacherIds,saveCourseTeachers} from './identity';
import {canManageAdminPage} from './admin-roles';
import {classDeletionIssue,removeClass,classRosterAccess} from './class-roster';
import {OrganizationCascade} from './organization-cascade';
import {organizationPath,organizationPathItems} from './organization-tree';
import './class-management.css';
import {ClassEditor} from './class-editor';
import {ClassRosterEditor} from './class-roster-editor';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {classTeacherIds,classTeacherNames} from './class-teachers';

type Dialog={type:'detail'|'roster'|'edit'|'delete'|'courseTeachers'|'sharing';id:string}|{type:'create';id:string};
export function ClassManagement({store,user,setStore,notify,page,initialClassId,initialOrg,onBack}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;page:string;initialClassId?:string;initialOrg?:string;onBack?:()=>void}){
 const admin=canManageAdminPage(store,user,'课程与班级');
 const [query,setQuery]=useState(''),[org,setOrg]=useState(initialOrg||'全部组织'),[includeChildren,setIncludeChildren]=useState(!initialOrg),[dialog,setDialog]=useState<Dialog|null>(initialClassId?{type:'detail',id:initialClassId}:null);
 const allowed=classesFor(store,user),visibleCourseIds=new Set(courseIds(store,user)),orgName=(id:string)=>store.orgs.find(o=>o.id===id)?.name||'未知组织';
 const classCourses=(id:string)=>store.courses.filter(k=>k.classId===id&&visibleCourseIds.has(k.id));
 const scope=org==='全部组织'?null:new Set([org,...(includeChildren?organizationDescendants(store,org):[])]);
 const rows=allowed.filter(c=>(!scope||scope.has(c.orgId))&&[c.name,c.id,organizationPath(store,c.orgId)||orgName(c.orgId),...classTeacherNames(store,c),...classTeacherIds(c).flatMap(id=>[id,store.users.find(u=>u.id===id)?.employeeNumber||'']),...classCourses(c.id).map(k=>k.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const selected=dialog&&'id' in dialog?allowed.find(c=>c.id===dialog.id):undefined;
 function commit(next:Store,message:string){if(next===store){notify('操作未完成，请检查关联和权限');return false}setStore(next);notify(message);setDialog(null);return true}
 function create(){setDialog({type:'create',id:'C-'+crypto.randomUUID().slice(0,8).toUpperCase()})}
 const editor:Classroom|undefined=dialog?.type==='create'?{id:dialog.id,name:'',orgId:store.orgs.find(o=>o.id===org&&organizationStatus(o)==='启用')?.id||store.orgs.find(o=>organizationStatus(o)==='启用')?.id||'',teacherId:'',studentIds:[]}:dialog?.type==='edit'?selected:undefined;
 return <div className="class-management">
 {onBack&&<button className="back-link" onClick={onBack}>← 返回组织管理</button>}
 <div className="heading"><div><h1>{page}</h1><p>{admin?'建立班级并分配教师，查看课程和学生关联。':'维护所授班级学生名单，查看关联课程。'}</p></div>{admin&&<button className="primary" onClick={create}>新增班级</button>}</div>
 <section className="class-toolbar" aria-label="班级筛选">
 <OrganizationCascade store={store} value={org==='全部组织'?'':org} allowedIds={admin?undefined:allowed.map(c=>c.orgId)} onChange={id=>{setOrg(id||'全部组织');setIncludeChildren(true)}}/>
 <label className="class-search-field"><span>搜索班级</span><input aria-label="搜索班级" placeholder="班级、课程、教师或工号" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 {org!=='全部组织'&&organizationDescendants(store,org).size>0&&<label className="class-include"><input type="checkbox" checked={includeChildren} onChange={e=>setIncludeChildren(e.target.checked)}/>包含下级组织</label>}
 {(query||org!=='全部组织')&&<button type="button" className="class-reset" onClick={()=>{setQuery('');setOrg('全部组织');setIncludeChildren(true)}}>清除筛选</button>}
 </section>
 <div className="class-results"><span>班级列表</span><small>共 {rows.length} 个班级</small></div>
 <div className="class-card-grid">{rows.map(c=><article className="class-card" key={c.id}>
 <div className="class-card-top"><span className="class-card-icon"><ClassIcon kind="class"/></span><div className="class-card-title"><h3>{c.name}</h3></div><small className="class-card-id">{c.id}</small>
 </div>
 <dl className="class-card-meta"><dt>所属组织</dt><dd><ClassOrganizationPath store={store} id={c.orgId}/></dd>
 <dt>授课教师</dt><dd className={!classTeacherIds(c).length?'class-unassigned':''}>{classTeacherNames(store,c).join('、')||'未分配教师'}</dd></dl>
 {!classTeacherIds(c).length&&store.courses.some(k=>k.classId===c.id)&&<p className="class-history-note">已有历史课程，请分配教师后核对维护权限。</p>}
 <div className="class-card-stats"><div><span>关联课程</span><strong>{classCourses(c.id).length}</strong></div><div><span>授权学生</span><strong>{c.studentIds.length}</strong></div></div>
 <div className="class-card-actions"><button type="button" onClick={()=>setDialog({type:'detail',id:c.id})}>查看详情</button>
 {admin&&<><button type="button" className="primary" onClick={()=>setDialog({type:'edit',id:c.id})}>编辑班级</button>
 <details className="class-card-more"><summary aria-label="更多操作" title="更多操作">···</summary><div>
  {publicationServerMode&&<button type="button" disabled={!classCourses(c.id).length} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setDialog({type:'sharing',id:c.id})}}>同步课程共享授权</button>}
  <button type="button" disabled={!classCourses(c.id).length} title={!classCourses(c.id).length?'请先创建课程':undefined} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setDialog({type:'courseTeachers',id:c.id})}}>分配课程教师</button>
  <button type="button" disabled={!!classDeletionIssue(store,c.id)} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setDialog({type:'delete',id:c.id})}}>删除</button>
  {classDeletionIssue(store,c.id)&&<small>{classDeletionIssue(store,c.id)}</small>}
 </div></details></>}
 {classRosterAccess(store,user,c.id)&&<button type="button" className={admin?'':'primary'} onClick={()=>setDialog({type:'roster',id:c.id})}>管理学生</button>}</div>
 </article>)}</div>{!rows.length&&<section className="empty">{allowed.length?'没有匹配的班级':'当前账号没有授权班级'}</section>}
 {editor&&<ClassEditor key={editor.id} store={store} initial={editor} onClose={()=>setDialog(null)} onSave={(c,assignCourses)=>{const ok=commit(saveClass(store,user,c),'班级已保存');if(ok&&assignCourses)setDialog({type:'courseTeachers',id:c.id});return ok}}/>}
 {dialog?.type==='sharing'&&selected&&admin&&<CommunityRosterSync store={store} cls={selected} user={user} notify={notify} onClose={()=>setDialog(null)}/>}
 {dialog?.type==='roster'&&selected&&<ClassRosterEditor key={selected.id} store={store} user={user} classId={selected.id} onClose={()=>setDialog(null)} onSave={s=>commit(s,'学生名单已保存')}/>}
 {dialog?.type==='detail'&&selected&&<ClassDetail store={store} user={user} cls={selected} onClose={()=>setDialog(null)}/>}
 {dialog?.type==='courseTeachers'&&selected&&admin&&<CourseTeacherAssignments store={store} cls={selected} onClose={()=>setDialog(null)} onSave={changes=>{let next=store;for(const [id,ids] of changes){const updated=saveCourseTeachers(next,user,id,ids);if(updated===next){notify('保存失败，请检查教师授权');return false}next=updated}setStore(next);notify('课程授课教师已保存');setDialog(null);return true}}/>}
 {dialog?.type==='delete'&&selected&&<DeleteClass store={store} user={user} cls={selected} onClose={()=>setDialog(null)} onConfirm={()=>commit(removeClass(store,user,selected.id),'班级已删除')}/>}
 </div>;
}
function ClassOrganizationPath({store,id}:{store:Store;id:string}){
 const path=organizationPathItems(store,id);
 return <span className="class-organization-path">{path.length?path.map(org=><span className="class-organization-part" key={org.id}>{org.name}</span>):'未知组织'}</span>;
}
function ClassDetail({store,user,cls,onClose}:{store:Store;user:User;cls:Classroom;onClose:()=>void}){
 const ref=useDialogKeyboard(true,onClose),visible=new Set(courseIds(store,user)),courses=store.courses.filter(c=>c.classId===cls.id&&visible.has(c.id));
 const teachers=classTeacherIds(cls).map(id=>store.users.find(u=>u.id===id)||{id,name:'教师资料不可用',employeeNumber:undefined,status:undefined});
 const members=cls.studentIds.map(id=>store.users.find(u=>u.id===id)).filter((u):u is User=>!!u);
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="modal class-detail-modal" ref={ref} role="dialog" aria-modal="true" aria-label="班级详情">
 <div className="class-detail-header">
  <span className="class-card-icon"><ClassIcon kind="class"/></span>
  <div><p>班级详情</p><h2>{cls.name}</h2><small>{cls.id}</small></div>
  <button type="button" onClick={onClose} aria-label="关闭">×</button>
 </div>
 <div className="class-detail-meta">
  <div><ClassIcon kind="folder"/><span><small>所属组织</small><b><ClassOrganizationPath store={store} id={cls.orgId}/></b></span></div>
  <div><ClassIcon kind="teacher"/><span><small>授课教师</small>{teachers.length?teachers.map(t=><span className="class-detail-teacher" key={t.id}><b>{t.name}</b><small>{t.employeeNumber?'工号 '+t.employeeNumber:t.id}{t.status==='停用'?' · 已停用':''}</small></span>):<b>未分配教师</b>}</span></div>
 </div>
 <div className="class-detail-sections">
  <section><h3>关联课程 <span>{courses.length}</span></h3>
   {courses.length?<ul>{courses.map(c=><li key={c.id}><b>{c.name}{c.teachingCancellation?' · 已取消':''}</b><small>授课教师：{courseTeacherIds(store,c).map(id=>store.users.find(u=>u.id===id)?.name||id).join('、')||'未分配'}</small></li>)}</ul>:<p className="class-detail-empty">暂无关联课程</p>}
  </section>
  <section><h3>授权学生 <span>{cls.studentIds.length}</span></h3>
   {members.length?<ul>{members.map(u=><li key={u.id}><b>{u.name}</b><small>{u.studentNumber?'学号 '+u.studentNumber+' · ':''}{u.id}{u.status==='停用'?' · 已停用':''}</small></li>)}</ul>:<p className="class-detail-empty">{cls.studentIds.length?'学生资料暂不可用':'暂无授权学生'}</p>}
  </section>
 </div>
 </div></div>;
}
function CourseTeacherAssignments({store,cls,onClose,onSave}:{store:Store;cls:Classroom;onClose:()=>void;onSave:(changes:[number,string[]][])=>boolean}){
 const courses=store.courses.filter(c=>c.classId===cls.id);
 const current=()=>Object.fromEntries(courses.map(c=>[c.id,courseTeacherIds(store,c)])) as Record<number,string[]>;
 const [initial,setInitial]=useState(current),[draft,setDraft]=useState<Record<number,string[]>>(()=>initial);
 const [query,setQuery]=useState(''),[unassigned,setUnassigned]=useState(false),[error,setError]=useState('');
 const same=(a:string[]=[],b:string[]=[])=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
 const changes=Object.entries(draft).filter(([id,ids])=>!same(ids,initial[Number(id)])).map(([id,ids])=>[Number(id),ids] as [number,string[]]);
 const visible=courses.filter(c=>(!unassigned||!(draft[c.id]||[]).length)&&[c.name,c.academicYear,c.semester].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const close=()=>{if(!changes.length||window.confirm('放弃尚未保存的课程教师调整？'))onClose()};
 const save=()=>{const latest=current();if(changes.some(([id])=>!courses.some(c=>c.id===id)||!same(latest[id],initial[id]))){setError('课程教师已被其他操作修改，请重新加载后核对。');return}if(!onSave(changes))setError('保存失败，请检查班级教师授权。')};
 const reload=()=>{if(changes.length&&!window.confirm('重新加载将放弃当前修改，确定继续？'))return;const next=current();setInitial(next);setDraft(next);setError('')};
 const ref=useDialogKeyboard(true,close);
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal class-course-assignment-modal" ref={ref} role="dialog" aria-modal="true" aria-label="分配课程教师">
  <div className="modal-head"><h2>分配课程教师</h2><button aria-label="关闭" onClick={close}>×</button></div>
  <p>{cls.name} · {cls.id}</p><p className="muted">按课程选择本班授课教师。调整后教师仅能维护获分配的课程，班级名单权限保持独立。</p>
  <div className="class-course-assignment-filters"><input aria-label="搜索课程" placeholder="搜索课程或学期" value={query} onChange={e=>setQuery(e.target.value)}/><button type="button" aria-pressed={unassigned} onClick={()=>setUnassigned(!unassigned)}>{unassigned?'查看全部':'仅看未分配'}</button></div>
  <small className="muted">共 {courses.length} 门课程 · {courses.filter(c=>!(draft[c.id]||[]).length).length} 门未分配</small>
  <div className="class-course-assignment-list">{visible.map(c=><fieldset key={c.id}><legend>{c.name} · {c.academicYear||'未设置学年'} {c.semester}{c.teachingCancellation?' · 已取消':''}</legend>
   <small>{c.teacherIds===undefined?'当前沿用班级教师，保存调整后按课程授权。':`已选 ${(draft[c.id]||[]).length} 位教师`}</small>
   {classTeacherIds(cls).map(id=>{const teacher=store.users.find(u=>u.id===id),checked=(draft[c.id]||[]).includes(id);return <label key={id}><input type="checkbox" checked={checked} disabled={(!teacher||teacher.status!=='启用')&&!checked} onChange={e=>setDraft(d=>({...d,[c.id]:e.target.checked?[...(d[c.id]||[]),id]:(d[c.id]||[]).filter(x=>x!==id)}))}/>{teacher?.name||id} · {teacher?.employeeNumber||id}</label>})}
   {!classTeacherIds(cls).length&&<small>请先编辑班级并添加授课教师。</small>}
  </fieldset>)}{!visible.length&&<p>{courses.length?'没有匹配的课程。':'暂无关联课程。'}</p>}</div>
  {error&&<p role="alert">{error} <button type="button" onClick={reload}>重新加载</button></p>}
  <div className="modal-actions"><small>已修改 {changes.length} 门</small><button onClick={close}>取消</button><button className="primary" disabled={!changes.length} onClick={save}>保存课程教师</button></div>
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
