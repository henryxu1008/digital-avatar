import {commitSchoolSelf} from './school-self-experiments';
import {useExperimentPage,ExperimentReadStatus,ExperimentPager} from './experiment-reader';
import {saveExperimentPage} from './experiment-page';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import {useState} from 'react';
import type {Store,User} from './identity';
import {finalizeSelfExperiment,selfExperimentReviewQueue} from './self-experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function SelfExperimentReviewQueue({store:base,user,onSave,notify}:{store:Store;user:User;notify:(s:string)=>void;onSave:(s:Store)=>void}){
 const [id,setId]=useState<string|null>(null),[passed,setPassed]=useState(true),[feedback,setFeedback]=useState(''),[error,setError]=useState('');
 const [page,setPage]=useState(0),[revision,pin]=useState<number>();
 const read=useExperimentPage(base,user,{view:'reviews',page,selfId:id??undefined},!base.school);
 const store=read.data?.store??base;
 const queue=selfExperimentReviewQueue(store,user),run=queue.find(r=>r.id===id);
 const close=()=>{if(feedback.trim()&&!window.confirm('终验意见尚未保存，确定关闭？'))return;setId(null);setFeedback('');setError('')};
 const ref=useDialogKeyboard(!!run,close);
 return <section className="practice-surface practice-review-card practice-self-review"><div className="practice-review-heading"><div className="practice-review-icon"><BookOpenIcon/></div><div><h3>自主实验终验</h3><p>验收师生自主提交的奖励申请，通过后发放对应奖励。</p></div><span className="practice-review-count">{queue.length} 项</span></div>
  {queue.length?<div className="practice-review-list" tabIndex={0} aria-label="自主实验待终验申请">{queue.map(r=><div className="practice-review-row" key={r.id}><div><strong>{r.title}</strong><small>{r.participantName||store.users.find(u=>u.id===r.studentId)?.name||'已注销用户'} · {r.participantRole||'学生端'}</small></div><button className="primary" onClick={()=>{setId(r.id);pin(r.revision);setPassed(true);setFeedback('');setError('')}}>开始终验</button></div>)}</div>:<div className="practice-review-empty"><span><BookOpenIcon/></span><div><strong>当前没有自主实验待终验申请</strong><small>师生提交的奖励申请会显示在这里。</small></div></div>}
  <ExperimentReadStatus read={read}/>
  <ExperimentPager page={read.data} change={setPage}/>
  {run&&<div className="overlay" onClick={close}><div className="modal experiment-modal experiment-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="自主实验终验" onClick={e=>e.stopPropagation()}>
   <ExperimentDialogHeader title="自主实验终验" subtitle={run.title+" · 奖励 "+(run.rewardPoints||0)+" 积分"} onClose={close}/><div className="experiment-dialog-body experiment-dialog-grid"><main className="experiment-dialog-main"><div className="experiment-detail-block"><h3>验收标准</h3><p>{run.acceptance}</p><h3>提交成果</h3><p style={{whiteSpace:'pre-wrap'}}>{run.result}</p></div>
   <label className="field">终验结论<select aria-label="终验结论" value={passed?'通过':'退回补充'} onChange={e=>setPassed(e.target.value==='通过')}><option>通过</option><option>退回补充</option></select></label>
   <label className="field">终验意见<textarea data-dialog-initial-focus aria-label="终验意见" maxLength={2000} value={feedback} onChange={e=>setFeedback(e.target.value)}/></label>
   {error&&<p role="alert">{error}</p>}
   </main><aside className="experiment-dialog-aside"><h3>终验说明</h3><p className="experiment-dialog-note">通过后按领取时的规则发放奖励。退回后可由参与者补充成果。</p></aside></div><div className="modal-actions experiment-dialog-actions"><button onClick={close}>取消</button><button className="primary" disabled={!feedback.trim()} onClick={async()=>{
    if(store.school){
     if(!revision||run.revision!==revision){setError('提交成果已更新，请重新打开后核对。');return}
     try{
      await commitSchoolSelf(store.school,{kind:'review',id:run.id,expectedRevision:revision,passed,feedback});
      setId(null);setFeedback('');notify('自主实验终验已保存');
     }catch(e){setError(e instanceof Error?e.message:'无法提交终验。')}
     return;
    }
    const next=finalizeSelfExperiment(store,user,run.id,passed,feedback);if(next===store){setError('无法结算，请核对账户和奖励流水。');return}try{
    if(read.partial)await saveExperimentPage(store,next);
    else onSave(next);
    setId(null);setFeedback('');notify('自主实验终验已保存');
   }catch(e){setError(e instanceof Error?e.message:'保存失败，请检查浏览器存储空间。')}}}>{passed?'通过并结算':'退回修改'}</button></div>
  </div></div>}
 </section>
}

function BookOpenIcon(){return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 7v14M12 7C9 4 5.5 4 3 5v14c3-1 6.5-1 9 2m0-14c3-3 6.5-3 9-2v14c-3-1-6.5-1-9 2"/></svg>}
