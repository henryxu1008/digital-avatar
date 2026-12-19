import {organizationStatus} from './identity';
import {translate} from './i18n';
import {useState} from 'react';
import type {Store,Classroom} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function ClassEditor({store,initial,onClose,onSave}:{store:Store;initial:Classroom;onClose:()=>void;onSave:(c:Classroom)=>boolean}){
 const [draft,setDraft]=useState(initial),[query,setQuery]=useState(''),[error,setError]=useState('');
 const creating=!store.classes.some(c=>c.id===initial.id);
 const dirty=creating||JSON.stringify(draft)!==JSON.stringify(initial);
 const close=()=>{if(!dirty||window.confirm('放弃尚未保存的班级授权修改？'))onClose()};
 const dialog=useDialogKeyboard(true,close);
 const teachers=store.users.filter(u=>u.role==='教师端'&&(u.status==='启用'||u.id===initial.teacherId));
 const students=store.users.filter(u=>u.role==='学生端'&&(u.status==='启用'||initial.studentIds.includes(u.id)));
 const visible=students.filter(u=>(u.name+' '+u.id).toLowerCase().includes(query.trim().toLowerCase()));
 function save(){
  if(!draft.name.trim()){setError('请填写班级名称。');return}
  if(store.classes.some(c=>c.id!==draft.id&&c.orgId===draft.orgId&&c.name.trim()===draft.name.trim())){setError('该组织中已有同名班级。');return}
  if(!onSave({...draft,name:draft.name.trim()}))setError('保存失败，请检查班级授权和权限。');
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label={creating?'新增班级':'调整班级授权'}>
 <div className="modal-head"><h2>{creating?'新增班级':'调整班级授权'}</h2><button type="button" onClick={close} aria-label="关闭">×</button></div>
 <form onSubmit={e=>{e.preventDefault();save()}}>
 <label className="field">所属组织<select value={draft.orgId} onChange={e=>setDraft({...draft,orgId:e.target.value})}>{store.orgs.filter(o=>organizationStatus(o)==='启用'||o.id===draft.orgId).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
 <label className="field">班级名称<input maxLength={80} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
 <label className="field">授课教师<select value={draft.teacherId} onChange={e=>setDraft({...draft,teacherId:e.target.value})}><option value="">未分配教师</option>{teachers.map(u=><option key={u.id} value={u.id}>{u.name} · {u.id}{u.status==='停用'?'（已停用）':''}</option>)}</select></label>
 <h3>授权学生 · {draft.studentIds.length} 人</h3><p className="muted">名单变更会影响当前课程访问权限。停用账号无法访问课程。</p>
 <input aria-label="搜索授权学生" placeholder="搜索姓名或账号" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="class-member-list">{visible.map(u=><label className="source" key={u.id}><input type="checkbox" checked={draft.studentIds.includes(u.id)} onChange={e=>setDraft({...draft,studentIds:e.target.checked?[...new Set([...draft.studentIds,u.id])]:draft.studentIds.filter(id=>id!==u.id)})}/>{u.name} · {u.id}{u.status==='停用'?'（已停用）':''}</label>)}
 {!visible.length&&<p className="muted">没有匹配的学生。</p>}</div>
 {error&&<p role="alert">{translate(error)}</p>}
 <div className="modal-actions"><button type="button" onClick={close}>取消</button><button type="submit" className="primary" disabled={!dirty}>{creating?'创建班级':'确认授权'}</button></div>
 </form></div></div>;
}
