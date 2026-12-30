import {RemoteGraphButton} from './RemoteGraphButton';
import {LibraryButton} from './LibraryButton';
import {lazy,Suspense,useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {schoolLoginNotice,schoolSession} from '../school-session';
import {SchoolActions,SchoolWelcome,type LoginState} from './SchoolAccount';
import {Action} from 'history';
import {browser} from '../browser-history.ts';
import {appHref,relativePath} from '../app-paths.ts';
import {mode} from '../teaching-mode.ts';
import {marketEnabled} from '../service-market-route';
import {campusPath,readCampusView,readTeachingView,teachingHome,teachingPath,type Page,type TeachingView} from './routes.ts';
import {BarChart3,BellRing,BookOpen,ChevronRight,ClipboardList,Cloud,CloudOff,FileText,FlaskConical,Inbox,MessagesSquare,Plus,RefreshCw,Target} from 'lucide-react';
import {alertsPath,alertsSchema,type AlertsQuery,type TeachingAlerts} from '../../shared/teaching-alerts';
import {AlertsPage} from './Alerts';
import {experimentsSchema,experimentRunSchema,type Experiments,type ExperimentRun} from '../../shared/experiment-api';
import {ExperimentList,ExperimentDetails,canInspectExperimentDraft,type ExperimentRoute} from './Experiments';
import {ExperimentPlan} from './ExperimentPlan';
import {interventionSchema,interventionsSchema,learningSchema,listSchema,quizHistorySchema,workSchema} from '../../shared/teaching-api';
import type {Intervention,Interventions,Learning,Me,QuizHistory,TeachingCourse,WorkDetail,WorksPage} from '../../shared/teaching-api';
import {actorKey,errorMessage,experimentRunPath,experimentsPath,identify,interventionPath,interventionsPath,learningPath,request,TeachingError} from './client';
import {BatchForm,courseLabel,displayTime,WorkForm} from './Forms';
import {History,Pagination,Practice,Questions,Resources} from './Learning';
import {Compose,inbox,InterventionDetail,InterventionList,type Route} from './Interventions';
import {useJournal,commandNames} from './use-journal';
import type {LearningPage} from './client';
import type {Sync} from './use-journal';
import {StudyPage} from './Study';
import './remote.css';

const Campus=lazy(()=>import('./Campus'));
const CampusCredit=lazy(()=>import('./CampusCredit'));
const ServerCreditAutomation=lazy(()=>import('../server-credit-automation'));
const PrivateAvatars=lazy(()=>import('./PrivateAvatars'));
const ResourcePanel=lazy(()=>import('./Resources'));
const Conversations=lazy(()=>import('./Conversations'));
const ServiceMarket=lazy(()=>import('../service-market'));
const StudioArchive=lazy(()=>import('./StudioArchive'));
const ResourceReview=lazy(()=>import('./ResourceReview'));
const heartbeat=15000;
const campusFor=(me:Me)=>mode==='campus'&&me.role!=='管理端';
const campusPreview=import.meta.env.VITE_TEACHING_MODE!=='campus';
function readView(me:Me){
 const {pathname,search}=browser.location;
 return campusFor(me)?readCampusView(me,relativePath(pathname),search):readTeachingView(me,relativePath(pathname));
}
function writeView(me:Me,view:TeachingView,replace=false){
 const {location}=browser;
 const url=new URL(appHref(campusFor(me)?campusPath(me,view,campusPreview):teachingPath(view)),window.location.origin);
 const target={pathname:url.pathname,search:campusFor(me)?url.search:location.search};
 if(target.pathname===location.pathname&&target.search===location.search&&!location.hash)return;
 if(replace)browser.replace(target);
 else browser.push(target);
}
type Snapshot={me:Me;path:string;page:Page;error?:string;work?:WorkDetail;list?:WorksPage;learning?:Learning;history?:QuizHistory;
 experiments?:Experiments;experiment?:ExperimentRun;alerts?:TeachingAlerts;
 route?:Route;catalog?:Interventions;item?:Intervention};

function WorkList({list,open,change}:{list:WorksPage;open:(id:number)=>void;change:(page:number)=>void}){
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>作业列表</h2><small>共 {list.total} 份</small></div>
  {!list.items.length&&<div className="rt-empty"><ClipboardList/><h3>暂无作业</h3><p>本班发布的作业会显示在这里。</p></div>}
  <div className="rt-results">{list.items.map(w=><button className="rt-item" key={w.id} onClick={()=>open(w.id)}>
   <div><strong>{w.kind==='测验'&&'测验 · '}{w.title}</strong><small>{w.studentName} · {w.studentId}</small></div>
   <div>{w.submittedAt?'已交卷':'截止时间'}<small>{displayTime(w.submittedAt??w.dueAt)}</small></div>
   <div><span className={'rt-status rt-status-'+w.status}>{w.status}</span>{w.score!==undefined&&<small>{w.score} 分</small>}</div>
   <ChevronRight/>
  </button>)}</div>
  <Pagination data={list} change={change}/>
 </section>;
}

function Drafts({sync,course,work,learning,open,openQuestion,current,intervene,experiment,openAlert,onlyAssignments}:{
 onlyAssignments:boolean;
 sync:Sync;course:TeachingCourse;work?:WorkDetail;learning?:Learning;open:(id:number)=>void;openQuestion:(id:string)=>void;
 experiment:(route:ExperimentRoute)=>void;
 current?:Snapshot;intervene:(route:Route)=>void;openAlert:(studentId:string)=>void;
}){
 const entries=sync.visibleDrafts(work).filter(row=>!row.graph&&row.courseId===course.id&&
  (!onlyAssignments||(!row.learning&&!row.intervention&&!row.experiment&&!row.alertStudent)));
 if(!entries.length)return null;
 return <div className="rt-drafts">{entries.map(row=>{
  const {attempt,intervention}=row;
  const questionId=row.learning?.questionId;
  const canInspect=row.experiment?canInspectExperimentDraft(row.experiment,row.fields,current?.experiments,current?.experiment,attempt?.original):intervention?intervention.compose?
   current?.catalog&&(!intervention.itemId||current.item?.id===intervention.itemId)&&
   (!intervention.studentId||current.catalog.students.some(s=>s.id===intervention.studentId)):
   current?.item?.id===intervention.itemId:
   row.alertStudent?current?.alerts?.studentId===row.alertStudent:
   questionId?learning?.questions.some(q=>q.id===questionId&&q.source!=='AI'):
   !row.workId||work?.id===row.workId&&work.assignmentId===row.assignmentId;
  return <details key={row.key} open={!!attempt||!!row.issue}>
   <summary>{attempt?'待核对':row.issue?'待处理':'本机草稿'} · {canInspect?row.label:row.experiment?'实验记录':intervention?'干预记录':row.alertStudent?'预警处置':questionId?'答疑记录':'作业记录'}</summary>
   {row.issue&&<p role="alert">{row.issue}</p>}
   {canInspect?<>{[row.fields,...(attempt&&attempt.stamp!==row.stamp?[attempt.original]:[])].map((fields,i)=>
    <details key={i}><summary>{i?'查看首次发送内容':'查看草稿内容'}</summary>
     {Object.entries(fields).filter(([,v])=>v).map(([label,value])=><p className="rt-copy" key={label}>{label}　{value}</p>)}
   </details>)}</>:row.experiment?<button onClick={()=>experiment(row.experiment!)}>查看相关实验</button>:intervention?<button onClick={()=>intervene(intervention.compose?
     {view:'compose',student:intervention.initialStudent,parentId:intervention.itemId,focus:intervention.focus,alert:intervention.alert}:
     {view:'detail',itemId:intervention.itemId!,from:inbox})}>查看相关干预</button>:
    row.alertStudent?<button onClick={()=>openAlert(row.alertStudent!)}>查看相关预警</button>:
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

function Board({me,refresh,online,tick,disconnected,account}:{me:Me;refresh:()=>void;online:boolean;tick:number;disconnected:boolean;account?:ReactNode}){
 const [avatarsOpen,setAvatarsOpen]=useState(false);
 const [resourcesOpen,setResourcesOpen]=useState(false);
 const [chatsOpen,setChatsOpen]=useState(false);
 const [marketOpen,setMarketOpen]=useState(false);
 const [studioOpen,setStudioOpen]=useState(false);
 const [view,setView]=useState(()=>readView(me));
 const {courseId,page}=view,course=me.courses.find(c=>c.id===courseId);
 const admin=me.role==='管理端',home=teachingHome(me),campus=campusFor(me);
 const [index,changePage]=useState(1);
 const [queue,setQueue]=useState<number[]>([]);
 function go(page:Page,sequence:number[]=[]){
  setQueue(sequence);
  const next={courseId,page};
  setView(next);writeView(me,next);
 }
 const [experimentRoute,setExperimentRoute]=useState<ExperimentRoute>({view:'index'});
 function experiment(next:ExperimentRoute){setExperimentRoute(next);go('experiments')}
 const [learningIndex,setLearningIndex]=useState(1),[questionId,setQuestionId]=useState<string>();
 const [route,setRoute]=useState<Route>(inbox);
 const [alertQuery,setAlertQuery]=useState<AlertsQuery>({page:1});
 const [studyStudent,setStudyStudent]=useState<string>();
 function alerts(next:AlertsQuery){setAlertQuery(next);go('alerts')}
 function openAlert(studentId:string){alerts({...alertQuery,studentId,page:1})}
 function openStudy(student?:string){setStudyStudent(student);go('study')}
 function intervene(next:Route){setRoute(next);go('interventions')}
 function navigate(next:LearningPage|'history',index=1,id?:string){
  setQuestionId(id);setLearningIndex(index);go(next);
 }
 const [snapshot,setSnapshot]=useState<Snapshot>();
 const [interrupted,setInterrupted]=useState(false);
 const retried=useRef('');
 const [scopeMessage,setScopeMessage]=useState('');
 function reset(next:TeachingView,replace=true){
  setQueue([]);
  setView(next);changePage(1);setExperimentRoute({view:'index'});setAlertQuery({page:1});
  setStudyStudent(undefined);setLearningIndex(1);setQuestionId(undefined);setRoute(inbox);
  writeView(me,next,replace);
 }
 function revalidate(message=''){
  setScopeMessage(message);setSnapshot(undefined);reset({courseId,page:home});refresh();
 }
 const sync=useJournal(me,refresh,revalidate);
 async function followLink(event:React.MouseEvent<HTMLAnchorElement>){
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  const href=event.currentTarget.href;
  event.preventDefault();
  if(await sync.flushDrafts())window.location.assign(href);
 }
 const path=!course||page==='batch'||page==='study'?'':typeof page==='number'?'/works/'+page:
  page==='alerts'?alertsPath(course.id,alertQuery):
  page==='experiments'?experimentRoute.runId?experimentRunPath(course.id,experimentRoute.runId):experimentsPath(course.id,experimentRoute.page):
  page==='list'?'/courses/'+course.id+'/works?page='+index+'&pageSize='+(campus?15:50):
  page==='history'?'/courses/'+course.id+'/quiz-history?page='+learningIndex+'&pageSize=20':
  page==='interventions'?route.view==='detail'?interventionPath(course.id,route.itemId):
   route.view==='index'?interventionsPath(course.id,route.page,route.batch):interventionsPath(course.id):
  learningPath(course.id,page,learningIndex,questionId);
 // Keep unsent files and the teacher's redactions on focus only when the
 // refreshed identity and course scope match. A new work revision remounts the form.
 const current=snapshot&&snapshot.path===path&&snapshot.page===page&&
  (snapshot.me===me||(page==='experiments'||page==='alerts'||snapshot.work?.status==='待批阅'&&me.role==='教师端')&&JSON.stringify(snapshot.me)===JSON.stringify(me))&&
  (page!=='interventions'||snapshot.route===route)?snapshot:undefined;
 useEffect(()=>{
  if(page==='experiments'&&course?.id===sync.receipt?.targets[0].courseId&&
   (sync.receipt?.kind==='expAssign'||sync.receipt?.kind==='expTemplate'))experiment({view:'index'});
  if(sync.receipt?.kind==='batch'){changePage(1);go('list')}
  if(sync.receipt?.kind==='ask'&&page==='questions')navigate('questions');
  if(sync.receipt?.kind==='intervene'&&page==='interventions'&&course?.id===sync.receipt.targets[0].courseId){
   if(sync.confirmedStudent)openAlert(sync.confirmedStudent);
   else intervene({...inbox,batch:sync.receipt.targets[0].learningId});
  }
 },[sync.receipt]);
 useEffect(()=>{
  // Focus checks keep unsent forms mounted when the same tab is still valid.
  const next=readView(me);
  if(teachingPath(next)!==teachingPath(view))reset(next);
  else writeView(me,next,true);
  return browser.listen(({action})=>{
   if(action===Action.Pop)reset(readView(me));
  });
 },[me]);
 useEffect(()=>{
  if(!path||!course)return;
  const controller=new AbortController(),signal=controller.signal;
  const readAlerts=async(query:AlertsQuery)=>{
   const data=await request(alertsPath(course.id,query),alertsSchema,me,signal);
   if(me.role!=='教师端'||data.courseId!==course.id||data.rosterVersion!==course.rosterVersion||
    data.studentId!==query.studentId||query.studentId&&(data.items.length!==1||data.items[0].studentId!==query.studentId))
    throw new TeachingError(404,'当前预警记录不可用。');
   return data;
  };
  const load=async()=>{
   const result:Snapshot={me,path,page};
   if(page==='experiments'){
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
   else if(page==='alerts')result.alerts=await readAlerts(alertQuery);
   else if(page==='list')result.list=await request(path,listSchema,me,signal);
   else if(page==='interventions'){
    result.route=route;
    const id=route.view==='detail'?route.itemId:route.view==='compose'?route.parentId:undefined;
    [result.catalog,result.item,result.alerts]=await Promise.all([
     route.view!=='detail'?request(path,interventionsSchema,me,signal):undefined,
     id?request(interventionPath(course.id,id),interventionSchema,me,signal):undefined,
     route.view==='compose'&&route.alert&&route.student?readAlerts({studentId:route.student,page:1}):undefined,
    ]);
    if(result.item&&result.item.id!==id)throw new TeachingError(404,'当前干预记录不可用。');
   }
   else if(page==='history')result.history=await request(path,quizHistorySchema,me,signal);
   else if(page==='questions'||page==='quiz'||page==='resources')result.learning=await request(path,learningSchema,me,signal);
   else result.work=await request(path,workSchema,me,signal);
   if(result.work&&result.work.id!==page||me.role==='学生端'&&(
    result.work&&result.work.studentId!==me.userId||result.list?.items.some(item=>item.studentId!==me.userId)))
    throw new TeachingError(404,'当前作业记录不可用。');
   if([result.work,result.learning,result.history,result.catalog,result.item,result.experiment,result.experiments,
    ...result.experiments?.items??[],...result.experiments?.assignments??[],
    ...result.catalog?.items??[],...result.list?.items??[]].some(item=>item&&item.courseId!==course.id))
    throw new TeachingError(404,'此记录不在当前课程中。');
   if(!signal.aborted){retried.current='';setInterrupted(false);setSnapshot(result)}
  };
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
 // A queue contains only IDs from this authorized page. Always read the next
 // paper afresh. Moving through the list never starts a paid request.
 const waiting=me.role==='教师端'?current?.list?.items.filter(w=>w.status==='待批阅').map(w=>w.id)??[]:[];
 const position=current?.work?queue.indexOf(current.work.id):-1;
 const blockQueue=sync.busy||!!sync.saving||!!sync.storageError||!online||disconnected||interrupted;
 const experimentsBack=()=>experiment({view:'index',page:experimentRoute.page});
 const content=<>
   <div className="rt-row rt-end rt-course">
    <div>{course?<><label>当前教学班<select aria-label="当前教学班" value={course.id} onChange={e=>reset({courseId:Number(e.target.value),page:home},false)}>
      {me.courses.map(c=><option key={c.id} value={c.id}>{courseLabel(c)}</option>)}
     </select></label><small>{course.phase}</small></>:<h2>{me.knowledgeManager?'官方知识库':me.creditManager?'积分发放':'暂无授权课程'}</h2>}</div>
    <div className="rt-row">
     <span className="rt-online">{online&&!interrupted&&!disconnected?<Cloud/>:<CloudOff/>}{!online?'离线':disconnected||interrupted?'正在尝试重连':sync.busy?'正在同步':sync.saving?'正在保存草稿':sync.storageError?'本机存储异常':'已连接教学服务'}</span>
     {(!admin||me.knowledgeManager)&&<LibraryButton me={me} tick={tick}/>}
     {(!admin||me.knowledgeManager)&&<button aria-haspopup="dialog" onClick={()=>setResourcesOpen(true)}>资源与挂载</button>}
     {!admin&&<button aria-haspopup="dialog" onClick={()=>setAvatarsOpen(true)}>我的分身</button>}
     {!admin&&<button aria-haspopup="dialog" onClick={()=>setChatsOpen(true)}>会话与智能体</button>}
     {marketEnabled&&<button aria-haspopup="dialog" onClick={()=>setMarketOpen(true)}>服务市场</button>}
     {marketEnabled&&admin&&<a href="/admin/">服务市场管理</a>}
     {!admin&&course&&<button aria-haspopup="dialog" onClick={()=>setStudioOpen(true)}>Studio 任务与作品</button>}
     {campus&&course&&me.role==='教师端'&&<Suspense fallback={null}>
      <CampusCredit key={actorKey(me)+'/'+course.id} me={me} course={course}/>
     </Suspense>}
     {course&&course.phase==='进行中'&&me.role==='教师端'&&<Suspense fallback={null}>
      <ResourceReview key={actorKey(me)+'/'+course.id} me={me} course={course} tick={tick}/>
     </Suspense>}
     <button onClick={refresh} disabled={sync.busy||!online}><RefreshCw/>刷新</button>
    </div>
   </div>
   {marketEnabled&&marketOpen&&<Suspense fallback={<p role="status">正在核对市场授权…</p>}>
    <ServiceMarket key={actorKey(me)} actorId={me.userId} close={()=>setMarketOpen(false)}/>
   </Suspense>}
   {me.creditManager&&<Suspense fallback={null}>
    <ServerCreditAutomation key={actorKey(me)} actorId={me.userId}/>
   </Suspense>}
   {(!admin||me.knowledgeManager)&&resourcesOpen&&<Suspense fallback={<p role="status">正在读取资源…</p>}>
    <ResourcePanel me={me} tick={tick} close={()=>setResourcesOpen(false)} refresh={refresh}/>
   </Suspense>}
   {!admin&&chatsOpen&&<Suspense fallback={<p role="status">正在读取会话…</p>}>
    <Conversations key={actorKey(me)} me={me} tick={tick} close={()=>setChatsOpen(false)} refresh={refresh}/>
   </Suspense>}
   {!admin&&course&&studioOpen&&<Suspense fallback={<p role="status">正在读取作品…</p>}>
    <StudioArchive key={actorKey(me)+'/'+course.id} me={me} courseId={course.id} tick={tick} close={()=>setStudioOpen(false)}/>
   </Suspense>}
   {!admin&&avatarsOpen&&<Suspense fallback={<p role="status">正在打开我的分身…</p>}>
    <PrivateAvatars me={me} close={()=>setAvatarsOpen(false)} refresh={refresh}/>
   </Suspense>}
   {sync.storageError&&<p role="alert">{sync.storageError}</p>}
   {scopeMessage&&<div className="rt-row rt-end" role="alert">{scopeMessage}<button onClick={()=>setScopeMessage('')}>知道了</button></div>}
   {sync.notice&&<p role="status">{sync.notice}</p>}
   {course&&<>
    {!campus&&<nav>
     {admin?<button aria-pressed onClick={back}><FlaskConical/>实验教学</button>:<>
     <button aria-pressed={page==='list'||typeof page==='number'} onClick={back}><ClipboardList/>作业</button>
     <button aria-pressed={page==='experiments'} onClick={()=>experiment({view:'index'})}><FlaskConical/>实验教学</button>
     <button aria-pressed={page==='questions'} onClick={()=>navigate('questions')}><MessagesSquare/>课程答疑</button>
     {me.role==='学生端'&&<>
      <button aria-pressed={page==='quiz'||page==='history'} onClick={()=>navigate('quiz')}><Target/>自主测验</button>
      <button aria-pressed={page==='resources'} onClick={()=>navigate('resources')}><FileText/>课程资源</button>
     </>}
     <RemoteGraphButton key={course.id} course={course} me={me} sync={sync} tick={tick} refresh={refresh}/>
     <button aria-pressed={page==='study'} onClick={()=>openStudy()}><BarChart3/>学情统计</button>
     {me.role==='教师端'&&<button aria-pressed={page==='alerts'} onClick={()=>alerts({page:1})}><BellRing/>学情预警</button>}
     <button aria-pressed={page==='interventions'} onClick={()=>intervene(inbox)}><Inbox/>
      {me.role==='教师端'?'教学干预':'学习收件箱'}
      {me.role==='学生端'&&course.pendingInterventions>0&&<span className="rt-badge" aria-hidden="true">{course.pendingInterventions}</span>}
     </button>
     {me.role==='教师端'&&<button className="rt-primary" onClick={()=>go('batch')} disabled={course.phase==='已结束'}><Plus/>布置作业</button>}
     </>}
    </nav>}
    {waiting.length>1&&<button disabled={blockQueue} onClick={()=>go(waiting[0],waiting)}>逐份批阅本页 · {waiting.length} 份</button>}
    {position>=0&&<div className="rt-row rt-end">
     <small>第 {position+1} / {queue.length} 份 · 切换答卷不会自动保存批阅或调用 AI</small>
     <div className="rt-row">
      <button disabled={sync.busy||!!sync.saving} onClick={back}>暂停并返回列表</button>
      {position+1<queue.length&&<button disabled={blockQueue} onClick={()=>go(queue[position+1],queue)}>下一份答卷</button>}
     </div>
    </div>}
    <Drafts onlyAssignments={campus} sync={sync} course={course} work={current?.work} learning={page==='questions'?current?.learning:undefined}
     open={go} openQuestion={id=>navigate('questions',1,id)} current={current} intervene={intervene} experiment={experiment} openAlert={openAlert}/>
    {current?.error?<section className="rt-panel"><p role="alert">{current.error}</p><button onClick={page==='experiments'?experimentsBack:back}>{page==='experiments'?'返回课程实验':'返回作业列表'}</button></section>:
     !sync.ready&&!sync.storageError||path&&!current?<p role="status">正在读取教学数据…</p>:
     page==='batch'&&me.role==='教师端'?<BatchForm me={me} course={course} sync={sync} back={back}/>:
     page==='alerts'&&current?.alerts&&me.role==='教师端'?<AlertsPage key={course.id+':'+(alertQuery.studentId??'')}
      course={course} data={current.alerts} query={alertQuery} change={alerts} sync={sync}
      online={online&&!disconnected&&!interrupted} intervene={intervene} study={openStudy} work={go}
      experiment={runId=>experiment({view:'run',runId})}/>:
     current?.experiment?<ExperimentDetails key={current.experiment.id+':'+current.experiment.submissionVersion} me={me} course={course}
      run={current.experiment} sync={sync} back={experimentsBack} revalidate={revalidate}/>:
     current?.experiments?((me.role!=='学生端'&&experimentRoute.view==='project'||me.role==='教师端'&&experimentRoute.view==='plan')?
      <ExperimentPlan key={experimentRoute.view+':'+(experimentRoute.projectId??'')} view={experimentRoute.view} me={me}
       projectId={experimentRoute.projectId} data={current.experiments} course={course} sync={sync} back={experimentsBack}/>:
      <ExperimentList me={me} data={current.experiments} course={course} sync={sync} navigate={experiment}/>):
     current?.work?<WorkForm key={current.work.id+':'+current.work.revision} me={me} work={current.work} sync={sync} back={back}
      online={online&&!disconnected&&!interrupted} revalidate={revalidate}/>:
     current?.list&&!campus?<WorkList list={current.list} open={go} change={changePage}/>:
     current?.learning&&page==='questions'?<Questions data={current.learning} course={course} sync={sync}
      teacher={me.role==='教师端'} change={n=>navigate('questions',n)} focused={!!questionId}/>:
     current?.learning&&page==='quiz'?<Practice data={current.learning} course={course} sync={sync} history={()=>navigate('history')}/>:
     current?.learning&&page==='resources'?<Resources data={current.learning} course={course} sync={sync}/>:
     current?.history?<History data={current.history} back={()=>navigate('quiz')} change={n=>navigate('history',n)}/>:
     current?.catalog&&route.view==='index'?<InterventionList data={current.catalog} course={course} teacher={me.role==='教师端'}
      route={route} navigate={intervene}/>:
     current?.catalog&&route.view==='compose'&&me.role==='教师端'?<Compose data={current.catalog} course={course} sync={sync}
      returnToAlert={openAlert} alertCurrent={online&&!disconnected&&!interrupted&&current.alerts?.items[0]?.alertVersion===route.alert?.version}
      route={route} parent={current.item} navigate={intervene}/>:
     current?.item&&route.view==='detail'?<InterventionDetail item={current.item} course={course} sync={sync}
      teacher={me.role==='教师端'} from={route.from} navigate={intervene}/>:
     page==='study'&&!admin?<StudyPage key={[course.id,course.rosterVersion,course.bankVersion,studyStudent].join(':')} initialStudent={studyStudent}
      courseId={course.id} me={me} tick={tick} online={online&&!disconnected} revalidate={revalidate}
      open={detail=>{
       if('workId' in detail)go(detail.workId);
       else if('discussionId' in detail)navigate('questions',1,detail.discussionId);
       else if('runId' in detail)experiment({view:'run',runId:detail.runId});
       else if('itemId' in detail&&detail.itemId)intervene({view:'detail',itemId:detail.itemId,from:inbox});
      }}
      start={me.role==='教师端'&&course.phase==='进行中'?
      (student,focus)=>intervene({view:'compose',student,focus}):undefined}/>:null}
   </>}
 </>;
 if(campus)return <Suspense fallback={<p role="status">正在读取教学数据…</p>}>
  <Campus me={me} account={account} course={course} list={sync.ready||sync.storageError?current?.list:undefined}
   open={go} change={changePage} home={back} followLink={followLink}
   create={me.role==='教师端'&&course&&course.phase!=='已结束'&&page==='list'?()=>go('batch'):undefined}>
   {content}
  </Campus>
 </Suspense>;
 return <>
  <header><div className="rt-wrap rt-top"><strong className="rt-logo"><BookOpen/>教学工作台</strong>
   <div>{me.name} · {me.role}<small>{me.school}　{me.userId}</small></div>
   {!admin&&import.meta.env.VITE_TEACHING_MODE!=='remote'&&<a className="rt-workbench-link" onClick={followLink}
    href={appHref(campusPath(me,{courseId,page:'list'},campusPreview))}>返回工作台</a>}
   {account}
  </div></header>
  <main className="rt-wrap">
   {content}
  </main>
 </>;
}

export default function App(){
 const [me,setMe]=useState<Me>(),[error,setError]=useState(''),[online,setOnline]=useState(navigator.onLine);
 const [checking,setChecking]=useState(true);
 const [tick,setTick]=useState(0),[disconnected,setDisconnected]=useState(false);
 const current=useRef<{controller:AbortController;preserveIdentity:boolean}|null>(null);
 const lastActor=useRef('');
 const [login,setLogin]=useState<LoginState>('checking');
 const channel=useRef<BroadcastChannel|null>(null);
 const waiting=useRef<AbortController|null>(null),rapidHints=useRef(0);
 const signingOut=useRef<boolean|null>(null);
 async function logout(all:boolean){
  if(!schoolSession)return;
  signingOut.current=all;
  current.current?.controller.abort();current.current=null;
  setMe(undefined);setChecking(false);setError('');setLogin('leaving');
  try{
   const done=await schoolSession.logout(all);
   setLogin(done?'signedOut':'anonymous');
   signingOut.current=null;
   channel.current?.postMessage('changed');
  }catch{setLogin('failed')}
 }
 const reload=useCallback((quiet:boolean,preserveIdentity=quiet)=>{
  if(signingOut.current!==null)return;
  if(quiet&&current.current)return;
  // A focus check must not discard an explicit invalidation already in flight.
  preserveIdentity=preserveIdentity&&(current.current?.preserveIdentity??true);
  current.current?.controller.abort();
  const controller=new AbortController();current.current={controller,preserveIdentity};
  if(!quiet){schoolSession?.invalidateReads();setChecking(true);setError('')}
  const load=async()=>{
   if(schoolSession){
    const active=schoolSession.active;
    const state=await schoolSession.check(controller.signal);
    if(controller.signal.aborted)return;
    if(state!=='active'){
     setMe(undefined);setError('');
     if(state==='changed'){
      // A new document discards old form handlers and pending AI retries.
      window.location.replace(appHref(mode==='campus'?'/':'/teaching'));
     }else setLogin(previous=>previous==='signedOut'?previous:'anonymous');
     return;
    }
    // A failed account switch can leave a valid previous cookie. Never
    // silently resume that account on the callback error page.
    if(schoolLoginNotice(location.search)){
     setMe(undefined);setLogin('anonymous');setError('');return;
    }
    if(!active)channel.current?.postMessage('changed');
    setLogin('active');
   }
   const next=await identify(controller.signal);
   if(controller.signal.aborted)return;
   schoolSession?.confirmReads();
   // A new document can open a bookmark. In a running tab, switch accounts
   // at the new actor's home before Board reads the previous actor's URL.
   const actor=actorKey(next);
   if(lastActor.current&&lastActor.current!==actor)writeView(next,readTeachingView(next,null),true);
   lastActor.current=actor;
   // Preserve active forms for polling and foreground identity checks only.
   // An explicit refresh must invalidate snapshots after writes or conflicts.
   setMe(previous=>preserveIdentity&&JSON.stringify(previous)===JSON.stringify(next)?previous:next);
   setTick(n=>n+1);setOnline(true);setDisconnected(false);setError('');
  };
  void load().catch(e=>{
   if(controller.signal.aborted)return;
   if(quiet&&!schoolSession&&(!(e instanceof TeachingError)||e.status>=500)){setDisconnected(true);return}
   if(schoolSession){schoolSession.suspend();setLogin('checking')}
   setMe(undefined);setError(errorMessage(e));
  }).finally(()=>{if(!controller.signal.aborted){current.current=null;setChecking(false)}});
 },[]);
 const refresh=useCallback(()=>reload(false,false),[reload]);
 useEffect(()=>{
  if(!schoolSession?.active||!me||checking||!online||document.visibilityState!=='visible')return;
  // A change hint never conveys authority. Recheck the session and /me,
  // then refresh the active teaching scope before showing protected content.
  // If a proxy repeatedly answers immediately, yield to the existing timer.
  if(rapidHints.current>=2){rapidHints.current=0;return}
  const started=performance.now();
  const controller=new AbortController(),{signal}=controller;
  waiting.current=controller;
  void schoolSession.changes(signal).catch(()=>'unavailable').then(result=>{
   if(signal.aborted)return;
   if(result==='changed'){
    rapidHints.current=performance.now()-started<1000?rapidHints.current+1:0;
    refresh();
   }else{
    rapidHints.current=0;
    // If an interval elapsed during a slow or failed long poll, perform the
    // missed check now. Early and unsupported replies wait for the timer.
    if(performance.now()-started>=heartbeat)reload(true);
   }
  }).finally(()=>{if(waiting.current===controller)waiting.current=null});
  return ()=>{controller.abort();if(waiting.current===controller)waiting.current=null};
 },[checking,me,online,tick,refresh,reload]);
 useEffect(()=>{
  document.title=mode==='campus'?'作业与测验':'教学工作台';
  const offline=()=>{
   setOnline(false);
   if(schoolSession&&signingOut.current===null){
    current.current?.controller.abort();current.current=null;
    schoolSession.suspend();
    setMe(undefined);setChecking(false);setLogin('checking');setError('网络未连接，请联网后重新确认校园身份。');
   }
  };
  const focus=()=>{if(navigator.onLine)reload(false,true)};
  const visibility=()=>{if(document.visibilityState==='visible')focus()};
  const resume=(event:PageTransitionEvent)=>{if(event.persisted)window.location.reload()};
  const suspend=()=>{document.getElementById('root')?.setAttribute('hidden','')};
  if(schoolSession){
   schoolSession.onRejected=()=>{setMe(undefined);refresh()};
   window.addEventListener('pagehide',suspend);
   window.addEventListener('pageshow',resume);
   if(typeof BroadcastChannel!=='undefined'){
    channel.current=new BroadcastChannel('digital-avatar-school');
    channel.current.onmessage=()=>reload(false,true);
   }
  }
  refresh();
  const timer=window.setInterval(()=>{
   if(!waiting.current&&navigator.onLine&&document.visibilityState==='visible')reload(true);
  },heartbeat);
  window.addEventListener('online',refresh);window.addEventListener('offline',offline);
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',visibility);
  return ()=>{
   current.current?.controller.abort();
   window.clearInterval(timer);
   window.removeEventListener('online',refresh);window.removeEventListener('offline',offline);
   window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',visibility);
   if(schoolSession){
    schoolSession.onRejected=undefined;channel.current?.close();channel.current=null;
    window.removeEventListener('pagehide',suspend);window.removeEventListener('pageshow',resume);
   }
  };
 },[refresh,reload]);
 useEffect(()=>{
  if(!schoolSession||!me)return;
  const timer=window.setTimeout(refresh,Math.max(0,Math.min(2147483647,schoolSession.expires-Date.now())));
  return ()=>window.clearTimeout(timer);
 },[me,tick,refresh]);
 const account=schoolSession?.active?<SchoolActions logout={logout}/>:undefined;
 return <>
  {me&&<div data-teaching-board="" className={campusFor(me)?undefined:'rt'} hidden={checking}><Board key={actorKey(me)} me={me} refresh={refresh}
   account={account} online={online} tick={tick} disconnected={disconnected}/></div>}
  {(!me||checking)&&(schoolSession?<SchoolWelcome state={checking?'checking':login} error={error} refresh={refresh}
   account={account} retryLogout={()=>void logout(signingOut.current??false)}/>:<div className="rt"><main className="rt-wrap rt-welcome"><BookOpen/><h1>教学工作台</h1>
   {error?<><p role="alert">{error}</p><button onClick={refresh}>重新连接</button></>:<p role="status">正在确认校园身份…</p>}
  </main></div>)}
 </>;
}
