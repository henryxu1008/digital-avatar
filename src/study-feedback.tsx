import {ModelTestResponse} from './model-test-response';
import {quizAttemptAnswer,quizAttemptExpectedAnswer} from './quiz-attempt.ts';
import {courseDisplayLabel} from './course-display';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {useEffect,useState,useRef} from 'react';
import {publishSuggestion,replySuggestion} from './school-study';
import {StudentLearningAnalysis} from './student-learning-analysis';
import {studyEvidence} from './study-evidence';
import {reviewRows} from './study-review';
import type {ReviewRow} from './study-review';
import {visibleQuizAttempts,quizSummary} from './course-quiz';
import type {Course,Store,User,Work,StudyIntervention} from './identity';
import {isLinkedStudyCourse,studyInterventionStudentIds,scopedState,studyInterventionsFor,sendStudyIntervention,completeStudyIntervention} from './identity';
type Props={store:Store;user:User;saveStore:(next:Store)=>boolean;notify:(message:string)=>void;onReview:(course:Course,material?:string,row?:ReviewRow)=>void;initialCourse?:number;teacherMode?:'analysis'|'intervention';onIntervention?:(courseId:number,studentId:string)=>void;initialStudent?:string;initialKind?:StudyIntervention['kind'];initialContext?:{material?:string;point:string;message?:string};onQuiz?:(course:Course,material?:string,point?:string,ids?:string[])=>void;initialIntervention?:string;initialWrong?:boolean;onStudioQuiz?:(row:ReviewRow)=>void;onGrades?:(filter:string)=>void;onWork?:(id:number,itemId?:string)=>void};
const interventionPreview=(value:string)=>value.replace(/^\s{0,3}#{1,6}\s*/gm,'').replace(/\*\*(.*?)\*\*/g,'$1').replace(/^\s*[-*+]\s+/gm,'• ').replace(/^\s*\d+[.)]\s+/gm,'').replace(/\n+/g,' ').trim();
export function StudyFeedback({store,user,saveStore,notify,onReview,initialCourse,teacherMode,onIntervention,initialStudent,initialKind,initialContext,onQuiz,initialIntervention,initialWrong,onStudioQuiz,onGrades,onWork}:Props){
 const scoped=scopedState(store,user),teacher=user.role==='教师端';
 const schoolIds=store.school?new Set(store.school.courses.map(c=>c.id)):undefined;
 const data=schoolIds?{...scoped,courses:scoped.courses.filter(c=>schoolIds.has(c.id))}:scoped;
 const [filter,setFilter]=useState(initialCourse?String(initialCourse):'全部'),[query,setQuery]=useState(teacherMode==='intervention'&&initialStudent&&initialStudent!=='全部'?initialStudent:''),[taskFilter,setTaskFilter]=useState('全部'),[taskPage,setTaskPage]=useState(1);
 const interventionGroupKey=(course:Course)=>JSON.stringify([course.courseGroupId?'group:'+course.courseGroupId:'course:'+course.id,course.academicYear??'',course.semester??'']);
 const interventionGroups=teacher&&teacherMode==='intervention'?[...new Map(data.courses.map(course=>[interventionGroupKey(course),course] as const)).values()]:[];
 const initialInterventionCourse=data.courses.find(course=>course.id===initialCourse);
 // A concrete class/course keeps its identity when another tab unlinks or relinks its teaching plan.
 // Whole-group selections stay on that group/term; a missing concrete course never falls back to “all”.
 const courseScope=(c:Course)=>({id:c.id,classId:c.classId,year:c.academicYear,term:c.semester});
 const [interventionSelection,setInterventionSelection]=useState<{group:string;course?:ReturnType<typeof courseScope>}>(()=>({group:initialInterventionCourse?interventionGroupKey(initialInterventionCourse):initialCourse===undefined?'全部':'',course:initialInterventionCourse&&courseScope(initialInterventionCourse)}));
 const anchor=interventionSelection.course;
 const currentAnchor=anchor&&data.courses.find(c=>c.id===anchor.id&&c.classId===anchor.classId&&c.academicYear===anchor.year&&c.semester===anchor.term);
 const interventionGroup=anchor?(currentAnchor?interventionGroupKey(currentAnchor):''):interventionSelection.group;
 const groupChoice=interventionGroup==='全部'||interventionGroups.some(c=>interventionGroupKey(c)===interventionGroup)?interventionGroup:'';
 const setInterventionGroup=(group:string)=>{
  const members=data.courses.filter(c=>interventionGroupKey(c)===group);
  const single=members.length===1?members[0]:undefined;
  setInterventionSelection({group,course:single&&courseScope(single)});
  setInterventionClassIds(single?[single.classId]:null);
 };
 const [chosenClassIds,setInterventionClassIds]=useState<string[]|null>(initialInterventionCourse?[initialInterventionCourse.classId]:null);
 const interventionClassFilterRef=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{
  if(!teacher||teacherMode!=='intervention')return;
  const closeOnOutside=(event:PointerEvent)=>{if(event.target instanceof Node&&!interventionClassFilterRef.current?.contains(event.target))interventionClassFilterRef.current?.removeAttribute('open')};
  const closeOnEscape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&interventionClassFilterRef.current?.open){interventionClassFilterRef.current.removeAttribute('open');interventionClassFilterRef.current.querySelector('summary')?.focus()}};
  document.addEventListener('pointerdown',closeOnOutside);
  document.addEventListener('keydown',closeOnEscape);
  return ()=>{document.removeEventListener('pointerdown',closeOnOutside);document.removeEventListener('keydown',closeOnEscape)};
 },[teacher,teacherMode]);
 const interventionGroupCourses=interventionGroup==='全部'?data.courses:data.courses.filter(course=>interventionGroupKey(course)===interventionGroup);
 const interventionAvailableClassIds=[...new Set(interventionGroupCourses.map(course=>course.classId))];
 const interventionClassIds=chosenClassIds===null?interventionAvailableClassIds:chosenClassIds.filter(id=>interventionAvailableClassIds.includes(id));
 const interventionAllClassesSelected=interventionAvailableClassIds.length>0&&interventionAvailableClassIds.every(id=>interventionClassIds.includes(id));
  const [compose,setCompose]=useState(teacherMode==='intervention'&&initialCourse&&initialStudent?{courseId:String(initialCourse),studentId:initialStudent,kind:initialKind||'复习资料' as StudyIntervention['kind'],message:initialContext?.message|| (initialContext?'请复习「'+initialContext.point+'」，完成相关自测后反馈仍有疑问的内容。':''),material:initialContext?.material||''}:null);
 useEffect(()=>{
  if(teacherMode!=='intervention'||!initialCourse||!initialStudent)return;
   setCompose({courseId:String(initialCourse),studentId:initialStudent,kind:initialKind||'复习资料',message:initialContext?.message|| (initialContext?'请复习「'+initialContext.point+'」，完成相关自测后反馈仍有疑问的内容。':''),material:initialContext?.material||''});
  },[teacherMode,initialCourse,initialStudent,initialKind,initialContext?.material,initialContext?.point,initialContext?.message]);
 const [reply,setReply]=useState<{id:string;text:string}|null>(null);
 const [expandedTasks,setExpandedTasks]=useState<Set<string>>(()=>new Set(initialIntervention?[initialIntervention]:[]));
 const [followUpId,setFollowUpId]=useState<string|null>(null);
 const [focusedTask,setFocusedTask]=useState<string|undefined>();
 const courseList=teacherMode==='intervention'&&teacher?data.courses.filter(course=>(interventionGroup==='全部'||interventionGroupKey(course)===interventionGroup)&&interventionClassIds.includes(course.classId)):data.courses.filter(c=>filter==='全部'||String(c.id)===filter);
 const courseIds=new Set(courseList.map(c=>c.id)),works=data.works.filter(w=>courseIds.has(w.courseId)),tasks=studyInterventionsFor(store,user).filter(t=>courseIds.has(t.courseId));
 const matches=(id:string)=>[id,store.users.find(u=>u.id===id)?.name||''].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 const visibleTasks=tasks.filter(t=>(!teacher||matches(t.studentId))&&(taskFilter==='全部'||(t.completedAt?'已反馈':'待反馈')===taskFilter));
 const taskPageSize=6,taskPageCount=Math.max(1,Math.ceil(visibleTasks.length/taskPageSize));
 const pagedTasks=visibleTasks.slice((taskPage-1)*taskPageSize,taskPage*taskPageSize);
 useEffect(()=>setTaskPage(1),[query,taskFilter,interventionGroup,interventionClassIds.join('|')]);
 useEffect(()=>setTaskPage(page=>Math.min(page,taskPageCount)),[taskPageCount]);
 const rows=teacherMode==='intervention'?[]:courseList.flatMap(c=>{const students=teacher?(store.classes.find(b=>b.id===c.classId)?.studentIds||[]).filter(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用')&&matches(id)):[user.id];return students.map(id=>{const w=works.filter(w=>w.courseId===c.id&&w.studentId===id),published=w.filter(w=>w.status==='已发布'),evidence=studyEvidence(store,user,id,c.id);const last=Math.max(0,...evidence.events.filter(e=>e.kind==='提问').map(e=>Date.parse(e.time)).filter(Number.isFinite));return {c,id,w,published,avg:published.length?published.reduce((n,x)=>n+x.score,0)/published.length:null,questions:evidence.questions,last:last>1000000000000?new Date(last).toLocaleString():'—'}})});
 const allAttempts=rows.flatMap(r=>studyEvidence(store,user,r.id,r.c.id).attempts);const quiz=quizSummary(allAttempts);
 const name=(id:string)=>store.users.find(u=>u.id===id)?.name||id;
 const metric=(label:string,value:string|number,desc:string)=><div className="metric"><span>{label}</span><strong>{value}</strong><small>{desc}</small></div>;
 const published=works.filter(w=>w.status==='已发布'),average=published.length?published.reduce((n,w)=>n+w.score,0)/published.length:null;
 const commit=(next:Store)=>{if(!saveStore(next))return false;notify('已保存');return true};
 const start=(courseId:number,studentId:string)=>{setFollowUpId(null);setCompose({courseId:String(courseId),studentId,kind:'复习资料',message:'',material:''})};
 const followUp=tasks.find(t=>t.id===followUpId);
 const childOf=(id:string)=>tasks.find(t=>t.parentId===id);
 const continueFollowUp=(id:string)=>{const t=tasks.find(x=>x.id===id);if(!t||!teacher||childOf(id)||!canFollowUp(t))return;const c=data.courses.find(c=>c.id===t.courseId);setFollowUpId(id);setCompose({courseId:String(t.courseId),studentId:t.studentId,kind:'定向答疑',message:'',material:t.material&&c?.materials.includes(t.material)?t.material:''})};
 const jumpTo=useRef<string|undefined>(undefined),[jumpSequence,requestJump]=useState(0);
 const showChild=(id:string)=>{jumpTo.current=id;setTaskFilter('全部');setQuery('');setFocusedTask(id);requestJump(seq=>seq+1)};
 useEffect(()=>{if(!focusedTask||jumpTo.current!==focusedTask)return;const found=visibleTasks.findIndex(task=>task.id===focusedTask);if(found<0)return;
  const next=Math.floor(found/taskPageSize)+1;if(next!==taskPage){setTaskPage(next);return}
  const frame=requestAnimationFrame(()=>{document.getElementById('study-task-'+focusedTask)?.scrollIntoView({block:'center',behavior:'smooth'});jumpTo.current=undefined});
  return ()=>cancelAnimationFrame(frame);
 },[focusedTask,jumpSequence,query,taskFilter,taskPage]);
 const interventionCourses=data.courses.filter(isLinkedStudyCourse);
 const firstCourse=courseList.find(isLinkedStudyCourse);
 const composeCourse=interventionCourses.find(c=>String(c.id)===compose?.courseId);
 const courseKey=interventionGroupKey;
 const composeCourseKey=composeCourse?courseKey(composeCourse):'';
 const canFollowUp=(t:StudyIntervention)=>studyInterventionStudentIds(store,user,t.courseId).includes(t.studentId);
 const interventionCourseGroups=[...new Map(interventionCourses.map(course=>[courseKey(course),course])).values()];
 const classesForComposeCourse=composeCourse?interventionCourses.filter(course=>courseKey(course)===composeCourseKey):[];
 const closeCompose=()=>{if(compose&&(compose.message.trim()||(!followUpId&&compose.material))&&!window.confirm('尚有未发布的干预内容，确定放弃？'))return;setCompose(null);setFollowUpId(null)};
const closeReply=()=>{if(reply?.text.trim()&&!window.confirm('尚有未提交的反馈，确定放弃？'))return;setReply(null)};
 const composeStudents=composeCourse?studyInterventionStudentIds(store,user,composeCourse.id):[];
 const composeAvailable=!!compose&&!!composeCourse&&(compose.studentId==='全部'||composeStudents.includes(compose.studentId));
 const composeDialog=useDialogKeyboard(composeAvailable,closeCompose),replyDialog=useDialogKeyboard(!!reply,closeReply);
 // Another tab can unlink the course while a draft is open. Never switch
 // its recipient implicitly or restore the stale draft on a later relink.
 useEffect(()=>{
  if(compose&&!composeAvailable){
   setCompose(null);setFollowUpId(null);
   notify('课程关联或接收范围已变化，未发布教学干预。');
  }
 },[compose,composeAvailable,notify]);
 const changeRecipient=(field:'courseId'|'studentId',value:string)=>{
  if(!compose||compose[field]===value)return;
  if((compose.message.trim()||followUpId)&&!window.confirm('切换接收范围会清除当前建议内容，确定继续？'))return;
  setFollowUpId(null);
  setCompose(field==='courseId'?{...compose,courseId:value,studentId:'全部',material:'',message:''}:{...compose,studentId:value,message:''});
 };
 const intent=useRef<{digest:string;id:string}|undefined>(undefined);
 const publishCompose=async()=>{
  if(!compose||!composeAvailable||!composeStudents.length)return;
  if(compose.studentId==='全部'&&!window.confirm('将向当前班级 '+composeStudents.length+' 位学生发布相同建议，确认发布？'))return;
  const input={...compose,courseId:Number(compose.courseId),parentId:followUpId||undefined};
  if(store.school){
   const digest=JSON.stringify(input);
   if(intent.current?.digest!==digest)intent.current={digest,id:crypto.randomUUID()};
   if(await publishSuggestion(store,input,intent.current.id,notify)){
    intent.current=undefined;setCompose(null);setFollowUpId(null);notify('已保存');
   }
  }else if(commit(sendStudyIntervention(store,user,input))){setCompose(null);setFollowUpId(null)}
 };
 const review=(w:Work)=>{const c=data.courses.find(c=>c.id===w.courseId);if(c)onReview(c)};
 const showAnalysis=teacherMode!=='intervention',showTasks=teacher&&teacherMode!=='analysis';
 return <div className={"study-feedback"+(!teacher?" student-study-feedback":"")}><div className={teacher?"course-list-toolbar"+(teacherMode==="intervention"?" study-intervention-toolbar":""):"heading study-page-heading"}>{teacher?<h2>{teacherMode==="analysis"?"学习数据":"干预记录"}</h2>:<div><h1>我的学情</h1><p>查看个人学习记录、教师评语及定向学习建议。</p></div>}<div className={"course-filters"+(teacher&&teacherMode==='intervention'?" study-intervention-filters":"")}>{teacher&&teacherMode==='intervention'?<><label className="study-intervention-filter"><span>课程</span><select aria-label="按课程筛选干预记录" value={groupChoice} onChange={e=>{setInterventionGroup(e.target.value);setQuery('')}}>{!groupChoice&&<option value="" disabled>请选择课程</option>}<option value="全部">全部课程</option>{interventionGroups.map(course=><option key={interventionGroupKey(course)} value={interventionGroupKey(course)}>{[course.name,course.academicYear,course.semester].filter(Boolean).join(' · ')}</option>)}</select></label><div className="study-intervention-filter"><span>班级</span><details ref={interventionClassFilterRef} className="study-intervention-class-filter"><summary aria-label="按班级筛选">{interventionAllClassesSelected?'全部班级':`已选 ${interventionClassIds.filter(id=>interventionAvailableClassIds.includes(id)).length} 个班级`}</summary><div className="study-intervention-class-options"><header><span>选择班级</span><button type="button" onClick={()=>setInterventionClassIds(null)}>全选</button><button type="button" onClick={()=>setInterventionClassIds([])}>清空</button></header>{interventionAvailableClassIds.map(id=>{const cls=store.classes.find(item=>item.id===id);return <label key={id}><input type="checkbox" checked={interventionClassIds.includes(id)} onChange={event=>setInterventionClassIds(event.currentTarget.checked?[...new Set([...interventionClassIds,id])]:interventionClassIds.filter(value=>value!==id))}/><span>{cls?.name||'未命名班级'}</span><small>{id}</small></label>})}</div></details></div></>:(!initialCourse||!teacher)&&<select aria-label="学情所属课程" value={filter} onChange={e=>{setFilter(e.target.value);if(teacherMode==='intervention')setQuery('')}}><option value="全部">全部课程</option>{data.courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select>}{teacher&&<input aria-label="搜索学生学情" placeholder="搜索学生姓名或账号" value={query} onChange={e=>setQuery(e.target.value)}/>}{teacherMode==='intervention'&&<button className="primary" disabled={!firstCourse} onClick={()=>firstCourse&&start(firstCourse.id,'全部')}>＋ 发起干预</button>}</div></div>
 {!teacher&&showAnalysis&&<StudentLearningAnalysis key={filter} store={store} user={user} courses={courseList} works={works} saveStore={saveStore} notify={notify} onReview={onReview} onQuiz={onQuiz||((c,m)=>onReview(c,m))} onStudioQuiz={onStudioQuiz} onGrades={onGrades?()=>onGrades(filter):undefined} onWork={onWork} initialIntervention={initialIntervention} initialWrong={initialWrong}/>}
 {teacher&&showAnalysis&&<><div className="metrics study-metrics">{metric('已发布成绩',published.length,'以教师已发布记录为准')}{metric('平均作业分数',average===null?'—':average.toFixed(1),'不等同知识点掌握率')}{metric('课程提问次数',rows.reduce((n,r)=>n+r.questions,0),'依据授权课程会话及学习提问')}{metric('待提交作业',works.filter(w=>w.status==='待提交').length,'当前授权课程')}</div>
 <section className="table-wrap"><h2>{teacher?'学生学习概况':'课程学习概况'}</h2><table><thead><tr><th>课程</th>{teacher&&<th>学生</th>}<th>提问次数</th><th>已发布成绩</th><th>平均分</th><th>最近提问</th><th>自测正确率</th><th>待复习 / 已确认 / 待验证 / 通过</th><th>操作</th></tr></thead><tbody>{rows.map(r=><tr key={r.c.id+'-'+r.id}><td>{r.c.name}</td>{teacher&&<td>{name(r.id)}</td>}<td>{r.questions}</td><td>{r.published.length}</td><td>{r.avg===null?'—':r.avg.toFixed(1)}</td><td>{r.last}</td><td>{(()=>{const x=quizSummary(allAttempts.filter(a=>a.courseId===r.c.id&&a.studentId===r.id));return x.answered?Math.round(x.correct/x.answered*100)+'%（'+x.correct+'/'+x.answered+'）':'—'})()}</td><td>{(()=>{const review=reviewRows(store,user,r.id,[r.c.id]);return review.filter(x=>x.status==='待复习'||x.status==='复习中').length+' / '+review.filter(x=>x.status==='已完成复习').length+' / '+review.filter(x=>x.status==='待自测验证').length+' / '+review.filter(x=>x.status==='已通过自测').length})()}</td><td>{teacher?<button disabled={!isLinkedStudyCourse(r.c)} onClick={()=>onIntervention?onIntervention(r.c.id,r.id):start(r.c.id,r.id)}>定向干预</button>:<button onClick={()=>onReview(r.c)}>进入复习</button>}</td></tr>)}</tbody></table>{!rows.length&&<p className="empty">暂无符合条件的学习记录</p>}<p className="muted">复习数依次为：待复习或复习中、学生已确认复习、等待关联自测、已通过关联自测。学生确认只代表完成复习，不代表已掌握；自测正确率依据各题最近一次作答统计，不代表全部课程知识点掌握率。</p></section>
 <section className="table-wrap"><h2>知识点自测反馈</h2>{quiz.answered?<><p className="muted">最近一次作答：{quiz.correct}/{quiz.answered} 题正确。按知识点汇总已答题目。</p><table><thead><tr><th>知识点</th><th>已答</th><th>正确</th><th>正确率</th></tr></thead><tbody>{quiz.points.map(p=><tr key={p.point}><td>{p.point}</td><td>{p.total}</td><td>{p.correct}</td><td>{Math.round(p.correct/p.total*100)}%</td></tr>)}</tbody></table></>:<p className="empty">暂无自测记录。</p>}{!teacher&&quiz.wrong.length>0&&<><h3>待复习错题</h3>{quiz.wrong.map(a=><div className="intervention-row" key={a.id}><div><h3>{a.point} · {a.question}</h3><p>我的答案：{quizAttemptAnswer(a)}；正确答案：{quizAttemptExpectedAnswer(a)}</p><p className="muted">{a.explanation}</p></div><button onClick={()=>{const c=data.courses.find(c=>c.id===a.courseId);if(c)onReview(c,a.material&&c.materials.includes(a.material)?a.material:undefined)}}>进入复习</button></div>)}</>}</section>
 {!teacher&&<section className="table-wrap"><h2>教师评语与复习建议</h2>{published.length?<table><thead><tr><th>作业</th><th>分数</th><th>教师评语</th><th>操作</th></tr></thead><tbody>{published.map(w=><tr key={w.id}><td>{w.title}</td><td>{w.score}</td><td>{w.comment||'暂无评语'}</td><td><button onClick={()=>review(w)}>进入复习</button></td></tr>)}</tbody></table>:<p className="empty">尚未收到已发布的成绩与评语</p>}</section>}</>}
 {showTasks&&<section className="table-wrap study-compact"><div className="course-list-toolbar"><div><span className="intervention-section-kicker">学生支持</span><h2>{teacher?'教学干预跟踪':'教师定向学习建议'}</h2></div><select aria-label="干预状态" value={taskFilter} onChange={e=>setTaskFilter(e.target.value)}>{['全部','待反馈','已反馈'].map(t=><option key={t}>{t}</option>)}</select></div>{pagedTasks.map(t=>{const expanded=expandedTasks.has(t.id);return <article id={'study-task-'+t.id} className={'intervention-row intervention-record'+(t.id===initialIntervention||t.id===focusedTask?' intervention-highlight':'')} key={t.id}><div className="intervention-record-main"><div className="intervention-record-header"><div><h3>{t.kind} · {data.courses.find(c=>c.id===t.courseId)?.name}</h3><small>{teacher?'学生：'+name(t.studentId):'教师：'+name(t.teacherId)} · {new Date(t.createdAt).toLocaleDateString()}</small></div><div className="intervention-actions"><span className={'status '+(t.completedAt?'green':'')}>{t.completedAt?'已反馈':'待反馈'}</span>{teacher&&t.completedAt&&(childOf(t.id)?<button onClick={()=>showChild(childOf(t.id)!.id)}>查看后续</button>:<button disabled={!canFollowUp(t)} onClick={()=>continueFollowUp(t.id)}>继续定向答疑</button>)}{!teacher&&<><button onClick={()=>{const c=data.courses.find(x=>x.id===t.courseId);if(c)onReview(c,t.material&&c.materials.includes(t.material)?t.material:undefined)}}>进入学习</button>{!t.completedAt&&<button className="primary" onClick={()=>setReply({id:t.id,text:''})}>提交反馈</button>}</>}</div></div><div className={'intervention-record-message'+(expanded?' is-expanded':'')}>{expanded?<ModelTestResponse text={t.message} organize/>:<p className="intervention-record-preview">{interventionPreview(t.message)}</p>}<button type="button" className="intervention-record-toggle" aria-expanded={expanded} onClick={()=>setExpandedTasks(current=>{const next=new Set(current);if(next.has(t.id))next.delete(t.id);else next.add(t.id);return next})}>{expanded?'收起建议':'查看完整建议'}</button></div>{!interventionCourses.some(c=>c.id===t.courseId)&&<small className="muted">课程已解除关联，仅可查看历史干预。</small>}{t.material&&<div className="intervention-record-material"><span>关联资料</span><b>{t.material}</b></div>}{t.parentId&&tasks.some(p=>p.id===t.parentId)&&<div className="intervention-record-followup">接续上次干预 · {new Date(tasks.find(p=>p.id===t.parentId)!.createdAt).toLocaleDateString()} <button onClick={()=>showChild(t.parentId!)}>查看上次</button></div>}{t.feedback&&<div className="intervention-reply"><b>学生反馈</b><p>{t.feedback}</p></div>}</div></article>})}{visibleTasks.length>0&&<nav className="study-intervention-pagination" aria-label="干预记录分页"><span>共 {visibleTasks.length} 条 · 第 {taskPage} / {taskPageCount} 页</span><div><button type="button" disabled={taskPage<=1} onClick={()=>setTaskPage(page=>Math.max(1,page-1))}>上一页</button><button type="button" disabled={taskPage>=taskPageCount} onClick={()=>setTaskPage(page=>Math.min(taskPageCount,page+1))}>下一页</button></div></nav>}{!visibleTasks.length&&<p className="study-empty">{teacher?'暂无符合条件的干预记录':taskFilter==='全部'?'暂无教师定向学习建议。':'暂无符合当前状态的学习建议。'}</p>}</section>}
 {compose&&composeAvailable&&teacher&&<div className="overlay" onClick={closeCompose}><div ref={composeDialog} className="modal" role="dialog" aria-modal="true" aria-label="发起教学干预" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>发起教学干预</h2><button aria-label="关闭干预窗口" onClick={closeCompose}>×</button></div>{followUp&&<p className="muted">上次学习建议：{followUp.message}<br/>学生反馈：{followUp.feedback}</p>}{initialCourse&&initialStudent&&initialStudent!=='全部'&&<p className="muted">已从学生学情带入：{composeCourse?.name} · {store.classes.find(cls=>cls.id===composeCourse?.classId)?.name||'授课班级'} · {name(initialStudent)}</p>}<label className="field">课程<select aria-label="课程" value={composeCourseKey} onChange={e=>{const course=interventionCourses.find(c=>courseKey(c)===e.target.value);if(course)changeRecipient('courseId',String(course.id))}}>{interventionCourseGroups.map(c=><option key={courseKey(c)} value={courseKey(c)}>{c.name}{c.academicYear||c.semester?' · '+[c.academicYear,c.semester].filter(Boolean).join(' '):''}</option>)}</select></label><label className="field">授课班级<select aria-label="授课班级" value={compose.courseId} onChange={e=>changeRecipient('courseId',e.target.value)}>{classesForComposeCourse.map(c=><option key={c.id} value={c.id}>{store.classes.find(cls=>cls.id===c.classId)?.name||'未分班'} · {c.classId}</option>)}</select></label><label className="field">学生<select aria-label="学生" value={compose.studentId} onChange={e=>changeRecipient('studentId',e.target.value)}><option value="全部">全班学生</option>{composeStudents.map(id=><option key={id} value={id}>{name(id)}</option>)}</select></label><label className="field">干预方式<select value={compose.kind} onChange={e=>setCompose({...compose,kind:e.target.value as StudyIntervention['kind']})}><option>复习资料</option><option>定向答疑</option></select></label><label className="field">关联资料<select value={compose.material} onChange={e=>setCompose({...compose,material:e.target.value})}><option value="">不指定资料</option>{composeCourse?.materials.map(m=><option key={m}>{m}</option>)}</select></label><p className="muted">接收范围 · {compose.studentId==='全部'?composeStudents.length+' 位学生':name(compose.studentId)}</p><label className="field">学习建议<textarea aria-label="学习建议" maxLength={1000} value={compose.message} onChange={e=>setCompose({...compose,message:e.target.value})}/></label><div className="modal-actions"><button onClick={closeCompose}>取消</button><button className="primary" disabled={!compose.message.trim()||!composeStudents.length} onClick={publishCompose}>发布</button></div></div></div>}
 {reply&&!teacher&&<div className="overlay" onClick={closeReply}><div ref={replyDialog} className="modal" role="dialog" aria-modal="true" aria-label="提交学习反馈" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>提交学习反馈</h2><button aria-label="关闭反馈窗口" onClick={closeReply}>×</button></div><label className="field">学习结果或仍有疑问<textarea maxLength={1000} value={reply.text} onChange={e=>setReply({...reply,text:e.target.value})}/></label><div className="modal-actions"><button onClick={closeReply}>取消</button><button className="primary" disabled={!reply.text.trim()} onClick={async()=>{if(store.school?await replySuggestion(store,reply.id,reply.text,notify):commit(completeStudyIntervention(store,user,reply.id,reply.text)))setReply(null)}}>提交</button></div></div></div>}
 </div>
}
