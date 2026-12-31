import {lazy,Suspense,useState} from 'react';
import {Network} from 'lucide-react';
import type {Store,User} from './identity';
import type {BaseScope} from './knowledge-graph';
import type {ManagementLeaveGuard} from './use-management-leave-guard';
import './knowledge-graph.css';

type CourseScope={scope:'course';courseId:number;user:User;onQuiz?:(ids:string[])=>void};
export type GraphProps=(CourseScope|BaseScope)&{
 store:Store;onSource:(id:string)=>void;
 commitGraph?:(next:Store)=>void|Promise<void>;
 leaveGuard?:ManagementLeaveGuard;
};

const GraphDialog=lazy(()=>import('./knowledge-graph-dialog'));

export function KnowledgeGraphButton(props:GraphProps){
 const [open,setOpen]=useState(false);
 return <>
  <button type="button" className="kg-launch" aria-haspopup="dialog" onClick={()=>setOpen(true)}>
   <Network aria-hidden="true" size={16}/>知识图谱
  </button>
  {open&&<Suspense fallback={<span role="status">正在加载图谱…</span>}>
   <GraphDialog key={props.scope==='course'?props.courseId:props.baseId} {...props} onClose={()=>setOpen(false)}/>
  </Suspense>}
 </>;
}
