import type {ReactNode} from 'react';
import {FlaskConical} from 'lucide-react';

export function ExperimentTaskCard({kind,status,title,summary,meta,reward,notice,children}:{kind:string;status?:string;title:string;summary?:string;meta?:string;reward?:string;notice?:string;children:ReactNode}){
 const statusTone=status&&/逾期|需补充|待修改/.test(status)?'attention':status&&/已验收|已完成/.test(status)?'complete':status&&/进行中|待平台终验|待验收/.test(status)?'active':'neutral';
 return <article className="experiment-library-card experiment-task-card">
  <div className="project-card-top"><span className="project-card-kind"><span className="project-card-icon" aria-hidden="true"><FlaskConical size={19}/></span>{kind}</span>
   {status&&<span className={'status experiment-status '+statusTone}>{status}</span>}
  </div>
  <h3>{title}</h3>
  {summary&&<p className="experiment-task-summary" title={summary}>{summary}</p>}
  {meta&&<p className="experiment-task-meta">{meta}</p>}
  {reward&&<div className="experiment-task-reward">{reward}</div>}
  {notice&&<p className="experiment-task-notice" role="status">{notice}</p>}
  <div className="actions experiment-card-actions">{children}</div>
 </article>;
}
