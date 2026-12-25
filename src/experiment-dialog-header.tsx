import {FlaskConical,CalendarDays,UsersRound,ClipboardCheck,FileUp,X} from 'lucide-react';
import './experiment-dialogs.css';

export function ExperimentDialogHeader({title,subtitle,onClose,closeLabel}:{title:string;subtitle?:string;onClose:()=>void;closeLabel?:string}){
 const Icon=title.includes('名单')?UsersRound:title.includes('日期')?CalendarDays:title.includes('验')?ClipboardCheck:title.includes('提交')?FileUp:FlaskConical;
 return <header className="experiment-dialog-header">
  <span className="experiment-dialog-mark" aria-hidden="true"><Icon size={22}/></span>
  <div><span className="experiment-dialog-eyebrow">实验教学</span><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div>
  <button type="button" className="experiment-dialog-close" aria-label={closeLabel||'关闭'+title} onClick={onClose}><X size={18}/></button>
 </header>;
}
