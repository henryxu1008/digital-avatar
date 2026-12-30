import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,ChevronLeft,ChevronRight,ClipboardList,FileText,FlaskConical,Inbox,MessagesSquare,Target} from 'lucide-react';
import {categories,eventTypes,type Category,type LearningEvent} from '../../shared/study-events';
import {enoughClassAnswers,recommendClassReview,scoreBands} from '../../shared/study-policy';
import type {Me,Study,StudyReport} from '../../shared/teaching-api';
import {errorMessage,TeachingError} from './client';
import {readReport,type Filters} from './study-client';
import {displayTime} from './Forms';
import {Effect} from './Interventions';
import type {InterventionFocus} from './use-journal';
import './study.css';

type Start=(student?:string,focus?:InterventionFocus)=>void;
type Open=(detail:LearningEvent['details'])=>void;
type Props={
 courseId:number;me:Me;tick:number;online:boolean;start?:Start;open:Open;revalidate:(message:string)=>void;initialStudent?:string;
};
const first:Filters={days:7,range:'all',pages:[]};
const score=(n:number|null)=>n===null?'—':n.toFixed(2).replace(/\.00$/,'');
const accuracy=(correct:number,count:number)=>count?Math.round(correct*1000/count)/10+'%':'—';
const icons={assignment:ClipboardList,discussion:MessagesSquare,quiz:Target,resource:FileText,intervention:Inbox,experiment:FlaskConical};

