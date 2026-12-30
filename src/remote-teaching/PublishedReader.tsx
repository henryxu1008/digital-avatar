import {lazy,Suspense,useEffect,useId,useMemo,useRef,useState} from 'react';
import type {StudioBatchOutput,StudioRecord} from '../../shared/studio-batch.mjs';
import {publishedSample} from '../studio-publication';
import {auditPublication} from '../studio-evidence-audit';
import {courseOrder,coursePartSize} from '../../shared/studio-course.mjs';
import {courseAIAvailable,CourseGatewayError,type CourseAIConfig} from '../course-ai-gateway';
import {StudioCourseView} from '../studio-course-view';
import {downloadStudioFile} from '../studio-download';
import {schoolSession} from '../school-session';
import {translate} from '../i18n';
import {currentPublication,lessonKind,previewChanges,watchPublication,type DocumentKind,type PatchPreview} from './published-record';
import type {PublishedProps} from './PublishedStudio';
import {PublishedLessons,type LessonTarget} from './PublishedLessons';
import {lessonsMarkdown} from './lessons-markdown';
import {validModelPointRates} from '../model-point-rates';

const StudioMap=lazy(()=>import('../studio-map').then(m=>({default:m.StudioMap})));
const StudioDeck=lazy(()=>import('../studio-deck'));
const modes:DocumentKind[]=['思维导图','课件PPT','教学讲解','分层讲解'];
const states={waiting:'排队中',running:'生成中',failed:'生成失败',completed:'已完成'};
const message=(e:unknown)=>translate(e instanceof Error?e.message:'请重新加载。');
export default function PublishedReader({source,me}:PublishedProps){
 const [part,setPart]=useState(0);
 const parts=Math.ceil(source.studio!.catalogue.length/coursePartSize);
 const sample=useMemo(()=>publishedSample(source,part),[source,part]);
 const [models,setModels]=useState<CourseAIConfig[]>(),[modelId,setModel]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  courseAIAvailable(controller.signal,{sameOrigin:true}).then(result=>{
   if(controller.signal.aborted)return;
   const list=result.managed&&result.studioBatch&&result.studioLibrary&&result.studioOutlineBatch?
    result.configs.filter(m=>m.enabled&&m.revision>0&&m.modelId>0&&validModelPointRates(m)):[];
   setModels(list);
   setModel(selected=>list.some(m=>m.modelId===selected)?selected:list[0]?.modelId??0);
  }).catch(()=>{if(!controller.signal.aborted)setModels([])});
  return ()=>controller.abort();
 },[]);
 return <div className="ps-content">
  <p className="ps-note">本页使用教师已发布的章节摘录。可在其他设备打开同一版本，查看本人的生成记录。</p>
  {parts>1&&<div className="ps-row"><label>生成范围<select value={part} onChange={e=>setPart(Number(e.target.value))}>
   <option value="0">全书概览（抽样）</option>
   {Array.from({length:parts},(_,i)=><option key={i} value={i+1}>分册 {i+1}</option>)}
  </select></label></div>}
  <Reader key={part} {...{source,me,part,sample,models,modelId,setModel,setPart}}/>
 </div>;
}

type ReaderProps=PublishedProps&{sample:ReturnType<typeof publishedSample>;part:number;setPart:(n:number)=>void;
 models?:CourseAIConfig[];modelId:number;setModel:(id:number)=>void};
