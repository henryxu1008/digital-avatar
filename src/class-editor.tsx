import {organizationStatus} from './identity';
import type {ManagedFields} from './directory-manager-fields';
import {translate} from './i18n';
import {useEffect,useId,useRef,useState} from 'react';
import type {Store,Classroom} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {classTeacherIds} from './class-teachers';
import {OrganizationPicker} from './organization-picker';
import {ProfilePhoto} from './profile-photo-field';
import './class-workspace-dialog.css';

export function ClassEditor({store,initial,onClose,onSave,managed}:{managed?:ManagedFields;store:Store;initial:Classroom;onClose:()=>void;onSave:(c:Classroom)=>boolean}){
 const [draft,setDraft]=useState(()=>({...initial,teacherIds:classTeacherIds(initial)})),[error,setError]=useState(''),[conflict,setConflict]=useState(false),[teacherQuery,setTeacherQuery]=useState('');
 const [teacherOpen,setTeacherOpen]=useState(false);
 const teacherListId=useId();
 const teacherPicker=useRef<HTMLDivElement>(null),teacherSearch=useRef<HTMLInputElement>(null),teacherTrigger=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(!teacherOpen)return;
  teacherSearch.current?.focus();
  const outside=(e:MouseEvent)=>{if(e.target instanceof Node&&!teacherPicker.current?.contains(e.target))setTeacherOpen(false)};
  document.addEventListener('click',outside);
  return()=>document.removeEventListener('click',outside);
 },[teacherOpen]);
 const baseline=useRef(initial);
 const creating=useRef(!store.classes.some(c=>c.id===initial.id)).current;
 const metadata=(c:Classroom)=>JSON.stringify([c.name,c.orgId,classTeacherIds(c).sort()]);
 const dirty=creating||metadata(draft)!==metadata(baseline.current);
 const close=()=>{if(!dirty||window.confirm('放弃尚未保存的班级授权修改？'))onClose()};
 const dialog=useDialogKeyboard(true,close);
 const teachers=store.users.filter(u=>u.role==='教师端'&&(u.status==='启用'||classTeacherIds(initial).includes(u.id)));
 const visibleTeachers=teachers.filter(u=>(u.name+' '+u.id+' '+(u.employeeNumber||'')).toLowerCase().includes(teacherQuery.trim().toLowerCase()));
 const teacherChanged=!creating&&JSON.stringify(classTeacherIds(draft).sort())!==JSON.stringify(classTeacherIds(baseline.current).sort()),orgChanged=!creating&&draft.orgId!==baseline.current.orgId;
 function reload(){const latest=store.classes.find(c=>c.id===initial.id);if(!latest)return;baseline.current=latest;setDraft({...latest,teacherIds:classTeacherIds(latest)});setError('');setConflict(false)}
 function save(){
  if(!draft.name.trim()){setError('请填写班级名称。');return}
  if(!managed&&!store.orgs.some(o=>o.id===draft.orgId&&(organizationStatus(o)==='启用'||!creating&&o.id===baseline.current.orgId))){setError('请选择有效的所属组织。');return}
  if(!managed&&draft.teacherIds.some(id=>!teachers.some(t=>t.id===id))){setError('部分已选教师资料已失效，请移除后重新选择。');return}
  if(store.classes.some(c=>c.id!==draft.id&&c.orgId===draft.orgId&&c.name.trim()===draft.name.trim())){setError('该组织中已有同名班级。');return}
  const latest=store.classes.find(c=>c.id===draft.id);
  if(!creating&&(!latest||metadata(latest)!==metadata(baseline.current))){setConflict(!!latest);setError(latest?'班级资料已被其他操作更新，请重新加载后编辑。':'该班级已被删除，请关闭窗口。');return}
  if(latest&&(JSON.stringify(classTeacherIds(draft).sort())!==JSON.stringify(classTeacherIds(latest).sort())||draft.orgId!==latest.orgId)&&!window.confirm('授课教师变更会调整本班管理权限，组织变更会影响可选学生范围。现有学生名单将保留。确定保存？'))return;
  if(!onSave({...draft,studentIds:latest?.studentIds||draft.studentIds,name:draft.name.trim()}))setError('保存失败，请检查班级授权和权限。');
 }
 return <div className="overlay class-workspace-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal class-workspace-dialog class-editor-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label={creating?'新增班级':'编辑班级'}>
 <div className="modal-head class-workspace-head"><div><h2>{creating?translate('新增班级'):translate('编辑班级')}</h2><p>{creating?translate('建立班级并设置授课教师'):draft.name+' · '+draft.id}</p></div><button type="button" onClick={close} aria-label="关闭">×</button></div>
 <form onSubmit={e=>{e.preventDefault();save()}}>
 <div className="class-editor-body">
 <div className="class-editor-fields">
 <div className="field"><span>所属组织</span>{managed?managed.org('所属组织',draft.orgId,orgId=>setDraft({...draft,orgId})):<OrganizationPicker store={store} label="所属组织" value={draft.orgId} allowedIds={store.orgs.filter(o=>organizationStatus(o)==='启用'||!creating&&o.id===baseline.current.orgId).map(o=>o.id)} onChange={orgId=>setDraft({...draft,orgId})}/>}</div>
 <label className="field">班级名称<input maxLength={80} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
 {managed?managed.teachers(draft.teacherIds,teacherIds=>setDraft({...draft,teacherIds})):<div className="class-teacher-picker" ref={teacherPicker} data-escape-scope={teacherOpen?'open':undefined} onKeyDown={e=>{if(e.key==='Escape'&&teacherOpen){e.preventDefault();e.stopPropagation();setTeacherOpen(false);teacherTrigger.current?.focus()}}}>
 <span className="class-teacher-label" aria-live="polite">授课教师 · 已选 {draft.teacherIds.length} 位</span>
 <button ref={teacherTrigger} type="button" className="class-teacher-trigger" aria-expanded={teacherOpen} aria-controls={teacherOpen?teacherListId:undefined} onClick={()=>{setTeacherOpen(!teacherOpen);setTeacherQuery('')}}><span>选择授课教师</span><span aria-hidden="true">{teacherOpen?'▴':'▾'}</span></button>
 {!!draft.teacherIds.length&&<div className="class-teacher-selected">{draft.teacherIds.map(id=>{const u=teachers.find(t=>t.id===id);return <span key={id}>{u&&<ProfilePhoto className="class-teacher-avatar" photo={u.profilePhoto} name={u.name}/>}<span>{u?.name||id}{u?.employeeNumber?' · '+u.employeeNumber:''}{!u?' · 资料不可用':u.status==='停用'?' · 已停用':''}</span><button type="button" aria-label={'移除 '+(u?.name||id)} onClick={()=>setDraft({...draft,teacherIds:draft.teacherIds.filter(x=>x!==id)})}>×</button></span>})}</div>}
 {teacherOpen&&<div id={teacherListId} className="class-teacher-dropdown"><input ref={teacherSearch} aria-label="搜索授课教师" placeholder="搜索教师姓名、工号或账号" value={teacherQuery} onChange={e=>setTeacherQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>
 <div className="class-teacher-options" role="group" aria-label="授课教师列表">{visibleTeachers.map(u=><label key={u.id}><input type="checkbox" checked={draft.teacherIds.includes(u.id)} onChange={e=>setDraft({...draft,teacherIds:e.target.checked?[...new Set([...draft.teacherIds,u.id])]:draft.teacherIds.filter(id=>id!==u.id)})}/><ProfilePhoto className="class-teacher-avatar" photo={u.profilePhoto} name={u.name}/><span>{u.name} <small>{u.employeeNumber?'工号 '+u.employeeNumber:u.id}{u.status==='停用'?' · 已停用':''}</small></span></label>)}
 {!visibleTeachers.length&&<p className="muted">{teachers.length?'没有匹配的教师。':'暂无可选教师。'}</p>}</div>
 <button type="button" className="class-teacher-done" onClick={()=>{setTeacherOpen(false);teacherTrigger.current?.focus()}}>完成选择</button></div>}
 </div>}
 <p className="muted">{translate('授课教师可管理本班学生，并在课程管理中选择本班实际授课课程。')}</p>
 {teacherChanged&&<p role="status">{classTeacherIds(baseline.current).some(id=>!draft.teacherIds.includes(id))?translate('已移除的教师将失去本班管理权限。'):''}{draft.teacherIds.length?translate('新增教师可管理班级名单。'):translate('未分配教师期间，本班课程将无人维护。')}</p>}
 {orgChanged&&<p role="status">组织变更后保留现有学生，教师可新增学生的范围随之调整。</p>}
 </div>
 {managed?.feedback}{error&&<p role="alert">{translate(error)}</p>}{conflict&&<button type="button" onClick={reload}>重新加载班级</button>}
 </div>
 <div className="modal-actions"><button type="button" onClick={close}>取消</button><button type="submit" className="primary" disabled={managed?.busy||!dirty}>{creating?'创建班级':'保存班级'}</button>
 </div>
 </form></div></div>;
}
