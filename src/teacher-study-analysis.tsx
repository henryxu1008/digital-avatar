import {useMemo,useState} from 'react';
import type {Store,User} from './identity';
import {visibleCourseChats} from './identity';
import {ModelTestResponse} from './model-test-response';
import {courseDisplayLabel,scopedCourseGroup} from './course-display';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {classStudyScope,publishedGradeSummary,teacherCourseActivity,teacherQuizSummary} from './class-study-analysis';
import {useStudyDay} from './use-study-day';
import type {ClassStudyDays} from './class-study-analysis';
import {TeacherClassStudyAnalysis} from './teacher-class-study-analysis';
import './teacher-study-analysis.css';

type StudyProps={store:Store;user:User;initialCourse?:number;onIntervention:(courseId:number,studentId:string,context?:{material?:string;point:string})=>void};
export function TeacherStudyAnalysis({store,user,initialCourse,initialView='student',onIntervention,onAIInsight}:StudyProps&{initialView?:'class'|'student';onAIInsight:(courseId:number,days:ClassStudyDays)=>void}){
 const scope=useMemo(()=>classStudyScope(store,user),[store,user]),initial=scope.courses.find(c=>c.id===initialCourse);
 const [view,setView]=useState(initialView),[classId,setClassId]=useState(initial?.classId??scope.classes[0]?.id??''),[selectedCourse,setSelectedCourse]=useState<number|undefined>(initial?.id),[days,setDays]=useState<ClassStudyDays>(7);
 const [studentTarget,setStudentTarget]=useState<{courseId?:number;id?:string}>({courseId:initial?.id});
 const currentClass=scope.classes.find(c=>c.id===classId)?.id??scope.classes[0]?.id??'';
 const classCourses=scope.courses.filter(c=>c.classId===currentClass);
 const course=classCourses.find(c=>c.id===selectedCourse)??classCourses[0];
 return <div className="tsa">{view==='class'&&<button type="button" onClick={()=>{setStudentTarget({courseId:course?.id});setView('student')}}>返回学习数据概览</button>}
  {view==='class'||!scope.teacher?<TeacherClassStudyAnalysis store={store} user={user} classId={currentClass} courseId={course?.id} days={days} onClass={id=>{setClassId(id);setSelectedCourse(undefined)}} onCourse={setSelectedCourse} onDays={setDays} onIntervention={onIntervention} onAIInsight={onAIInsight} onStudent={(courseId,id)=>{setStudentTarget({courseId,id});setView('student')}}/>:
   <StudentStudyAnalysis key={(studentTarget.courseId??'all')+':'+(studentTarget.id??'all')} store={store} user={scope.teacher} initialCourse={studentTarget.courseId} initialStudent={studentTarget.id} onClassDetail={(id)=>{const target=scope.courses.find(c=>c.id===id);if(target){setClassId(target.classId);setSelectedCourse(target.id);setView('class')}}} onIntervention={onIntervention}/>}
 </div>;
}

