import {useEffect,useRef,useState} from 'react';
import {resourceCommandSchema,resourceListSchema,resourcePath,resourceSchema,mountsSchema,
 type Resource,type ResourceCommand,type ResourceKind} from '../../shared/resource-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {errorMessage,request,TeachingError} from './client.ts';
import {Pagination} from './Learning';
import {blank,mountsPath,resourceResult,useResourceJournal,type MountDraft,type ResourceDraft} from './resource-journal.ts';
import {AvatarChoice,kinds,ResourcePins,useAuthorized,type Session} from './ResourceChoices';
import ResourceEditor from './ResourceEditor';
import {FileButton,ResourceDetail,ResourceSearch,ResourceSummary,useDownload} from './ResourceRead';
import './resources.css';

type Props={me:Me;tick:number;close:()=>void;refresh:()=>void};
type View='active'|'archive'|'mount'|'search';
const actions={resource:'保存资源',resourceArchive:'归档资源',resourceRestore:'恢复资源',mount:'保存挂载'};

function Mounts({session,draft,locked,conflict,change,save,cancel,review}:{session:Session;draft?:MountDraft;locked:boolean;
 conflict:boolean;change:(draft:MountDraft)=>void;save:()=>void;cancel:()=>void;review:(draft:MountDraft)=>void}){
 const [id,select]=useState(draft?.avatarId??'');
 const avatarId=draft?.avatarId??id;
 const {data,error}=useAuthorized(session,avatarId?mountsPath(avatarId):undefined,mountsSchema);
 const stale=data&&draft&&(data.revision!==draft.body.expectedRevision||data.avatarRevision!==draft.body.avatarRevision);
 const current=data&&{kind:'mount' as const,avatarId,body:{
  avatarRevision:data.avatarRevision,expectedRevision:data.revision,links:data.links,
 }};
 return <>
  {!draft?<AvatarChoice session={session} value={id} change={select}/>:<small>分身版本 {draft.body.avatarRevision} · 基于挂载版本 {draft.body.expectedRevision}</small>}
  {error&&<p role="alert">{error}</p>}
  {data&&<small>分身当前版本 {data.avatarRevision} · 挂载版本 {data.revision} · 已挂载 {data.links.length} 项</small>}
  {!!data?.unavailable&&<p role="alert">有 {data.unavailable} 项挂载已失效，请核对资源并重新选择。</p>}
  {!draft&&current&&<button disabled={locked} onClick={()=>change(current)}>编辑挂载</button>}
  {draft&&<>
   {(conflict||stale)&&<div className="rs-warn">
    <h3>请核对最新挂载与分身版本</h3>
    {current&&<>
     <small>当前挂载　{current.body.links.map(l=>l.resourceId.slice(0,8)+' · 版本 '+l.revision).join('、')||'无'}</small>
     <button disabled={locked} onClick={()=>review({...current,body:{...current.body,links:draft.body.links}})}>以最新版本继续编辑这份草稿</button>
    </>}
   </div>}
   <fieldset disabled={locked}><ResourcePins session={session} links={draft.body.links}
    change={links=>change({...draft,body:{...draft.body,links}})}/></fieldset>
   <div className="rt-row">
    <button disabled={!data||locked||!!stale||conflict} className="rt-primary" onClick={save}>保存挂载</button>
    <button disabled={locked} onClick={cancel}>放弃草稿</button>
   </div>
  </>}
 </>;
}

