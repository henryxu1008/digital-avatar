import {useEffect,useRef,useState} from 'react';
import type {Me} from '../../shared/teaching-api.ts';
import {avatarFieldsSchema,avatarListSchema,avatarPath,avatarSchema,capabilitiesSchema,
 type AvatarCommand,type AvatarList,type PrivateAvatar} from '../../shared/avatar-api.ts';
import {avatarResult,changeEntry,readEntry,type AvatarDraft,type AvatarEntry} from './avatar-journal.ts';
import {AvatarText,downloadText,textOf,TransferPreview} from './AvatarText';
import {errorMessage,request,TeachingError} from './client';
import {displayTime} from './Forms';
import {Pagination} from './Learning';
import './private-avatars.css';

const action={create:'创建',save:'保存',archive:'归档',restore:'恢复'};
const empty={name:'',intro:'',identity:'',values:'',style:'',boundaries:''};
type Props={me:Me;close:()=>void;refresh:()=>void};

export default function PrivateAvatars({me:current,close,refresh}:Props){
 // Board is keyed by school, subject and role. Ordinary polling must not
 // reopen the journal or discard an edit in progress.
 const [me]=useState(current);
 const dialog=useRef<HTMLDialogElement>(null),lifetime=useRef<AbortController>(null);
 const [ready,setReady]=useState(false),[blocked,setBlocked]=useState(false);
 const [entry,setEntry]=useState<AvatarEntry>(),local=useRef<AvatarEntry|undefined>(undefined);
 const [busy,setBusy]=useState(false),working=useRef(false),[saving,setSaving]=useState(false);
 const [notice,setNotice]=useState(''),[error,setError]=useState(''),[retry,setRetry]=useState(false);
 const [latest,setLatest]=useState<PrivateAvatar>(),[conflict,setConflict]=useState(false);
 const [importing,setImporting]=useState(false);
 const [query,setQuery]=useState({page:1,archived:false});
 const [list,setList]=useState<AvatarList>(),[loadError,setLoadError]=useState('');
 const {draft,attempt}=entry??{};
 const browsing=ready&&!draft&&!attempt&&!importing;

 function denied(e:unknown){
  if(!(e instanceof TeachingError)||![401,403].includes(e.status))return false;
  close();refresh();return true;
 }

 useEffect(()=>{
  const controller=new AbortController(),{signal}=controller;
  lifetime.current=controller;
  const node=dialog.current!;
  node.showModal();
  async function start(){
   const capabilities=await request('/capabilities',capabilitiesSchema,me,signal);
   if(signal.aborted)return;
   if(!capabilities.privateAvatars||me.role!==capabilities.role){
    setError('当前身份未开放私人分身。');return;
   }
   try{
    const stored=await readEntry(me);
    if(signal.aborted)return;
    local.current=stored;setEntry(stored);
   }catch{if(!signal.aborted)setBlocked(true)}
   if(!signal.aborted)setReady(true);
  }
  void start().catch(e=>{if(!signal.aborted&&!denied(e))setError(errorMessage(e))});
  return ()=>{controller.abort();node.close()};
 },[me]);

 useEffect(()=>{
  if(!browsing)return;
  const controller=new AbortController(),{signal}=controller;
  setLoadError('');setList(undefined);
  void request(avatarPath+'?page='+query.page+'&pageSize=15&archived='+query.archived,avatarListSchema,me,signal)
   .then(data=>{if(!signal.aborted)setList(data)})
   .catch(e=>{if(!signal.aborted&&!denied(e))setLoadError(errorMessage(e))});
  return ()=>controller.abort();
 },[me,browsing,query]);

 async function persist(value?:Omit<AvatarEntry,'stamp'>){
  const previous=local.current;
  const next=value&&{...value,stamp:crypto.randomUUID()};
  local.current=next;setEntry(next);setSaving(true);
  try{
   await changeEntry(me,previous,next);
   return true;
  }catch{
   setBlocked(true);return false;
  }finally{
   if(local.current===next)setSaving(false);
  }
 }
 function edit(draft:AvatarDraft){
  setNotice('');setError('');void persist({draft});
 }
 function reset(){
  setError('');setNotice('');setLatest(undefined);setConflict(false);setRetry(false);setList(undefined);
 }
 async function compare(avatarId:string,signal:AbortSignal){
  setConflict(true);
  try{
   const remote=await request(avatarPath+'/'+avatarId,avatarSchema,me,signal);
   if(!signal.aborted)setLatest(remote);
  }catch(e){
   if(signal.aborted||denied(e))return;
   setError(e instanceof TeachingError&&e.status===404?'分身已归档或不可用，不能覆盖。可另存为新分身。':errorMessage(e));
  }
 }

 // A retry is enabled only after a receipt lookup returns 404. If the first
 // request is still in flight both attempts share the very same command ID.
 async function run(mode:'send'|'check'|'retry',command?:AvatarCommand){
  const signal=lifetime.current?.signal;
  if(!signal||signal.aborted||working.current||blocked)return;
  const pending=command?{id:crypto.randomUUID(),command}:attempt;
  if(!pending)return;
  working.current=true;setBusy(true);reset();setImporting(false);
  try{
   if(!await persist({attempt:pending,draft})||signal.aborted)return;
   const receipt=await avatarResult(me,pending,mode==='check',signal);
   if(signal.aborted||!await persist())return;
   const cmd=pending.command;
   setQuery({page:1,archived:cmd.kind==='archive'});
   setNotice((cmd.kind==='create'&&cmd.body.source?'导入已核对，同一来源只保留一份':'已提交 · '+action[cmd.kind])+
    ' · 回执版本 '+receipt.revision);
  }catch(e){
   if(signal.aborted||denied(e))return;
   const status=e instanceof TeachingError?e.status:0;
   if(mode==='check'&&status===404){
    setRetry(true);setError('暂未查到回执。可以用原编号重试。');
   }else if(mode!=='check'&&[400,404,409,413,422].includes(status)){
    if(!await persist(draft?{draft}:undefined)||signal.aborted)return;
    setError(errorMessage(e));
    if(draft?.avatarId&&[404,409].includes(status))await compare(draft.avatarId,signal);
   }else setError('提交结果待核对，请联网后查询回执。');
  }finally{working.current=false;setBusy(false)}
 }

 function save(draft:AvatarDraft){
  const parsed=avatarFieldsSchema.safeParse(draft.fields);
  if(!parsed.success){setError('请检查名称与各项文本长度。');return}
  void run('send',draft.avatarId?{kind:'save',avatarId:draft.avatarId,body:{...parsed.data,expectedRevision:draft.revision}}
   :{kind:'create',body:{...parsed.data,expectedRevision:0}});
 }
 function browse(archived:boolean,page=1){
  reset();setQuery({archived,page});
 }
 async function download(item:PrivateAvatar){
  const signal=lifetime.current?.signal;
  if(!signal||signal.aborted)return;
  try{
   const remote=await request(avatarPath+'/'+item.avatarId,avatarSchema,me,signal);
   if(signal.aborted)return;
   if(remote.revision!==item.revision){setError('分身已变化，请先刷新列表再下载。');return}
   downloadText(remote);
  }catch(e){if(!signal.aborted&&!denied(e))setError(errorMessage(e))}
 }
 const locked=busy||blocked;
 return <dialog ref={dialog} className="av-dialog" aria-labelledby="av-title"
  onCancel={e=>{e.preventDefault();close()}}>
  <div className="rt-row rt-end">
   <div><h2 id="av-title">我的分身</h2><small>{me.school} · {me.userId} · {me.role}　仅本人可见</small></div>
   <button onClick={close}>关闭</button>
  </div>
  {notice&&<p role="status">{notice}</p>}
  {error&&<p role="alert">{error}</p>}
  {blocked&&<p role="alert">本机存储不可用或其他标签页已更新草稿。写入已停止，请复制未保存的文字后重新打开。</p>}
  {!ready&&!error&&<p role="status">正在核对当前身份…</p>}
  {attempt?<div>
   <h3>{action[attempt.command.kind]}分身 · {busy?'正在核对':'待核对'}</h3>
   <small>请求编号 {attempt.id}</small>
   {'name' in attempt.command.body&&<AvatarText value={attempt.command.body}/>}
   <div className="rt-row">
    <button disabled={locked} onClick={()=>void run('check')}>核对回执</button>
    {retry&&<button disabled={locked} onClick={()=>void run('retry')}>用原编号重试</button>}
   </div>
  </div>:draft?<>
    <p role="status">{blocked?'草稿未保存':saving?'正在保存本机草稿…':'仅本机草稿 · 待提交'}　{draft.avatarId?'基于版本 '+draft.revision:'新建分身'}</p>
    {conflict&&<div className="av-compare">
     <h3>服务器版本已变化，草稿已保留</h3>
     {latest&&<>
      <p>当前版本 {latest.revision} · {displayTime(latest.updatedAt)}</p>
      <AvatarText value={latest}/>
      <button disabled={locked} onClick={()=>{reset();edit({...draft,revision:latest.revision})}}>已对比，基于最新版本继续编辑</button>
     </>}
     <button disabled={locked} onClick={()=>{reset();edit({fields:draft.fields,revision:0})}}>改为新建分身</button>
    </div>}
    <form onSubmit={e=>{e.preventDefault();if(!conflict&&!locked)save(draft)}}>
     <fieldset disabled={locked}><AvatarText value={draft.fields} change={fields=>edit({...draft,fields})}/></fieldset>
     <div className="rt-row">
      <button className="rt-primary" disabled={locked||conflict||!draft.fields.name.trim()}>保存分身</button>
      <button type="button" disabled={locked} onClick={()=>{reset();void persist()}}>放弃草稿</button>
     </div>
    </form>
   </>:importing?<TransferPreview cancel={()=>setImporting(false)} submit={command=>void run('send',command)}/>:browsing&&<>
    <div className="rt-row">
     <button aria-pressed={!query.archived} onClick={()=>browse(false)}>使用中</button>
     <button aria-pressed={query.archived} onClick={()=>browse(true)}>已归档</button>
     <button onClick={()=>browse(query.archived,query.page)}>刷新列表</button>
    </div>
    {!query.archived&&<div className="rt-row">
     <button className="rt-primary" disabled={locked} onClick={()=>{reset();edit({fields:empty,revision:0})}}>新建分身</button>
     <button disabled={locked} onClick={()=>{reset();setImporting(true)}}>导入本机分身</button>
    </div>}
    {loadError?<p role="alert">{loadError}</p>:!list?<p>正在读取分身…</p>:<>
     {!list.items.length&&<p>{query.archived?'暂无已归档分身。':'暂无分身。保存后可在其他设备查看和编辑。'}</p>}
     {list.items.map(item=><div key={item.avatarId} className="av-row">
      <h3>{item.name}</h3>
      <small>{item.primary?'主分身 · ':''}版本 {item.revision} · {displayTime(item.updatedAt)}</small>
      {item.intro&&<p>{item.intro}</p>}
      {!item.archived&&<details>
       <summary>查看私人文本</summary>
       <AvatarText value={item}/>
       <button onClick={()=>void download(item)}>下载文本副本</button>
      </details>}
      <div className="rt-row">
       {!item.archived&&<button disabled={locked} onClick={()=>{reset();edit({avatarId:item.avatarId,fields:textOf(item),revision:item.revision})}}>编辑</button>}
       <button disabled={locked} onClick={()=>void run('send',{kind:item.archived?'restore':'archive',
        avatarId:item.avatarId,body:{expectedRevision:item.revision}})}>{item.archived?'恢复':'归档'}</button>
      </div>
     </div>)}
     <Pagination data={list} change={page=>browse(query.archived,page)}/>
    </>}
   </>}
 </dialog>;
}
