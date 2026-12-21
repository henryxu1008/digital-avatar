import {useState} from 'react';
import type {Notice,Store} from './identity';
import {HomeIcon,HomePanelHeading} from './home-dashboard-ui';
import {DashboardNoticeCard} from './dashboard-notice-card';

export type StudentHomeTask={key:string;title:string;description:string;action:string;run:()=>void};

export function StudentTaskPanel({tasks,onAssignments,onExperiments}:{tasks:StudentHomeTask[];onAssignments:()=>void;onExperiments:()=>void}){
 const [expanded,setExpanded]=useState(false),[page,setPage]=useState(0);
 const pages=Math.max(1,Math.ceil(tasks.length/5)),current=Math.min(page,pages-1);
 return <section className="home-panel home-priority-tasks">
  <HomePanelHeading title="待学习事项" icon={<HomeIcon kind="task"/>} count={tasks.length}/>
  {(expanded?tasks.slice(current*5,current*5+5):tasks.slice(0,3)).map(t=><div className="home-task-row" key={t.key}>
   <span className="task-dot"/><div><b>{t.title}</b><small>{t.description}</small></div><button onClick={t.run}>{t.action}</button>
  </div>)}
  {!tasks.length&&<p className="home-empty">暂无待学习事项。</p>}
  {tasks.length>3&&<button className="text-link" aria-expanded={expanded} onClick={()=>{setExpanded(!expanded);setPage(0)}}>{expanded?'收起事项':'查看全部事项 →'}</button>}
  {expanded&&pages>1&&<div className="cockpit-pagination"><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {pages}</span><button disabled={current>=pages-1} onClick={()=>setPage(current+1)}>下一页</button></div>}
  <div className="student-task-links"><button className="text-link" onClick={onAssignments}>作业与测验 →</button><button className="text-link" onClick={onExperiments}>实验项目 →</button></div>
 </section>;
}

export function StudentNoticePanel({notices,store,onOpen}:{notices:Notice[];store:Store;onOpen:(id?:number)=>void}){
 return <section className="home-panel home-priority-notices">
  <HomePanelHeading title="教学通知" icon={<HomeIcon kind="bell"/>} count={notices.length} action={notices.length>0&&<button className="text-link" onClick={()=>onOpen(0)}>查看全部 →</button>}/>
  <div className="student-notice-list">{notices.slice(0,3).map(n=><DashboardNoticeCard key={n.id} notice={n} store={store} onRead={()=>onOpen(n.id)}/>)}</div>
  {!notices.length&&<p className="home-empty">暂无教学通知</p>}
 </section>;
}
