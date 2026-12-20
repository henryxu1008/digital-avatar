import {useState} from 'react';
import type {Store,User} from './identity';
import {localDateTime,pendingAssignmentGroup,updateAssignmentDeadline} from './assignment-deadline';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function AssignmentDeadlineDialog({store,user,id,onClose,onSave}:{store:Store;user:User;id:number;onClose:()=>void;onSave:(next:Store)=>void}){
 const work=store.works.find(w=>w.id===id),group=pendingAssignmentGroup(store,user,id);
 const initial=localDateTime(group[0]?.dueAt),[value,setValue]=useState(initial),[error,setError]=useState('');
 const ref=useDialogKeyboard(true,onClose);
 function save(){
  if(value&&(!Number.isFinite(Date.parse(value))||Date.parse(value)<=Date.now())){setError('请选择未来的截止时间，或清空以取消截止。');return}
  const next=updateAssignmentDeadline(store,user,id,value);
  if(next===store){setError('未保存，请检查任务状态和截止时间。');return}
  onSave(next);
 }
 return <div className="overlay" onClick={onClose}><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="调整任务截止时间" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>调整任务截止时间</h2><button aria-label="关闭" onClick={onClose}>×</button></div>
  <p><strong>{work?.title||'任务已不存在'}</strong></p>
  <p className="muted">仅影响本任务尚未提交的 {group.length} 条学生记录。已提交记录保持原截止时间。</p>
  <label className="field">新的截止时间（选填）<input type="datetime-local" value={value} onChange={e=>{setValue(e.target.value);setError('')}}/></label>
  <small className="muted">清空时间可允许未提交学生在课程进行中继续提交。</small>
  {error&&<p role="alert">{error}</p>}
  <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" disabled={!group.length||value===initial} onClick={save}>保存截止时间</button></div>
 </div></div>;
}
