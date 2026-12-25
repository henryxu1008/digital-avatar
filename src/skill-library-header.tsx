import type {ReactNode} from 'react';
import {SkillIllustration} from './skill-visuals';
import './skill-library-header.css';

export function SkillLibraryHeader({title,description,children}:{title:string;description:string;children:ReactNode}){
 return <div className="skill-library-header">
  <div className="skill-library-header-copy"><h1>{title}</h1><p>{description}</p></div>
  <div className="skill-library-header-art"><SkillIllustration/></div>
  <div className="skill-library-header-actions">{children}</div>
 </div>;
}
