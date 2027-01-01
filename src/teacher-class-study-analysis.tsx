import {scopedCourseGroup} from './course-display';
import {useEffect,useMemo,useState} from 'react';
import {readCourseStudy} from './school-study';
import {useStudyDay} from './use-study-day';
import {BarChart3,ChevronRight,ClipboardCheck,Users} from 'lucide-react';
import type {Store,User} from './identity';
import {classStudyReport,classStudyScope,classStudyWindows} from './class-study-analysis';
import type {ClassStudyDays} from './class-study-analysis';
import {translate} from './i18n';
import {recommendClassReview} from '../shared/study-policy';

type Props={store:Store;user:User;classId:string;courseId:number|undefined;days:ClassStudyDays;onClass:(id:string)=>void;onCourse:(id:number)=>void;onDays:(days:ClassStudyDays)=>void;onStudent:(courseId:number,id?:string)=>void;onIntervention:(courseId:number,studentId:string,context?:{material?:string;point:string})=>void;onAIInsight:(courseId:number,days:ClassStudyDays)=>void};
const pct=(n:number|null)=>n===null?'—':n+'%';
const fmt=(n:number|null)=>n===null?'—':n.toFixed(1);
const valueOrEmpty=(n:number,d:number)=>d?n:'—';
const chartLabel=(i:number,days:ClassStudyDays)=>days<=7||i===0||i===days-1||(i%7===0&&days-1-i>=4);