function LayeredProgress({sample,record,progress}:{sample:ReaderProps['sample'];record?:StudioRecord;progress?:number}){
 const course=sample.coverage.course!;
 const stages=[translate('教学计划'),...courseOrder(course).map(id=>{
  const source=sample.sources[course.ids.indexOf(id)];
  return translate('章节')+' '+id+' · '+source.material+' · '+source.section;
 }),translate('综合对照与问答')];
 const done=progress??record?.steps.length??0,complete=record?.state==='completed';
 return <div className="ps-layered">
  <div role="status">
   <strong>{translate('步骤进度')} {done} / {stages.length}</strong>
   {!complete&&<> · {stages[done]??translate('保存成品')}</>}
  </div>
  <progress aria-label={translate('生成进度')} max={stages.length} value={done}/>
  <details>
   <summary>查看步骤和结算记录</summary>
   <ol>{stages.map((name,i)=><li key={i} aria-current={record&&!complete&&done===i?'step':undefined}>
    {name}{done>i&&<> · {translate('已通过')}</>}
    {record?.steps[i]&&<> · {record.steps[i].points} 积分</>}
   </li>)}</ol>
  </details>
  {!complete&&<p>每步通过后按实际用量扣积分。质量检查未通过时，仅自动修复当前步骤一次。修复通过后合计两次用量，仍未通过则本步不扣积分。手动重试不会重复扣除已通过步骤的积分。</p>}
  {!record&&<p>按先修顺序逐章讲解，最后生成综合对照与问答。讲解、课件和导图共用同一份成品。</p>}
 </div>;
}
function Reader({source,me,part,sample,models,modelId,setModel,setPart}:ReaderProps){
 const [kind,select]=useState<DocumentKind>('思维导图');
 const [goals,setGoals]=useState({documents:'',lessons:'',layered:''});
 const [progress,setProgress]=useState<number>();
 const [preview,setPreview]=useState<PatchPreview>();
 const [jumpTo,setJump]=useState<LessonTarget>();
 const outlineId=useId(),[target,showChapter]=useState<{chapter:number}>();
 const output=useRef<HTMLDivElement>(null),panel=useRef<HTMLDetailsElement>(null);
 const [records,setRecords]=useState<Partial<Record<DocumentKind,StudioRecord>>>({});
 const [busy,setBusy]=useState(false),[notice,notify]=useState(''),[error,setError]=useState('');
 const controller=useRef<AbortController|null>(null),active=useRef(true);
 const access=useRef<AbortController|null>(null);
 const current=records[kind],result=current?.state==='completed'?current.artifact?.output:undefined;
 const teaching=lessonKind(kind),layered=kind==='分层讲解',single=sample.coverage.course!.ids.length<2;
 const goalKey=layered?'layered':teaching?'lessons':'documents',goal=goals[goalKey];
 const reuse=kind==='课件PPT'&&records['思维导图']?.state==='completed'?records['思维导图']:undefined;
 const retry=current?.state==='failed'?current.plan:undefined;
 const saveOnly=layered&&retry&&current?.steps.length===retry.count?{retry:current.attempt,archive:current.digest}:undefined;
 const model=models?.find(m=>retry?m.modelId===retry.modelId&&m.revision===retry.revision:m.modelId===modelId);
 const quotes=useMemo(()=>result?auditPublication(sample,result):[],[sample,result]);
 const patch=current?current.plan.document?.patch:preview?.patch;
 const changed=patch?.slots.flatMap((slot,i)=>slot.keep?[]:[sample.sources[i]]);
 const locate=(target:LessonTarget)=>{
  setJump(target);
  output.current?.scrollIntoView({block:'start'});
  output.current?.focus({preventScroll:true});
 };
 const showQuote=(topic:string)=>{
  const row=panel.current?.querySelector<HTMLDetailsElement>('[data-topic="'+topic+'"]');
  if(!row||!panel.current)return;
  panel.current.open=true;row.open=true;
  row.querySelector('summary')?.focus();row.scrollIntoView({block:'nearest'});
 };
 const cite=({source:book,label}:{source:string;label:string})=>{
  const quote=quotes.find(q=>q.material===book&&q.section===label);
  if(!quote)return <small className="ps-citation">{book} · {label}</small>;
  return <button type="button" className="ps-citation" onClick={()=>showQuote(quote.topic)}>
   {book} · {label} · 核对原文</button>;
 };
 const documentLinks=(q:typeof quotes[number])=>{
  if(result?.teaching){
   const index=result.teaching.lessons.findIndex(l=>l.topic===q.topic);
   return index>=0&&<>
    <button type="button" onClick={()=>locate({index})}>定位讲解</button>
    <button type="button" onClick={()=>locate({index,view:'教学课件'})}>定位课件</button>
    <button type="button" onClick={()=>locate({index,view:'教学导图'})}>定位导图节点</button>
   </>;
  }
  const node=result?.nodes?.findIndex(n=>n.topic===q.topic)??-1;
  if(node>=0)return <button type="button" onClick={()=>locate({index:node})}>定位导图节点</button>;
  return q.pages.map(page=><button type="button" key={page} onClick={()=>locate({index:page-1})}>课件页 {page}</button>);
 };
 // The same reviewed name may appear both at first use and in a recap.
 // Bind actions to the chapter in this artifact, never to that name.
 const actions=(chapter:number)=>quotes.filter(q=>q.chapter===chapter).map(q=>
  <div key={q.topic} className="ps-row" role="group" aria-label={q.heading}>
   <b>{q.points.join('、')||q.heading}</b>
   <button type="button" onClick={()=>showQuote(q.topic)}>核对章节原文</button>
   {documentLinks(q)}
  </div>);
 const allowed=()=>active.current;
 async function compare(){
  if(!model||controller.current||current)return;
  const job=new AbortController();controller.current=job;
  setBusy(true);notify('');setError('');
  try{
   const next=await previewChanges(me,source,sample,kind,model,job.signal,reuse);
   if(!job.signal.aborted)setPreview(next);
  }catch(e){
   if(!job.signal.aborted)notify(e instanceof CourseGatewayError&&e.status===404?
    translate('上一版没有可用的同册个人记录。'):message(e));
  }finally{if(controller.current===job){controller.current=null;setBusy(false)}}
 }
 async function load(action=false){
  if(controller.current||action&&!model&&!saveOnly)return;
  if(action&&!window.confirm(translate(saveOnly?'所有步骤均已通过。继续保存成品，不重复扣费？':
   layered&&retry?'仅重试失败步骤，再继续剩余任务。已通过的步骤不会重复扣费，是否继续？':
   layered?'分层生成教学计划、各章讲解和综合问答。每步通过后按实际用量扣除积分，是否继续？':
   teaching?'一次生成教学讲解、课件和导图，按本次模型实际用量扣除积分？':
   patch?'只修订列出的章节并按实际用量扣除积分？':'使用所选模型生成本册内容并按实际用量扣除积分？')))return;
  const job=new AbortController();controller.current=job;
  setBusy(true);notify('');setError('');
  try{
   await watchPublication(me,source,sample,kind,job.signal,(r,done)=>{
    setProgress(done);setRecords(s=>({...s,[kind]:r}));
   },
    action&&saveOnly?saveOnly:action&&model?{model,prior:reuse,preview,goal,digest:current?.digest,
     retry:current?.state==='failed'?current.attempt:undefined}:undefined);
  }catch(e){
   if(job.signal.aborted)return;
   // A failed revalidation revokes the cached document and its exports.
   if(current?.state==='completed')setRecords(s=>({...s,[kind]:undefined}));
   setError(message(e));
  }
  finally{if(controller.current===job){controller.current=null;setBusy(false)}}
 }
 useEffect(()=>{
  active.current=true;access.current=new AbortController();
  void load();
  return ()=>{active.current=false;access.current?.abort();controller.current?.abort();controller.current=null};
 },[kind]);
 const beforeDownload=async()=>{
  const local=access.current?.signal;
  if(!local)return false;
  const signal=schoolSession?.guardRead(local)??local;
  if(signal.aborted)return false;
  try{
   await currentPublication(me,source,signal);
   return !signal.aborted;
  }catch(e){
   if(!signal.aborted)setError(message(e));
   return false;
  }
 };
 async function download(notes=false){
  if(!result)return;
  const request=access.current;
  try{
   if(notes&&result.teaching&&current){
    const md=lessonsMarkdown(result,quotes,source.model.revision,part,current.steps[0].model,current.plan.goal);
    if(await beforeDownload())downloadStudioFile(new Blob([md],{type:'text/markdown;charset=utf-8'}),kind+'-v'+source.model.revision+'.md');
    return;
   }
   const [{default:PptxGenJS},{deckPages},{buildPresentation,presentationBlob}]=await Promise.all([
    import('pptxgenjs'),import('../studio-deck-layout'),import('../studio-deck-pptx')
   ]);
   const file=await presentationBlob(buildPresentation(PptxGenJS,kind,deckPages(result)));
   if(request===access.current&&await beforeDownload())downloadStudioFile(file,kind+'-v'+source.model.revision+'.pptx');
  }catch(e){if(request===access.current&&allowed())setError(message(e))}
 }
 const renderDocument=(doc:StudioBatchOutput,title:string,jump?:{index:number})=>doc.kind==='思维导图'?
  <StudioMap title={title} output={doc} allowed={allowed} beforeDownload={beforeDownload} jumpTo={jump}
   evidenceAllowed={name=>source.materials.includes(name)&&allowed()} source={cite} notify={notify}/>:
  <StudioDeck output={doc} source={cite} jumpTo={jump}/>;
 return <>
  <StudioCourseView index={sample.courseIndex} window={sample.coverage.course} available={sample.courseIndex.chapters.length} beforeDownload={beforeDownload}
   navigation={{id:outlineId,target,actions}}
   part={part} selectPart={sample.courseIndex.chapters.length>coursePartSize?setPart:undefined} allowed={allowed} semantic={result?.semantic}/>
  <div className="ps-row">
   {modes.map(k=><button key={k} type="button" className={kind===k?'primary':''} aria-pressed={kind===k}
    disabled={lessonKind(k)&&single}
    onClick={()=>{if(k!==kind){setPreview(undefined);setJump(undefined);setProgress(undefined);select(k)}}}>{translate(k)}</button>)}
   {models?.length&&!current?<label>生成模型<select value={modelId} onChange={e=>setModel(Number(e.target.value))} disabled={busy}>
    {models.map(m=><option key={m.modelId} value={m.modelId}>{m.model}</option>)}
   </select></label>:null}
   <button type="button" onClick={()=>void load()} disabled={busy}>刷新记录</button>
   {!teaching&&!current&&model&&source.model.revision>1&&<button type="button" disabled={busy||!!error}
    onClick={()=>preview?setPreview(undefined):void compare()}>{preview?'取消局部修订':'对比上一版'}</button>}
   {(!current||current.state==='failed')&&(model||saveOnly)&&<button type="button" className="primary" disabled={busy||!!error}
    onClick={()=>void load(true)}>{saveOnly?'继续保存成品':layered&&retry?'重试失败步骤':current?'重试生成':preview?'确认局部修订':'确认生成'}</button>}
   {result?.kind==='课件PPT'&&<button type="button" onClick={()=>void download()}>下载 PPTX</button>}
   {result?.teaching&&<button type="button" onClick={()=>void download(true)}>下载讲解 Markdown</button>}
  </div>
  {single&&<p className="ps-note">教学讲解需要至少两个不同章节的已发布原文。</p>}
  {layered&&<LayeredProgress sample={sample} record={current} progress={progress}/>}
  {kind==='教学讲解'&&!current&&<p className="ps-note">一次生成讲解、课件和导图，共用同一份大纲与原文依据。切换视图无需再次生成。</p>}
  {patch&&changed&&<div className="ps-patch">
   <b>局部修订 · 版本 {patch.revision-1} → {patch.revision}</b>
   <p>保留 {patch.slots.length-changed.length} 章 · 修订 {changed.length} 章</p>
   <ul>{changed.map(c=><li key={c.id}>{c.material} · {c.section}</li>)}</ul>
   <p>沿用原有模块，按当前先修关系重排，重新核对导航与练习。若课程结构或教学目标已变，请整册生成。</p>
   {!current&&!reuse&&preview?.goal&&<p>学习目标 · {preview.goal}</p>}
  </div>}
  {model&&!current&&!reuse&&!preview&&<label className="ps-goal">学习目标（可选）
   <input value={goal} maxLength={300} disabled={busy} onChange={e=>setGoals({...goals,[goalKey]:e.target.value})}/>
  </label>}
  {reuse&&!current&&<p className="ps-note">课件将沿用本册导图的大纲与学习目标。</p>}
  {(current??reuse)?.plan.goal&&<p className="ps-note">学习目标 · {(current??reuse)?.plan.goal}</p>}
  {models&&!models.length&&<p className="ps-note">当前未提供可用的后台生成模型，仍可查看已发布的章节与图谱。</p>}
  {retry&&!saveOnly&&models&&!model&&<p className="ps-note">原任务的模型版本已变更，请核对生成记录。</p>}
  {model&&!saveOnly&&(!current||retry)&&<p className="ps-note">{model.model} · 每千 token 输入 {model.inputRate} 积分，输出 {model.outputRate} 积分。</p>}
  {current&&<p role="status">{translate(states[current.state])} {current.error?translate(current.error):current.steps[0]?.model}</p>}
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {!!quotes.length&&<details className="ps-original" ref={panel}>
   <summary>核对章节原文 · {quotes.length}　建议结合上下文核对 · {quotes.filter(q=>q.flags.length).length}</summary>
   {quotes.map(q=><details key={q.topic} data-topic={q.topic}>
    <summary>{!!q.flags.length&&<strong>建议核对 · </strong>}{q.heading} · {q.source}</summary>
    <small>{q.material} · {q.section}</small>
    <div className="ps-row">
     <span>章节 {q.chapter} · {q.points.join('、')||q.heading}</span>
     {q.chapter>0&&<a href={'#'+outlineId} onClick={e=>{e.preventDefault();showChapter({chapter:q.chapter})}}>返回全课程大纲</a>}
     {documentLinks(q)}
    </div>
    {!!q.flags.length&&<ul className="ps-flags">{q.flags.map(f=><li key={f}>{translate(f)}</li>)}</ul>}
    {q.matched?<blockquote>{q.before}<mark>{q.evidence}</mark>{q.after}</blockquote>:<p role="alert">{q.evidence}</p>}
    {!!q.support.length&&<div className="ps-support"><b>同章补充依据，供核对</b>{q.support.map(s=><p key={s}>{s}</p>)}</div>}
    {q.chapter>0&&<code>SHA-256 · {source.studio?.catalogue[q.chapter-1]?.digest}</code>}
   </details>)}
  </details>}
  {result&&<div tabIndex={-1} ref={output}><Suspense fallback={<p role="status">正在读取图谱…</p>}>
   {result.teaching?<PublishedLessons output={result} quotes={quotes} target={jumpTo} locate={locate}
    showQuote={showQuote} renderDocument={renderDocument}/>:renderDocument(result,kind,jumpTo)}
  </Suspense></div>}
 </>;
}
