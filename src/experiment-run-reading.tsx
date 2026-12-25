import {useId,useRef,useState,type ReactNode} from 'react';
import {guideSteps,splitGuideSections,type GuideFields,type GuideSection} from './experiment-guide-content';

type RunSection=GuideSection|'records'|'questions'|'practice';
export function ExperimentRunReading({detail,records,questions,practice,issue,demo,dueDate}:{detail:GuideFields&{rewardPoints?:number};records:ReactNode;questions?:ReactNode;practice?:ReactNode;issue?:string;demo?:boolean;dueDate:string}){
 const [selected,setSelected]=useState<RunSection>('steps'),id=useId(),scroll=useRef<HTMLDivElement>(null);
 const sections=splitGuideSections(detail),steps=guideSteps(sections.steps);
 const links:{key:RunSection;label:string}[]=[
  {key:'steps',label:'实验步骤'},{key:'criteria',label:'验收标准'},{key:'references',label:'参考资料'},
  {key:'records',label:'成果记录'},...(practice?[{key:'practice' as const,label:'实验操作'}]:[]),
  ...(questions?[{key:'questions' as const,label:'历史答疑'}]:[]),...(sections.notes?[{key:'notes' as const,label:'其他说明'}]:[])
 ];
 const active=links.some(t=>t.key===selected)?selected:'steps';
 function select(key:RunSection){setSelected(key);if(scroll.current)scroll.current.scrollTop=0}
 const panels:Partial<Record<RunSection,ReactNode>>={
  steps:<><h3>实验步骤</h3>{steps.length?<ol className="experiment-reading-steps">{steps.map((s,i)=><li key={i}><span className="experiment-reading-number" aria-hidden="true">{String(i+1).padStart(2,'0')}</span><div><h4>{s.title}</h4>{s.body&&<p>{s.body}</p>}</div></li>)}</ol>:<p>{sections.steps||'尚未填写'}</p>}</>,
  criteria:<><h3>验收标准</h3><p>{sections.criteria||'尚未填写'}</p></>,
  references:<><h3>参考资料</h3><p>{sections.references||'尚未填写'}</p></>,
  records,practice,questions,notes:<><h3>其他说明</h3><p>{sections.notes}</p></>
 };
 return <div className="experiment-run-scroll" ref={scroll}><div className="experiment-reading">
  <div className="experiment-reading-tabs" role="tablist" aria-label="实验详情内容">
   {links.map((t,i)=><button key={t.key} id={id+'-tab-'+t.key} type="button" role="tab" aria-selected={active===t.key} aria-controls={id+'-panel-'+t.key} tabIndex={active===t.key?0:-1}
    onClick={()=>select(t.key)} onKeyDown={e=>{
     const n=e.key==='ArrowRight'?(i+1)%links.length:e.key==='ArrowLeft'?(i+links.length-1)%links.length:e.key==='Home'?0:e.key==='End'?links.length-1:-1;
     if(n<0)return;e.preventDefault();select(links[n].key);e.currentTarget.parentElement?.querySelectorAll('button')[n]?.focus();
    }}>{t.label}</button>)}
  </div>
  <div className="experiment-reading-meta"><span>截止日期 · {dueDate}</span>{demo&&<span>教学演示记录</span>}</div>
  {issue&&<p role="status" className="experiment-run-issue">{issue}</p>}
  {links.map(t=><div key={t.key} id={id+'-panel-'+t.key} role="tabpanel" aria-labelledby={id+'-tab-'+t.key} hidden={active!==t.key} className="experiment-run-section">{panels[t.key]}</div>)}
 </div></div>;
}

