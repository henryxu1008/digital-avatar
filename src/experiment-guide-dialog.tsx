import {FlaskConical} from 'lucide-react';
import {ExperimentGuideContent as ReadingGuide} from './experiment-reading-guide';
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

export function ExperimentGuideContent({detail,progress,history,summary,assignment=false}:{detail:Guide;progress?:ReactNode;history?:ReactNode;summary?:ReactNode;assignment?:boolean}){
 if(assignment)return <div className="experiment-assignment-overview"><div className="experiment-assignment-main">{progress}{history}</div>{summary}</div>;
 return <ReadingGuide detail={detail} progress={progress} history={history}/>;
}