// Filters and rows change together only when a complete snapshot arrives.
// The parent keys this component by identity, course and roster/bank version.
export function StudyPage({me,courseId,tick,online,start,open,revalidate,initialStudent}:Props){
 const [filters,change]=useState<Filters>({...first,studentId:initialStudent});
 const [confirmed,setConfirmed]=useState<{study:StudyReport|null;filters:Filters}>();
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const [retry,reload]=useState(0);
 const [loading,setLoading]=useState(true);
 const top=useRef<HTMLDivElement>(null);
 const scroll=useRef<'top'|'timeline'|null>(null);
 useEffect(()=>{
  const controller=new AbortController();
  const {signal}=controller;
  setLoading(true);
  void readReport(courseId,me,filters,signal).then(study=>{
   if(signal.aborted)return;
   setError('');setConfirmed({study,filters});
  }).catch(e=>{
   if(signal.aborted)return;
   if(e instanceof TeachingError&&e.status===409&&filters.pages.length){
    setNotice(e.message);change({...filters,pages:[]});setConfirmed(undefined);
   }else if(e instanceof TeachingError&&[401,403,404].includes(e.status)){
    setConfirmed(undefined);revalidate('学情范围已变化，请重新选择教学班。');
   }else setError(errorMessage(e));
  }).finally(()=>{if(!signal.aborted)setLoading(false)});
  return ()=>controller.abort();
 },[me,courseId,filters,tick,retry]);
 useEffect(()=>{
  if(!confirmed||!scroll.current)return;
  const target=scroll.current==='top'?top.current:top.current?.querySelector('.rt-timeline');
  target?.scrollIntoView({block:'start'});scroll.current=null;
 },[confirmed]);
 const onChange=(next:Filters,where:'top'|'timeline')=>{
  setNotice('');scroll.current=where;change(next);
 };
 const failure=error||!online;
 const status=failure?<div className="rt-study-warning" role="alert">
  <span>{!online?'已离线。':error}{confirmed?.study?'当前显示上次成功读取的学情，重新连接后会自动核对。':'暂时无法读取学情。'}</span>
  <button onClick={()=>reload(n=>n+1)} disabled={loading||!online}>重新读取学情</button>
 </div>:notice?<p role="status">{notice}</p>:null;
 if(!confirmed)return <section className="rt-panel">{status||<p role="status">正在读取学情…</p>}</section>;
 const {study,filters:view}=confirmed;
 const teacher=me.role==='教师端';
 const select=(studentId?:string)=>onChange({...view,studentId,pages:[]},'top');
 if(!study)return <div className="rt-study" ref={top} aria-busy={loading}>
  {status}
  <section className="rt-panel">
   <p role="status">当前服务仅提供班级汇总，暂不支持查看指定学生的个人学情。</p>
   <button onClick={()=>select()} disabled={!online}>返回全班学情</button>
  </section>
 </div>;
 const detailed='timeline' in study;
 const person=view.studentId?study.students[0]:undefined;
 const wholeClass=teacher&&!person;
 const participants=study.students.filter(s=>s.quizAnswered>0).length;
 return <div className="rt-study" ref={top} aria-busy={loading}>
  {status}
  <section className="rt-panel">
   <div className="rt-row rt-end">
    <div><h2>{person?person.studentName+' · '+person.studentId:teacher?'班级学情':'我的学情'}</h2>
     <small>统计于 {displayTime(study.asOf)}（本机时间）</small></div>
    {teacher&&detailed&&(person?<button onClick={()=>select()} disabled={!online}>返回全班学情</button>:
     <label className="rt-study-select">按学生查看
      <select value="" aria-label="选择学生学情" disabled={!online} onChange={e=>select(e.target.value)}>
       <option value="">全班 · {study.students.length} 人</option>
       {study.students.map(s=><option value={s.studentId} key={s.studentId}>{s.studentName} · {s.studentId}</option>)}
      </select>
     </label>)}
   </div>
   <div className="rt-row rt-end rt-study-summary">
    <div>{detailed&&<strong>累计学习活动 {study.learningActions} 次</strong>}<small>最近活动　{displayTime(study.lastActivityAt)}</small></div>
    <strong>近 {study.days} 天活跃 {study.active} 人</strong>
    <select aria-label="学情统计时段" value={study.days} disabled={!online}
     onChange={e=>onChange({...view,days:Number(e.target.value),pages:[]},'top')}>
     {[7,14,30].map(days=><option key={days} value={days}>近 {days} 天</option>)}
    </select>
   </div>
   <div className="rt-learning-totals" aria-label="学习概况">
    <div><small>课程提问</small><strong>{study.questions}</strong></div>
    <div><small>自测尝试</small><strong>{study.quizAttempts}</strong></div>
    <div><small>最近正确率</small><strong>{accuracy(study.quizCorrect,study.quizAnswered)}</strong></div>
    <div><small>完成资源</small><strong>{study.resourcesCompleted}</strong></div>
   </div>
   <small>累计数据覆盖当前教学班的全部历史。自测含干预复测，每人每题取最近一次作答计算正确率。</small>
   {!detailed&&<p role="status">当前服务仅提供学情汇总，暂不支持时间线和实验统计。</p>}
   <div className="rt-study-links">
    {Object.entries({events:'时间线',trend:'趋势',work:'作业数据',labs:'实验数据',effects:'干预与自测',students:'个人明细'})
     .filter(([key])=>detailed||key!=='events'&&key!=='labs').map(([key,name])=>
     <button key={key} onClick={()=>top.current?.querySelector('[data-study-section='+key+']')?.scrollIntoView()}>{name}</button>)}
   </div>
  </section>
  {detailed&&<Timeline study={study} filters={view} open={open} teacher={teacher} disabled={!online}
   change={next=>onChange(next,'timeline')}/>}
  <Trend study={study}/>
  <Results study={study}/>
  <section className="rt-panel" data-study-section="effects">
   <Effect effect={study.interventionEffect}/>
   <h3>知识点自测</h3>
   {wholeClass&&<p>{participants} 人参加自测，{study.students.length-participants} 人暂无自测记录。</p>}
   {!study.knowledge.length?<p>暂无自测记录。</p>:<div className="rt-table" tabIndex={0}>
    <table aria-label="知识点自测">
     <thead><tr><th>知识点</th><th>覆盖人数</th><th>答对 / 已答</th><th>最近正确率</th></tr></thead>
     <tbody>{study.knowledge.map((k,i)=><tr key={i}>
      <th scope="row">{k.recognized?k.point:'未识别的历史题目'}{k.recognized&&k.material&&<small>{k.material}</small>}
       {wholeClass&&<small>{enoughClassAnswers(k)?'达到观察样本下限':'样本不足或未关联题库'}</small>}
       {start&&k.recognized&&(!wholeClass||recommendClassReview(k))?
        <button disabled={!online} onClick={()=>start(view.studentId,{point:k.point,material:k.material})}>
         {wholeClass?'班级复习建议':'针对该知识点干预'}
        </button>:wholeClass&&<small>继续观察</small>}
      </th>
      <td>{k.studentCoverage}</td><td>{k.correct} / {k.answered}</td><td>{accuracy(k.correct,k.answered)}</td>
     </tr>)}</tbody>
    </table>
   </div>}
  </section>
  <Students key={view.studentId??''} study={study} start={start} select={teacher&&!person?select:undefined} disabled={!online}/>
 </div>;
}

