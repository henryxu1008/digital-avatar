import {useState} from 'react';
import type {Course,Store} from './identity';
import {organizationPath} from './organization-tree';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function CourseCancellationDialog({course,store,mode,onClose,onConfirm}:{course:Course;store:Store;mode:'cancel'|'restore';onClose:()=>void;onConfirm:(reason:string)=>boolean}){
 const [reason,setReason]=useState('本班无需上课'),[error,setError]=useState('');
 const cls=store.classes.find(c=>c.id===course.classId),restoring=mode==='restore';
 const close=()=>{if(restoring||reason==='本班无需上课'||window.confirm('放弃已填写的取消原因？'))onClose()};
 const ref=useDialogKeyboard(true,close);
 const submit=()=>{if(!restoring&&(!reason.trim()||reason.trim().length>200)){setError('请填写 200 字以内的取消原因。');return}
  if(onConfirm(reason.trim()))onClose();else setError('操作未完成，请检查课程状态、同名课程或授课权限。')};
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal course-cancellation-dialog" ref={ref} role="dialog" aria-modal="true" aria-label={restoring?'恢复本班课程':'取消本班安排'}>
  <div className="modal-head"><h2>{restoring?'恢复本班课程':'取消本班安排'}</h2><button aria-label="关闭" onClick={close}>×</button></div>
  <p><strong>{course.name}</strong> · {cls?.name||course.classId}（{course.classId}）</p>
  {cls&&<p className="teacher-course-muted">{organizationPath(store,cls.orgId)}</p>}
  <p>{restoring?'恢复后，本班学生可再次查看课程及原有记录。计划日期和提醒设置将保留。':'取消后，本班学生将无法访问该课程，开课提醒将停止。已有资料、作业和学情记录会保留，恢复后可继续使用。其他班级不受影响。'}</p>
  {!restoring&&<label className="field">取消原因<textarea maxLength={200} value={reason} onChange={e=>{setReason(e.target.value);setError('')}}/><small>{reason.length}/200</small></label>}
  {restoring&&<p>取消原因 · {course.teachingCancellation?.reason||'未记录'}</p>}
  {error&&<p role="alert">{error}</p>}
  <div className="modal-actions"><button onClick={close}>返回</button><button className={restoring?'primary':'teacher-course-delete'} disabled={!restoring&&!reason.trim()} onClick={submit}>{restoring?'确认恢复':'确认取消本班课程'}</button></div>
 </div></div>;
}
