import {useEffect,useRef,useState} from 'react';
import {get,update} from 'idb-keyval';
import {z} from 'zod';
import {courseAIAvailable,courseAIGateway,CourseGatewayError,type CourseAIConfig} from '../course-ai-gateway';
import {downloadStudioFile} from '../studio-download';
import {actorKey,base,errorMessage,request,TeachingError} from './client.ts';
import {teachingDrafts} from './draft-store.ts';
import {AgentChoices} from './ConversationChoices';
import {useAuthorized,type Session} from './ResourceChoices';
import type {AgentInput} from '../../shared/agent-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {studioArchiveInputSchema,studioArchiveReceiptSchema,studioDetailSchema,studioGroundedSchema,studioPageSchema,studioPath,
 browserStudioSchema,type StudioArchiveInput,type StudioEntry,type StudioDetail,type StudioGrounded} from '../../shared/studio-archive.ts';
import './private-avatars.css';
import './studio-archive.css';

const stateText={waiting:'排队中',running:'生成中',failed:'中断',completed:'已完成'};
const originText={manual:'手工编辑',browser:'浏览器生成',batch:'后台任务'};
const eventText:Record<string,string>={queued:'已排队',started:'开始处理',dispatched:'已派发',deferred:'等待重试',
 recovered:'已恢复回执',saved:'已保存',failed:'未完成',completed:'已完成'};
function readable(item:StudioDetail){
 if(item.origin==='manual')return item.body;
 try{
  const value=JSON.parse(item.body);
  if(value.quiz?.length)return z.array(z.object({question:z.string(),answer:z.string(),options:z.array(z.string()),
   explanation:z.string().optional()})).parse(value.quiz).map((q,i)=>
   [i+1+'. '+q.question,q.options.join(' / '),'答案　'+q.answer,q.explanation].filter(Boolean).join('\n')).join('\n\n');
  if(value.cards?.length)return z.array(z.object({heading:z.string(),text:z.string()})).parse(value.cards)
   .map((card,i)=>i+1+'. '+card.heading+'\n'+card.text).join('\n\n');
 }catch{/* A plain text artifact or incomplete progress frame. */}
 return item.body;
}
const pendingSchema=z.discriminatedUnion('op',[
 z.strictObject({op:z.literal('write'),id:z.uuid(),body:studioArchiveInputSchema}),
 z.strictObject({op:z.literal('grounded'),id:z.uuid(),generation:studioGroundedSchema}),
 z.strictObject({op:z.literal('resume'),id:z.uuid(),digest:z.string(),attempt:z.int().positive()}),
]).refine(cmd=>cmd.op!=='grounded'||cmd.id===cmd.generation.id);
type Pending=z.infer<typeof pendingSchema>;
type Manual=Extract<StudioArchiveInput,{kind:'manual'}>;
type Tab='work'|'batch';
type Selection={id:string;tab:Tab;revision?:number};
const tabOf=(item:StudioEntry)=>item.origin==='batch'?'batch':'work';
function locate(path:string,selection:Selection){
 return path+'/entry/'+selection.tab+'/'+selection.id+(selection.revision?'?revision='+selection.revision:'');
}

function Generator({session,submit}:{session:Session;submit:(g:StudioGrounded)=>void}){
 const [models,offer]=useState<CourseAIConfig[]>(),[message,report]=useState('');
 const [agent,choose]=useState<AgentInput>({}),[modelId,setModel]=useState(0);
 const [goal,setGoal]=useState(''),[count,setCount]=useState(1),[kind,select]=useState<StudioGrounded['kind']>('自测题');
 useEffect(()=>{
  const ac=new AbortController();
  void courseAIAvailable(ac.signal,{sameOrigin:true}).then(data=>{
   if(ac.signal.aborted)return;
   const available=data.studioBatch?data.configs.filter(c=>c.enabled):[];
   offer(available);
   if(!available.length)report('学校尚未启用 Studio 后台生成或可用模型。历史作品仍可查阅。');
  }).catch(e=>{if(!ac.signal.aborted)report(errorMessage(e))});
  return ()=>ac.abort();
 },[]);
 const model=models?.find(m=>m.modelId===modelId);
 return <>
  <h3>使用分身与知识生成</h3>
  {message&&<p role="alert">{message}</p>}
  {!!models?.length&&<>
   <label>平台模型<select value={modelId} onChange={e=>setModel(+e.target.value)}>
    <option value={0}>请选择模型</option>{models.map(m=><option value={m.modelId} key={m.modelId}>{m.model}</option>)}
   </select></label>
   <label>生成类型<select value={kind} onChange={e=>select(e.target.value==='自测题'?'自测题':'记忆闪卡')}>
    <option>自测题</option><option>记忆闪卡</option>
   </select></label>
   <label>生成数量<input type="number" min={1} max={20} value={count} onChange={e=>setCount(+e.target.value)}/></label>
   <label>学习目标<input maxLength={300} value={goal} onChange={e=>setGoal(e.target.value)}/></label>
   <p>选择已挂载知识的分身，或直接勾选已索引的原件。技能包中的说明用于指导生成，包内脚本不会运行。</p>
   <AgentChoices session={session} value={agent} change={choose} voice={false}/>
   <small>每项生成单独结算。所选分身、技能说明和授权片段将交给平台模型。断开连接后任务仍会继续。</small>
   <button disabled={!model||!goal.trim()||!Number.isInteger(count)||count<1||count>20} onClick={()=>{
    if(model&&window.confirm('确认将所选资料提交平台模型，按实际用量扣除积分？'))
     submit({id:crypto.randomUUID(),modelId,revision:model.revision,goal,kind,count,agent});
   }}>确认生成</button>
  </>}
 </>;
}
function EntryLabel({item}:{item:StudioEntry}){
 const {progress}=item;
 return <>
  <strong>{item.title}</strong>
  <small>{originText[item.origin]} · {progress?stateText[progress.state]+' '+progress.saved+'/'+progress.count:
   '版本 '+item.revision+' · '+(item.status??'待复习')} · {new Date(item.updatedAt).toLocaleString()}</small>
 </>;
}

