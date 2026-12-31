import {useEffect,useRef,useState} from 'react';
import {fragmentsSchema,resourcePath,resourceSchema,type Resource} from '../../shared/resource-api.ts';
import {searchResultSchema,type SearchMode} from '../../shared/resource-search.ts';
import {errorMessage} from './client.ts';
import {displayTime} from './Forms';
import {Pagination} from './Learning';
import {downloadResource,fileBytes} from './resource-transfers.ts';
import {AvatarChoice,kinds,type Session,useAuthorized} from './ResourceChoices';

const statusText={ready:'就绪',failed:'解析失败',ocr:'待文字识别',unsupported:'暂不支持解析',media:'媒体原件'};
export function ResourceSummary({item}:{item:Resource}){
 return <>
  <h3>{item.title}</h3>
  <small>{kinds[item.kind]} · 版本 {item.revision} · {displayTime(item.updatedAt)}{item.published?' · 已发布':''}</small>
  {item.file&&<small>{item.file.name} · {fileBytes(item.file.size)}</small>}
  {item.archived?<small>已归档</small>:<>
   <small>{statusText[item.status]}{item.indexed?' · '+item.fragmentCount+' 个片段':''}</small>
   {!item.available&&<small className="rs-unavailable">{item.kind==='skill'&&item.published
    ?'暂不可挂载，请核对库版本和当前审核规则，复核技能包后重新发布'
    :'暂不可挂载，请核对原件状态和库版本'}</small>}
  </>}
 </>;
}
// The list is revalidated every heartbeat. A download belongs to the open
// dialog and session, so a refreshed row cannot cancel a long transfer.
export function useDownload(session:Session){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=useRef<AbortController|undefined>(undefined);
 useEffect(()=>()=>active.current?.abort(),[]);
 async function run(item:Resource){
  if(!item.file||busy)return;
  const controller=new AbortController();
  active.current=controller;setBusy(true);setError('');
  try{
   await downloadResource(session.me,item,item.file,controller.signal);
  }catch(e){if(!controller.signal.aborted)setError(errorMessage(e))}
  finally{setBusy(false)}
 }
 return {busy,error,run,cancel:()=>{active.current?.abort();setError('')}};
}
type Download=ReturnType<typeof useDownload>;
export function FileButton({item,download}:{item:Resource;download:Download}){
 if(!item.file||item.archived||!item.available&&!item.canEdit)return null;
 return <button disabled={download.busy} onClick={()=>void download.run(item)}>下载原件</button>;
}
export function ResourceDetail({session,id,revision,back,edit,download}:{session:Session;id:string;revision:number;back:()=>void;edit:(item:Resource)=>void;download:Download}){
 const [page,change]=useState(1);
 const path=resourcePath+'/'+id;
 const {data:item,error}=useAuthorized(session,path,resourceSchema);
 const changed=item&&item.revision!==revision;
 const fragments=useAuthorized(session,item?.available&&!changed&&item.fragmentCount>0?
  path+'/fragments?page='+page+'&pageSize=10&revision='+item.revision:undefined,fragmentsSchema);
 return <>
  <button onClick={back}>返回列表</button>
  {error&&<p role="alert">{error}</p>}
  {changed?<p role="alert">所选版本已变化，请返回列表核对最新版本。</p>:item?<div className="rs-detail">
   <ResourceSummary item={item}/>
   {item.library&&<small>知识库版本 {item.library.revision} · {item.library.libraryId}</small>}
   {item.runId&&<small>关联实验 {item.runId}</small>}
   {item.file&&<small>SHA-256　{item.file.sha256}</small>}
   {item.indexedAt&&<small>索引授权时间 {displayTime(item.indexedAt)}</small>}
   {item.parser&&<small>解析器 {item.parser}</small>}
   {item.text&&<p className="rt-copy">{item.text}</p>}
   <div className="rt-row">
    {item.canEdit&&<button onClick={()=>edit(item)}>编辑</button>}
    <FileButton download={download} item={item}/>
   </div>
   {fragments.error&&<p role="alert">{fragments.error}</p>}
   {fragments.data&&<>
    {fragments.data.items.map((f,i)=><article key={i}><strong>{f.location}</strong><p className="rt-copy">{f.text}</p></article>)}
    <Pagination data={fragments.data} change={change}/>
   </>}
  </div>:!error&&<p>正在核对访问权限…</p>}
 </>;
}

const modes={hybrid:'混合',text:'全文',vector:'向量'};
export function ResourceSearch({session,open}:{session:Session;open:(id:string,revision:number)=>void}){
 const [query,setQuery]=useState(''),[mode,setMode]=useState<SearchMode>('hybrid');
 const [limited,scope]=useState(false),[avatarId,select]=useState('');
 const [submitted,search]=useState<{path:string;number:number}>();
 const {data,error}=useAuthorized({...session,tick:session.tick+(submitted?.number??0)},submitted?.path,searchResultSchema);
 function submit(){
  const params=new URLSearchParams({q:query.trim(),mode,limit:'10'});
  if(limited)params.set('avatarId',avatarId);
  search({path:resourcePath+'/search?'+params,number:(submitted?.number??0)+1});
 }
 return <>
  <div className="rs-fields">
   <label>检索内容<input type="search" aria-label="检索内容" value={query} maxLength={120}
    onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
     if(e.key==='Enter'&&!e.nativeEvent.isComposing&&query.trim()&&(!limited||avatarId))submit();
    }}/></label>
   <label>检索方式<select value={mode} onChange={e=>{setMode(e.target.value as SearchMode);search(undefined)}}>
    {(['hybrid','text','vector'] as const).map(m=><option key={m} value={m}>{modes[m]}</option>)}
   </select></label>
   {session.me.role!=='管理端'&&<label className="rs-check"><input type="checkbox" checked={limited}
    onChange={e=>{scope(e.target.checked);search(undefined)}}/>仅检索指定分身已挂载的版本</label>}
   {limited&&<AvatarChoice session={session} value={avatarId} change={id=>{select(id);search(undefined)}}/>}
  </div>
  <button className="rt-primary" disabled={!query.trim()||limited&&!avatarId} onClick={submit}>开始检索</button>
  {error&&<p role="alert">{error}</p>}
  {submitted&&!data&&!error&&<p role="status">正在检索…</p>}
  {data&&<>
   <small>{modes[data.mode]}检索 · {data.items.length} 条引文{data.vectorModel?' · '+data.vectorModel:''}</small>
   {data.degraded.length>0&&<p role="status">本次未使用{data.degraded.map(m=>modes[m]).join('、')}检索。</p>}
   {data.items.map((hit,i)=><article key={i}>
    <h3>{hit.title}</h3>
    <small>版本 {hit.revision} · {hit.location}</small>
    <p className="rt-copy">{hit.text}</p>
    <button onClick={()=>open(hit.resourceId,hit.revision)}>查看来源</button>
   </article>)}
  </>}
 </>;
}
