import type {Ref} from 'react';
import type {ExperimentAdvice} from '../shared/experiment-review.mjs';
import './experiment-review-assistant.css';

export function ExperimentAdviceView({advice,feedback,busy,onAdopt,checks,usage}:{
 advice:ExperimentAdvice;feedback:string;busy:boolean;onAdopt:(value:string)=>void;
 checks?:Ref<HTMLHeadingElement>;usage?:{points:number};
}){
 const combined=(feedback.trim()?feedback+'\n\n':'')+advice.feedback;
 return <div className="experiment-ai-advice">
    <h3 ref={checks} tabIndex={-1}>逐项核对</h3>
    {advice.checks.map((check,i)=><div className="experiment-ai-check" key={i}>
     <strong><span className={check.status}>{check.status==='supported'?'有原文依据':check.status==='missing'?'缺少依据':'待人工核实'}</span>{check.criterion}</strong>
     {check.evidence&&<blockquote>{check.evidence}</blockquote>}
     <p>{check.note}</p>
    </div>)}
    <h3>反馈草稿</h3><p>{advice.feedback}</p>
    <div className="experiment-ai-controls">
     <button type="button" disabled={busy||combined.length>2000||feedback.endsWith(advice.feedback)} onClick={()=>onAdopt(combined)}>
      {feedback.trim()?'追加到验收意见':'填入验收意见'}
     </button>
     {usage&&<small>{usage.points.toFixed(4)} 积分</small>}
    </div>
    {combined.length>2000&&!feedback.endsWith(advice.feedback)&&<p role="alert">追加后将超过 2000 字，请手动摘录或精简原意见。</p>}
    <p>建议仅供参考，请核对原文并自行决定验收结论。</p>
   </div>;
}