export function TeacherClassStudyAnalysis({store,user,classId,courseId,days,onClass,onCourse,onDays,onStudent,onIntervention,onAIInsight}:Props){
 const {classes,courses}=useMemo(()=>classStudyScope(store,user),[store,user]);
 const courseKey=(c:typeof courses[number])=>scopedCourseGroup(c,!!store.school);
 const courseChoices=[...new Map(courses.map(c=>[courseKey(c),c] as const)).values()];
 const activeCourse=courses.find(c=>c.id===courseId),activeCourseKey=activeCourse?courseKey(activeCourse):courseChoices[0]?courseKey(courseChoices[0]):'';
 const classOptions=courses.filter(c=>courseKey(c)===activeCourseKey);
 const today=useStudyDay();
 const [server,update]=useState<Awaited<ReturnType<typeof readCourseStudy>>>();
 const {school}=store;
 useEffect(()=>{
  if(!school||!courseId)return;
  const controller=new AbortController();
  const {signal}=controller;
  const load=()=>void readCourseStudy(school,courseId,days,signal).then(result=>{if(!signal.aborted)update(result)},()=>{if(!signal.aborted)update(undefined)});
  load();
  window.addEventListener('online',load);
  return ()=>{controller.abort();window.removeEventListener('online',load)};
 },[school,courseId,days,today]);
 const report=useMemo(()=>{
  if(courseId===undefined)return null;
  if(!school)return classStudyReport(store,user,classId,courseId,days);
  const official=server?.courseId===courseId&&server.days===days?server:store.schoolStudy?.reports[courseId];
  if(official?.days!==days)return null;
  return classStudyReport({...store,schoolStudy:{reports:{[courseId]:official},resources:{}}},user,classId,courseId,days);
 },[store,user,classId,courseId,days,today,server,school]);
 const [expanded,setExpanded]=useState(false),[allPoints,setAllPoints]=useState(false);
 return <div className="tsa-class">
  <section className="tsa-panel tsa-class-scope">
   <div><h2>班级学情概览</h2><p>按当前教师授权的单个班级与课程统计，查看参与、作业、自测及知识点进展。</p><p className="tsa-class-source">{store.school?'统计来源：当前授权班级与课程的服务端记录。':'统计来源：当前工作台可见的已保存记录，部分数据仅保存在本浏览器，不代表全校或其他设备的完整数据。'}</p></div>
   <div className="tsa-class-selects"><label><span>第一步 · 选择课程</span><select aria-label="选择课程" value={activeCourseKey} disabled={!courseChoices.length} onChange={e=>{const next=courses.find(c=>courseKey(c)===e.target.value);if(next){const nextClass=courses.find(c=>courseKey(c)===e.target.value&&c.classId===classId)||next;onClass(nextClass.classId);onCourse(nextClass.id)}setExpanded(false);setAllPoints(false)}}>{!courseChoices.length&&<option value="">暂无授权课程</option>}{courseChoices.map(c=><option key={courseKey(c)} value={courseKey(c)}>{c.name}{c.academicYear?' · '+c.academicYear:''}{c.semester?' · '+c.semester:''}</option>)}</select></label>
    <label><span>第二步 · 选择班级</span><select aria-label="选择班级" value={classId} disabled={!classOptions.length} onChange={e=>{const next=classOptions.find(c=>c.classId===e.target.value);if(next){onClass(next.classId);onCourse(next.id)}setExpanded(false);setAllPoints(false)}}>{!classOptions.length&&<option value="">当前课程暂无授权班级</option>}{[...new Map(classOptions.map(c=>[c.classId,c] as const)).values()].map(c=><option key={c.classId} value={c.classId}>{classes.find(row=>row.id===c.classId)?.name||c.classId}</option>)}</select></label></div>
  </section>
  {!report?<section className="tsa-panel tsa-empty">暂无可分析的授权班级课程，请联系管理员分配授课范围。</section>:<>
   <div className="tsa-class-heading"><div><h3>{report.cls.name} · {report.course.name}</h3><p>近 {days} 天统计学习行为（{report.from} 至 {report.to}）；作业、自测及成绩使用本课程全部可见记录。</p></div>
    <div className="tsa-class-period" aria-label="学习行为时间范围">{classStudyWindows.map(n=><button key={n} aria-pressed={days===n} onClick={()=>onDays(n)}>近 {n} 天</button>)}</div></div>
   <div className="tsa-metrics tsa-class-metrics">
    {[
     {label:translate('在班学生'),value:report.total,caption:translate('当前启用学籍，按学生去重'),Icon:Users},
     {label:translate('活跃学生'),value:valueOrEmpty(report.active,report.total),caption:report.total?report.active+'/'+report.total+translate(' 人有时间可核的学习或提交记录'):translate('暂无在班学生'),Icon:BarChart3},
     {label:translate('作业与测验提交率'),value:pct(report.submission.rate),caption:report.submission.assigned?report.submission.submitted+'/'+report.submission.assigned+translate(' 份已提交，分母为已分配记录'):translate('暂无已分配的作业或测验'),Icon:ClipboardCheck},
     {label:translate('自测正确率'),value:pct(report.quiz.accuracy),caption:report.quiz.answered?report.quiz.correct+'/'+report.quiz.answered+translate(' 道最近作答 · ')+report.quiz.participants+'/'+report.total+translate(' 人参加'):translate('暂无自测作答，不能评价掌握情况'),Icon:BarChart3}
    ].map(({label,value,caption,Icon})=><article className="tsa-stat-card" key={label}><Icon size={20} aria-hidden="true"/><div><small>{label}</small><strong>{value}</strong><p>{caption}</p></div></article>)}
   </div>
   {!report.hasData&&<section className="tsa-panel tsa-class-notice"><b>当前课程暂无可分析的学习记录</b><p>可以先布置学习任务或邀请学生完成自测。没有记录不代表学生未掌握。</p></section>}
   <div className="tsa-class-grid">
    <section className="tsa-panel tsa-class-trends"><header className="tsa-class-section-head"><div><h3>学习行为趋势</h3><p>每天的活跃学生人数，同一学生当天只计一次。</p></div><small>近 {days} 天</small></header>
     <div className="tsa-class-chart" role="img" aria-label={report.trend.map(d=>d.date+'：'+d.active+translate(' 人活跃')).join('；')}>
      {report.trend.map((d,i)=><div className="tsa-class-bar-slot" key={d.date} title={d.date+' · 活跃 '+d.active+' 人'}><span className="tsa-class-bar-value">{chartLabel(i,days)?d.active:''}</span><div className="tsa-class-bar-track"><span style={{height:d.active?Math.max(5,d.active/Math.max(report.total,1)*100)+'%':'2px'}} className={d.active?'':'is-zero'}/></div><small>{chartLabel(i,days)?d.date.slice(5):''}</small></div>)}
     </div>
     <p className="tsa-class-note">有记录的答疑、自测、学习资源完成、作业提交计入行为。历史已提交但无时间的记录不会计入趋势。</p>
     <button className="tsa-class-quiet" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'查看'}每日行为明细</button>
     {expanded&&<div className="tsa-class-day-list">{report.trend.map(d=><article key={d.date}><b>{d.date}</b><span>活跃 {d.active} 人</span><span>问答 {d.questions} · 自测 {d.quizzes} · 资源完成 {d.resources} · 提交 {d.submissions}</span></article>)}</div>}
    </section>
    <section className="tsa-panel tsa-class-grades"><header className="tsa-class-section-head"><div><h3>已发布成绩分布</h3><p>只描述已发布的课程成绩记录，不是学生排名。</p></div></header>
     <div className="tsa-class-grade-summary"><div><small>已发布成绩</small><strong>{report.grades.published} <span>份</span></strong></div><div><small>有效成绩均值</small><strong>{fmt(report.grades.average)}</strong></div></div>
     {report.grades.valid?<div className="tsa-class-grade-bars">{report.grades.bands.map(b=><div key={b.label}><span>{b.label}</span><div className="tsa-class-grade-track"><span style={{width:b.count/report.grades.valid*100+'%'}}/></div><b>{b.count} 份</b></div>)}</div>:<div className="tsa-class-small-empty">暂无有效已发布成绩，暂不计算分布。</div>}
     <p className="tsa-class-note">统计有效分数 {report.grades.valid}/{report.grades.published} 份；不同作业与测验按成绩记录计算，不跨课程平均。</p>
    </section>
   </div>
   <section className="tsa-panel tsa-class-knowledge"><header className="tsa-class-section-head"><div><h3>知识点观察</h3><p>按学生与题目的最近一次作答统计。{report.quiz.participants} 人参加自测，{report.quiz.notParticipated} 人暂无自测记录。</p></div><small>{report.pending} 项待复习</small></header>
    {report.knowledge.length?<div className="tsa-class-points">{report.knowledge.slice(0,allPoints?undefined:6).map((point,i)=><article key={JSON.stringify([point.recognized,point.point,point.material])}><div className="tsa-class-point-name"><span className="tsa-class-point-id">{String(i+1).padStart(2,'0')}</span><div><b>{point.recognized?point.point:translate('其他自测（未关联课程题库）')}</b><small>{point.correct}/{point.answered} 道最近作答 · 覆盖 {point.studentCoverage}/{report.total} 人{point.material?' · '+point.material:''}</small></div></div>
     <div className="tsa-class-point-score"><strong>{point.accuracy}%</strong><small>{point.enough?'达到观察样本下限':'样本不足或未关联题库'}</small></div>
     {recommendClassReview(point)?<button onClick={()=>onIntervention(report.course.id,'全部',{point:point.point,material:point.material})}>班级复习建议 <ChevronRight size={15} aria-hidden="true"/></button>:<span className="tsa-class-muted">继续观察</span>}</article>)}</div>:<div className="tsa-class-small-empty">还没有可用的自测作答，暂不判断薄弱知识点。</div>}
    {report.knowledge.length>6&&<button className="tsa-class-quiet" onClick={()=>setAllPoints(!allPoints)}>{allPoints?'收起':'查看全部'} {report.knowledge.length} 项记录</button>}
    <p className="tsa-class-note">至少 3 道最近作答且覆盖 2 位学生才作为班级观察线索；这是教学参考，不代表掌握程度或因果结论。未关联课程题库的自测只做匿名合计，不显示个人主题。</p>
   </section>
   <div className="tsa-class-grid">
    <section className="tsa-panel"><header className="tsa-class-section-head"><div><h3>学生参与明细</h3><p>在班学生按名册展示；仅查看授权课程的原学情详情。</p></div><button onClick={()=>onStudent(report.course.id)}>查看全部学生学情 <ChevronRight size={15} aria-hidden="true"/></button></header>
     {report.students.length?<div className="tsa-class-roster">{report.students.slice(0,6).map(s=><article key={s.id}><div><b>{s.name}</b><small>近 {days} 天{s.active?'有':'暂无'}活动 · {s.quizAnswered?'已参加自测':'暂无自测记录'}</small></div><button onClick={()=>onStudent(report.course.id,s.id)} aria-label={'查看 '+s.name+' 的学生学情'}>查看学情 <ChevronRight size={15} aria-hidden="true"/></button></article>)}</div>:<div className="tsa-class-small-empty">暂无启用的在班学生。</div>}
    </section>
    <section className="tsa-panel tsa-class-intervention"><header className="tsa-class-section-head"><div><h3>教学支持</h3><p>根据已看到的数据决定下一步，由教师复核和确认。</p></div></header>
     <div className="tsa-class-support"><b>班级教学干预</b><p>向当前课程全班安排复习或定向答疑。进入原有教学干预表单后才可确认发布。</p><button className="primary" disabled={!report.total} onClick={()=>onIntervention(report.course.id,'全部')}>发起全班教学干预 <ChevronRight size={15} aria-hidden="true"/></button></div>
     <div className="tsa-class-support"><b>AI 学情分析</b><p>将当前课程的匿名汇总（近 {days} 天行为及全部历史学习记录）预填到原教学工作台。不会自动发送，核对后由教师决定是否使用教学模型。</p><button disabled={!report.hasData} onClick={()=>onAIInsight(report.course.id,days)}>打开 AI 学情分析 <ChevronRight size={15} aria-hidden="true"/></button>{!report.hasData&&<small>暂无可分析的记录</small>}</div>
    </section>
   </div>
  </>}
</div>
}
