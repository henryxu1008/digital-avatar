import type {ReactNode} from 'react';
import {ArrowLeft} from 'lucide-react';
import './studio.css';

export function SkillStudioHeading({title,subtitle,onBack,backLabel,actions}:{title:string;subtitle:string;onBack:()=>void;backLabel:string;actions:ReactNode}){
 return <div className="sh edit"><div className="sa"><button aria-label={backLabel} onClick={onBack}><ArrowLeft/></button><div><h1>{title}</h1><p>{subtitle}</p></div></div><div className="sa">{actions}</div></div>;
}

export function SkillStudioColumns({children}:{children:ReactNode}){
 return <div className="swork">{children}</div>;
}