function Timeline({study,filters,open,change,teacher,disabled}:{
 study:Study;filters:Filters;open:Open;change:(filters:Filters)=>void;teacher:boolean;disabled:boolean;
}){
 const {items,total,next}=study.timeline;
 const {pages,category,range}=filters;
 return <section className="rt-panel rt-timeline" aria-label="学习时间线" data-study-section="events">
  <div className="rt-row rt-end">
   <h2>学习时间线</h2><small>共 {total} 条 · 学校时区 {study.timeZone}</small>
   <div className="rt-row">
    <select aria-label="时间线类别" value={category??''} disabled={disabled}
     onChange={e=>change({...filters,pages:[],category:(e.target.value||undefined) as Category|undefined})}>
     <option value="">全部类别</option>
     {Object.entries(categories).map(([key,name])=><option key={key} value={key}>{name}</option>)}
    </select>
    <select aria-label="时间线时段" value={range} disabled={disabled}
     onChange={e=>change({...filters,pages:[],range:e.target.value==='window'?'window':'all'})}>
     <option value="all">全部时间</option><option value="window">近 {study.days} 天</option>
    </select>
   </div>
  </div>
  <p>筛选仅影响时间线。标有“活动”的记录计入活跃统计。{teacher?'私人 AI 提问只计入统计，不显示对话记录。':''}</p>
  {!items.length?<p>当前范围内没有可见记录。</p>:<ol>
   {items.map((e,i)=>{
    const type=eventTypes[e.kind],Icon=icons[type.category],day=e.schoolTime.slice(0,10);
    const d=e.details;
    const destination='workId' in d?'作业':'discussionId' in d?'答疑':'runId' in d?'实验':'itemId' in d&&d.itemId?'干预':'';
    return <li key={e.id} data-kind={e.kind}>
     {(!i||day!==items[i-1].schoolTime.slice(0,10))&&<h3>{day}</h3>}
     <div className="rt-event">
      <time dateTime={e.occurredAt}>{e.schoolTime.slice(11)}</time>
      <div className={'rt-event-mark is-'+type.category}><Icon aria-hidden="true"/></div>
      <div>
       <strong>{type.label}</strong>
       {type.activity&&<span className="rt-activity-tag">活动</span>}
       <small>{teacher&&<>{e.studentName} · {e.studentId}　</>}
        {'title' in d&&d.title}{'percent' in d&&' · '+d.percent+'%'}
        {'correct' in d&&(d.point||'未识别的历史题目')+' · '}
        {'version' in d&&('title' in d?' · ':'')+'第 '+d.version+' 版'}{'revision' in d&&' · 第 '+d.revision+' 次'}
        {'correct' in d&&(d.correct?' · 答对':' · 答错')}
        {'submissionVersion' in d&&d.submissionVersion&&' · 第 '+d.submissionVersion+' 轮'}
        {e.score!==undefined&&' · '+score(e.score)+' 分'}
       </small>
      </div>
      {destination&&<button disabled={disabled} onClick={()=>open(d)} aria-label={'查看相关'+destination}>{destination}<ArrowUpRight aria-hidden="true"/></button>}
     </div>
    </li>;
   })}
  </ol>}
  {(pages.length>0||next)&&<div className="rt-row rt-end rt-pages">
   <button disabled={disabled||!pages.length} onClick={()=>change({...filters,pages:[]})}>最新记录</button>
   <div className="rt-row">
    <button aria-label="较新记录" disabled={disabled||!pages.length} onClick={()=>change({...filters,pages:pages.slice(0,-1)})}><ChevronLeft/></button>
    <span>第 {pages.length+1} 页</span>
    <button aria-label="较早记录" disabled={disabled||!next} onClick={()=>next&&change({...filters,pages:[...pages,next]})}><ChevronRight/></button>
   </div>
  </div>}
 </section>;
}

