import {useCallback,useEffect,useRef,useState} from 'react';
import {BarChart3,BookOpen,ChevronRight,ClipboardList,Cloud,CloudOff,Plus,RefreshCw} from 'lucide-react';
import {listSchema,studySchema,workSchema} from '../../shared/teaching-api';
import type {Me,Study,TeachingCourse,WorkDetail,WorksPage} from '../../shared/teaching-api';
import {actorKey,errorMessage,identify,request,TeachingError} from './client';
import {BatchForm,courseLabel,displayTime,WorkForm} from './Forms';
import {useJournal,commandNames} from './use-journal';
import type {Sync} from './use-journal';
import './remote.css';

type Page='list'|'batch'|'study'|number;
type Snapshot={me:Me;path:string;error?:string;work?:WorkDetail;list?:WorksPage;study?:Study};
const showScore=(n:number|null)=>n===null?'—':n.toFixed(2).replace(/\.00$/,'');

function StudyPanel({study,change}:{study:Study;change:(days:number)=>void}){
 const peak=Math.max(1,...study.trend.map(d=>d.submissions));
 const rate=study.assigned?Math.round(study.submitted/study.assigned*100)+'%':'—';
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>作业统计</h2><small>统计于 {displayTime(study.asOf)}（本地时间）</small></div>
  <div className="rt-metrics">
   <div><small>已交 / 已分配</small><strong>{study.submitted} / {study.assigned}</strong></div>
   <div><small>提交率</small><strong>{rate}</strong></div>
   <div><small>已发布成绩</small><strong>{study.published}</strong></div>
   <div><small>平均分</small><strong>{showScore(study.average)}</strong></div>
  </div>
  <div className="rt-row rt-end"><h3>每日交卷</h3>
   <select aria-label="交卷统计时段" value={study.days} onChange={e=>change(Number(e.target.value))}>
    {[7,14,30].map(days=><option key={days} value={days}>近 {days} 天</option>)}
   </select>
  </div>
  <div className="rt-chart" role="list" aria-label="每日交卷份数">
   {study.trend.map(d=><div role="listitem" key={d.date} aria-label={d.date+' 交卷 '+d.submissions+' 份'} title={d.date+' · '+d.submissions+' 份'}>
    <span>{d.submissions||''}</span><i style={{height:(d.submissions/peak*86)+'px'}}/>
    {study.days===7&&<small>{d.date.slice(5).replace('-','/')}</small>}
   </div>)}
  </div>
  <p>按学校时区 {study.timeZone} 统计每日交卷。提交率和平均分覆盖当前名单的全部作业，平均分只计已发布成绩。</p>
  <h3>个人统计</h3>
  <div className="rt-results">{study.students.map(s=><div key={s.studentId} className="rt-item">
   <div><strong>{s.studentName}</strong><small>{s.studentId}</small></div>
   <div>已交 {s.submitted} / {s.assigned}<small>已发布 {s.published} 份 · 平均分 {showScore(s.average)}</small></div>
   <div>最近交卷<small>{displayTime(s.lastSubmittedAt)}</small></div>
  </div>)}</div>
  {!study.students.length&&<p>当前没有学生记录。</p>}
  <p>问答、自测和资源进度暂不可用。</p>
 </section>;
}

function WorkList({list,open,change}:{list:WorksPage;open:(id:number)=>void;change:(page:number)=>void}){
 const pages=Math.max(1,Math.ceil(list.total/list.pageSize));
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>作业列表</h2><small>共 {list.total} 份</small></div>
  {!list.items.length&&<div className="rt-empty"><ClipboardList/><h3>暂无作业</h3><p>本班发布的作业会显示在这里。</p></div>}
  <div className="rt-results">{list.items.map(w=><button className="rt-item" key={w.id} onClick={()=>open(w.id)}>
   <div><strong>{w.title}</strong><small>{w.studentName} · {w.studentId}</small></div>
   <div>{w.submittedAt?'已交卷':'截止时间'}<small>{displayTime(w.submittedAt??w.dueAt)}</small></div>
   <div><span className={'rt-status rt-status-'+w.status}>{w.status}</span>{w.score!==undefined&&<small>{w.score} 分</small>}</div>
   <ChevronRight/>
  </button>)}</div>
  {(pages>1||list.page>1)&&<div className="rt-row rt-page">
   <button disabled={list.page<=1} onClick={()=>change(list.page-1)}>上一页</button>
   {list.page} / {pages}
   <button disabled={list.page>=pages} onClick={()=>change(list.page+1)}>下一页</button>
  </div>}
 </section>;
}