function StudentStudyAnalysis({store,user,initialCourse,onIntervention,initialStudent,onClassDetail}:StudyProps&{initialStudent?:string;onClassDetail:(id:number)=>void}){
 const data=useMemo(()=>classStudyScope(store,user),[store,user]);
 const day=useStudyDay();
 const courseGroupKey=(c:typeof data.courses[number])=>scopedCourseGroup(c,!!store.school);
 const initial=initialCourse?data.courses.find(c=>c.id===initialCourse):undefined;
 const initialCourseGroup=initial?courseGroupKey(initial):'全部',initialCourseRows=data.courses.filter(c=>initialCourseGroup==='全部'||courseGroupKey(c)===initialCourseGroup);
 const [courseId,setCourseId]=useState(initialCourseGroup),[selectedClassIds,setSelectedClassIds]=useState<string[]>([...new Set(initialCourseRows.map(c=>c.classId))]);
 const [query,setQuery]=useState(''),[view,setView]=useState<'全部'|'待复习'|'有记录'>('全部'),[overviewMode,setOverviewMode]=useState<'学生'|'班级'>('学生');
 const [sort,setSort]=useState<'待复习优先'|'最近活动'|'姓名'|'班级名称'>('待复习优先');
 const [selected,setSelected]=useState<string|null>(initialCourse&&initialStudent?initialCourse+':'+initialStudent:null),[page,setPage]=useState(1);
 const [selectedClass,setSelectedClass]=useState<string|null>(null);
 const courseChoices=[...new Map(data.courses.map(c=>[courseGroupKey(c),c] as const)).values()];
 const availableCourses=data.courses.filter(c=>courseId==='全部'||courseGroupKey(c)===courseId);
 const availableClassIds=[...new Set(availableCourses.map(c=>c.classId))];
 const classes=availableClassIds.map(id=>data.classes.find(c=>c.id===id)).filter((c):c is NonNullable<typeof c>=>!!c);
 const rows=useMemo(()=>{
  const now=new Date();
  const courses=availableCourses.filter(c=>selectedClassIds.includes(c.classId));
  return courses.flatMap(c=>[...teacherCourseActivity(store,user,c.id,store.works,now).values()]
  .map(({id,name,works,latest,reviews,questions,last,hasRecord})=>{
   const current=store.schoolStudy?.reports[c.id]?.students.find(s=>s.studentId===id);
   const quiz=current?{answered:current.quizAnswered,correct:current.quizCorrect,points:[]}:teacherQuizSummary(latest);
   if(current){
    questions=current.questions;
    last=current.lastActivityAt?Date.parse(current.lastActivityAt):null;
    hasRecord=!!last||!!current.submitted;
   }
   const pending=reviews.filter(r=>r.status==='待复习'||r.status==='复习中').length;
   const passed=reviews.filter(r=>r.status==='已通过自测').length;
   const confirmed=reviews.filter(r=>r.status==='已完成复习').length;
   const verification=reviews.filter(r=>r.status==='待自测验证').length;
   const published=works.filter(w=>w.status==='已发布');
   return {key:c.id+':'+id,c,id,name,questions,quiz,pending,passed,confirmed,verification,published,last,hasRecord};
  }));
 },[store,user,data,courseId,day,selectedClassIds]);
 const filtered=rows.filter(r=>(r.name+' '+r.id+' '+r.c.name).toLowerCase().includes(query.trim().toLowerCase())&&
  (view==='全部'||view==='待复习'&&r.pending>0||view==='有记录'&&r.hasRecord))
  .sort((a,b)=>sort==='姓名'?a.name.localeCompare(b.name,'zh-CN'):(sort==='待复习优先'?b.pending-a.pending:0)||(b.last??-Infinity)-(a.last??-Infinity));
 const classRows=useMemo(()=>{
  const grouped=new Map<string,typeof rows>();
  for(const row of rows){
   const members=grouped.get(row.c.classId)??[];
   members.push(row);
   grouped.set(row.c.classId,members);
  }
  return data.classes.flatMap(({id:classId,name})=>{
   const courses=availableCourses.filter(c=>c.classId===classId&&selectedClassIds.includes(classId));
   if(!courses.length)return [];
   const members=grouped.get(classId)??[];
   const attempts=members.reduce((n,r)=>n+r.quiz.answered,0),correct=members.reduce((n,r)=>n+r.quiz.correct,0);
   const {published,average}=publishedGradeSummary(members.flatMap(r=>r.published));
   const times=members.flatMap(r=>r.last===null?[]:[r.last]);
   return [{classId,name,courses:[...new Set(courses.map(c=>c.name))],courseIds:courses.map(c=>c.id),
    students:new Set(members.map(r=>r.id)).size,attempts,accuracy:attempts?Math.round(correct/attempts*100):null,
    gradeCount:published.length,average,
    pending:members.reduce((n,r)=>n+r.pending,0),last:times.length?Math.max(...times):null}];
  });
 },[rows,data,courseId,selectedClassIds]).filter(r=>(r.name+' '+r.courses.join(' ')).toLowerCase().includes(query.trim().toLowerCase()))
  .sort((a,b)=>sort==='班级名称'||sort==='姓名'?a.name.localeCompare(b.name,'zh-CN'):
   (sort==='待复习优先'?b.pending-a.pending:0)||(b.last??-Infinity)-(a.last??-Infinity));
 const pages=Math.max(1,Math.ceil((overviewMode==='学生'?filtered.length:classRows.length)/10)),current=Math.min(page,pages);
 // Keep only the selection, so a changed roster or revoked receipt also
 // revokes the open dialog. Never classify a student's report by its text.
 const currentClass=classRows.find(r=>r.classId===selectedClass);
 const groups=new Set(data.courses.filter(c=>currentClass?.courseIds.includes(c.id)).map(courseGroupKey));
 const selectedClassAnalysis=currentClass&&{className:currentClass.name,report:data.courses
  .filter(c=>groups.has(courseGroupKey(c))).flatMap(c=>visibleCourseChats(store,user,c.id,{includeStudyInsight:true}))
  .filter(chat=>{
   if(chat.mode!=='学情分析')return false;
   const target=chat.studyInsightTarget;
   if(!target)return currentClass.courseIds.includes(chat.courseId)&&(chat.studyInsightKind==='summary'||chat.studyInsightKind===undefined);
   if(target.type!=='class')return false;
   if(target.classIds){
    const source=data.courses.find(c=>c.id===chat.courseId);
    if(!source)return false;
    const group=courseGroupKey(source);
    return target.classIds.includes(currentClass.classId)&&target.classIds.every(id=>data.courses.some(c=>c.classId===id&&courseGroupKey(c)===group));
   }
   return target.classNames?.includes(currentClass.name)&&target.classNames.every(name=>
    data.classes.filter(c=>c.name===name).length===1);
  }).sort((a,b)=>b.time-a.time)[0]};
 const classAnalysisDialog=useDialogKeyboard(!!selectedClassAnalysis,()=>setSelectedClass(null));
 const detail=rows.find(r=>r.key===selected);
 const dialog=useDialogKeyboard(!!detail,()=>setSelected(null));
 const {published,average:avg}=publishedGradeSummary(rows.flatMap(r=>r.published));
 const date=(t:number)=>new Date(t).toLocaleString('zh-CN',{hour12:false,...(new Date(t).getFullYear()!==new Date().getFullYear()?{year:'numeric' as const}:{}),month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
 const percent=(r:typeof rows[number])=>r.quiz.answered?Math.round(r.quiz.correct/r.quiz.answered*100)+'%':'—';
 const reset=()=>{setQuery('');setView('全部');setSort('待复习优先');setPage(1)};
 return <div className="tsa">
  <div className="tsa-toolbar"><div><h2>学习数据概览</h2><p>汇总学生课程表现，快速发现需要关注的学习进展。</p></div>
    <div className="tsa-scope-controls"><label className="tsa-course-select"><span>第一步 · 选择课程</span><select aria-label="选择课程" value={courseId} onChange={e=>{const next=e.target.value,allowed=data.courses.filter(c=>next==='全部'||courseGroupKey(c)===next);setCourseId(next);setSelectedClassIds([...new Set(allowed.map(c=>c.classId))]);setPage(1);setSelected(null)}}><option value="全部">全部授课课程</option>{courseChoices.map(c=><option key={courseGroupKey(c)} value={courseGroupKey(c)}>{c.name}{c.academicYear?' · '+c.academicYear:''}{c.semester?' · '+c.semester:''}</option>)}</select></label><fieldset className="tsa-class-filter"><legend>第二步 · 选择班级 <small>已选 {selectedClassIds.filter(id=>availableClassIds.includes(id)).length} / {availableClassIds.length}</small></legend><div>{classes.map(cls=><label key={cls.id} className={selectedClassIds.includes(cls.id)?'is-selected':''}><input type="checkbox" checked={selectedClassIds.includes(cls.id)} onChange={e=>{setSelectedClassIds(current=>e.target.checked?[...new Set([...current,cls.id])]:current.filter(id=>id!==cls.id));setPage(1);setSelected(null)}}/><span><b>{cls.name}</b><small>{cls.id}</small></span></label>)}</div></fieldset></div>
  </div>
  <div className="tsa-metrics">
   {[['授课学生',new Set(rows.map(r=>r.id)).size,'当前分析范围内的学生','学'],['已发布成绩',published.length,'按已发布记录统计','分'],['平均作业分',avg===null?'—':avg.toFixed(1),'仅统计已发布成绩','均'],['待复习',rows.reduce((n,r)=>n+r.pending,0),'错题与复习任务','复']].map(([label,value,caption,mark])=>
    <article className="tsa-stat-card" key={label}><span className="tsa-stat-mark">{mark}</span><div><small>{label}</small><strong>{value}</strong><p>{caption}</p></div></article>)}
  </div>
  <section className="tsa-panel"><div className="tsa-panel-head"><div className="tsa-panel-title"><div className="tsa-title-row" role="group" aria-label="学情查看范围"><button type="button" className={'tsa-overview-tab'+(overviewMode==='学生'?' is-active':'')} aria-pressed={overviewMode==='学生'} onClick={()=>{setOverviewMode('学生');reset()}}>学生学习概况</button><button type="button" className={'tsa-overview-tab'+(overviewMode==='班级'?' is-active':'')} aria-pressed={overviewMode==='班级'} onClick={()=>{setOverviewMode('班级');reset()}}>班级学习情况</button></div><p>{overviewMode==='学生'?'查看课程记录，识别学习需求并发起定向支持。':'汇总当前课程范围内各班级的学习记录与复习进展。'}</p></div>
   <div className="tsa-filters"><label className="tsa-search"><span aria-hidden="true">⌕</span><input aria-label={overviewMode==='学生'?'搜索学生学情':'搜索班级学情'} placeholder={overviewMode==='学生'?'搜索学生、学号或课程':'搜索班级或课程'} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label>
    <select aria-label="学情排序" value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setPage(1)}}>{['待复习优先','最近活动',overviewMode==='学生'?'姓名':'班级名称'].map(s=><option key={s}>{s}</option>)}</select></div></div>
   {overviewMode==='学生'&&<div className="tsa-list-toolbar"><div className="tsa-tabs">{(['全部','待复习','有记录'] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>{setView(v);setPage(1)}}>{v}{v==='待复习'&&<small>{rows.reduce((n,r)=>n+r.pending,0)}</small>}</button>)}</div><span className="tsa-result-count">{filtered.length} 位学生</span></div>}
    {overviewMode==='学生'?filtered.length?<div className="tsa-table"><table><thead><tr><th>学生</th><th>课程 / 班级</th><th>提问</th><th>已发布成绩</th><th>自测正确率</th><th>待复习</th><th>最近活动</th><th>操作</th></tr></thead>
    <tbody>{filtered.slice((current-1)*10,current*10).map(r=><tr key={r.key}><td><b>{r.name}</b><small>{r.id}</small></td><td>{r.c.name}<small>{courseDisplayLabel(store,r.c)}</small></td>
     <td>{r.questions}</td><td>{r.published.length}</td><td>{percent(r)}</td><td>{r.pending?<span className="tsa-pending">{r.pending} 项</span>:'—'}</td><td>{r.last!==null?date(r.last):r.hasRecord?'时间未知':'暂无记录'}</td>
     <td><div className="tsa-actions"><button onClick={()=>setSelected(r.key)}>查看学情</button><button onClick={()=>onIntervention(r.c.id,r.id)}>定向干预</button></div></td></tr>)}</tbody></table></div>:
    <div className="tsa-empty">{data.courses.length?'暂无匹配的学生学情。':'暂无授权课程，请联系管理员分配课程。'}{(query||view!=='全部')&&<button onClick={reset}>清除筛选</button>}</div>:classRows.length?<><div className="tsa-list-toolbar"><span className="tsa-result-count">{classRows.length} 个班级 · 汇总当前筛选课程</span></div><div className="tsa-table"><table><thead><tr><th>班级</th><th>课程</th><th>学生</th><th>自测作答</th><th>自测正确率</th><th>已发布成绩</th><th>平均分</th><th>待复习</th><th>最近活动</th><th>操作</th></tr></thead><tbody>{classRows.slice((current-1)*10,current*10).map(r=><tr key={r.classId}><td><b>{r.name}</b></td><td>{r.courses.join('、')}</td><td>{r.students}</td><td>{r.attempts}</td><td>{r.accuracy===null?'—':r.accuracy+'%'}</td><td>{r.gradeCount}</td><td>{r.average===null?'—':r.average.toFixed(1)}</td><td>{r.pending?r.pending+' 项':'—'}</td><td>{r.last!==null?date(r.last):'暂无记录'}</td><td><button type="button" onClick={()=>setSelectedClass(r.classId)}>查看</button><button type="button" onClick={()=>onClassDetail(r.courseIds[0])}>班级明细</button></td></tr>)}</tbody></table></div></>:<div className="tsa-empty">{data.courses.length?'暂无匹配的班级学情。':'暂无授权课程，请联系管理员分配课程。'}{query&&<button onClick={reset}>清除筛选</button>}</div>}
   {pages>1&&<div className="tsa-pagination"><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pages}</span><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}
  </section>
  {detail&&<div className="overlay" onClick={()=>setSelected(null)}><div className="modal ui-dialog tsa-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="学生学情详情" onClick={e=>e.stopPropagation()}>
   <div className="ui-dialog-head tsa-dialog-head"><div><span className="tsa-eyebrow">学生学习档案</span><h2>{detail.name}<small>学情详情</small></h2><p>{courseDisplayLabel(store,detail.c)} <i>·</i> 学号 {detail.id}</p></div><button aria-label="关闭学情详情" onClick={()=>setSelected(null)}>×</button></div>
   <div className="ui-dialog-body">
   <div className="tsa-detail-metrics"><article><span>自测正确率</span><b>{detail.quiz.answered?Math.round(detail.quiz.correct/detail.quiz.answered*100)+'%':'—'}</b><small>{detail.quiz.answered?`${detail.quiz.correct}/${detail.quiz.answered} 题正确`:'暂无作答记录'}</small></article><article><span>已发布成绩</span><b>{detail.published.length}</b><small>项课程成绩</small></article><article><span>待复习</span><b>{detail.pending}</b><small>项复习任务</small></article></div>
   <section className="tsa-detail-section"><div className="tsa-detail-section-head"><div><span>01</span><h3>知识点自测</h3></div><small>{detail.quiz.answered?`共 ${detail.quiz.points.length} 个知识点`:'尚无自测记录'}</small></div>
    {detail.quiz.points.length?<div className="tsa-detail-list">{detail.quiz.points.map(p=><article key={JSON.stringify([p.recognized,p.point,p.material])}><div className="tsa-detail-copy"><b>{p.point}</b><small>已答 {p.answered} 题 · 正确 {p.correct} 题{p.material?' · '+p.material:''}</small></div><div className="tsa-detail-result"><strong>{p.accuracy}%</strong><span>正确率</span></div>{p.recognized&&p.correct<p.answered&&<button onClick={()=>{setSelected(null);onIntervention(detail.c.id,detail.id,{point:p.point,material:p.material})}}>安排复习 <span aria-hidden="true">→</span></button>}</article>)}</div>:<div className="tsa-detail-empty"><span>✓</span><div><b>等待首次自测</b><small>学生完成课程自测后，知识点表现会显示在这里。</small></div></div>}
   </section>
   <section className="tsa-detail-section"><div className="tsa-detail-section-head"><div><span>02</span><h3>已发布成绩</h3></div><small>{detail.published.length?`${detail.published.length} 项成绩`:'成绩仅展示已发布内容'}</small></div>
    {detail.published.length?<div className="tsa-detail-scores">{detail.published.map(w=><article key={w.id}><span className="tsa-score-icon">得</span><div><b>{w.title}</b><small>课程作业</small></div><strong>{w.score}<small>分</small></strong></article>)}</div>:<div className="tsa-detail-empty"><span>—</span><div><b>暂无已发布成绩</b><small>成绩发布后会汇总显示在这里。</small></div></div>}
   </section>
   <section className="tsa-detail-section tsa-review-progress"><div className="tsa-detail-section-head"><div><span>03</span><h3>复习进展</h3></div><small>{detail.pending+detail.confirmed+detail.verification+detail.passed} 项任务</small></div>
    <div className="tsa-review-stats"><div><b>{detail.pending}</b><span>待复习</span></div><div><b>{detail.confirmed}</b><span>学生已确认</span></div><div><b>{detail.verification}</b><span>待自测验证</span></div><div><b>{detail.passed}</b><span>已通过自测</span></div></div>
    <p className="tsa-detail-note">学生确认完成属于自我报告；通过关联自测后才记为已验证。自测正确率仅反映已答题目，教师无法查看学生私人对话。</p>
   </section>
   </div><div className="ui-dialog-footer tsa-dialog-footer"><button onClick={()=>setSelected(null)}>关闭</button><button className="primary" onClick={()=>{setSelected(null);onIntervention(detail.c.id,detail.id)}}>发起定向干预 <span aria-hidden="true">→</span></button></div>
  </div></div>}
  {selectedClassAnalysis&&<div className="overlay" onClick={()=>setSelectedClass(null)}><div className="modal ui-dialog tsa-dialog tsa-class-analysis-dialog" ref={classAnalysisDialog} role="dialog" aria-modal="true" aria-label={selectedClassAnalysis.className+'班级 AI 学情分析'} onClick={e=>e.stopPropagation()}><div className="ui-dialog-head tsa-dialog-head"><div><span className="tsa-eyebrow">AI 班级分析</span><h2>{selectedClassAnalysis.className}<small>学习情况</small></h2><p>{selectedClassAnalysis.report?`${store.courses.find(c=>c.id===selectedClassAnalysis.report?.courseId)?.name||'课程'} · ${date(selectedClassAnalysis.report.time)}`:'分析结果来自 AI 学习工作台的班级分析会话。'}</p></div><button type="button" aria-label="关闭班级分析" onClick={()=>setSelectedClass(null)}>×</button></div>{selectedClassAnalysis.report?<div className="ui-dialog-body tsa-class-analysis-content"><ModelTestResponse text={selectedClassAnalysis.report.a} organize/></div>:<div className="ui-dialog-body"><div className="tsa-detail-empty tsa-class-analysis-empty"><span>AI</span><div><b>还没有班级 AI 分析结果</b><small>请先在 AI 学习工作台的“学情分析”中选择“班级分析”并发送，生成后再回到这里查看。</small></div></div></div>}<div className="ui-dialog-footer tsa-dialog-footer"><button type="button" onClick={()=>setSelectedClass(null)}>关闭</button></div></div></div>}
 </div>;
}