const baseBuckets=[
 ['questions','课程提问'],['quizzes','自测'],['resources','完成资源'],['submissions','交卷'],
] as const;
const extraBuckets=[
 ['studies','干预学习'],['experiments','实验活动'],
] as const;
function Trend({study}:{study:StudyReport}){
 const detailed='timeline' in study;
 const buckets=detailed?[...baseBuckets,...extraBuckets]:baseBuckets;
 const trend=study.trend.map(day=>({
  ...day,values:[...baseBuckets.map(([key])=>day[key]),...('studies' in day?extraBuckets.map(([key])=>day[key]):[])],
 }));
 const max=Math.max(0,...trend.map(d=>d.values.reduce((total,value)=>total+value,0)));
 const ticks=new Set(Array.from({length:7},(_,i)=>Math.round((trend.length-1)*i/6)));
 return <section className="rt-panel" data-study-section="trend">
  <div className="rt-row rt-end"><h2>活跃趋势</h2><small>近 {study.days} 天 · {study.timeZone}</small></div>
  {max>0?<div className="rt-daily-bars" aria-label="每日学习活动分布" role="list">
   {trend.map((day,i)=>{
    const label=[day.date,...buckets.map(([,name],index)=>name+' '+day.values[index])].join(' · ');
    return <div role="listitem" aria-label={label} key={day.date} title={label}>
     <div>{buckets.map(([key],index)=><i key={key} className={'bucket-'+key} style={{height:day.values[index]*100/max+'%'}}/>)}</div>
     {ticks.has(i)&&<small className={i===Math.floor(trend.length/2)?'rt-midpoint':''}>{day.date.slice(5).replace('-','/')}</small>}
    </div>;
   })}
  </div>:<p>近 {study.days} 天暂无学习活动。</p>}
  {max>0&&<div className="rt-row rt-bucket-key">{buckets.map(([key,name])=>
   <small key={key}><i className={'bucket-'+key}/>{name}</small>)}</div>}
  <small className="rt-study-scroll">可左右滑动查看全部指标</small>
  <div className="rt-table rt-study-days" tabIndex={0}>
   <table aria-label="每日学习活动">
    <thead><tr><th>日期</th><th>活跃人数</th>{buckets.map(([key,name])=><th key={key}>{name}</th>)}
     {detailed&&<><th>其中提交实验</th><th>终验通过</th></>}</tr></thead>
    <tbody>{trend.slice().reverse().map(day=><tr key={day.date}>
     <th scope="row">{day.date}</th><td>{day.active}</td>
     {buckets.map(([key],index)=><td key={key}>{day.values[index]}</td>)}
     {'experimentSubmissions' in day&&<><td>{day.experimentSubmissions}</td><td>{day.experimentAccepted}</td></>}
    </tr>)}</tbody>
   </table>
  </div>
  <small>活跃人数按学生去重。{detailed&&'干预中的指定阅读和复测分别计入资源和自测，未指定资料的学习确认计入干预学习。实验活动包含开始、提问及每轮提交，终验通过单列。'}</small>
 </section>;
}

