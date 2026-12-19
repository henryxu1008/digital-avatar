import {organizationStatus} from './identity';
import {translate} from './i18n';
import {useRef,useState} from 'react';
import type {Store,Classroom} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function ClassEditor({store,initial,onClose,onSave}:{store:Store;initial:Classroom;onClose:()=>void;onSave:(c:Classroom)=>boolean}){
 const [draft,setDraft]=useState(initial),[error,setError]=useState(''),[conflict,setConflict]=useState(false);
 const baseline=useRef(initial);
 const creating=useRef(!store.classes.some(c=>c.id===initial.id)).current;
 const dirty=creating||JSON.stringify([draft.name,draft.orgId,draft.teacherId])!==JSON.stringify([baseline.current.name,baseline.current.orgId,baseline.current.teacherId]);
 const close=()=>{if(!dirty||window.confirm('放弃尚未保存的班级授权修改？'))onClose()};
 const dialog=useDialogKeyboard(true,close);
 const teachers=store.users.filter(u=>u.role==='教师端'&&(u.status==='启用'||u.id===initial.teacherId));
 const metadata=(c:Classroom)=>JSON.stringify([c.name,c.orgId,c.teacherId]);
 const teacherChanged=!creating&&draft.teacherId!==baseline.current.teacherId,orgChanged=!creating&&draft.orgId!==baseline.current.orgId;
 const courseCount=store.courses.filter(c=>c.classId===initial.id).length;
 function reload(){const latest=store.classes.find(c=>c.id===initial.id);if(!latest)return;baseline.current=latest;setDraft(latest);setError('');setConflict(false)}
 function save(){
  if(!draft.name.trim()){setError('请填写班级名称。');return}
  if(store.classes.some(c=>c.id!==draft.id&&c.orgId===draft.orgId&&c.name.trim()===draft.name.trim())){setError('该组织中已有同名班级。');return}
  const latest=store.classes.find(c=>c.id===draft.id);
  if(!creating&&(!latest||metadata(latest)!==metadata(baseline.current))){setConflict(!!latest);setError(latest?'班级资料已被其他操作更新，请重新加载后编辑。':'该班级已被删除，请关闭窗口。');return}
  if(latest&&(draft.teacherId!==latest.teacherId||draft.orgId!==latest.orgId)&&!window.confirm('变更教师会转移本班课程管理权限，变更组织会影响可选学生范围。现有学生名单将保留。确定保存？'))return;
  if(!onSave({...draft,studentIds:latest?.studentIds||draft.studentIds,name:draft.name.trim()}))setError('保存失败，请检查班级授权和权限。');
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label={creating?'新增班级':'编辑班级'}>
 <div className="modal-head"><h2>{creating?'新增班级':'编辑班级'}</h2><button type="button" onClick={close} aria-label="关闭">×</button></div>
 <form onSubmit={e=>{e.preventDefault();save()}}>
 <label className="field">所属组织<select value={draft.orgId} onChange={e=>setDraft({...draft,orgId:e.target.value})}>{store.orgs.filter(o=>organizationStatus(o)==='启用'||o.id===draft.orgId).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
 <label className="field">班级名称<input maxLength={80} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
 <label className="field">授课教师<select value={draft.teacherId} onChange={e=>setDraft({...draft,teacherId:e.target.value})}><option value="">未分配教师</option>{teachers.map(u=><option key={u.id} value={u.id}>{u.name} · {u.id}{u.status==='停用'?'（已停用）':''}</option>)}</select></label>
 <p className="muted">学生名单由授课教师在「管理学生」中维护，管理员也可调整。</p>
 {teacherChanged&&<p role="status">教师变更后，原教师将失去本班管理权限。{draft.teacherId?`新教师可管理本班及关联的 ${courseCount} 门课程。`:'未分配教师期间，本班课程将无人维护。'}</p>}
 {orgChanged&&<p role="status">组织变更后保留现有学生，教师可新增学生的范围随之调整。</p>}
 {error&&<p role="alert">{translate(error)}</p>}{conflict&&<button type="button" onClick={reload}>重新加载班级</button>}
 <div className="modal-actions"><button type="button" onClick={close}>取消</button><button type="submit" className="primary" disabled={!dirty}>{creating?'创建班级':'保存班级'}</button></div>
 </form></div></div>;
}
