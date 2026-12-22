import {ExperimentDialogHeader} from './experiment-dialog-header';
import {useEffect,useState} from 'react';
import type {Store,User} from './identity';
import {experimentDeadlineIssue,pendingExperimentDeadline,updateExperimentDeadline} from './experiments';
import {localDay} from './course-lifecycle';
import {useDialogKeyboard} from './use-dialog-keyboard';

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
 return <div className="overlay" onClick={close}><div className="modal experiment-modal experiment-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="调整实验截止日期" onClick={e=>e.stopPropagation()}>
  <ExperimentDialogHeader title="调整实验截止日期" subtitle={assignment?.title||"实验已不存在"} onClose={close}/><div className="experiment-dialog-body experiment-dialog-grid"><main className="experiment-dialog-main"><h3>日期设置</h3><label className="field">新截止日期<input data-dialog-initial-focus type="date" min={localDay()} value={date} onChange={e=>{setDate(e.target.value);setError('')}}/></label>
  {(issue||error)&&<p role="alert" className="experiment-reward-warning">{issue||error}</p>}
  </main><aside className="experiment-dialog-aside"><h3>影响范围</h3><p className="experiment-dialog-note">当前有 {count} 条未完成记录。保存后所有学生将看到新截止日期，已有提交和验收记录保留。</p></aside></div><div className="modal-actions experiment-dialog-actions"><button onClick={close}>取消</button><button className="primary" disabled={!count||!changed||!!issue} onClick={save}>保存截止日期</button></div>
 </div></div>;
}
