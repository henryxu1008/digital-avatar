import {useState} from 'react';
import type {Store,User} from './identity';
import {canFinalizeExperiment,experimentReviewRewardIssue,finalizeExperimentReview,lastStudentForTeacherReward} from './experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function ExperimentFinalReviewDialog({store,user,id,onClose,onSave}:{store:Store;user:User;id:string;onClose:()=>void;onSave:(s:Store)=>void}){
 const [passed,setPassed]=useState(true),[feedback,setFeedback]=useState('');
 const close=()=>{if(!feedback.trim()&&passed||window.confirm('终验意见尚未保存，确定关闭？'))onClose()};
 const ref=useDialogKeyboard(true,close);
 const run=store.experimentRuns?.find(r=>r.id===id&&r.status==='待平台终验');
 const a=store.experimentAssignments?.find(x=>x.id===run?.assignmentId);
 const allowed=canFinalizeExperiment(store,user);
 const initial=run?.reviews?.filter(r=>r.stage==='teacher'&&r.submissionAt===run.submittedAt).at(-1);
 const issue=run&&a&&passed?experimentReviewRewardIssue(store,a,run):undefined;
 const name=(id?:string)=>store.users.find(u=>u.id===id)?.name||'—';
 return <div className="overlay" onClick={close}><div className="modal experiment-modal" ref={ref} role="dialog" aria-modal="true" aria-label="平台终验" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>平台终验</h2><button aria-label="关闭平台终验" onClick={close}>×</button></div>
  {!allowed||!run||!a?<p role="alert">该记录已处理或当前账号无终验权限。</p>:<>
   <p className="muted">{a.title} · {name(run.studentId)}</p>
   <div className="experiment-detail-block"><h3>验收标准</h3><p>{a.acceptance}</p><h3>学生提交</h3><p style={{whiteSpace:'pre-wrap'}}>{run.result}</p>
    {run.evidence?.map(e=><details key={e.id}><summary>{e.title} · {e.kind}</summary><p style={{whiteSpace:'pre-wrap'}}>{e.content}</p></details>)}
    <h3>教师初验意见</h3><p>{name(initial?.reviewerId)} · {initial?.feedback||'暂无初验意见'}</p>
   </div>
   <label className="field">终验结论<select data-dialog-initial-focus aria-label="终验结论" value={passed?'通过':'退回补充'} onChange={e=>setPassed(e.target.value==='通过')}><option>通过</option><option>退回补充</option></select></label>
   <p className="muted">退回后学生补充成果，需重新经过教师初验。终验通过后按项目规则结算奖励。</p>
   {passed&&!!a.rewardPoints&&<p className="experiment-form-hint">学生奖励 {a.rewardPoints} 积分。</p>}
   {passed&&!!a.teacherRewardPoints&&<p className="experiment-form-hint">{lastStudentForTeacherReward(store,a,run)?'本次通过后发放教师奖励':'全部学生终验通过后发放教师奖励'} {a.teacherRewardPoints} 积分。</p>}
   {issue&&<p role="alert" className="experiment-reward-warning">{issue}</p>}
   <label className="field">终验意见<textarea aria-label="终验意见" maxLength={2000} value={feedback} onChange={e=>setFeedback(e.target.value)}/></label>
   <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!feedback.trim()||!!issue} onClick={()=>{const next=finalizeExperimentReview(store,user,id,passed,feedback);if(next!==store)onSave(next)}}>{passed&&(a.rewardPoints||a.teacherRewardPoints&&lastStudentForTeacherReward(store,a,run))?'终验通过并结算':'确认终验'}</button></div>
  </>}
 </div></div>;
}
