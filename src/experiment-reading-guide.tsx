import {useId,useState} from 'react';
import {FlaskConical,Gift} from 'lucide-react';
import type {ReactNode} from 'react';
import {guideSteps,splitGuideSections,type GuideSection} from './experiment-guide-content';
import './experiment-guide-dialog.css';

type Guide={title:string;references:string;guide:string;acceptance:string;rewardPoints?:number};
export function ExperimentGuideHeading({title,context,onClose,eyebrow='实验项目 · 实验指导',closeLabel='关闭实验指导'}:{title:string;context?:string;onClose:()=>void;eyebrow?:string;closeLabel?:string}){
 return <div className="experiment-guide-heading">
  <span className="experiment-guide-mark" aria-hidden="true"><FlaskConical size={22}/></span>
  <div className="experiment-guide-heading-copy"><span>{eyebrow}</span><h2>{title}</h2>{context&&<p>{context}</p>}</div>
  <button type="button" className="experiment-guide-close" aria-label={closeLabel} data-dialog-initial-focus onClick={onClose}>×</button>
 </div>;
}

export function ExperimentGuideContent({detail,progress,history,assignment=false}:{detail:Guide;progress?:ReactNode;history?:ReactNode;assignment?:boolean}){
 const id=useId(),sections=splitGuideSections(detail);
 const tabs: {key:GuideSection;label:string}[]=[
  {key:'steps',label:'实验步骤'},{key:'criteria',label:'验收标准'},{key:'references',label:'参考资料'},
  ...(sections.notes?[{key:'notes' as const,label:'其他说明'}]:[])
 ];
 const [selected,setSelected]=useState<GuideSection>('steps');
 const active=tabs.some(t=>t.key===selected)?selected:'steps';
 if(assignment)return <div className="experiment-assignment-overview">{progress}{history}</div>;
 const steps=guideSteps(sections.steps);
 return <div className="experiment-reading">
  <div className="experiment-reading-tabs" role="tablist" aria-label="实验指导内容">
   {tabs.map((t,i)=><button key={t.key} type="button" id={id+'-tab-'+t.key} role="tab"
    aria-selected={active===t.key} aria-controls={id+'-panel'} tabIndex={active===t.key?0:-1}
    onClick={()=>setSelected(t.key)} onKeyDown={e=>{
     const n=e.key==='ArrowRight'?(i+1)%tabs.length:e.key==='ArrowLeft'?(i+tabs.length-1)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:-1;
     if(n<0)return;e.preventDefault();setSelected(tabs[n].key);
     e.currentTarget.parentElement?.querySelectorAll('button')[n]?.focus();
    }}>{t.label}</button>)}
  </div>
  <div className="experiment-reading-content" id={id+'-panel'} role="tabpanel" aria-labelledby={id+'-tab-'+active} tabIndex={0}>
   {active==='steps'&&steps.length>0?<ol className="experiment-reading-steps">{steps.map((step,i)=><li key={i}>
    <span className="experiment-reading-number" aria-hidden="true">{String(i+1).padStart(2,'0')}</span>
    <div><h3>{step.title}</h3>{step.body&&<p>{step.body}</p>}</div>
   </li>)}</ol>:<div className="experiment-reading-text">{sections[active]||'尚未填写'}</div>}
  </div>
  {!!detail.rewardPoints&&<div className="experiment-reading-reward"><Gift size={17}/><span>完成奖励 · {detail.rewardPoints} 积分 · 验收通过后发放</span></div>}
  {progress}{history}
 </div>;
}