export default function StudioArchive({me,courseId,tick,close}:{me:Me;courseId:number;tick:number;close:()=>void}){
 const path=studioPath(courseId),key=location.origin+base+path+'/'+actorKey(me);
 const dialog=useRef<HTMLDialogElement>(null),live=useRef<AbortController|null>(null),sending=useRef(false);
 const [tab,switchTo]=useState<Tab>('batch'),[page,go]=useState(1),[revision,bump]=useState(0);
 const [selection,select]=useState<Selection>(),[draft,edit]=useState<Manual>(),[generator,generate]=useState(false);
 const [pending,remember]=useState<Pending>(),[busy,lock]=useState(false),[ready,enable]=useState(false);
 const [notice,notify]=useState(''),[issue,report]=useState(''),[conflict,compare]=useState(false);
 const [retry,allow]=useState(false);
 const session={me,tick:tick+revision};
 const list=useAuthorized(session,!selection&&!generator&&!draft?path+'?tab='+tab+'&page='+page:undefined,studioPageSchema);
 const detail=useAuthorized(session,selection?locate(path,selection):undefined,studioDetailSchema);
 const active=detail.data;
 useEffect(()=>{
  const ac=new AbortController(),node=dialog.current!;
  live.current=ac;
  node.showModal();
  void get(key,teachingDrafts).then(entry=>{
   if(ac.signal.aborted)return;
   remember(pendingSchema.optional().parse(entry));
   enable(true);
  }).catch(()=>{if(!ac.signal.aborted)report('无法读取本机待确认任务，已暂停提交。')});
  return ()=>{ac.abort();node.close()};
 },[key]);
 const following=active?.progress?.state==='running'||active?.progress?.state==='waiting'||
  list.data?.items.some(i=>i.progress?.state==='running'||i.progress?.state==='waiting');
 useEffect(()=>{
  if(!following||draft||pending)return;
  const timer=setTimeout(()=>bump(n=>n+1),3000);
  return ()=>clearTimeout(timer);
 },[following,revision,draft,pending]);
 function reset(){
  report('');notify('');compare(false);allow(false);generate(false);edit(undefined);select(undefined);
  dialog.current?.scrollTo(0,0);
 }
 function show(next:Tab,chosen?:Selection){reset();switchTo(next);go(1);select(chosen);bump(n=>n+1)}
 async function persist(from:Pending|undefined,next?:Pending){
  let ok=false;
  await update<Pending|undefined>(key,value=>{
   // The same job id can be reused for a later, explicit retry. A stale
   // tab may acknowledge only the exact pending operation it read.
   if(value?.id!==from?.id||value?.op!==from?.op||
    value?.op==='resume'&&from?.op==='resume'&&
     (value.attempt!==from.attempt||value.digest!==from.digest))return value;
   ok=true;
   return next;
  },teachingDrafts);
  if(!ok)throw Error('另一标签页已处理此操作，请重新打开 Studio 核对。');
  remember(next);
 }
 async function deliver(cmd:Pending,mode:'new'|'check'|'retry'='new'){
  const signal=live.current?.signal;
  if(!ready||!signal||signal.aborted||sending.current)return;
  lock(true);sending.current=true;report('');notify('');allow(false);
  try{
   if(mode==='new')await persist(undefined,cmd);
   signal.throwIfAborted();
   let selected:Selection;
   if(cmd.op==='write'){
    const done=mode==='check'?await request(path+'/receipts/'+cmd.id,studioArchiveReceiptSchema,me,signal):
     await request(path,studioArchiveReceiptSchema,me,signal,{id:cmd.id,command:{kind:'studioArchive',body:cmd.body}});
    selected={id:done.workId,tab:'work'};
   }else{
    selected={id:cmd.id,tab:'batch'};
    if(mode==='check'){
     const found=await request(locate(path,selected),studioDetailSchema,me,signal);
     if(cmd.op==='resume'&&found.progress?.state==='failed'&&found.progress.attempt===cmd.attempt){
      allow(true);report('原任务尚未恢复，请核对后再用原编号继续。');return;
     }
    }else{
     const fields=cmd.op==='grounded'?{op:'grounded',generation:cmd.generation}:cmd;
     await courseAIGateway('course-ai-studio-batch',{...fields,ownerId:me.userId,courseId},signal,{sameOrigin:true});
    }
   }
   signal.throwIfAborted();
   await persist(cmd);
   show(selected.tab,selected);
   notify(cmd.op==='write'?'已核对作品回执':'已核对后台任务');
  }catch(e){
   if(signal.aborted)return;
   const status=e instanceof CourseGatewayError||e instanceof TeachingError?e.status:0;
   if(mode==='check'&&[403,404,409].includes(status)){
    allow(true);report('未找到可读取的回执，请确认当前权限后使用原编号重试。');
   }else if(mode!=='check'&&[400,403,404,409,413,422].includes(status)){
    try{await persist(cmd)}catch{enable(false)}
    if(status===409&&cmd.op==='write'&&cmd.body.kind==='manual'&&cmd.body.workId){
     edit(cmd.body);compare(true);switchTo('work');select({id:cmd.body.workId,tab:'work'});
    }
    bump(n=>n+1);
    report(e instanceof CourseGatewayError?e.message:errorMessage(e));
   }else report(e instanceof Error?e.message:'提交状态未知，请核对原回执。');
  }finally{lock(false);sending.current=false}
 }
 function save(body:StudioArchiveInput){
  const parsed=studioArchiveInputSchema.safeParse(body);
  if(!parsed.success){report('请核对标题、模板和内容长度。');return}
  void deliver({id:crypto.randomUUID(),op:'write',body:parsed.data});
 }
 async function importBrowser(file:File){
  try{
   if(file.size>4000000)throw Error();
   const body=browserStudioSchema.parse(JSON.parse(await file.text()));
   if(window.confirm('将“'+body.title+'”归档至本课程？不会重新生成或扣费。'))save(body);
  }catch{report('请使用本人从普通工作台导出的 Studio 作品文件。')}
 }

 function openEditor(item?:StudioDetail){
  reset();
  if(item)select({tab:tabOf(item),id:item.id});
  edit({kind:'manual',title:item?.title.slice(0,160)??'',body:item?readable(item):'',template:item?.template.slice(0,300)??'手工笔记',
   expectedRevision:item?.revision??0,...(item?(item.progress?{batchId:item.id}:{workId:item.id}):{})});
 }
 async function download(item:StudioDetail){
  try{
   const fresh=await request(locate(path,{id:item.id,tab:tabOf(item),revision:item.revision||undefined}),
    studioDetailSchema,me,live.current?.signal);
   if(!live.current?.signal.aborted)downloadStudioFile(new Blob([JSON.stringify(fresh,null,2)],{type:'application/json'}),
    'studio-'+fresh.id+'.json');
  }catch(e){report(errorMessage(e))}
 }
 return <dialog className="av-dialog studio-archive" aria-label="Studio 任务与作品" ref={dialog}
  onCancel={e=>{e.preventDefault();close()}}>
  <div className="rt-row rt-end"><h2>Studio 任务与作品</h2><button onClick={close}>关闭</button></div>
  {notice&&<p role="status">{notice}</p>}
  {(issue||list.error||detail.error)&&<p role="alert">{issue||list.error||detail.error}</p>}
  {pending&&<section>
   <p>待确认操作 · {pending.id.slice(0,8)}</p>
   <button disabled={busy} onClick={()=>void deliver(pending,'check')}>核对原回执</button>
   {retry&&<button disabled={busy} onClick={()=>void deliver(pending,'retry')}>按原编号重试</button>}
   {retry&&<button disabled={busy} onClick={()=>{
    if(window.confirm('仅放弃本机待确认记录。后台仍可能完成，请先在原任务中核对用量。'))
     void persist(pending).then(reset).catch(e=>report(errorMessage(e)));
   }}>放弃本机记录</button>}
  </section>}
  <fieldset disabled={busy||!ready||!!pending}>
   {!generator&&!draft&&!selection&&<>
    <div className="rt-row">
     <button aria-pressed={tab==='batch'} onClick={()=>show('batch')}>后台任务</button>
     <button aria-pressed={tab==='work'} onClick={()=>show('work')}>我的作品</button>
     <button onClick={()=>bump(n=>n+1)}>刷新列表</button>
    </div>
    <div className="rt-row">
     <button onClick={()=>{reset();generate(true)}}>用资源生成</button>
     <button onClick={()=>openEditor()}>新建作品</button>
     <label>导入浏览器作品<input type="file" accept=".json" onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';if(file)void importBrowser(file);
     }}/></label>
    </div>
    {list.data&&<>
     {!list.data.items.length&&<p>本页暂无记录</p>}
     {list.data.items.map(item=><article key={item.id}>
      <EntryLabel item={item}/><button onClick={()=>{reset();select({tab,id:item.id})}}>查看</button>
     </article>)}
     <div className="rt-row">
      <button disabled={page===1} onClick={()=>go(page-1)}>上一页</button><small>第 {page} 页</small>
      <button disabled={!list.data.more} onClick={()=>go(page+1)}>下一页</button>
     </div>
    </>}
   </>}
   {(generator||selection||draft)&&<button onClick={reset}>返回列表</button>}
   {generator&&<Generator session={session} submit={generation=>void deliver({id:generation.id,op:'grounded',generation})}/>}
   {draft&&(!selection||active)&&<>
    <label>作品标题<input maxLength={160} value={draft.title} onChange={e=>edit({...draft,title:e.target.value})}/></label>
    <label>模板名称<input maxLength={300} value={draft.template} onChange={e=>edit({...draft,template:e.target.value})}/></label>
    <label>作品正文<textarea aria-label="作品正文" rows={9} maxLength={500000} value={draft.body} onChange={e=>edit({...draft,body:e.target.value})}/></label>
    {active&&draft.workId&&(conflict||active.latest!==draft.expectedRevision)&&<section>
     <h3>请对照另一设备的作品</h3>
     <p>{active.title} · 版本 {active.revision}</p><pre>{active.body}</pre>
     <button onClick={()=>{compare(false);edit({...draft,expectedRevision:active.latest})}}>已核对，基于当前版本继续</button>
    </section>}
    <button disabled={!!draft.workId&&(conflict||active?.latest!==draft.expectedRevision)} onClick={()=>save(draft)}>保存作品</button>
   </>}
   {active&&!draft&&<>
    <article>
     <EntryLabel item={active}/>
     <small>模板 · {active.template}</small>
     {active.progress?.error&&<p role="alert">{active.progress.error}</p>}
     {active.progress&&active.events.length>0&&<details>
      <summary>任务进度与工具记录</summary>
      {active.tools.map((t,i)=><small key={i}>{t.step} · {t.tool} · {t.phase==='start'?'开始':'完成'}</small>)}
      {active.events.map((e,i)=><small key={i}>{new Date(e.at).toLocaleString()} · {e.step} · {eventText[e.type]??e.type}</small>)}
     </details>}
     <pre>{readable(active)||'等待首项结果'}</pre>
     {!!active.citations.length&&<details>
      <summary>查看来源与引文（{active.citations.length}）</summary>
      {active.citations.map((r,i)=><blockquote key={i}><small>{r.title} · {r.location}
       {r.revision?' · 版本 '+r.revision:''}</small>{r.quote}</blockquote>)}
     </details>}
    </article>
    <div className="rt-row">
     {active.progress?.state==='failed'&&<button onClick={()=>{
      if(active.progress&&window.confirm('将按原任务核对回执。仅未完成项可能产生新费用。'))
       void deliver({op:'resume',id:active.id,digest:active.progress.digest,attempt:active.progress.attempt});
     }}>继续原任务</button>}
     {(!active.progress||active.progress.state==='completed')&&<>
      {active.latest===active.revision&&<button onClick={()=>openEditor(active)}>
       {active.progress?'另存为可编辑作品':'编辑作品'}</button>}
      <button onClick={()=>void download(active)}>下载作品</button>
     </>}
     {!active.progress&&<>
      <button disabled={active.revision<=1} onClick={()=>select({tab,id:active.id,revision:active.revision-1})}>上一版本</button>
      <button disabled={active.revision>=active.latest} onClick={()=>select({tab,id:active.id,revision:active.revision+1})}>下一版本</button>
      <label>复习状态<select aria-label="复习状态" value={active.status??'待复习'} onChange={e=>save({
       kind:'review',workId:active.id,revision:active.revision,expectedRevision:active.reviewRevision??0,
       status:e.target.value as NonNullable<StudioEntry['status']>,
      })}>{['待复习','复习中','已掌握'].map(status=><option key={status}>{status}</option>)}</select></label>
     </>}
    </div>
   </>}
  </fieldset>
 </dialog>;
}
