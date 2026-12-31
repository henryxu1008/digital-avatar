import {useExperimentPage} from './experiment-reader';
import {CourseAvatarDialog} from './course-avatar-dialog';
import type {CourseAvatarPreviewUsage} from './course-avatar-dialog';
import {useState,useEffect,useRef} from 'react';
import type {Course,Store,User,CourseTeachingPlanInput} from './identity';
import {CourseTeachingPlansDialog} from './course-teaching-plans-dialog';
import {classesFor,scopedState,teacherCourseQA,courseTeacherIds,cancelledCoursesFor} from './identity';
import {CourseCancellationDialog} from './course-cancellation-dialog';
import {trainingPublishIssue} from './training-commerce';
import {experimentAssignmentsFor} from './experiments';
import {courseDeletionIssue} from './course-deletion';
import {coursePhase,courseReminder} from './course-lifecycle';
import {CourseLifecycleDialog,CourseLifecycleHint,confirmMuteCourseReminder} from './course-lifecycle-dialog';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {organizationPath} from './organization-tree';
import './teacher-courses.css';

type Props={onLinkAvatar:(changes:{courseId:number;avatarId:number|null}[],defaultAvatarId?:number)=>boolean;onPreviewUsage:(input:CourseAvatarPreviewUsage)=>boolean;store:Store;user:User;initialCourseId?:number|null;onCreate:()=>void;onEdit:(c:Course)=>void;onPlans:(id:number,plans:CourseTeachingPlanInput[])=>Promise<boolean>;onUnlink:(id:number)=>Promise<boolean>;onDelete:(id:number)=>boolean;onCancelCourse:(id:number,reason:string)=>boolean;onRestoreCourse:(id:number)=>boolean;onTransition:(id:number,to:NonNullable<Course['teachingStatus']>)=>boolean;onSnooze:(id:number)=>void;onReminder:(id:number,kind:'开课'|'结课',muted:boolean)=>void;onNavigate:(page:string,id:number)=>void};
function CourseCardMore({onEdit,onTransition,onDelete,onCancel,transitionLabel,detail=false}:{onEdit:()=>void;onTransition?:()=>void;onDelete:()=>void;onCancel?:()=>void;transitionLabel?:string;detail?:boolean}){
 const [open,setOpen]=useState(false);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(!open)return;
  const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false)};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);trigger.current?.focus()}};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
  return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)};
 },[open]);
 const run=(action:()=>void)=>{setOpen(false);action()};
 return <div className="teacher-course-more" ref={root}>
  <button type="button" ref={trigger} className="teacher-course-more-trigger" aria-label="更多课程操作" aria-expanded={open} onClick={()=>setOpen(!open)}><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>
  {open&&<div className="teacher-course-more-panel"><button type="button" onClick={()=>run(onEdit)}>编辑信息</button>{onTransition&&<button type="button" onClick={()=>run(onTransition)}>{transitionLabel}</button>}{onCancel&&<button type="button" onClick={()=>run(onCancel)}>取消本班安排</button>}<button type="button" className="teacher-course-delete" onClick={()=>run(onDelete)}>{detail?'删除本班课程':'删除'}</button></div>}
 </div>;
}
function CourseArtwork(){
 return <svg className="teacher-course-art" viewBox="0 0 148 96" fill="none" aria-hidden="true">
  <ellipse cx="82" cy="83" rx="54" ry="8" fill="#5140a8" opacity=".13"/>
  <path d="m28 59 49-20 49 18-49 23z" fill="#9c89ef" stroke="#7761d6" strokeWidth="1.4" strokeLinejoin="round"/>
  <path d="m28 59 49 21v8L28 67z" fill="#6951d0"/><path d="m77 80 49-23v8L77 88z" fill="#b6a7f6" stroke="#7761d6" strokeWidth="1.2"/>
  <path d="m35 48 43-20 43 16-43 23z" fill="#d4caff" stroke="#927deb" strokeWidth="1.4" strokeLinejoin="round"/>
  <path d="m35 48 43 19v8L35 56z" fill="#8c76e6"/><path d="m78 67 43-23v8L78 75z" fill="#eae4ff" stroke="#927deb" strokeWidth="1.2"/>
  <path d="M75 26C64 15 49 15 36 21v24c14-5 27-4 39 6 11-12 25-17 40-15V12c-16-1-29 4-40 14Z" fill="#f9f7ff" stroke="#8c76e6" strokeWidth="1.7" strokeLinejoin="round"/>
  <path d="M75 26v25M43 27c10-3 19-1 26 4m-26 2c10-3 19-1 26 4m12-9c8-7 18-11 28-11m-28 17c8-7 18-11 28-11" stroke="#b4a3f1" strokeWidth="1.6" strokeLinecap="round"/>
  <path d="m126 18 2 5 5 2-5 2-2 5-2-5-5-2 5-2zM22 34l1.5 3.5L27 39l-3.5 1.5L22 44l-1.5-3.5L17 39l3.5-1.5z" fill="#927deb" opacity=".7"/>
 </svg>;
}
function CourseMetaIcon({kind}:{kind:'term'|'class'|'files'}){
 const paths={term:'M4 7h16v13H4zM8 4v6m8-6v6M4 12h16',class:'M3 9l9-5 9 5-9 5zM6 11v5c4 3 8 3 12 0v-5',files:'M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h7'};
 return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]}/></svg>;
}
const resourceIcons:Record<string,string>={
 '教材与资料':'M4 5h6l2 2 2-2h6v14h-6l-2 2-2-2H4zM12 7v14',
 '问答库':'M4 5h16v11H9l-5 4zM8 9h8m-8 3h5',
 '课程专属服务':'m12 3 9 5-9 5-9-5zM3 8v9l9 5 9-5V8M12 13v9',
 '作业与测验':'M6 4h12v17H6zM9 9l2 2 4-4M9 15h6',
 '实验安排':'M9 3h6m-5 0v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M7 16h10',
 '学情分析':'M4 20V5m0 15h16M8 16v-4m5 4V8m5 8V5',
 '班级与学生':'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 20v-2a7 7 0 0 1 14 0v2m1-16a4 4 0 0 1 0 8m1 2a6 6 0 0 1 4 6'
};
function ResourceIcon({title}:{title:string}){
 return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={resourceIcons[title]}/></svg>;
}
export function TeacherCourseManagement({onLinkAvatar,onPreviewUsage,store,user,initialCourseId,onCreate,onEdit,onPlans,onUnlink,onDelete,onCancelCourse,onRestoreCourse,onTransition,onSnooze,onReminder,onNavigate}:Props){
 const data=scopedState(store,user),classes=classesFor(store,user);
 const storageKey='teacher-course-list:'+user.id;
 const [saved]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(storageKey)||'{}') as {query?:string;status?:string;page?:number}}catch{return {}}});
 const [selected,setSelected]=useState<number|null>(initialCourseId??null),[query,setQuery]=useState(saved.query||''),[statusFilter,setStatusFilter]=useState(saved.status||'全部'),[page,setPage]=useState(Math.max(1,Number(saved.page)||1));
 const [deleting,setDeleting]=useState<number|null>(null),[transition,setTransition]=useState<number|null>(null),[planning,setPlanning]=useState<number|null>(null);
 const [introExpanded,setIntroExpanded]=useState(false);
 const [linking,setLinking]=useState<number|null>(null);
 const [courseAction,setCourseAction]=useState<{id:number;mode:'cancel'|'restore'}|null>(null);
 const actionCourse=courseAction?.mode==='restore'?cancelledCoursesFor(store,user).find(c=>c.id===courseAction.id):data.courses.find(c=>c.id===courseAction?.id);
 useEffect(()=>{if(courseAction&&!actionCourse)setCourseAction(null)},[courseAction,actionCourse]);
 const cancellationDialog=courseAction&&actionCourse&&<CourseCancellationDialog key={courseAction.id+courseAction.mode} course={actionCourse} store={store} mode={courseAction.mode} onClose={()=>setCourseAction(null)} onConfirm={reason=>{const ok=courseAction.mode==='cancel'?onCancelCourse(courseAction.id,reason):onRestoreCourse(courseAction.id);if(ok)setSelected(null);return ok}}/>;
 const planCourse=data.courses.find(c=>c.id===planning);
 const planDialog=planCourse&&<CourseTeachingPlansDialog key={planCourse.id} store={store} user={user} course={planCourse} onClose={()=>setPlanning(null)} onSave={plans=>onPlans(planCourse.id,plans)} onUnlink={onUnlink} onView={setSelected} onSnooze={onSnooze} onReminder={onReminder}/>;
 const linkCourse=data.courses.find(c=>c.id===linking);
 const linkDialog=linkCourse&&<CourseAvatarDialog key={linkCourse.id} store={store} user={user} initial={linkCourse.id} courses={linkCourse.courseGroupId?data.courses.filter(c=>c.courseGroupId===linkCourse.courseGroupId):[linkCourse]} onClose={()=>setLinking(null)} onLink={onLinkAvatar} onPreviewUsage={onPreviewUsage}/>;
 const transitionCourse=data.courses.find(c=>c.id===transition);
 const deleteTarget=store.courses.find(c=>c.id===deleting),deleteIssue=deleting!==null?courseDeletionIssue(store,user,deleting):undefined;
 const deleteDialog=useDialogKeyboard(deleting!==null,()=>setDeleting(null));
 const deleteContent=deleting!==null&&<div className="overlay"><div className="modal" ref={deleteDialog} role="dialog" aria-modal="true" aria-label={deleteIssue?'无法删除课程':'删除课程'}>
   <div className="modal-head"><h2>{deleteIssue?'无法删除课程':'删除课程'}</h2><button aria-label="关闭" onClick={()=>setDeleting(null)}>×</button></div>
   <p>{deleteTarget?'课程「'+deleteTarget.name+'」· '+(classes.find(c=>c.id===deleteTarget.classId)?.name||deleteTarget.classId):'课程已不存在'}</p>
   {deleteIssue?<p role="alert">{deleteIssue}</p>:<p>{deleteTarget&&coursePhase(deleteTarget)==='未开始'?'确认后取消本班课程，学生将不再看到该课程，开课提醒也会停止。':'仅删除该班课程。'} 其他班级不受影响，课程快照会保留用于审计。</p>}
   <div className="modal-actions">{deleteIssue?<><button onClick={()=>setDeleting(null)}>知道了</button>{deleteTarget&&coursePhase(deleteTarget)==='未开始'&&<><button className="teacher-course-primary" onClick={()=>{setDeleting(null);setCourseAction({id:deleteTarget.id,mode:'cancel'})}}>取消本班安排</button><button onClick={()=>{setDeleting(null);onEdit(deleteTarget)}}>调整开课日期</button>{!deleteTarget.teachingReminderMuted?.includes('开课')&&<button onClick={()=>{confirmMuteCourseReminder('开课',()=>{onReminder(deleteTarget.id,'开课',true);setDeleting(null)})}}>关闭开课提醒</button>}</>}{deleteTarget&&coursePhase(deleteTarget)==='进行中'&&<button className="teacher-course-primary" onClick={()=>{setDeleting(null);setTransition(deleteTarget.id)}}>查看结课检查</button>}</>:<><button onClick={()=>setDeleting(null)}>取消</button><button className="teacher-course-delete" disabled={!deleteTarget} onClick={()=>{if(onDelete(deleting)){setDeleting(null);setSelected(null)}}}>确认删除</button></>}</div>
  </div></div>;
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({query,status:statusFilter,page}))}catch{}},[storageKey,query,statusFilter,page]);
 const course=data.courses.find(c=>c.id===selected);
 const experiments=useExperimentPage(store,user,{view:'detail',course:course?.id},!!course);
 const visible=data.courses.filter(c=>{const cls=classes.find(b=>b.id===c.classId);return (statusFilter==='全部'||coursePhase(c)===statusFilter)&&[c.name,c.academicYear,c.semester,cls?.name,cls?.id,cls&&organizationPath(store,cls.orgId)].join(' ').toLowerCase().includes(query.trim().toLowerCase())});
 const groupFor=(c:Course)=>c.courseGroupId?data.courses.filter(x=>x.courseGroupId===c.courseGroupId&&(!store.school||x.semester===c.semester)):[c];
 const grouped=[...new Map(visible.map(c=>[store.school?JSON.stringify([c.courseGroupId||c.id,c.semester]):c.courseGroupId||'course:'+c.id,c] as const)).values()];
 const pages=Math.max(1,Math.ceil(grouped.length/10)),currentPage=Math.min(page,pages),rows=grouped.slice((currentPage-1)*10,currentPage*10);
 const reset=()=>{setQuery('');setStatusFilter('全部');setPage(1)};
 const cls=course&&classes.find(b=>b.id===course.classId);
 const status=(c:Course)=>coursePhase(c);
 const transitionLabel=(c:Course)=>status(c)==='未开始'?'开课':status(c)==='进行中'?'结课':'重新开课';
 const transitionDialog=transitionCourse&&<CourseLifecycleDialog course={transitionCourse} store={store} user={user} onClose={()=>setTransition(null)} onNavigate={page=>{setTransition(null);onNavigate(page,transitionCourse.id)}} onConfirm={()=>{if(onTransition(transitionCourse.id,coursePhase(transitionCourse)==='进行中'?'已结束':'进行中'))setTransition(null)}}/>;
 const courseProducts=course?(store.personal[user.id]?.trainingProducts||[]).filter(p=>p.policy?.courseId===course.id):[];
 const publishedService=courseProducts.find(p=>p.status==='已发布');
 const serviceIssue=publishedService&&trainingPublishIssue(store,user,publishedService);
 const links=course?[
  {title:'教材与资料',description:'维护教材章节和课程学习资料',count:course.materials.length+' 份',page:'教材与资料'},
  {title:'问答库',description:'维护课程问答及版本',count:teacherCourseQA(store,user,course.id).filter(q=>q.enabled).length+' 条启用',page:'问答库'},
  {title:'课程专属服务',description:serviceIssue?'课程 AI 助教不可用：'+serviceIssue+'。请进入服务页处理。':publishedService?'课程 AI 助教：'+publishedService.name+' · 由本人分身和技能提供':'通过课程专属服务配置 AI 助教，绑定本人分身和技能后供授权学生使用',count:serviceIssue?'需处理':publishedService?'已发布':courseProducts.length?courseProducts.length+' 项未发布':'尚未配置',page:'技能商品'},
  {title:'作业与测验',description:'发布任务、批阅和查看成绩',count:new Set(data.works.filter(w=>w.courseId===course.id).map(w=>w.assignmentId||w.id)).size+' 项记录',page:'作业与测验'},
  {title:'实验安排',description:'安排本课程实验和指导',count:(experiments.data?.totals.assignments??experimentAssignmentsFor(store,user).filter(a=>a.courseId===course.id).length)+' 项',page:'实验安排'},
  {title:'学情分析',description:'查看授权学生学习反馈',count:cls?cls.studentIds.length+' 名学生':'班级未分配',page:'学情分析'},
  {title:'班级与学生',description:'查看课程所属班级和名单',count:cls?.name||'未分配',page:'班级与学生'}
 ]:[];
 if(course&&!course.courseGroupId)return <div className="teacher-course-ui teacher-course-detail">
  <button className="teacher-course-back" onClick={()=>setSelected(null)}>← 返回课程列表</button>
  <section className="teacher-course-panel"><h1>{course.name}</h1><p>此历史记录尚未确认班级关联，学生端暂不显示。</p>
   <button className="teacher-course-primary" onClick={()=>setPlanning(course.id)}>确认班级关联</button></section>{planDialog}
 </div>;
 if(course)return <div className="teacher-course-ui teacher-course-detail">
  <button className="teacher-course-back" onClick={()=>setSelected(null)}>← 返回课程列表</button>
  <section className="teacher-course-banner">
   <div className="teacher-course-banner-copy"><div className="teacher-course-title-row"><h1>{course.name}</h1><span className="teacher-course-status" data-phase={status(course)}><i aria-hidden="true"/>{status(course)}</span></div>
    <p className={introExpanded?'':'teacher-course-intro-clamped'}>{course.courseIntro||'暂无课程简介'}</p>
    {(course.courseIntro?.length||0)>110&&<button type="button" className="teacher-course-intro-toggle" aria-expanded={introExpanded} onClick={()=>setIntroExpanded(!introExpanded)}>{introExpanded?'收起简介':'展开简介'}</button>}
   </div>
   <div className="teacher-course-banner-side"><CourseArtwork/></div>
   <div className="teacher-course-banner-toolbar">
    <div className="teacher-course-class-switch"><span>授课班级</span>{groupFor(course).length>1?<select aria-label="切换授课班级" value={course.id} onChange={e=>setSelected(Number(e.target.value))}>{groupFor(course).map(c=>{const b=classes.find(x=>x.id===c.classId);return <option key={c.id} value={c.id}>{b?.name||c.classId} · {status(c)}</option>})}</select>:<strong>{cls?.name||course.classId}</strong>}<small>操作仅对当前班级生效</small></div>
    <div className="teacher-course-actions"><button type="button" disabled={!!store.school} className="teacher-course-primary" onClick={()=>setTransition(course.id)}>{transitionLabel(course)}</button><button type="button" onClick={()=>setPlanning(course.id)}>班级教学计划</button>{!store.school&&<CourseCardMore detail onEdit={()=>onEdit(course)} onDelete={()=>setDeleting(course.id)} onCancel={coursePhase(course)==='未开始'?()=>setCourseAction({id:course.id,mode:'cancel'}):undefined}/>}</div>
   </div>
  </section>
  <section className="teacher-course-panel"><h2>课程信息</h2><dl className="teacher-course-facts">
   <div><dt>学年学期</dt><dd>{[course.academicYear,course.semester].filter(Boolean).join(' · ')||'未设置'}</dd></div>
   <div><dt>授课班级</dt><dd>{cls?.name||course.classId} · {course.classId}</dd></div>
   <div><dt>授课教师</dt><dd>{courseTeacherIds(store,course).map(id=>store.users.find(u=>u.id===id)?.name||id).join('、')||'未分配'}</dd></div>
   <div><dt>教学状态</dt><dd>{status(course)}</dd></div><div><dt>计划开课</dt><dd>{course.teachingStartDate||'未设置'}</dd></div><div><dt>计划结课</dt><dd>{course.teachingEndDate||'未设置'}</dd></div>
  </dl>{!store.school&&<CourseLifecycleHint course={course} onSnooze={()=>onSnooze(course.id)} onReminder={(kind,muted)=>onReminder(course.id,kind,muted)}/>}
   {!!course.teachingHistory?.length&&<details className="lifecycle-history"><summary>教学状态记录（{course.teachingHistory.length}）</summary>
    {course.teachingHistory.slice().reverse().map((event,i)=><p key={i}>{event.from} → {event.to} · {store.users.find(u=>u.id===event.actorId)?.name||event.actorId} · {new Date(event.time).toLocaleString('zh-CN')}</p>)}
   </details>}
  </section>
  <section className="teacher-course-panel teacher-course-resources"><h2>课程教学资源</h2><p className="teacher-course-muted">进入当前课程的教学工作空间。</p>
   <div className="teacher-course-links">{links.map(l=><button key={l.page} onClick={()=>onNavigate(l.page,course.id)}>
    <span className="teacher-resource-top"><span className="teacher-resource-icon"><ResourceIcon title={l.title}/></span><span className="teacher-resource-arrow" aria-hidden="true">↗</span></span>
    <strong>{l.title}</strong><small>{l.description}</small><em>{l.count}</em>
   </button>)}</div>
  </section>
  {transitionDialog}{planDialog}{deleteContent}{cancellationDialog}{linkDialog}
 </div>;
 return <div className="teacher-course-ui">
  {selected!==null&&!course&&<p role="status">该课程已不存在或已失去授权。<button onClick={()=>setSelected(null)}>返回列表</button></p>}
  <div className="teacher-course-heading"><div><h1>课程管理</h1><p>维护课程信息，为不同班级分别安排教学计划。</p></div><button className="teacher-course-primary" disabled={!!store.school||!classes.length} onClick={onCreate}>＋ 新增课程</button></div>
  {!classes.length&&<p className="teacher-course-muted">暂无授权班级，请联系管理员分配班级后创建课程。</p>}
  <section className="teacher-course-panel">
   <div className="teacher-course-toolbar"><h2>课程列表 <span>{grouped.length}</span></h2><div className="teacher-course-filters"><input aria-label="搜索管理课程" placeholder="搜索课程、学期或班级" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/><label className="teacher-course-filter">教学状态 <select aria-label="教学状态" value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setPage(1)}}>{['全部','未开始','进行中','已结束'].map(v=><option key={v}>{v}</option>)}</select></label></div></div>
   <div className="teacher-course-grid">{rows.map(c=><article className="teacher-course-card" key={c.id}>
    <div className="teacher-course-card-cover" data-phase={status(c)}><span className="teacher-course-status"><i aria-hidden="true"/>{!c.courseGroupId?'待确认班级关联':new Set(groupFor(c).map(status)).size>1?'分班安排':status(c)}</span><CourseArtwork/></div>
    <div className="teacher-course-card-body"><div className="teacher-course-card-title"><h3>{c.name}</h3>{!store.school&&groupFor(c).length===1&&c.courseGroupId&&<CourseCardMore onEdit={()=>onEdit(c)} onTransition={()=>setTransition(c.id)} onDelete={()=>setDeleting(c.id)} onCancel={coursePhase(c)==='未开始'?()=>setCourseAction({id:c.id,mode:'cancel'}):undefined} transitionLabel={transitionLabel(c)}/>}</div><p className="teacher-course-card-intro">{c.courseIntro||'暂无课程简介'}</p>
     <dl><div><dt><CourseMetaIcon kind="term"/>学年学期</dt><dd>{new Set(groupFor(c).map(g=>[g.academicYear,g.semester].filter(Boolean).join(' · '))).size>1?'各班独立设置':[c.academicYear,c.semester].filter(Boolean).join(' · ')||'未设置'}</dd></div><div><dt><CourseMetaIcon kind="class"/>{c.courseGroupId?'授课班级':'待确认班级'}</dt><dd>{groupFor(c).map(g=>classes.find(b=>b.id===g.classId)?.name||g.classId).join('、')}</dd></div>{c.courseGroupId&&<div><dt><CourseMetaIcon kind="files"/>{groupFor(c).length>1?'课程资料':'本班资料'}</dt><dd>{groupFor(c).length>1?'各班独立维护':c.materials.length+' 份'}</dd></div>}</dl>
     {!c.courseGroupId?<p className="teacher-course-muted">历史记录待确认，关联后班级和学生端才会显示。</p>:groupFor(c).length>1?groupFor(c).some(g=>courseReminder(g))&&<div className="lifecycle-reminder course-reminder-action"><span>{groupFor(c).filter(g=>courseReminder(g)).length} 个班级已到计划日期</span><button type="button" onClick={()=>setPlanning(c.id)}>查看计划</button></div>:courseReminder(c)&&<div className="lifecycle-reminder course-reminder-action"><span>{courseReminder(c)}</span><button type="button" disabled={!!store.school} onClick={()=>setTransition(c.id)}>{transitionLabel(c)}</button><button type="button" onClick={()=>onSnooze(c.id)}>明天提醒</button><button type="button" onClick={()=>{const kind=coursePhase(c)==='未开始'?'开课':'结课';confirmMuteCourseReminder(kind,()=>onReminder(c.id,kind,true))}}>不再提醒</button>{!store.school&&coursePhase(c)==='未开始'&&<button type="button" onClick={()=>setCourseAction({id:c.id,mode:'cancel'})}>本班无需上课</button>}</div>}
     <div className="teacher-course-actions" data-grouped={groupFor(c).length>1}>{c.courseGroupId?<><button type="button" className="teacher-course-primary" onClick={()=>setSelected(c.id)}>课程详情</button><button type="button" className="teacher-course-plan-action" onClick={()=>setPlanning(c.id)}>班级教学计划</button><button type="button" className="teacher-course-link-action" disabled={!!store.school} onClick={()=>setLinking(c.id)}>{c.courseAvatar?'管理分身':'关联分身'}</button></>:<button type="button" className="teacher-course-primary" onClick={()=>setPlanning(c.id)}>确认班级关联</button>}</div>
    </div>
   </article>)}</div>
   {!visible.length&&<div className="teacher-course-empty">{data.courses.length?'没有匹配的课程。':'暂无授权课程。'}{data.courses.length>0&&(query||statusFilter!=='全部')&&<button onClick={reset}>清除筛选</button>}</div>}
   {pages>1&&<div className="teacher-course-pagination"><span>第 {currentPage} / {pages} 页 · 共 {grouped.length} 门</span><button disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>下一页</button></div>}
  </section>
  {!!cancelledCoursesFor(store,user).length&&<details className="teacher-course-panel cancelled-course-list">
   <summary>已取消的班级课程（{cancelledCoursesFor(store,user).length}）</summary>
   <p className="teacher-course-muted">历史记录已保留。恢复后学生可重新访问本班课程。</p>
   {cancelledCoursesFor(store,user).map(c=><div key={c.id} className="cancelled-course-row">
    <div><strong>{c.name}</strong><small>{classes.find(b=>b.id===c.classId)?.name||c.classId} · {c.classId}</small><small>取消原因 · {c.teachingCancellation?.reason}</small></div>
    <button onClick={()=>setCourseAction({id:c.id,mode:'restore'})}>恢复本班课程</button>
   </div>)}
  </details>}
  {transitionDialog}{planDialog}{deleteContent}{cancellationDialog}{linkDialog}
 </div>;
}
