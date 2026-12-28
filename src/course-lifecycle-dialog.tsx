import {useExperimentPage,ExperimentReadStatus} from './experiment-reader';
import type {Course,Store,User} from './identity';
import {useRef} from 'react';
import {scopedState} from './identity';
import {experimentRunsFor} from './experiments';
import {coursePhase,courseReminder,pendingCourseWork} from './course-lifecycle';
import {ArrowRight,BookOpen,GraduationCap,Info,X} from 'lucide-react';
import './course-lifecycle-dialog.css';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {organizationPath} from './organization-tree';

export function CourseLifecycleDialog({course,store,user,onClose,onConfirm,onNavigate}:{course:Course;store:Store;user:User;onClose:()=>void;onConfirm:()=>void;onNavigate:(page:string)=>void}){
 const phase=coursePhase(course),ending=phase==='进行中',reopening=phase==='已结束';
 const openedPhase=useRef(phase),changed=openedPhase.current!==phase;
 const cls=store.classes.find(c=>c.id===course.classId);
 const action=ending?'确认结课':reopening?'确认重新开课':'确认开课';
 const pending=pendingCourseWork(scopedState(store,user).works,experimentRunsFor(store,user),course.id);
 const experiments=useExperimentPage(store,user,{view:'detail',course:course.id},ending);
 const totals=experiments.data?.totals;
 if(totals){pending.acceptance=totals.pending;pending.unfinished=totals.total-totals.pending-totals.accepted}
 const ref=useDialogKeyboard(true,onClose);
 return <div className="overlay" onClick={onClose}><div className="modal course-lifecycle-dialog" ref={ref} role="dialog" aria-modal="true" aria-label={changed?'教学状态已变更':action} onClick={e=>e.stopPropagation()}>
  <header className="lifecycle-dialog-header"><span className="lifecycle-dialog-icon"><GraduationCap size={22}/></span><div><small>教学状态</small><h2>{changed?'教学状态已变更':ending?'结课检查':reopening?'重新开课':'开课确认'}</h2></div><button type="button" className="lifecycle-close" aria-label="关闭" onClick={onClose}><X size={19}/></button></header>
  <div className="lifecycle-dialog-body">
   <div className="lifecycle-course-context"><span className="lifecycle-context-icon"><BookOpen size={19}/></span><div><strong>{course.name} · {cls?.name||course.classId}</strong><small>{cls?organizationPath(store,cls.orgId)||'组织未配置':'组织未配置'} · {course.classId}</small></div></div>
  {changed?<p className="lifecycle-impact" role="alert">该班教学状态已变更为「{phase}」，请关闭后重新检查。</p>:<><div className="lifecycle-transition"><span>状态变更</span><div><b>{phase}</b><ArrowRight size={17} aria-label="变更为"/><b className="lifecycle-next">{ending?'已结束':'进行中'}</b></div></div>
  {ending?<><div className="lifecycle-impact"><Info size={17}/><p>结课后学生无法提交作业和实验，教师仍可批阅、验收及发布成绩。课程资料和历史记录将保留。</p></div>
   <ExperimentReadStatus read={experiments}/>
   <div className="lifecycle-check"><strong>当前待处理记录</strong><dl>
    <div><dt>待提交作业与测验</dt><dd>{pending.unsubmitted}</dd></div>
    <div><dt>待批阅 / 待发布成绩</dt><dd>{pending.grading} / {pending.unpublished}</dd></div>
    <div><dt>未完成实验 / 待验收</dt><dd>{pending.unfinished} / {pending.acceptance}</dd></div>
   </dl><div className="lifecycle-links">
    {!!(pending.unsubmitted+pending.grading+pending.unpublished)&&<button onClick={()=>onNavigate('作业与测验')}>查看作业与测验</button>}
    {!!(pending.unfinished+pending.acceptance)&&<button onClick={()=>onNavigate('实验成果')}>查看实验成果</button>}
   </div></div><p className="lifecycle-footnote">请确认学生已完成需要提交的任务。结课后可重新开课。</p></>:<div className="lifecycle-impact"><Info size={17}/><p>{reopening?'重新开课后，未超过截止时间的任务可继续提交。':'开课后，授权学生可提交作业和实验。'} 已有资料和服务授权保持不变。</p></div>}</>}
  </div>
  <footer className="lifecycle-dialog-footer"><button type="button" onClick={onClose}>{changed?'关闭':'取消'}</button>{!changed&&<button type="button" className="primary" disabled={experiments.loading||!!experiments.error} onClick={onConfirm}>{action}</button>}</footer>
 </div></div>
}
export function confirmMuteCourseReminder(kind:'开课'|'结课',onMute:()=>void){
 if(window.confirm('关闭本班课程的'+kind+'提醒？课程关联和教学状态保持不变，可在课程详情恢复。若本班无需上这门课，请取消本班安排。'))onMute();
}
export function CourseLifecycleHint({course,onSnooze,onReminder,onCancelClass}:{course:Course;onSnooze?:()=>void;onReminder?:(kind:'开课'|'结课',muted:boolean)=>void;onCancelClass?:()=>void}){
 const reminder=courseReminder(course);
 const kind=coursePhase(course)==='未开始'?'开课':'结课';
 return <>{reminder&&<div className="lifecycle-reminder course-reminder-action" role="status"><span>{reminder}</span>{onSnooze&&<button type="button" onClick={onSnooze}>明天提醒</button>}{onReminder&&<button type="button" onClick={()=>confirmMuteCourseReminder(kind,()=>onReminder(kind,true))}>不再提醒</button>}{kind==='开课'&&onCancelClass&&<button type="button" onClick={onCancelClass}>本班无需上课</button>}</div>}
 {onReminder&&course.teachingReminderMuted?.map(k=><div className="lifecycle-reminder course-reminder-action" key={k}><span>本班已关闭{k}提醒</span><button type="button" onClick={()=>onReminder(k,false)}>恢复{k}提醒</button></div>)}</>;
}
