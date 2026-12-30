import {Activity,lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {History as HistoryIcon,Settings2,Undo2} from 'lucide-react';
import {courseGraphSchema,graphPath,graphVersionsSchema,type CourseGraph,type GraphVersions} from '../../shared/knowledge-api';
import {validateRemoteGraph,type KnowledgeModel} from '../../shared/knowledge-model';
import {learningSchema,quizHistorySchema,type Learning,type QuizHistory} from '../../shared/teaching-api';
import {GraphWorkspace,useCompactGraph} from '../knowledge-graph-view';
import {KnowledgeEditor} from '../knowledge-editor';
import {useManagementLeaveGuard} from '../use-management-leave-guard';
import {schoolSession} from '../school-session';
import {errorMessage,learningPath,request,TeachingError} from './client';
import {GraphHistory} from './GraphHistory';
import {Practice,History} from './Learning';
import type {GraphProps} from './RemoteGraphButton';
import {graphBody,remoteGraph,resumeGraph} from './graph-data';
import {PublishedStudio} from './PublishedStudio';
import type {ReviewBody} from './RemoteGraphReview';
import './remote-graph.css';

const RemoteGraphReview=lazy(()=>import('./RemoteGraphReview'));
type Mode={view:'current'}|{view:'history';page:number}|{view:'preview';page:number;revision:number;expected:number}
 |{view:'edit';source:CourseGraph;draft?:KnowledgeModel}
 |{view:'review';source:CourseGraph}
 |{view:'practice';questions:Map<string,number>;page:number};
const current={view:'current'} as const;
const empty={nodes:[],edges:[]};
type Snapshot={me:GraphProps['me'];latest:CourseGraph;preview?:CourseGraph;versions?:GraphVersions;practice?:{questions:Map<string,number>;data:Learning};quizHistory?:QuizHistory};

// Remove server excerpts when the proposal is no longer visible or campus
// material rights change. Replacing a file need not change its name or the
// graph revision. A new competing proposal alone leaves local work intact.
function reviewExpired(source:CourseGraph,latest:CourseGraph){
 return !latest.canEdit||source.materialsDigest!==latest.materialsDigest||
  JSON.stringify(source.materials)!==JSON.stringify(latest.materials)||
  !!source.pending&&(source.pending.id!==latest.pending?.id||source.pending.mine!==latest.pending?.mine);
}

export default function RemoteGraph({course,me,sync,target,tick,close,refresh}:GraphProps){
 const [mode,setMode]=useState<Mode>(current);
 const [paths,setPaths]=useState(false),[dirty,setDirty]=useState(false);
 const [snapshot,setSnapshot]=useState<Snapshot>(),[error,setError]=useState('');
 const [reload,retry]=useState(0),[saved,setSaved]=useState(false);
 const [reviewed,setReviewed]=useState(false);
 const compact=useCompactGraph();
 const courseId=course.id,path=graphPath(courseId);
 const row=sync.rows[target.key],entry=row&&sync.available(row)?row:undefined;
 const latest=snapshot?.latest;
 const teacher=me.role==='教师端';
 const canEdit=teacher&&latest?.canEdit&&course.phase!=='已结束';
 const draft=useMemo(()=>entry?.fields.graph&&latest?resumeGraph(entry.fields,latest):undefined,[entry,latest]);
 const editing=mode.view==='edit'&&canEdit?mode:undefined;
 const reviewing=mode.view==='review'&&canEdit?mode.source:undefined;
 const preview=mode.view==='preview'&&snapshot?.preview?.model.revision===mode.revision?snapshot.preview:undefined;
 const visible=editing?.source??preview??latest;
 const graph=useMemo(()=>visible?remoteGraph(visible,course.name):empty,[visible,course.name]);
 const discard=()=>!dirty||window.confirm('放弃尚未确认的表单内容？');
 const busy=sync.busy||!!entry?.attempt;
 const locked=busy||!!sync.storageError||!sync.ready;
 const stale=!!editing&&latest?.model.revision!==editing.source.model.revision;
 const reviewStale=!!reviewing&&(!latest||latest.model.revision!==reviewing.model.revision||
  reviewExpired(reviewing,latest)||!reviewing.pending&&!!latest.pending||
  JSON.stringify(latest.questions)!==JSON.stringify(reviewing.questions));
 useManagementLeaveGuard(dirty,undefined,{busy:false,notify:()=>{}});

 // A quiet heartbeat may arrive while a graph read is still in flight.
 // Coalesce these pulses instead of cancelling a slow reply on every tick.
 // A new identity snapshot, command or route still supersedes the old read.
 const pulse=useRef<{tick:number;read:()=>void}|null>(null);
 const immediate=schoolSession?undefined:tick;
 useEffect(()=>{
  const controller=new AbortController();
  async function load(signal:AbortSignal){
   const latest=await request(path,courseGraphSchema,me,signal);
   if(latest.courseId!==courseId)throw new TeachingError(404,'教学班已变化。');
   const next:Snapshot={me,latest};
   if(mode.view==='history'){
    next.versions=await request(path+'/versions?page='+mode.page+'&pageSize=12',graphVersionsSchema,me,signal);
    if(next.versions.courseId!==courseId)throw new TeachingError(404,'教学班已变化。');
   }else if(mode.view==='preview'){
    const data=await request(path+'/versions/'+mode.revision,courseGraphSchema,me,signal);
    if(data.courseId!==courseId||data.model.revision!==mode.revision)throw new TeachingError(404,'图谱版本已变化。');
    next.preview=data;
   }else if(mode.view==='practice'&&mode.page){
    const data=await request('/courses/'+courseId+'/quiz-history?page='+mode.page+'&pageSize=20',quizHistorySchema,me,signal);
    if(data.courseId!==courseId)throw new TeachingError(404,'教学班已变化。');
    next.quizHistory=data;
   }else if(mode.view==='practice'){
    const data=await request(learningPath(courseId,'quiz'),learningSchema,me,signal);
    if(data.courseId!==courseId)throw new TeachingError(404,'教学班已变化。');
    next.practice={questions:mode.questions,data:{...data,quizzes:data.quizzes.filter(q=>mode.questions.get(q.id)===q.version)}};
   }
   if(signal.aborted)return;
   setSnapshot(previous=>{
    // Preserve the canvas position when a background poll returns unchanged data.
    if(previous&&JSON.stringify(previous.latest)===JSON.stringify(next.latest))next.latest=previous.latest;
    if(previous?.preview&&JSON.stringify(previous.preview)===JSON.stringify(next.preview))next.preview=previous.preview;
    return next;
   });
   setError('');
   if(mode.view==='edit'&&!latest.canEdit||mode.view==='review'&&reviewExpired(mode.source,latest)){
    setDirty(false);setMode(current);
   }
  }
  function failure(e:unknown){
   if(e instanceof TeachingError&&[401,403,404].includes(e.status)){
    setSnapshot(undefined);setDirty(false);setMode(current);
   }
   setError(errorMessage(e));
  }
  let running=false,queued=false;
  function read(){
   if(running){queued=true;return}
   const signal=schoolSession?.guardRead(controller.signal)??controller.signal;
   if(signal.aborted)return;
   running=true;
   void load(signal).catch(e=>{if(!signal.aborted)failure(e)}).finally(()=>{
    running=false;
    if(!controller.signal.aborted&&queued){queued=false;read()}
   });
  }
  pulse.current={tick,read};
  read();
  return ()=>controller.abort();
 },[me,courseId,path,mode,reload,immediate]);
 useEffect(()=>{if(pulse.current&&pulse.current.tick!==tick)pulse.current.read()},[tick]);

 const [receipt,setReceipt]=useState(sync.receipt);
 useEffect(()=>{
  const next=sync.receipt;
  if(!next||next===receipt)return;
  setReceipt(next);
  if((next.kind==='graph'||next.kind==='restoreGraph')&&next.targets[0].courseId===courseId){
   const review=mode.view==='review'||!!entry?.fields.studio;
   setReviewed(review);setDirty(false);setMode(current);setPaths(true);setSaved(!review);setSnapshot(undefined);retry(v=>v+1);
  }
 },[sync.receipt,receipt,courseId,mode.view,entry]);

 function begin(){
  if(!canEdit||!latest||locked||entry&&(!draft||draft.stale))return;
  setReviewed(false);setSaved(false);setMode({view:'edit',source:latest,draft:draft?.model});
 }
 function review(body:ReviewBody){
  if(!reviewing||!latest||reviewStale||locked||entry||error||body.expectedRevision!==latest.model.revision)return;
  const {studio}=body;
  if(studio.action==='propose'?!!latest.pending:!latest.pending||studio.id!==latest.pending.id||
    latest.pending.mine!==(studio.action==='withdraw'))return;
  // The journal keeps the complete command and original request ID. Never
  // treat an unconfirmed proposal as an editable ordinary graph draft.
  void sync.send(target,{studio:studio.action,说明:studio.note},{kind:'graph',courseId,body});
 }
 function finish(next?:KnowledgeModel){
  if(!next){
   if(discard()){setDirty(false);setMode(current)}
   return;
  }
  if(!editing||locked||stale)return;
  if(latest?.pending&&!window.confirm('保存普通图谱会使待审提案失效，仍要保存吗？'))return;
  const body=graphBody(next,editing.source);
  void sync.send(target,{graph:JSON.stringify(body)},{kind:'graph',courseId,body});
 }
 function restore(){
  if(!preview||mode.view!=='preview'||!canEdit||locked||entry||mode.expected!==latest?.model.revision)return;
  if(!window.confirm('将版本 '+mode.revision+' 恢复为新版本？将同时恢复该版可用的教材与标注，待审提案会失效。现有历史会保留，已失效的自测题关联会跳过。'))return;
  setSaved(false);
  void sync.send(target,{恢复版本:String(mode.revision)},
   {kind:'restoreGraph',courseId,body:{revision:mode.revision,expectedRevision:mode.expected}});
 }
 const history=(page=1)=>{setMode({view:'history',page});setSaved(false);setReviewed(false)};
 const previous=mode.view==='preview'?mode.page:1;
 const actions=latest&&(teacher||latest.studio)?<div className="kg-actions">
  {mode.view==='current'&&latest.studio&&<PublishedStudio source={latest} me={me}/>}
  {teacher&&(mode.view==='preview'?<>
   <button onClick={()=>history(previous)}>返回版本历史</button>
   {canEdit&&mode.revision!==latest.model.revision&&<button className="kg-manage"
    disabled={locked||!!entry||mode.expected!==latest.model.revision} onClick={restore}><Undo2 size={15}/>恢复此版本</button>}
  </>:<>
   {canEdit&&latest.materialsDigest&&<button disabled={locked||!!entry||!!error} onClick={()=>{
    setReviewed(false);setSaved(false);setMode({view:'review',source:latest});
   }}>{latest.pending?'查看待审提案':'协同复核'}</button>}
   <button onClick={()=>history()}><HistoryIcon size={15}/>版本历史</button>
   {canEdit&&<button className="kg-manage" disabled={locked||!!entry&&(!draft||draft.stale)} onClick={begin}>
    <Settings2 size={16}/>{draft&&!draft.stale?'继续编辑':'管理图谱'}
   </button>}
  </>)}
 </div>:null;
 const problem=sync.storageError||error||entry?.issue;
 const notice=latest&&teacher&&entry&&!editing&&!entry.attempt;
 const banner=problem||notice||entry?.attempt||draft?.stale||stale||reviewStale||preview&&mode.view==='preview'&&mode.expected!==latest?.model.revision?
  <div className="kg-info" role="alert">
   {problem&&<span>{problem}</span>}
   {error&&<button onClick={()=>{retry(n=>n+1);refresh()}}>重新加载</button>}
   {reviewStale&&<span>提案、教材、图谱或关联试题已更新。请返回当前图谱，重新核对后再提交。</span>}
   {(stale||draft?.stale||mode.view==='preview'&&mode.expected!==latest?.model.revision)&&
    <span>版本或关联试题已更新。请核对最新内容，旧稿不会覆盖新版本。</span>}
   {entry?.attempt&&latest?<><span>{sync.busy?'正在保存…':sync.notice||'上次保存待核对。'}</span>
    {!sync.busy&&<>
     <button onClick={()=>void sync.check(entry)}>核对回执</button>
     <button disabled={!canEdit||!!error||reviewStale} onClick={()=>{if(window.confirm('核对回执后，按原内容和原请求编号重试？'))void sync.check(entry,true)}}>按原内容重试</button>
    </>}
   </>:notice?<><span>{draft?'已保留本机草稿':entry.fields.graph?'无法继续编辑本机草稿，请先下载备份。':'上次操作未完成'}</span>
    {entry.fields.graph&&<a download={'graph-'+courseId+(draft?'-v'+draft.model.revision:'-draft')+'.json'}
     href={'data:application/json;charset=utf-8,'+encodeURIComponent(draft?JSON.stringify(draft.model,null,2):entry.fields.graph)}>下载草稿</a>}
    <button disabled={sync.busy} onClick={()=>void sync.discard(entry)}>删除本机草稿</button>
   </>:null}
  </div>:teacher&&latest&&mode.view==='current'&&(latest.pending||reviewed)?
   <div className="kg-info" role="status">{latest.pending?'当前有待审提案。直接修改图谱可能使提案失效。':'复核操作已确认。'}</div>:null;

 const versions=snapshot?.versions;
 const title=course.name+' · '+course.className+(preview?' · 预览版本 '+preview.model.revision:
  latest?' · 版本 '+(editing?.source.model.revision??latest.model.revision):'');
 const loading=<div className="kg-empty" role="status">{error?'暂时无法显示图谱':'正在读取图谱…'}</div>;
 // School notifications re-identify first. The old graph and its portaled
 // reader must stay hidden until the matching course read also succeeds.
 // Activity pauses the subtree without discarding an authorized local draft.
 const hidden=schoolSession&&snapshot&&(snapshot.me!==me||!!error);
 return <>
  {hidden&&error&&<p role="alert">{error}<button onClick={refresh}>重新加载</button></p>}
  <Activity mode={hidden?'hidden':'visible'}>
  <GraphWorkspace course remote compact={compact} title={title} saved={saved} paths={paths} setPaths={setPaths}
  graph={graph} actions={actions} banner={banner} onClose={()=>{if(discard())close()}}
  onQuiz={me.role==='学生端'&&latest?ids=>{
   const wanted=new Set(ids);
   const questions=new Map(latest.questions.filter(q=>wanted.has(q.id)).map(q=>[q.id,q.version]));
   setMode({view:'practice',questions,page:0});
  }:undefined}>
  {!latest?loading:reviewing?<Suspense fallback={loading}>
    <RemoteGraphReview source={reviewing} disabled={locked||!!entry||reviewStale||!!error}
     send={review} onDirty={setDirty} back={()=>{if(discard()){setDirty(false);setMode(current)}}}/>
   </Suspense>:editing?<KnowledgeEditor original={editing.source.model} initialDraft={editing.draft} validate={validateRemoteGraph}
    graph={graph} scope="course" compact={compact} onDirty={setDirty} onFinish={finish} disabled={locked||stale||draft?.stale}
    onDraft={next=>sync.edit(target,{graph:JSON.stringify(graphBody(next,editing.source))})}/>:
   mode.view==='history'?<GraphHistory versions={versions} page={mode.page} revision={latest.model.revision}
    history={history} back={()=>setMode(current)} loading={loading} preview={revision=>{
     setPaths(true);setMode({view:'preview',revision,page:mode.page,expected:latest.model.revision});
    }}/>:mode.view==='preview'&&!preview?loading:
   mode.view==='practice'?<div className="kg-scroll rt kg-practice">
    <button onClick={()=>setMode(current)}>返回图谱</button>
    {sync.notice&&<p role="status">{sync.notice}</p>}
    {mode.page?snapshot?.quizHistory?.page===mode.page?<History data={snapshot.quizHistory} change={page=>setMode({...mode,page})} back={()=>setMode({...mode,page:0})}/>:loading:
     snapshot?.practice?.questions===mode.questions?<Practice data={snapshot.practice.data} course={course} sync={sync} history={()=>setMode({...mode,page:1})}/>:loading}
   </div>:null}
  </GraphWorkspace>
  </Activity>
 </>;
}