function Results({study}:{study:StudyReport}){
 const peak=Math.max(0,...study.trend.map(d=>d.submissions));
 const rate=study.assigned?Math.round(study.submitted/study.assigned*100)+'%':'—';
 const exp='experiments' in study?study.experiments:undefined;
 const bands='gradeBands' in study?study.gradeBands:undefined;
 return <>
  <section className="rt-panel" data-study-section="work">
   <h2>作业统计</h2>
   <div className="rt-metrics">
    <div><small>已交 / 已分配</small><strong>{study.submitted} / {study.assigned}</strong></div>
    <div><small>提交率</small><strong>{rate}</strong></div>
    <div><small>已发布成绩</small><strong>{study.published}</strong></div>
    <div><small>平均分</small><strong>{score(study.average)}</strong></div>
   </div>
   {bands&&<>
    <h3>已发布成绩分布</h3>
    {study.published?<div role="list" aria-label="已发布成绩分布" className="rt-score-bands">
     {scoreBands.map(({label},i)=><div role="listitem" key={label}>
      <span>{label}</span><meter aria-label={label} min={0} max={study.published} value={bands[i]}/><b>{bands[i]} 份</b>
     </div>)}
    </div>:<p>暂无有效已发布成绩，暂不计算分布。</p>}
   </>}
   <div className="rt-row rt-end"><h3>每日交卷</h3><small>近 {study.days} 天</small></div>
   {peak>0?<div className="rt-chart" role="list" aria-label="每日交卷份数">
    {study.trend.map(d=><div role="listitem" key={d.date} aria-label={d.date+' 交卷 '+d.submissions+' 份'} title={d.date+' · '+d.submissions+' 份'}>
     <span>{d.submissions||''}</span><i style={{height:(d.submissions/peak*86)+'px'}}/>
     <small>{d.date.slice(5).replace('-','/')}</small>
    </div>)}
   </div>:<p>近 {study.days} 天没有交卷记录。</p>}
   <small>提交率覆盖当前名单的全部作业，平均分只计已发布成绩。</small>
  </section>
  {exp&&<section className="rt-panel" data-study-section="labs">
   <h2>实验成果</h2>
   <div className="rt-lab-totals" aria-label="实验统计">
    <div><small>已开始 / 已安排</small><strong>{exp.started} / {exp.assigned}</strong></div>
    <div><small>已提交实验</small><strong>{exp.submitted}</strong></div>
    <div><small>提交次数（含重交）</small><strong>{exp.submissions}</strong></div>
    <div><small>终验通过</small><strong>{exp.accepted}</strong></div>
   </div>
   <small>实验提问 {exp.questions} 次 · 退回 {exp.returns} 次。每名学生每份安排只计一次已提交，重交保留独立轮次。</small>
  </section>}
 </>;
}

function Students({study,start,select,disabled}:{study:StudyReport;start?:Start;select?:(id:string)=>void;disabled:boolean}){
 const [query,search]=useState('');
 const q=query.trim().toLocaleLowerCase();
 const students:StudyReport['students'][number][]=study.students.filter(s=>
  [s.studentId,s.studentName].some(value=>value.toLocaleLowerCase().includes(q)));
 return <section className="rt-panel" data-study-section="students">
  <div className="rt-row rt-end">
   <h2>个人统计</h2>
   {select&&<input className="rt-study-search" type="search" value={query} onChange={e=>search(e.target.value)}
    aria-label="搜索学生" placeholder="搜索姓名或学号"/>}
   {start&&select&&<button disabled={disabled} onClick={()=>start()}>发起班级干预</button>}
  </div>
  <div className="rt-results">{students.map(s=><div key={s.studentId} className="rt-item">
   <div><strong>{s.studentName}</strong><small>{s.studentId}</small></div>
   <div>已交 {s.submitted} / {s.assigned}<small>已发布 {s.published} 份 · 平均分 {score(s.average)}</small></div>
   <div>最近交卷<small>{displayTime(s.lastSubmittedAt)}</small></div>
   <div className="rt-row">
    {select&&'timeline' in study&&<button disabled={disabled} onClick={()=>select(s.studentId)}>查看个人学情</button>}
    {start&&<button disabled={disabled} onClick={()=>start(s.studentId)}>发起个人干预</button>}
   </div>
   <small className="rt-personal">课程提问 {s.questions} 次 · 自测 {s.quizAttempts} 次 · 最近正确率 {accuracy(s.quizCorrect,s.quizAnswered)} · 完成资源 {s.resourcesCompleted} 份</small>
   <small className="rt-personal">
    {'interventions' in s&&<>已反馈干预 {s.interventions.feedbackCount} / {s.interventions.sent} · 实验通过 {s.experiments.accepted} / {s.experiments.assigned} · </>}
    最近活动 {displayTime(s.lastActivityAt)}
   </small>
  </div>)}</div>
  {!students.length&&<p>{q?'没有匹配的学生。':'当前没有学生记录。'}</p>}
 </section>;
}
