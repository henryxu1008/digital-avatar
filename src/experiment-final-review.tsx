import {useState} from 'react';
import type {Store,User} from './identity';
import {canFinalizeExperiment,experimentReviewRewardIssue,finalizeExperimentReview,lastStudentForTeacherReward} from './experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import {ExperimentTextSection} from './experiment-text-section';
import {ExperimentAttachmentList} from './experiment-attachment-controls';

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
 return <div className="overlay" onClick={close}><div className="modal experiment-modal experiment-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="平台终验" onClick={e=>e.stopPropagation()}>
  <ExperimentDialogHeader title="平台终验" subtitle={a?a.title+' · '+name(run?.studentId):undefined} onClose={close}/>
  {!allowed||!run||!a?<div className="experiment-dialog-body"><p role="alert">该记录已处理或当前账号无终验权限。</p></div>:<>
   <div className="experiment-dialog-body experiment-dialog-grid">
    <main className="experiment-dialog-main">
     <ExperimentTextSection title="验收标准" text={a.acceptance}/>
     <ExperimentTextSection title="学生提交" text={run.result||'见附件'}/>
     <ExperimentAttachmentList store={store} user={user} runId={run.id} attachments={run.attachments}/>
     {run.evidence?.map(e=><details className="experiment-evidence" key={e.id}><summary>{e.title} · {e.kind}</summary><p>{e.content}</p></details>)}
     <ExperimentTextSection title="教师初验意见" text={name(initial?.reviewerId)+' · '+(initial?.feedback||'暂无初验意见')}/>
    </main>
    <aside className="experiment-dialog-aside">
     <h3>终验处理</h3>
     <label className="field">终验结论<select data-dialog-initial-focus aria-label="终验结论" value={passed?'通过':'退回补充'} onChange={e=>setPassed(e.target.value==='通过')}><option>通过</option><option>退回补充</option></select></label>
     <p className="experiment-dialog-note">退回后学生可补充并重新初验。通过后按项目规则结算奖励。</p>
     {passed&&!!a.rewardPoints&&<p className="experiment-dialog-note">学生奖励 {a.rewardPoints} 积分</p>}
     {passed&&!!a.teacherRewardPoints&&<p className="experiment-dialog-note">{lastStudentForTeacherReward(store,a,run)?'本次通过后发放':'全部学生通过后发放'}教师奖励 {a.teacherRewardPoints} 积分。</p>}
     {issue&&<p role="alert" className="experiment-reward-warning">{issue}</p>}
     <label className="field">终验意见<textarea aria-label="终验意见" maxLength={2000} value={feedback} onChange={e=>setFeedback(e.target.value)}/></label>
    </aside>
   </div>
   <div className="modal-actions experiment-dialog-actions"><button onClick={close}>取消</button><button className="primary" disabled={!feedback.trim()||!!issue} onClick={()=>{const next=finalizeExperimentReview(store,user,id,passed,feedback);if(next!==store)onSave(next)}}>{passed&&(a.rewardPoints||a.teacherRewardPoints&&lastStudentForTeacherReward(store,a,run))?'终验通过并结算':'确认终验'}</button></div>
  </>}
 </div></div>;
}
