import {useScheduleConflict} from './experiment-reader';
import {useEffect,useState} from 'react';
import {CalendarDays,ArrowRight} from 'lucide-react';
import type {Store,User} from './identity';
import {experimentDeadlineIssue,pendingExperimentDeadline,updateExperimentDeadline} from './experiments';
import {localDay} from './course-lifecycle';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import './deadline-dialog.css';

export function ExperimentDeadlineDialog({store,user,id,onClose,onSave,onDirtyChange}:{store:Store;user:User;id:string;onClose:()=>void;onSave:(next:Store)=>void;onDirtyChange?:(dirty:boolean)=>void}){
 const assignment=store.experimentAssignments?.find(a=>a.id===id),count=pendingExperimentDeadline(store,user,id);
 const [date,setDate]=useState(assignment?.dueDate||''),[error,setError]=useState('');
 const changed=date!==(assignment?.dueDate||'');
 useEffect(()=>{onDirtyChange?.(changed);return()=>onDirtyChange?.(false)},[changed,onDirtyChange]);
 const duplicate=useScheduleConflict(store,user,changed&&assignment?{jobId:id,templateId:assignment.templateId,date,members:[]}:undefined);
 const issue=duplicate?'部分学生已有相同项目和截止日期的安排。':changed?experimentDeadlineIssue(store,user,id,date):undefined;
 function close(){if(changed&&!window.confirm('截止日期尚未保存，确定放弃修改？'))return;onClose()}
 const ref=useDialogKeyboard(true,close);
 function save(){
  const next=updateExperimentDeadline(store,user,id,date);
  if(next===store){setError('未保存，请检查日期、课程状态或是否存在相同安排。');return}
  onSave(next);
 }
 return <div className="overlay" onClick={close}><div className="modal experiment-modal experiment-dialog deadline-workspace deadline-compact" ref={ref} role="dialog" aria-modal="true" aria-label="调整实验截止日期" onClick={e=>e.stopPropagation()}>
  <ExperimentDialogHeader title="调整截止日期" subtitle={assignment?.title||'实验已不存在'} onClose={close}/>
  <div className="deadline-workspace-body">
   <section><div className="experiment-guide-section-heading"><span aria-hidden="true"><CalendarDays size={18}/></span><h3>截止日期</h3></div>
    <div className="deadline-date-row"><div><small>当前日期</small><strong>{assignment?.dueDate||'未设置'}</strong></div><ArrowRight size={17} aria-hidden="true"/>
     <label className="field">新截止日期<input data-dialog-initial-focus type="date" min={localDay()} value={date} onChange={e=>{setDate(e.target.value);setError('')}}/></label></div>
   </section>
   <p className="experiment-dialog-note">影响 {count} 条未完成记录。已提交和验收记录保持不变。</p>
   {(issue||error)&&<p role="alert" className="deadline-compact-error">{issue||error}</p>}
  </div>
  <div className="modal-actions experiment-dialog-actions"><button onClick={close}>取消</button><button className="primary" disabled={!count||!changed||!!issue} onClick={save}>保存截止日期</button></div>
 </div></div>;
}
