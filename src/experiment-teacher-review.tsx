import {experimentContext} from './experiment-context';
import {saveExperimentPage} from './experiment-page';
import {useRef,useState} from 'react';
import type {Store,User} from './identity';
import type {ExperimentRun,ExperimentAssignment} from './experiments';
import {reviewExperiment} from './experiments';
import {persistEditorStore} from './local-persistence';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import {ExperimentTextSection} from './experiment-text-section';
import {ExperimentAttachmentList} from './experiment-attachment-controls';
import {ExperimentReviewAssistant} from './experiment-review-assistant';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {translate} from './i18n';

type Props={
 store:Store;user:User;setStore:(next:Store)=>void;run:ExperimentRun;assignment:ExperimentAssignment;
 passed:boolean;feedback:string;onChange:(patch:{passed?:boolean;feedback?:string})=>void;
 onClose:()=>void;onSaved:()=>void;
};

export function ExperimentTeacherReview({store,user,setStore,run,assignment,passed,feedback,onChange,onClose,onSaved}:Props){
 const [busy,setBusy]=useState(false),[issue,setIssue]=useState('');
 function close(){
  if(busy&&!window.confirm('关闭会停止等待，模型可能已处理请求。可稍后核对上次请求。确定关闭？'))return;
  onClose();
 }
 const ref=useDialogKeyboard(true,close);
 const opinion=useRef<HTMLTextAreaElement>(null);
 function adopt(text:string){
  onChange({feedback:text});
  opinion.current?.focus();
 }
 async function save(){
  const next=reviewExperiment(store,user,run.id,passed,feedback);
  if(next===store){setIssue(translate('实验提交或课程权限已变化，请重新核对。'));return}
  try{
   if(store.school)await (await import('./school-experiments')).commitExperiment(store,next);
   else if(experimentContext(store))await saveExperimentPage(store,next);
   else{persistEditorStore(next,store);setStore(next)}
  }
  catch(e){setIssue(e instanceof Error?translate(e.message):translate('保存失败，请检查浏览器存储空间。'));return}
  onSaved();
 }
 const student=store.users.find(u=>u.id===run.studentId);
 return <div className="overlay" onClick={close}>
  <div ref={ref} className="modal experiment-modal experiment-dialog experiment-teacher-review" role="dialog" aria-modal="true" aria-label="教师初验" onClick={e=>e.stopPropagation()}>
   <ExperimentDialogHeader title="教师初验" subtitle={[assignment.title,student?.name].filter(Boolean).join(' · ')} onClose={close}/>
   <div className="experiment-dialog-body experiment-dialog-grid">
    <main className="experiment-dialog-main">
     <ExperimentTextSection title="验收标准" text={assignment.acceptance}/>
     <ExperimentTextSection title="学生提交" text={run.result||translate('见附件')}/>
     <ExperimentAttachmentList store={store} user={user} runId={run.id} attachments={run.attachments}/>
     {run.evidence?.map((e,i)=><details className="experiment-evidence" key={e.id}><summary>{i+1}. {e.title} · {e.kind}</summary><p>{e.content}</p></details>)}
     {run.courseId===undefined?<p className="experiment-dialog-note">独立实验未关联课程模型，请人工验收。</p>:
      !run.result?.trim()&&!run.evidence?.some(e=>e.content.trim())?<p className="experiment-dialog-note">本次仅提交了附件，AI 无法读取文件，请下载后人工核对。</p>:
      <ExperimentReviewAssistant store={store} user={user} student={student} setStore={setStore}
       courseId={run.courseId} run={run} assignment={assignment} busy={busy} onBusy={setBusy}
       feedback={feedback} onAdopt={adopt}/>}
    </main>
    <aside className="experiment-dialog-aside">
     <h3>验收流程</h3>
     <p className="experiment-dialog-note">初验通过后进入平台终验。退回后学生可补充并重新提交。</p>
     <label className="field">验收结论
      <select aria-label="验收结论" value={passed?'通过':'需补充'} onChange={e=>onChange({passed:e.target.value==='通过'})}>
       <option>通过</option><option>需补充</option>
      </select>
     </label>
     <label className="field">验收意见
      <textarea ref={opinion} aria-label="验收意见" maxLength={2000} value={feedback} onChange={e=>onChange({feedback:e.target.value})}/>
      <small>{feedback.length}/2000</small>
     </label>
     {!!assignment.rewardPoints&&<p className="experiment-form-hint">学生奖励 {assignment.rewardPoints} 积分将在终验通过后发放。</p>}
     {!!assignment.teacherRewardPoints&&<p className="experiment-form-hint">全部学生终验通过后，平台向领取教师发放 {assignment.teacherRewardPoints} 积分一次。</p>}
     {issue&&<p role="alert">{issue}</p>}
    </aside>
   </div>
   <div className="modal-actions experiment-dialog-actions">
    <button onClick={close}>取消</button>
    <button className="primary" disabled={busy||!feedback.trim()} onClick={save}>{passed?'初验通过并提交终验':'退回修改'}</button>
   </div>
  </div>
 </div>;
}
