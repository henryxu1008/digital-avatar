import {RemoteGraphButton} from './RemoteGraphButton';
import {LibraryButton} from './LibraryButton';
import {useCallback,useEffect,useRef,useState} from 'react';
import {BarChart3,BookOpen,ChevronRight,ClipboardList,Cloud,CloudOff,FileText,FlaskConical,Inbox,MessagesSquare,Plus,RefreshCw,Target} from 'lucide-react';
import {experimentsSchema,experimentRunSchema,type Experiments,type ExperimentRun} from '../../shared/experiment-api';
import {ExperimentList,ExperimentDetails,canInspectExperimentDraft,type ExperimentRoute} from './Experiments';
import {ExperimentPlan} from './ExperimentPlan';
import {interventionSchema,interventionsSchema,learningSchema,listSchema,quizHistorySchema,studySchema,workSchema} from '../../shared/teaching-api';
import type {Intervention,Interventions,Learning,Me,QuizHistory,Study,TeachingCourse,WorkDetail,WorksPage} from '../../shared/teaching-api';
import {actorKey,errorMessage,experimentRunPath,experimentsPath,identify,interventionPath,interventionsPath,learningPath,request,TeachingError} from './client';
import {BatchForm,courseLabel,displayTime,WorkForm} from './Forms';
import {History,Pagination,Practice,Questions,Resources} from './Learning';
import {Compose,Effect,inbox,InterventionDetail,InterventionList,type Route} from './Interventions';
import {useJournal,commandNames} from './use-journal';
import type {LearningPage} from './client';
import type {InterventionFocus,Sync} from './use-journal';
import './remote.css';

type Page='list'|'batch'|'study'|'history'|'interventions'|'experiments'|LearningPage|number;
type Snapshot={me:Me;path:string;page:Page;error?:string;work?:WorkDetail;list?:WorksPage;study?:Study;learning?:Learning;history?:QuizHistory;
 experiments?:Experiments;experiment?:ExperimentRun;
 route?:Route;catalog?:Interventions;item?:Intervention};
const showScore=(n:number|null)=>n===null?'—':n.toFixed(2).replace(/\.00$/,'');
const accuracy=(correct:number,count:number)=>count?Math.round(correct*1000/count)/10+'%':'—';

function StudyPanel({study,change,start}:{study:Study;change:(days:number)=>void;start?:(student?:string,focus?:InterventionFocus)=>void}){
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
  <h3>学习概况</h3>
  <div className="rt-learning-totals" aria-label="学习概况">
   <div><small>提问次数</small><strong>{study.questions}</strong></div>
   <div><small>自测尝试</small><strong>{study.quizAttempts}</strong></div>
   <div><small>最近正确率</small><strong>{accuracy(study.quizCorrect,study.quizAnswered)}</strong></div>
   <div><small>完成资源</small><strong>{study.resourcesCompleted}</strong></div>
  </div>
  <p>自测按每人每题最近一次作答计正确率，包含已下架题目。最近活动　{displayTime(study.lastActivityAt)}</p>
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
  <p>按学校时区 {study.timeZone} 统计每日活动。提交率和平均分覆盖当前名单的全部作业，平均分只计已发布成绩。</p>
  <div className="rt-row rt-end"><h3>活跃趋势</h3><strong>近 {study.days} 天活跃 {study.active} 人</strong></div>
  <div className="rt-table" tabIndex={0}>
   <table aria-label="每日学习活动">
    <thead><tr><th>日期</th><th>活跃人数</th><th>提问</th><th>自测</th><th>完成资源</th><th>交卷</th></tr></thead>
    <tbody>{study.trend.map(day=><tr key={day.date}>
     <th scope="row">{day.date}</th><td>{day.active}</td><td>{day.questions}</td>
     <td>{day.quizzes}</td><td>{day.resources}</td><td>{day.submissions}</td>
    </tr>)}</tbody>
   </table>
  </div>
  <h3>知识点自测</h3>
  {!study.knowledge.length?<p>暂无自测记录。</p>:<div className="rt-table" tabIndex={0}>
   <table aria-label="知识点自测">
    <thead><tr><th>知识点</th><th>覆盖人数</th><th>答对 / 已答</th><th>最近正确率</th></tr></thead>
    <tbody>{study.knowledge.map((k,i)=><tr key={i}>
     <th scope="row">{k.recognized?k.point:'未识别的历史题目'}{k.recognized&&k.material&&<small>{k.material}</small>}
      {k.recognized&&start&&<button onClick={()=>start(undefined,{point:k.point,material:k.material})}>针对该知识点干预</button>}
     </th>
     <td>{k.studentCoverage}</td><td>{k.correct} / {k.answered}</td><td>{accuracy(k.correct,k.answered)}</td>
    </tr>)}</tbody>
   </table>
  </div>}
  <Effect effect={study.interventionEffect}/>
  <div className="rt-row rt-end"><h3>个人统计</h3>
   {start&&<button onClick={()=>start()}>发起班级干预</button>}
  </div>
  <div className="rt-results">{study.students.map(s=><div key={s.studentId} className="rt-item">
   <div><strong>{s.studentName}</strong><small>{s.studentId}</small></div>
   <div>已交 {s.submitted} / {s.assigned}<small>已发布 {s.published} 份 · 平均分 {showScore(s.average)}</small></div>
   <div>最近交卷<small>{displayTime(s.lastSubmittedAt)}</small></div>
   {start&&<button onClick={()=>start(s.studentId)}>发起个人干预</button>}
   <small className="rt-personal">提问 {s.questions} 次 · 自测 {s.quizAttempts} 次 · 最近正确率 {accuracy(s.quizCorrect,s.quizAnswered)} · 完成资源 {s.resourcesCompleted} 份 · 最近活动 {displayTime(s.lastActivityAt)}</small>
  </div>)}</div>
  {!study.students.length&&<p>当前没有学生记录。</p>}
 </section>;
}

