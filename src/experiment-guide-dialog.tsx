import {ClipboardCheck,FileStack,FlaskConical,Gift,ListOrdered} from 'lucide-react';
import type {ReactNode} from 'react';
import './experiment-guide-dialog.css';

type Guide={title:string;references:string;guide:string;acceptance:string;rewardPoints?:number};

export function ExperimentGuideHeading({title,context,onClose,eyebrow='实验项目 · 实验指导',closeLabel='关闭实验指导'}:{title:string;context?:string;onClose:()=>void;eyebrow?:string;closeLabel?:string}){
 return <div className="experiment-guide-heading">
  <span className="experiment-guide-mark" aria-hidden="true"><FlaskConical size={24}/></span>
  <div className="experiment-guide-heading-copy"><span>{eyebrow}</span><h2>{title}</h2>{context&&<p>{context}</p>}</div>
  <button type="button" className="experiment-guide-close" aria-label={closeLabel} data-dialog-initial-focus onClick={onClose}>×</button>
 </div>;
}

export function ExperimentGuideContent({detail,progress,history,assignment=false}:{detail:Guide;progress?:ReactNode;history?:ReactNode;assignment?:boolean}){
 if(assignment)return <div className="experiment-assignment-overview">{progress}{history}</div>;
 return <div className="experiment-guide-body">
  <section className="experiment-guide-main" aria-labelledby="experiment-guide-steps">
   <div className="experiment-guide-section-heading"><span aria-hidden="true"><ListOrdered size={19}/></span><h3 id="experiment-guide-steps">实验步骤</h3></div>
   <div className="experiment-guide-text">{detail.guide||'尚未填写'}</div>
   {history}
  </section>
  <div className="experiment-guide-aside">
   {progress}
   <section className="experiment-guide-card">
    <div className="experiment-guide-section-heading"><span aria-hidden="true"><FileStack size={18}/></span><h3>参考资料</h3></div>
    <div className="experiment-guide-text">{detail.references||'尚未填写'}</div>
   </section>
   <section className="experiment-guide-card">
    <div className="experiment-guide-section-heading"><span aria-hidden="true"><ClipboardCheck size={18}/></span><h3>验收标准</h3></div>
    <div className="experiment-guide-text">{detail.acceptance||'尚未填写'}</div>
   </section>
   {!!detail.rewardPoints&&<section className="experiment-guide-reward">
    <span aria-hidden="true"><Gift size={19}/></span><div><h3>完成奖励</h3><p>{detail.rewardPoints} 积分 · 验收通过后发放</p></div>
   </section>}
  </div>
 </div>;
}