function Drafts({sync,course,work,open}:{sync:Sync;course:TeachingCourse;work?:WorkDetail;open:(id:number)=>void}){
 const entries=Object.values(sync.rows).filter(row=>sync.available(row)&&row.courseId===course.id);
 if(!entries.length)return null;
 return <div className="rt-drafts">{entries.map(row=>{
  const {attempt}=row;
  const canInspect=!row.workId||work?.id===row.workId&&work.assignmentId===row.assignmentId;
  return <details key={row.key} open={!!attempt||!!row.issue}>
   <summary>{attempt?'待核对':row.issue?'待处理':'本机草稿'} · {canInspect?row.label:'作业记录'}</summary>
   {row.issue&&<p role="alert">{row.issue}</p>}
   {canInspect?<>{[row.fields,...(attempt&&attempt.stamp!==row.stamp?[attempt.original]:[])].map((fields,i)=>
    <details key={i}><summary>{i?'查看首次发送内容':'查看草稿内容'}</summary>
     {Object.entries(fields).filter(([,v])=>v).map(([label,value])=><p className="rt-copy" key={label}>{label}　{value}</p>)}
    </details>)}</>:<button onClick={()=>open(row.workId!)}>查看相关作业</button>}
   {attempt?<><p>{commandNames[attempt.command.kind]} · 请求编号 {attempt.id}</p>
    <div className="rt-row">
     <button disabled={sync.busy} onClick={()=>void sync.check(row)}>核对回执</button>
     {canInspect&&<button disabled={sync.busy} onClick={()=>{
      if(window.confirm('将先查询回执。尚无结果时仍按首次发送的内容和编号重试，之后的修改会保留为草稿。'))void sync.check(row,true);
     }}>按原内容重试</button>}
    </div></>:canInspect&&<button disabled={sync.busy} onClick={()=>void sync.discard(row)}>删除本机草稿</button>}
  </details>;
 })}</div>;
}

function Board({me,refresh,online,tick,disconnected}:{me:Me;refresh:()=>void;online:boolean;tick:number;disconnected:boolean}){
 const [selected,select]=useState(me.courses[0]?.id);
 const course=me.courses.find(c=>c.id===selected)??me.courses[0];
 const [page,go]=useState<Page>('list'),[index,changePage]=useState(1),[days,changeDays]=useState(7);
 const [snapshot,setSnapshot]=useState<Snapshot>();
 const [interrupted,setInterrupted]=useState(false);
 const retried=useRef('');
 function revalidate(){
  setSnapshot(undefined);changePage(1);go('list');refresh();
 }
 const sync=useJournal(me,refresh,revalidate);
 const path=!course||page==='batch'?'':typeof page==='number'?'/works/'+page:
  '/courses/'+course.id+(page==='list'?'/works?page='+index+'&pageSize=50':'/study?days='+days);
 const current=snapshot?.me===me&&snapshot.path===path?snapshot:undefined;
 useEffect(()=>{
  if(sync.receipt?.kind==='batch'){changePage(1);go('list')}
 },[sync.receipt]);
 useEffect(()=>{
  if(course&&course.id!==selected){select(course.id);changePage(1);go('list')}
 },[course,selected]);
 useEffect(()=>{
  if(!path||!course)return;
  const controller=new AbortController(),signal=controller.signal;
  async function load(){
   const result:Snapshot={me,path};
   if(page==='study')result.study=await request(path,studySchema,me,signal);
   else if(page==='list')result.list=await request(path,listSchema,me,signal);
   else result.work=await request(path,workSchema,me,signal);
   if(result.work&&result.work.courseId!==course.id)throw new TeachingError(404,'此作业不在当前课程中。');
   if(!signal.aborted){retried.current='';setInterrupted(false);setSnapshot(result)}
  }
  void load().catch(error=>{
   if(signal.aborted)return;
   if(error instanceof TeachingError&&[401,403,404].includes(error.status)&&retried.current!==path){
    retried.current=path;revalidate();
   }else if(current&&!current.error&&(!(error instanceof TeachingError)||error.status>=500)){
    setInterrupted(true);
   }else setSnapshot({me,path,error:errorMessage(error)});
  });
  return ()=>controller.abort();
 },[me,path,tick]);
 const back=()=>go('list');
 return <>
  <header><div className="rt-wrap rt-top"><strong className="rt-logo"><BookOpen/>教学工作台</strong>
   <div>{me.name} · {me.role}<small>{me.school}　{me.userId}</small></div>
  </div></header>
  <main className="rt-wrap">
   <div className="rt-row rt-end rt-course">
    <div>{course?<><label>当前教学班<select aria-label="当前教学班" value={course.id} onChange={e=>{select(Number(e.target.value));changePage(1);back()}}>
      {me.courses.map(c=><option key={c.id} value={c.id}>{courseLabel(c)}</option>)}
     </select></label><small>{course.phase}</small></>:<h2>暂无授权课程</h2>}</div>
    <div className="rt-row">
     <span className="rt-online">{online&&!interrupted&&!disconnected?<Cloud/>:<CloudOff/>}{!online?'离线':disconnected||interrupted?'正在尝试重连':sync.busy?'正在同步':sync.saving?'正在保存草稿':sync.storageError?'本机存储异常':'已连接教学服务'}</span>
     <button onClick={refresh} disabled={sync.busy}><RefreshCw/>刷新</button>
    </div>
   </div>
   {sync.storageError&&<p role="alert">{sync.storageError}</p>}
   {sync.notice&&<p role="status">{sync.notice}</p>}
   {course&&<>
    <nav>
     <button aria-pressed={page==='list'||typeof page==='number'} onClick={back}><ClipboardList/>作业</button>
     <button aria-pressed={page==='study'} onClick={()=>go('study')}><BarChart3/>学情统计</button>
     {me.role==='教师端'&&<button className="rt-primary" onClick={()=>go('batch')} disabled={course.phase==='已结束'}><Plus/>布置作业</button>}
    </nav>
    <Drafts sync={sync} course={course} work={current?.work} open={go}/>
    {current?.error?<section className="rt-panel"><p role="alert">{current.error}</p><button onClick={back}>返回作业列表</button></section>:
     !sync.ready&&!sync.storageError||path&&!current?<p role="status">正在读取教学数据…</p>:
     page==='batch'&&me.role==='教师端'?<BatchForm me={me} course={course} sync={sync} back={back}/>:
     current?.work?<WorkForm key={current.work.id+':'+current.work.revision} me={me} work={current.work} sync={sync} back={back}/>:
     current?.list?<WorkList list={current.list} open={go} change={changePage}/>:
     current?.study?<StudyPanel study={current.study} change={changeDays}/>:null}
   </>}
  </main>
 </>;
}

