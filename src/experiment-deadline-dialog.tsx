import {useEffect,useState} from 'react';
import type {Store,User} from './identity';
import {experimentDeadlineIssue,pendingExperimentDeadline,updateExperimentDeadline} from './experiments';
import {localDay} from './course-lifecycle';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './deadline-dialog.css';

export function ExperimentDeadlineDialog({store,user,id,onClose,onSave,onDirtyChange}:{store:Store;user:User;id:string;onClose:()=>void;onSave:(next:Store)=>void;onDirtyChange?:(dirty:boolean)=>void}){
 const assignment=store.experimentAssignments?.find(a=>a.id===id),count=pendingExperimentDeadline(store,user,id);
 const [date,setDate]=useState(assignment?.dueDate||''),[error,setError]=useState('');
 const changed=date!==(assignment?.dueDate||'');
 useEffect(()=>{onDirtyChange?.(changed);return()=>onDirtyChange?.(false)},[changed,onDirtyChange]);
 const issue=changed?experimentDeadlineIssue(store,user,id,date):undefined;
 function close(){if(changed&&!window.confirm('截止日期尚未保存，确定放弃修改？'))return;onClose()}
 const ref=useDialogKeyboard(true,close);
 function save(){
  const next=updateExperimentDeadline(store,user,id,date);
  if(next===store){setError('未保存，请检查日期、课程状态或是否存在相同安排。');return}
  onSave(next);
 }
 return <div className="overlay" onClick={close}><div className="modal deadline-compact" ref={ref} role="dialog" aria-modal="true" aria-label="调整实验截止日期" onClick={e=>e.stopPropagation()}>
  <div className="deadline-compact-head"><div><h2>调整实验截止日期</h2><p>{assignment?.title||'实验已不存在'}</p></div><button type="button" aria-label="关闭" onClick={close}>×</button></div>
  <div className="deadline-compact-body">
   <label className="field">新截止日期<input data-dialog-initial-focus type="date" min={localDay()} value={date} onChange={e=>{setDate(e.target.value);setError('')}}/></label>
   <p className="deadline-compact-note">仅影响 {count} 条未完成记录，已提交和验收记录保持不变。</p>
   {(issue||error)&&<p role="alert" className="deadline-compact-error">{issue||error}</p>}
  </div>
  <div className="deadline-compact-actions"><button onClick={close}>取消</button><button className="primary" disabled={!count||!changed||!!issue} onClick={save}>保存截止日期</button></div>
 </div></div>;
}