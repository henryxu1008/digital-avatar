import {FlaskConical,X} from 'lucide-react';
import './experiment-dialogs.css';

export function ExperimentDialogHeader({title,subtitle,onClose,closeLabel}:{title:string;subtitle?:string;onClose:()=>void;closeLabel?:string}){
 return <header className="experiment-dialog-header">
  <span className="experiment-dialog-mark" aria-hidden="true"><FlaskConical size={22}/></span>
  <div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div>
  <button type="button" className="experiment-dialog-close" aria-label={closeLabel||'关闭'+title} onClick={onClose}><X size={18}/></button>
 </header>;
}
