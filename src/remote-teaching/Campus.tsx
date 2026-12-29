import type {ReactNode} from 'react';
import {BookOpen,ChevronRight,ClipboardList,ChartColumn,ExternalLink,Inbox,Plus,Target} from 'lucide-react';
import type {Me,TeachingCourse,WorksPage,WorkSummary} from '../../shared/teaching-api.ts';
import {AssignmentTable} from '../assignment-list';
import {studentWorkStatus} from '../course-lifecycle';
import {appHref} from '../app-paths';
import {Pagination} from './Learning';
import {teachingPath} from './routes';
import '../style.css';
import '../workbench.css';
import '../workspace-layout.css';
import './campus.css';

type Props={
 me:Me;course?:TeachingCourse;list?:WorksPage;change:(n:number)=>void;open:(id:number)=>void;account?:ReactNode;
 home:()=>void;create?:()=>void;children:ReactNode;followLink:React.MouseEventHandler<HTMLAnchorElement>;
};

export default function Campus({me,course,list,change,open,home,create,children,followLink,account}:Props){
 const teacher=me.role==='教师端';
 const studentStatus=(work:WorkSummary)=>studentWorkStatus(work,course&&{teachingStatus:course.phase});
 const link=(page:'list'|'study'|'quiz'|'interventions')=>appHref(teachingPath({courseId:course?.id,page}));
 function action(w:WorkSummary){
  if(teacher)return w.status==='待批阅'?'教师批阅':'查看详情';
  if(w.status==='已发布')return '查看成绩';
  if(w.status==='待提交')return studentStatus(w)==='待提交'?'去作答':'查看任务';
  return '查看提交';
 }
 return <div className="layout campus">
  <aside id="workspace-sidebar">
   <div className="brand"><span className="mark"><BookOpen/></span><div><b>数字分身</b><small>AI 教学实训</small></div></div>
   <div className="nav-label">{me.role} / 工作空间</div>
   <nav className="menu-scroll" aria-label={me.role+'导航'}>
    <button className="nav active" aria-current="page" onClick={home}><ClipboardList/>作业与测验</button>
    {course&&<>
     {!teacher&&<a className="nav" onClick={followLink} href={link('quiz')}><Target/>自主测验</a>}
     <a className="nav" onClick={followLink} href={link('interventions')}><Inbox/>{teacher?'教学干预':'学习收件箱'}</a>
     <a className="nav" onClick={followLink} href={link('study')}><ChartColumn/>学情统计</a>
    </>}
    <a className="nav" onClick={followLink} href={link('list')}><ExternalLink/>远程教学</a>
   </nav>
  </aside>
  <main>
   <header><div className="crumb">{me.role} <ChevronRight size={14}/> 作业与测验</div>
    <div className="top-right"><span>{me.name} · {me.userId}</span><small>{me.school}</small>{account}</div>
   </header>
   <div className="content">
    <div className="campus-heading"><h1>作业与测验</h1>
     {create&&<button className="primary" onClick={create}><Plus size={16}/>布置作业</button>}
    </div>
    <div className="rt">{children}</div>
    {course&&list&&<section className="assignment-table">
     <div className="course-list-toolbar"><h2>任务列表</h2><span className="muted">共 {list.total} 份</span></div>
     <AssignmentTable rows={list.items} teacher={teacher} course={()=>course.name} student={w=>w.studentName+' · '+w.studentId}
      kind={list.items.some(w=>w.kind==='测验')?w=>w.kind??'作业':undefined}
      label={w=>teacher?w.status:studentStatus(w)}
      actions={w=><button onClick={()=>open(w.id)}>{action(w)}</button>}/>
     <div className="points-pagination"><Pagination data={list} change={change}/></div>
    </section>}
   </div>
  </main>
 </div>;
}