export default function App(){
 const [me,setMe]=useState<Me>(),[error,setError]=useState(''),[online,setOnline]=useState(navigator.onLine);
 const [checking,setChecking]=useState(true);
 const [tick,setTick]=useState(0),[disconnected,setDisconnected]=useState(false);
 const current=useRef<AbortController|null>(null);
 const reload=useCallback((quiet:boolean)=>{
  if(quiet&&current.current)return;
  current.current?.abort();
  const controller=new AbortController();current.current=controller;
  if(!quiet){setChecking(true);setError('')}
  void identify(controller.signal).then(next=>{
   if(controller.signal.aborted)return;
   // Keep an unchanged identity and the active form mounted during polling.
   setMe(previous=>quiet&&JSON.stringify(previous)===JSON.stringify(next)?previous:next);
   setTick(n=>n+1);setOnline(true);setDisconnected(false);setError('');
  }).catch(e=>{
   if(controller.signal.aborted)return;
   if(quiet&&(!(e instanceof TeachingError)||e.status>=500)){setDisconnected(true);return}
   setMe(undefined);setError(errorMessage(e));
  }).finally(()=>{if(!controller.signal.aborted){current.current=null;setChecking(false)}});
 },[]);
 const refresh=useCallback(()=>reload(false),[reload]);
 useEffect(()=>{
  document.title='教学工作台';
  const offline=()=>setOnline(false);
  const focus=()=>{if(navigator.onLine)refresh()};
  const visibility=()=>{if(document.visibilityState==='visible')focus()};
  refresh();
  const timer=window.setInterval(()=>{
   if(navigator.onLine&&document.visibilityState==='visible')reload(true);
  },15000);
  window.addEventListener('online',refresh);window.addEventListener('offline',offline);
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',visibility);
  return ()=>{
   current.current?.abort();
   window.clearInterval(timer);
   window.removeEventListener('online',refresh);window.removeEventListener('offline',offline);
   window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',visibility);
  };
 },[refresh,reload]);
 return <div className="rt">
  {me&&<div hidden={checking}><Board key={actorKey(me)} me={me} refresh={refresh} online={online} tick={tick} disconnected={disconnected}/></div>}
  {(!me||checking)&&<main className="rt-wrap rt-welcome"><BookOpen/><h1>教学工作台</h1>
   {error?<><p role="alert">{error}</p><button onClick={refresh}>重新连接</button></>:<p role="status">正在确认校园身份…</p>}
  </main>}
 </div>;
}