function WorkList({list,open,change}:{list:WorksPage;open:(id:number)=>void;change:(page:number)=>void}){
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>作业列表</h2><small>共 {list.total} 份</small></div>
  {!list.items.length&&<div className="rt-empty"><ClipboardList/><h3>暂无作业</h3><p>本班发布的作业会显示在这里。</p></div>}
  <div className="rt-results">{list.items.map(w=><button className="rt-item" key={w.id} onClick={()=>open(w.id)}>
   <div><strong>{w.title}</strong><small>{w.studentName} · {w.studentId}</small></div>
   <div>{w.submittedAt?'已交卷':'截止时间'}<small>{displayTime(w.submittedAt??w.dueAt)}</small></div>
   <div><span className={'rt-status rt-status-'+w.status}>{w.status}</span>{w.score!==undefined&&<small>{w.score} 分</small>}</div>
   <ChevronRight/>
  </button>)}</div>
  <Pagination data={list} change={change}/>
 </section>;
}

function Drafts({sync,course,work,learning,open,openQuestion,current,intervene,experiment}:{
 sync:Sync;course:TeachingCourse;work?:WorkDetail;learning?:Learning;open:(id:number)=>void;openQuestion:(id:string)=>void;
 experiment:(route:ExperimentRoute)=>void;
 current?:Snapshot;intervene:(route:Route)=>void;
}){
 const entries=Object.values(sync.rows).filter(row=>!row.graph&&sync.available(row)&&row.courseId===course.id);
 if(!entries.length)return null;
 return <div className="rt-drafts">{entries.map(row=>{
  const {attempt,intervention}=row;
  const questionId=row.learning?.questionId;
  const canInspect=row.experiment?canInspectExperimentDraft(row.experiment,row.fields,current?.experiments,current?.experiment,attempt?.original):intervention?intervention.compose?
   current?.catalog&&(!intervention.itemId||current.item?.id===intervention.itemId)&&
   (!intervention.studentId||current.catalog.students.some(s=>s.id===intervention.studentId)):
   current?.item?.id===intervention.itemId:
   questionId?learning?.questions.some(q=>q.id===questionId&&q.source!=='AI'):
   !row.workId||work?.id===row.workId&&work.assignmentId===row.assignmentId;
  return <details key={row.key} open={!!attempt||!!row.issue}>
   <summary>{attempt?'待核对':row.issue?'待处理':'本机草稿'} · {canInspect?row.label:row.experiment?'实验记录':intervention?'干预记录':questionId?'答疑记录':'作业记录'}</summary>
   {row.issue&&<p role="alert">{row.issue}</p>}
   {canInspect?<>{[row.fields,...(attempt&&attempt.stamp!==row.stamp?[attempt.original]:[])].map((fields,i)=>
    <details key={i}><summary>{i?'查看首次发送内容':'查看草稿内容'}</summary>
     {Object.entries(fields).filter(([,v])=>v).map(([label,value])=><p className="rt-copy" key={label}>{label}　{value}</p>)}
   </details>)}</>:row.experiment?<button onClick={()=>experiment(row.experiment!)}>查看相关实验</button>:intervention?<button onClick={()=>intervene(intervention.compose?
     {view:'compose',student:intervention.initialStudent,parentId:intervention.itemId,focus:intervention.focus}:
     {view:'detail',itemId:intervention.itemId!,from:inbox})}>查看相关干预</button>:
    questionId?<button onClick={()=>openQuestion(questionId)}>查看相关提问</button>:<button onClick={()=>open(row.workId!)}>查看相关作业</button>}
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
 const admin=me.role==='管理端',home=admin?'experiments':'list';
 const [page,go]=useState<Page>(home),[index,changePage]=useState(1),[days,changeDays]=useState(7);
 const [experimentRoute,setExperimentRoute]=useState<ExperimentRoute>({view:'index'});
 function experiment(next:ExperimentRoute){setExperimentRoute(next);go('experiments')}
 const [learningIndex,setLearningIndex]=useState(1),[questionId,setQuestionId]=useState<string>();
 const [route,setRoute]=useState<Route>(inbox);
 function intervene(next:Route){setRoute(next);go('interventions')}
 function navigate(next:LearningPage|'history',index=1,id?:string){
  setQuestionId(id);setLearningIndex(index);go(next);
 }
 const [snapshot,setSnapshot]=useState<Snapshot>();
 const [interrupted,setInterrupted]=useState(false);
 const retried=useRef('');
 const [scopeMessage,setScopeMessage]=useState('');
 function revalidate(message=''){
  setScopeMessage(message);setSnapshot(undefined);changePage(1);setExperimentRoute({view:'index'});go(home);refresh();
 }
 const sync=useJournal(me,refresh,revalidate);
 const path=!course||page==='batch'?'':typeof page==='number'?'/works/'+page:
  page==='experiments'?experimentRoute.runId?experimentRunPath(course.id,experimentRoute.runId):experimentsPath(course.id,experimentRoute.page):
  page==='list'?'/courses/'+course.id+'/works?page='+index+'&pageSize=50':
  page==='study'?'/courses/'+course.id+'/study?days='+days:
  page==='history'?'/courses/'+course.id+'/quiz-history?page='+learningIndex+'&pageSize=20':
  page==='interventions'?route.view==='detail'?interventionPath(course.id,route.itemId):
   route.view==='index'?interventionsPath(course.id,route.page,route.batch):interventionsPath(course.id):
  learningPath(course.id,page,learningIndex,questionId);
 // A focus refresh after the native file picker must not discard unsent files.
 // Keep the experiment form only when the verified identity and course scope match.
 const current=snapshot&&snapshot.path===path&&snapshot.page===page&&
  (snapshot.me===me||page==='experiments'&&JSON.stringify(snapshot.me)===JSON.stringify(me))&&
  (page!=='interventions'||snapshot.route===route)?snapshot:undefined;
 useEffect(()=>{
  if(page==='experiments'&&course?.id===sync.receipt?.targets[0].courseId&&
   (sync.receipt?.kind==='expAssign'||sync.receipt?.kind==='expTemplate'))experiment({view:'index'});
  if(sync.receipt?.kind==='batch'){changePage(1);go('list')}
  if(sync.receipt?.kind==='ask'&&page==='questions')navigate('questions');
  if(sync.receipt?.kind==='intervene'&&page==='interventions'&&course?.id===sync.receipt.targets[0].courseId)
   intervene({...inbox,batch:sync.receipt.targets[0].learningId});
 },[sync.receipt]);
 useEffect(()=>{
  if(course&&course.id!==selected){select(course.id);changePage(1);setExperimentRoute({view:'index'});go(home)}
 },[course,selected]);
 useEffect(()=>{
  if(!path||!course)return;
  const controller=new AbortController(),signal=controller.signal;
  async function load(){
   const result:Snapshot={me,path,page};
   if(page==='study')result.study=await request(path,studySchema,me,signal);
   else if(page==='experiments'){
    if(experimentRoute.runId){
     const run=await request(path,experimentRunSchema,me,signal);
     if(run.id!==experimentRoute.runId||run.assignment.courseId!==course.id||run.assignment.id!==run.assignmentId||
      me.role==='学生端'&&run.studentId!==me.userId)throw new TeachingError(404,'当前实验记录不可用。');
     result.experiment=run;
    }else{
     result.experiments=await request(path,experimentsSchema,me,signal);
     if(me.role==='学生端'&&result.experiments.items.some(r=>r.studentId!==me.userId))throw new TeachingError(404,'当前实验记录不可用。');
    }
   }
   else if(page==='list')result.list=await request(path,listSchema,me,signal);
   else if(page==='interventions'){
    result.route=route;
    const id=route.view==='detail'?route.itemId:route.view==='compose'?route.parentId:undefined;
    [result.catalog,result.item]=await Promise.all([
     route.view!=='detail'?request(path,interventionsSchema,me,signal):undefined,
     id?request(interventionPath(course.id,id),interventionSchema,me,signal):undefined,
    ]);
    if(result.item&&result.item.id!==id)throw new TeachingError(404,'当前干预记录不可用。');
   }
   else if(page==='history')result.history=await request(path,quizHistorySchema,me,signal);
   else if(page==='questions'||page==='quiz'||page==='resources')result.learning=await request(path,learningSchema,me,signal);
   else result.work=await request(path,workSchema,me,signal);
   if([result.work,result.learning,result.history,result.study,result.catalog,result.item,result.experiment,result.experiments,
    ...result.experiments?.items??[],...result.experiments?.assignments??[],
    ...result.catalog?.items??[],...result.list?.items??[]].some(item=>item&&item.courseId!==course.id))
    throw new TeachingError(404,'此记录不在当前课程中。');
   if(!signal.aborted){retried.current='';setInterrupted(false);setSnapshot(result)}
  }
  void load().catch(error=>{
   if(signal.aborted)return;
   if(error instanceof TeachingError&&[401,403,404].includes(error.status)&&retried.current!==path){
    retried.current=path;revalidate();
   }else if(current&&!current.error&&(!(error instanceof TeachingError)||error.status>=500)){
    setInterrupted(true);
   }else setSnapshot({me,path,page,route,error:errorMessage(error)});
  });
  return ()=>controller.abort();
 },[me,path,page,tick,route]);
 const back=()=>{setExperimentRoute({view:'index'});go(home)};
 const experimentsBack=()=>experiment({view:'index',page:experimentRoute.page});
 return <>
  <header><div className="rt-wrap rt-top"><strong className="rt-logo"><BookOpen/>教学工作台</strong>
   <div>{me.name} · {me.role}<small>{me.school}　{me.userId}</small></div>
  </div></header>
  <main className="rt-wrap">
   <div className="rt-row rt-end rt-course">
    <div>{course?<><label>当前教学班<select aria-label="当前教学班" value={course.id} onChange={e=>{select(Number(e.target.value));changePage(1);back()}}>
      {me.courses.map(c=><option key={c.id} value={c.id}>{courseLabel(c)}</option>)}
     </select></label><small>{course.phase}</small></>:<h2>{me.knowledgeManager?'官方知识库':'暂无授权课程'}</h2>}</div>
    <div className="rt-row">
     <span className="rt-online">{online&&!interrupted&&!disconnected?<Cloud/>:<CloudOff/>}{!online?'离线':disconnected||interrupted?'正在尝试重连':sync.busy?'正在同步':sync.saving?'正在保存草稿':sync.storageError?'本机存储异常':'已连接教学服务'}</span>
     {(!admin||me.knowledgeManager)&&<LibraryButton me={me} tick={tick}/>}
     <button onClick={refresh} disabled={sync.busy}><RefreshCw/>刷新</button>
    </div>
   </div>
   {sync.storageError&&<p role="alert">{sync.storageError}</p>}
   {scopeMessage&&<div className="rt-row rt-end" role="alert">{scopeMessage}<button onClick={()=>setScopeMessage('')}>知道了</button></div>}
   {sync.notice&&<p role="status">{sync.notice}</p>}
   {course&&<>
    <nav>
     {admin?<button aria-pressed onClick={back}><FlaskConical/>实验教学</button>:<>
     <button aria-pressed={page==='list'||typeof page==='number'} onClick={back}><ClipboardList/>作业</button>
     <button aria-pressed={page==='experiments'} onClick={()=>experiment({view:'index'})}><FlaskConical/>实验教学</button>
     <button aria-pressed={page==='questions'} onClick={()=>navigate('questions')}><MessagesSquare/>课程答疑</button>
     {me.role==='学生端'&&<>
      <button aria-pressed={page==='quiz'||page==='history'} onClick={()=>navigate('quiz')}><Target/>自主测验</button>
      <button aria-pressed={page==='resources'} onClick={()=>navigate('resources')}><FileText/>课程资源</button>
     </>}
     <RemoteGraphButton key={course.id} course={course} me={me} sync={sync} tick={tick} refresh={refresh}/>
     <button aria-pressed={page==='study'} onClick={()=>go('study')}><BarChart3/>学情统计</button>
     <button aria-pressed={page==='interventions'} onClick={()=>intervene(inbox)}><Inbox/>
      {me.role==='教师端'?'教学干预':'学习收件箱'}
      {me.role==='学生端'&&course.pendingInterventions>0&&<span className="rt-badge" aria-hidden="true">{course.pendingInterventions}</span>}
     </button>
     {me.role==='教师端'&&<button className="rt-primary" onClick={()=>go('batch')} disabled={course.phase==='已结束'}><Plus/>布置作业</button>}
     </>}
    </nav>
    <Drafts sync={sync} course={course} work={current?.work} learning={page==='questions'?current?.learning:undefined}
     open={go} openQuestion={id=>navigate('questions',1,id)} current={current} intervene={intervene} experiment={experiment}/>
    {current?.error?<section className="rt-panel"><p role="alert">{current.error}</p><button onClick={page==='experiments'?experimentsBack:back}>{page==='experiments'?'返回课程实验':'返回作业列表'}</button></section>:
     !sync.ready&&!sync.storageError||path&&!current?<p role="status">正在读取教学数据…</p>:
     page==='batch'&&me.role==='教师端'?<BatchForm me={me} course={course} sync={sync} back={back}/>:
     current?.experiment?<ExperimentDetails key={current.experiment.id+':'+current.experiment.submissionVersion} me={me} course={course}
      run={current.experiment} sync={sync} back={experimentsBack} revalidate={revalidate}/>:
     current?.experiments?((me.role!=='学生端'&&experimentRoute.view==='project'||me.role==='教师端'&&experimentRoute.view==='plan')?
      <ExperimentPlan key={experimentRoute.view+':'+(experimentRoute.projectId??'')} view={experimentRoute.view} me={me}
       projectId={experimentRoute.projectId} data={current.experiments} course={course} sync={sync} back={experimentsBack}/>:
      <ExperimentList me={me} data={current.experiments} course={course} sync={sync} navigate={experiment}/>):
     current?.work?<WorkForm key={current.work.id+':'+current.work.revision} me={me} work={current.work} sync={sync} back={back}/>:
     current?.list?<WorkList list={current.list} open={go} change={changePage}/>:
     current?.learning&&page==='questions'?<Questions data={current.learning} course={course} sync={sync}
      teacher={me.role==='教师端'} change={n=>navigate('questions',n)} focused={!!questionId}/>:
     current?.learning&&page==='quiz'?<Practice data={current.learning} course={course} sync={sync} history={()=>navigate('history')}/>:
     current?.learning&&page==='resources'?<Resources data={current.learning} course={course} sync={sync}/>:
     current?.history?<History data={current.history} back={()=>navigate('quiz')} change={n=>navigate('history',n)}/>:
     current?.catalog&&route.view==='index'?<InterventionList data={current.catalog} course={course} teacher={me.role==='教师端'}
      route={route} navigate={intervene}/>:
     current?.catalog&&route.view==='compose'&&me.role==='教师端'?<Compose data={current.catalog} course={course} sync={sync}
      route={route} parent={current.item} navigate={intervene}/>:
     current?.item&&route.view==='detail'?<InterventionDetail item={current.item} course={course} sync={sync}
      teacher={me.role==='教师端'} from={route.from} navigate={intervene}/>:
     current?.study?<StudyPanel study={current.study} change={changeDays} start={me.role==='教师端'&&course.phase==='进行中'?
      (student,focus)=>intervene({view:'compose',student,focus}):undefined}/>:null}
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
