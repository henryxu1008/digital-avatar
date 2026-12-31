import {useEffect,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User,Classroom} from './identity';
import {classesFor,organizationStatus,organizationDescendants,saveClass,courseIds,courseTeacherIds} from './identity';
import {canManageAdminPage} from './admin-roles';
import {classDeletionIssue,removeClass,classRosterAccess} from './class-roster';
import {OrganizationCascade} from './organization-cascade';
import {organizationPath,organizationPathItems} from './organization-tree';
import './class-management.css';
import './class-card-design.css';
import {ClassEditor} from './class-editor';
import {ClassRosterEditor} from './class-roster-editor';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {classTeacherIds,classTeacherNames} from './class-teachers';
import {directoryClassesSchema} from '../shared/teaching-api';
import {request,errorMessage} from './remote-teaching/client';
import {SchoolRosterProposals,rosterPermission} from './class-roster-proposals';
import {ProfilePhoto} from './profile-photo-field';

type Dialog={type:'detail'|'roster'|'proposal'|'edit'|'delete';id:string}|{type:'create';id:string};
function useSchoolClasses(base:Store,notify:(s:string)=>void){
 const [snapshot,set]=useState<Store>();
 const me=base.school;
 useEffect(()=>{
  if(me?.role!=='管理端'||!me.permissions?.includes('courses:read'))return;
  let controller:AbortController;
  const load=async()=>{
   controller?.abort();
   const {signal}=controller=new AbortController();
   try{
    const classes:Store['classes']=[],courses:Store['courses']=[],people=new Map<string,User>();
    let after='',revision=0;
    do{
     const page=await request('/directory/classes'+(after?'?revision='+revision+'&after='+encodeURIComponent(after):''),directoryClassesSchema,me,signal);
     if(revision&&page.revision!==revision)throw Error();
     revision=page.revision;after=page.next??'';
     for(const c of page.classes){
      const teachers:string[]=[],students:string[]=[];
      for(const p of c.people){
       people.set(p.id,{...p,status:'启用',access:'普通',orgId:'school',phone:''});
       (p.role==='学生端'?students:teachers).push(p.id);
      }
      classes.push({id:c.id,name:c.name,orgId:'school',teacherId:teachers[0]??'',teacherIds:teachers,studentIds:students});
      for(const r of c.courses)courses.push({id:r.id,name:r.name,classId:c.id,courseGroupId:r.groupId,
       teacher:r.teacherIds.map(t=>people.get(t)?.name??t).join('、'),teacherIds:r.teacherIds,
       semester:r.term,academicYear:r.academicYear,teachingStatus:r.phase,welcome:'',thinking:false,search:false,materials:[]});
     }
    }while(after);
    if(!signal.aborted)set({...base,users:[...base.users.filter(p=>!people.has(p.id)),...people.values()],courses,classes});
   }catch(e){if(!signal.aborted){set(undefined);notify(errorMessage(e))}}
  };
  void load();
  const events=['online','focus','school-refresh'];
  for(const name of events)window.addEventListener(name,load);
  return ()=>{controller?.abort();for(const name of events)window.removeEventListener(name,load)};
 },[me]);
 return snapshot&&snapshot.school===me?snapshot:base;
}
export function ClassManagement({store:base,user,setStore,notify,page,initialClassId,initialOrg,onBack}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;page:string;initialClassId?:string;initialOrg?:string;onBack?:()=>void}){
 const store=useSchoolClasses(base,notify);
 const admin=!store.school&&canManageAdminPage(store,user,'课程与班级');
 const read=store.school?.role==='管理端'&&store.school.permissions?.includes('courses:read');
 const [query,setQuery]=useState(''),[org,setOrg]=useState(initialOrg||'全部组织'),[includeChildren,setIncludeChildren]=useState(!initialOrg),[dialog,setDialog]=useState<Dialog|null>(initialClassId?{type:'detail',id:initialClassId}:null);
 const allowed=read?store.classes:classesFor(store,user),visibleCourseIds=new Set(read?store.courses.map(c=>c.id):courseIds(store,user)),orgName=(id:string)=>store.orgs.find(o=>o.id===id)?.name||'未知组织';
 const classCourses=(id:string)=>store.courses.filter(k=>k.classId===id&&!!k.courseGroupId&&!k.teachingCancellation&&visibleCourseIds.has(k.id));
 const scope=org==='全部组织'?null:new Set([org,...(includeChildren?organizationDescendants(store,org):[])]);
 const rows=allowed.filter(c=>(!scope||scope.has(c.orgId))&&[c.name,c.id,organizationPath(store,c.orgId)||orgName(c.orgId),...classTeacherNames(store,c),...classTeacherIds(c).flatMap(id=>[id,store.users.find(u=>u.id===id)?.employeeNumber||'']),...classCourses(c.id).map(k=>k.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const proposalAvailable=(id:string)=>!!store.school&&rosterPermission(store.school)&&(store.school.role==='教师端'?store.school.courses.some(c=>'course:'+c.id===id):store!==base);
 const selected=dialog&&'id' in dialog?allowed.find(c=>c.id===dialog.id):undefined;
 function commit(next:Store,message:string){if(next===store){notify('操作未完成，请检查关联和权限');return false}setStore(next);notify(message);setDialog(null);return true}
 function create(){setDialog({type:'create',id:'C-'+crypto.randomUUID().slice(0,8).toUpperCase()})}
 const editor:Classroom|undefined=dialog?.type==='create'?{id:dialog.id,name:'',orgId:store.orgs.find(o=>o.id===org&&organizationStatus(o)==='启用')?.id||store.orgs.find(o=>organizationStatus(o)==='启用')?.id||'',teacherId:'',studentIds:[]}:dialog?.type==='edit'?selected:undefined;
 return <div className="class-management">
 {onBack&&<button className="back-link" onClick={onBack}>← 返回组织管理</button>}
 <div className="heading"><div><h1>{page}</h1><p>{store.school?'查看班级、课程和学生关联。':admin?'建立班级并分配教师，查看课程和学生关联。':'维护所授班级学生名单，查看关联课程。'}</p></div>{admin&&<button className="primary" onClick={create}>新增班级</button>}</div>
 <section className="class-toolbar" aria-label="班级筛选">
 <OrganizationCascade store={store} value={org==='全部组织'?'':org} allowedIds={admin?undefined:allowed.map(c=>c.orgId)} onChange={id=>{setOrg(id||'全部组织');setIncludeChildren(true)}}/>
 <label className="class-search-field"><span>搜索班级</span><input aria-label="搜索班级" placeholder="班级、课程、教师或工号" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 {org!=='全部组织'&&organizationDescendants(store,org).size>0&&<label className="class-include"><input type="checkbox" checked={includeChildren} onChange={e=>setIncludeChildren(e.target.checked)}/>包含下级组织</label>}
 {(query||org!=='全部组织')&&<button type="button" className="class-reset" onClick={()=>{setQuery('');setOrg('全部组织');setIncludeChildren(true)}}>清除筛选</button>}
 </section>
 <div className="class-results"><span>班级列表</span><small>共 {rows.length} 个班级</small></div>
 <div className="class-card-grid">{rows.map(c=><article className="class-card" key={c.id}>
 <div className="class-card-top"><span className="class-card-icon"><ClassIcon kind="class"/></span><div className="class-card-title"><h3>{c.name}</h3><small className="class-card-id">{c.id}</small></div>
 <svg className="class-card-art" viewBox="0 0 160 90" aria-hidden="true" fill="none"><g transform="rotate(-25 122 45)" stroke="currentColor" strokeWidth="1.1">
  {[0,1,2,3,4,5,6].map(i=><ellipse key={i} cx="122" cy="45" rx={72-i*7} ry={34-i*3}/>)}
 </g></svg>
 </div>
 <div className="class-card-context">
  <div className="class-card-org"><span className="class-card-caption">所属组织</span><ClassCardOrganization store={store} id={c.orgId}/></div>
  <div className="class-card-teacher"><span className="class-card-caption">授课教师</span><span className={!classTeacherIds(c).length?'class-unassigned':''}>{classTeacherNames(store,c).join('、')||'未分配教师'}</span></div>
 </div>
 {!classTeacherIds(c).length&&store.courses.some(k=>k.classId===c.id&&!!k.courseGroupId&&!k.teachingCancellation)&&<p className="class-history-note">已有已关联课程，请分配教师后核对维护权限。</p>}
 <div className="class-card-stats"><div><ClassMetricIcon kind="book"/><span>已关联课程</span><strong>{classCourses(c.id).length}</strong></div><div><ClassMetricIcon kind="students"/><span>授权学生</span><strong>{c.studentIds.length}</strong></div></div>
 <div className="class-card-footer"><div className="class-card-actions">
 {proposalAvailable(c.id)&&<button type="button" onClick={()=>setDialog({type:'proposal',id:c.id})}>学生名单申请</button>}
 {classRosterAccess(store,user,c.id)&&<button type="button" className="primary" onClick={()=>setDialog({type:'roster',id:c.id})}>管理学生</button>}
 <button type="button" className={!classRosterAccess(store,user,c.id)?'primary':''} onClick={()=>setDialog({type:'detail',id:c.id})}>查看详情</button>
 {admin&&<>
  <button type="button" onClick={()=>setDialog({type:'edit',id:c.id})}>编辑班级</button>
  <span className="class-delete-wrap" tabIndex={classDeletionIssue(store,c.id)?0:undefined} data-reason={classDeletionIssue(store,c.id)||undefined} title={classDeletionIssue(store,c.id)||'删除班级'}><button type="button" className="class-delete-action" disabled={!!classDeletionIssue(store,c.id)} aria-describedby={classDeletionIssue(store,c.id)?'class-delete-hint-'+c.id:undefined} onClick={()=>setDialog({type:'delete',id:c.id})}>删除</button></span>
 </>}</div>
 {admin&&classDeletionIssue(store,c.id)&&<small className="class-card-sr-only" id={'class-delete-hint-'+c.id}>删除受限 · {classDeletionIssue(store,c.id)}</small>}
 </div>
 </article>)}</div>{!rows.length&&<section className="empty">{allowed.length?'没有匹配的班级':'当前账号没有授权班级'}</section>}
 {editor&&<ClassEditor key={editor.id} store={store} initial={editor} onClose={()=>setDialog(null)} onSave={c=>commit(saveClass(store,user,c),'班级已保存')}/>}
 {dialog?.type==='roster'&&selected&&<ClassRosterEditor key={selected.id} store={store} user={user} classId={selected.id} onClose={()=>setDialog(null)} onSave={s=>commit(s,'学生名单已保存')}/>}
 {dialog?.type==='proposal'&&selected&&store.school&&proposalAvailable(selected.id)&&<SchoolRosterProposals key={store.school.school+':'+store.school.userId+':'+selected.id} me={store.school} classId={selected.id} className={selected.name} closed={classCourses(selected.id).length>0&&classCourses(selected.id).every(c=>c.teachingStatus==='已结束')} onClose={()=>setDialog(null)}/>}
 {dialog?.type==='detail'&&selected&&<ClassDetail store={store} user={user} cls={selected} onClose={()=>setDialog(null)}/>}
 {dialog?.type==='delete'&&selected&&<DeleteClass store={store} user={user} cls={selected} onClose={()=>setDialog(null)} onConfirm={()=>commit(removeClass(store,user,selected.id),'班级已删除')}/>}
 </div>;
}
function ClassOrganizationPath({store,id}:{store:Store;id:string}){
 const path=organizationPathItems(store,id);
 return <span className="class-organization-path">{path.length?path.map(org=><span className="class-organization-part" key={org.id}>{org.name}</span>):'未知组织'}</span>;
}
function ClassCardOrganization({store,id}:{store:Store;id:string}){
 const path=organizationPathItems(store,id);
 return <div className="class-card-org-path">{path.length?<>{path.length>1&&<small>{path.slice(0,-1).map(o=>o.name).join(' / ')}</small>}<strong>{path[path.length-1].name}</strong></>:<strong>未知组织</strong>}</div>;
}
function ClassMetricIcon({kind}:{kind:'book'|'students'}){
 return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{kind==='book'?<><path d="M12 6c-3-2-6-2-9-1v13c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Z"/><path d="M12 6v13"/></>:<><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v1"/></>}</svg>;
}
function ClassDetail({store,user,cls,onClose}:{store:Store;user:User;cls:Classroom;onClose:()=>void}){
 const [section,setSection]=useState<'courses'|'students'>('courses'),[search,setSearch]=useState('');
 const ref=useDialogKeyboard(true,onClose),visible=new Set(store.school?.role==='管理端'&&store.school.permissions?.includes('courses:read')?store.courses.map(c=>c.id):courseIds(store,user)),courses=store.courses.filter(c=>c.classId===cls.id&&!!c.courseGroupId&&!c.teachingCancellation&&visible.has(c.id));
 const teachers:User[]=classTeacherIds(cls).map(id=>store.users.find(u=>u.id===id)||{id,name:'教师资料不可用',phone:'',role:'教师端',orgId:cls.orgId,status:'停用',access:'受限管理'});
 const members=cls.studentIds.map(id=>store.users.find(u=>u.id===id)).filter((u):u is User=>!!u);
 const query=search.trim().toLowerCase();
 const shownCourses=courses.filter(c=>[c.name,...courseTeacherIds(store,c).map(id=>store.users.find(u=>u.id===id)?.name||id)].join(' ').toLowerCase().includes(query));
 const shownMembers=members.filter(u=>[u.name,u.studentNumber,u.id].join(' ').toLowerCase().includes(query));
 return <div className="overlay class-workspace-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="modal class-detail-modal class-workspace-dialog class-detail-v2" ref={ref} role="dialog" aria-modal="true" aria-label="班级详情">
 <div className="class-detail-header">
  <span className="class-card-icon"><ClassIcon kind="class"/></span>
  <div><p>班级详情</p><h2>{cls.name}</h2><small>{cls.id}</small></div>
  <button type="button" onClick={onClose} aria-label="关闭">×</button>
 </div>
 <div className="class-detail-body">
  <aside className="class-detail-sidebar">
   <h3>班级概览</h3>
   <section><h4><ClassIcon kind="folder"/>所属组织</h4><ClassOrganizationPath store={store} id={cls.orgId}/></section>
   <section><h4><ClassIcon kind="teacher"/>授课教师</h4>
    {teachers.length?teachers.map(t=><div className="class-detail-person" key={t.id}><ProfilePhoto className="class-detail-avatar" photo={t.profilePhoto} name={t.name}/><div><b>{t.name}</b><small>{t.employeeNumber?'工号 '+t.employeeNumber:t.id}{t.status==='停用'?' · 已停用':''}</small></div></div>):<p>未分配教师</p>}
   </section>
  </aside>
  <section className="class-detail-main">
   <div className="class-detail-main-title"><h3>班级关联</h3><p>查看本班课程和已授权学生</p></div>
   <div className="class-detail-tabs" role="tablist" aria-label="班级关联" onKeyDown={e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();const next=e.key==='Home'?'courses':e.key==='End'?'students':section==='courses'?'students':'courses';
    setSection(next);setSearch('');e.currentTarget.querySelectorAll('button')[next==='courses'?0:1]?.focus();
   }}>
    <button type="button" role="tab" tabIndex={section==='courses'?0:-1} aria-selected={section==='courses'} onClick={()=>{setSection('courses');setSearch('')}}>本班课程 <span>{courses.length}</span></button>
    <button type="button" role="tab" tabIndex={section==='students'?0:-1} aria-selected={section==='students'} onClick={()=>{setSection('students');setSearch('')}}>授权学生 <span>{cls.studentIds.length}</span></button>
   </div>
   <div className="class-detail-list" role="tabpanel" aria-label={section==='courses'?'本班课程':'授权学生'}>
    {(section==='courses'?courses.length:members.length)>5&&<input aria-label={section==='courses'?'搜索本班课程':'搜索授权学生'} placeholder={section==='courses'?'搜索课程或教师':'搜索姓名、学号或账号'} value={search} onChange={e=>setSearch(e.target.value)}/>}
    {section==='courses'?shownCourses.map(c=><div className="class-detail-row" key={c.id}><span className="class-detail-row-icon"><ClassMetricIcon kind="book"/></span><div><b>{c.name}</b><small>{c.academicYear||'未设置学年'} · {c.semester||'未设置学期'}</small><small>授课教师：{courseTeacherIds(store,c).map(id=>store.users.find(u=>u.id===id)?.name||id).join('、')||'未分配'}</small></div></div>)
     :shownMembers.map(u=><div className="class-detail-row" key={u.id}><ProfilePhoto className="class-detail-avatar" photo={u.profilePhoto} name={u.name}/><div><b>{u.name}</b><small>{u.studentNumber?'学号 '+u.studentNumber+' · ':''}{u.id}{u.status==='停用'?' · 已停用':''}</small></div></div>)}
    {!(section==='courses'?shownCourses.length:shownMembers.length)&&<p className="class-detail-empty">{query?'没有匹配的记录。':section==='courses'?'暂无已关联课程':'暂无可显示的授权学生'}</p>}
   </div>
  </section>
 </div>
 </div></div>;
}
function DeleteClass({store,user,cls,onClose,onConfirm}:{store:Store;user:User;cls:Classroom;onClose:()=>void;onConfirm:()=>void}){
 const ref=useDialogKeyboard(true,onClose),issue=classDeletionIssue(store,cls.id);
 return <div className="overlay"><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="删除班级"><h2>删除班级</h2><p>确定删除「{cls.name}」？此操作不可撤销。未关联且无引用的旧课程将保留为归档快照。</p>{issue&&<p role="alert">{issue}</p>}<div className="modal-actions"><button onClick={onClose}>取消</button><button disabled={!!issue} onClick={onConfirm}>确认删除</button></div></div></div>;
}

function ClassIcon({kind}:{kind:'class'|'edit'|'delete'|'folder'|'teacher'}){
 return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
 {kind==='class'?<><path d="m3 8 9-4 9 4-9 4-9-4Z"/><path d="M6 10v6c4 3 8 3 12 0v-6M21 8v8"/></>:kind==='edit'?<><path d="m4 16 11-11 4 4-11 11-5 1 1-5Z"/><path d="m13 7 4 4"/></>:kind==='delete'?<><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v7m4-7v7"/></>:kind==='folder'?<path d="M3 7h7l2 3h9v9H3V7Z"/>:<><circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3-8 8-8s8 3 8 8"/></>}
 </svg>;
}
