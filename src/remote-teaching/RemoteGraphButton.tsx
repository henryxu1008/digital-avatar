import {lazy,Suspense,useState} from 'react';
import {Network} from 'lucide-react';
import type {Me,TeachingCourse} from '../../shared/teaching-api';
import type {Sync,Target} from './use-journal';

const RemoteGraph=lazy(()=>import('./RemoteGraph'));
type Props={course:TeachingCourse;me:Me;sync:Sync;tick:number;refresh:()=>void};
export type GraphProps=Props&{target:Target;close:()=>void};

export function RemoteGraphButton(props:Props){
 const [open,setOpen]=useState(false);
 const courseId=props.course.id;
 const target={key:JSON.stringify(['knowledge-graph',courseId]),graph:true,courseId,label:'课程知识图谱'};
 const row=props.sync.rows[target.key];
 return <>
  <button aria-haspopup="dialog" onClick={()=>setOpen(true)}><Network/>知识图谱
   {row&&props.sync.available(row)&&<span className="rt-badge" aria-hidden="true">{row.attempt?'待核对':'草稿'}</span>}
  </button>
  {open&&<Suspense fallback={<small role="status">正在加载图谱…</small>}>
   <RemoteGraph {...props} target={target} close={()=>setOpen(false)}/>
  </Suspense>}
 </>;
}