export default function Resources({me,tick,close,refresh}:Props){
 const node=useRef<HTMLDialogElement>(null),lifetime=useRef<AbortController|undefined>(undefined);
 const [view,setView]=useState<View>('active'),[kind,filter]=useState<ResourceKind|''>(''),[page,paginate]=useState(1);
 const [detail,inspect]=useState<{id:string;revision:number}>(),[reload,bump]=useState(0);
 const [busy,lock]=useState(false),working=useRef(false);
 const [conflict,compare]=useState(false),[retry,allowRetry]=useState(false);
 const [notice,notify]=useState(''),[error,report]=useState('');
 const manager=me.role==='管理端',session={me,tick:tick+reload};
 const download=useDownload(session);
 const {entry,persist,ready,blocked,saving}=useResourceJournal(me);
 const {draft,attempt}=entry??{};
 const browsing=ready&&!attempt&&!draft;
 const archived=view==='archive';
 const listPath=browsing&&!detail&&(view==='active'||archived)?
  resourcePath+'?page='+page+'&pageSize=15&archived='+archived+(kind?'&kind='+kind:''):undefined;
 const list=useAuthorized(session,listPath,resourceListSchema);
 const locked=blocked||busy;
 useEffect(()=>{
  const controller=new AbortController();
  lifetime.current=controller;
  const dialog=node.current!;
  dialog.showModal();
  return ()=>{controller.abort();dialog.close()};
 },[]);

 function reset(){
  download.cancel();
  notify('');report('');allowRetry(false);compare(false);inspect(undefined);bump(n=>n+1);
  node.current?.scrollTo(0,0);
 }
 function navigate(next:View){
  reset();setView(next);filter('');paginate(1);
 }
 function show(id:string,revision:number){
  reset();inspect({id,revision});
 }
 function edit(item:Resource){
  const {kind,title,text,indexed,published,links,fileId,library,runId,resourceId,revision}=item;
  reset();
  void persist({kind:'edit',fileName:item.file?.name,body:{
   kind,title,text,indexed,published,links,fileId,library,runId,resourceId,expectedRevision:revision,
  }});
 }
 async function loadEditor(item:Resource){
  const signal=lifetime.current?.signal;
  if(!signal||signal.aborted||working.current)return;
  working.current=true;lock(true);report('');
  try{
   const latest=await request(resourcePath+'/'+item.resourceId,resourceSchema,me,signal);
   if(signal.aborted)return;
   if(!latest.canEdit||latest.revision!==item.revision){
    report('资源已发生变更，请刷新列表后重试。');return;
   }
   edit(latest);
  }catch(e){if(!signal.aborted)report(errorMessage(e))}
  finally{working.current=false;lock(false)}
 }
 function review(draft:ResourceDraft){reset();void persist(draft)}
 function cancel(){reset();void persist()}
 async function run(mode:'send'|'check'|'retry',input?:ResourceCommand){
  const signal=lifetime.current?.signal;
  if(!signal||signal.aborted||working.current||blocked)return;
  const parsed=input&&resourceCommandSchema.safeParse(input);
  if(parsed&&!parsed.success){report('请检查标题、内容长度和关联信息。');return}
  const pending=parsed?{id:crypto.randomUUID(),command:parsed.data}:attempt;
  if(!pending)return;
  working.current=true;lock(true);reset();
  try{
   if(!await persist(draft,pending)||signal.aborted)return;
   const receipt=await resourceResult(me,pending,mode==='check',signal);
   if(signal.aborted||!await persist())return;
   const {kind}=pending.command;
   navigate(kind==='resourceArchive'?'archive':kind==='mount'?'mount':'active');
   notify(actions[kind]+'已确认 · 版本 '+receipt.revision);
  }catch(e){
   if(signal.aborted)return;
   const status=e instanceof TeachingError?e.status:0;
   if(status===401){close();refresh();return}
   if(mode==='check'&&status===404){
    allowRetry(true);report('未找到回执，请确认网络连接后使用原编号重试。');
   }else if(mode!=='check'&&[400,403,404,409,413,415,422].includes(status)){
    if(!await persist(draft)||signal.aborted)return;
    compare(!!draft&&status===409);
    report(errorMessage(e));
   }else report('提交结果待核对，请联网后核对回执。');
  }finally{working.current=false;lock(false)}
 }
 const save=()=>draft&&void run('send',draft.kind==='edit'?{kind:'resource',body:draft.body}:draft);

 return <dialog className="rs-dialog" ref={node} aria-labelledby="rs-heading" onCancel={e=>{e.preventDefault();close()}}>
  <div className="rt-row rt-end">
   <div><h2 id="rs-heading">资源与挂载</h2><small>{me.school} · {me.userId} · {me.role}</small></div>
   <button onClick={close}>关闭</button>
  </div>
  {error&&<p role="alert">{error}</p>}
  {download.error&&<p role="alert">{download.error}</p>}
  {download.busy&&<div role="status">正在下载并核对原件… <button onClick={download.cancel}>取消下载</button></div>}
  {notice&&<p role="status">{notice}</p>}
  {blocked&&<p role="alert">本机存储异常或其他标签页已更改草稿。写入已停止，请复制文字后重新打开。</p>}
  {!ready&&<p role="status">正在核对草稿…</p>}
  {attempt?<div>
   <strong>{actions[attempt.command.kind]} · {busy?'正在核对':'待核对'}</strong>
   <small>请求编号 {attempt.id}</small>
   {attempt.command.kind==='resource'&&<p>{attempt.command.body.title}</p>}
   <div className="rt-row">
    <button disabled={locked} onClick={()=>void run('check')}>核对回执</button>
    {retry&&<button disabled={locked} onClick={()=>void run('retry')}>用原编号重试</button>}
   </div>
  </div>:draft?<>
   <small role="status">{blocked?'草稿未保存':saving?'正在保存草稿…':'仅本机草稿 · 待提交'}</small>
   {draft.kind==='edit'?
    <ResourceEditor session={session} draft={draft} change={persist} conflict={conflict} locked={locked} save={save} cancel={cancel} review={review}/>:
    <Mounts session={session} draft={draft} change={persist} conflict={conflict} locked={locked} cancel={cancel} save={save} review={review}/>}
  </>:browsing&&<>
   {detail?<ResourceDetail id={detail.id} revision={detail.revision} session={session} download={download}
    back={()=>view==='search'?navigate('active'):reset()} edit={edit}/>:<>
    <div className="rt-row" role="group" aria-label="资源导航">
     <button disabled={busy} aria-pressed={view==='active'} onClick={()=>navigate('active')}>资源列表</button>
     {!manager&&<button disabled={busy} aria-pressed={view==='mount'} onClick={()=>navigate('mount')}>分身挂载</button>}
     <button disabled={busy} aria-pressed={view==='search'} onClick={()=>navigate('search')}>检索引文</button>
     <button disabled={busy} aria-pressed={archived} onClick={()=>navigate('archive')}>已归档</button>
     <button disabled={busy} onClick={reset}>刷新列表</button>
    </div>
    {view==='mount'?<Mounts session={session} change={persist} conflict={false} locked={locked} cancel={cancel} save={save} review={review}/>:
     view==='search'?<ResourceSearch session={session} open={show}/>:<>
      <div className="rt-row rt-end">
       <select aria-label="筛选资源类型" value={kind} onChange={e=>{filter(e.target.value as ResourceKind|'');paginate(1)}}>
        <option value="">全部类型</option>
        {Object.entries(kinds).map(([k,label])=><option key={k} value={k}>{label}</option>)}
       </select>
       {!archived&&<button className="rt-primary" disabled={locked} onClick={()=>review(blank('knowledge'))}>新建资源</button>}
      </div>
      {list.error?<p role="alert">{list.error}</p>:!list.data?<p>正在加载资源…</p>:<>
       {!list.data.items.length&&<p>暂无资源。</p>}
       {list.data.items.map(item=><article key={item.resourceId} className="rs-item">
        <div><ResourceSummary item={item}/></div>
        <div className="rt-row">
         {!archived&&<>
          <button disabled={busy} onClick={()=>show(item.resourceId,item.revision)}>查看</button>
          <FileButton download={download} item={item}/>
          {item.canEdit&&<button disabled={locked} onClick={()=>void loadEditor(item)}>编辑</button>}
         </>}
         {item.canEdit&&<button disabled={locked} onClick={()=>{
          if(archived||window.confirm('归档后旧版本挂载将失效，确认归档“'+item.title+'”？'))
           void run('send',{kind:archived?'resourceRestore':'resourceArchive',
            resourceId:item.resourceId,body:{expectedRevision:item.revision}});
         }}>{archived?'恢复':'归档'}</button>}
        </div>
       </article>)}
       <Pagination data={list.data} change={paginate}/>
      </>}
     </>}
   </>}
  </>}
 </dialog>;
}
