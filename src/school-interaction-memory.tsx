import {useCallback,useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {memoryCall} from './memory-client';

type Row={id:string;avatarId:string;avatarName?:string;participantName:string;kind:'普通会话';title:string;content:string;version:number;
 updatedAt:string;sourceRef:string;sourceTurns?:{ref:string;question:string;answer?:string;time:string}[]};
type Page={rows:Row[];total:number;page:number;pageSize:number;version:number;policyEnabled:boolean;enabledSince:string|null};
export function SchoolInteractionMemory({store,user}:{store:Store;user:User}){
 const [page,setPage]=useState(1),[view,setView]=useState<Page>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [query,setQuery]=useState(''),[avatar,setAvatar]=useState(''),[draft,setDraft]=useState<{row:Row;content:string}>(),[deletion,setDeletion]=useState<Row>();
 const pending=useRef<AbortController|null>(null),editing=useRef(false);
 const load=useCallback(async()=>{
  pending.current?.abort();const c=pending.current=new AbortController();
  setView(undefined);setDraft(undefined);setDeletion(undefined);setError('');
  try{const next=await memoryCall<Page>(user,'interaction-list',{page},c.signal);if(!c.signal.aborted)setView(next)}
  catch(e){if(!c.signal.aborted)setError(e instanceof Error?e.message:'无法读取本人互动记忆。')}
 },[page,user.id,user.role,store.school?.school]);
 useEffect(()=>{
  void load();const refresh=()=>{if(!editing.current&&!document.hidden)void load()};
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{pending.current?.abort();window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)};
 },[load]);
 async function mutate(op:string,body:object){
  if(!view||editing.current)return;
  const c=pending.current=new AbortController();editing.current=true;setBusy(true);setError('');
  try{await memoryCall(user,op,body,c.signal);if(!c.signal.aborted)await load()}
  catch(e){if(!c.signal.aborted){setView(undefined);setDraft(undefined);setDeletion(undefined);setError(e instanceof Error?e.message:'操作未确认，请刷新后核对。')}}
  finally{editing.current=false;if(!c.signal.aborted)setBusy(false);else if(pending.current!==c)setBusy(false)}
 }
 const name=(row:Row)=>row.avatarName||store.personal[user.id]?.avatars.find(a=>a.school?.avatarId===row.avatarId)?.name||'个人分身';
 return <section className="table-wrap interaction-memory-panel" aria-label="分身互动记忆">
  <div className="course-list-toolbar"><div><h2>分身互动记忆</h2><p className="memory-records-note">仅整理你与本人分身已结算、未使用附件或已挂载资料的普通会话。课程、小组和市场会话不采集，不额外调用模型。</p></div>
   <div className="course-filters"><select aria-label="按分身筛选本页" value={avatar} onChange={e=>setAvatar(e.target.value)}><option value="">所有分身</option>{[...new Map(view?.rows.map(r=>[r.avatarId,name(r)]))].map(([id,n])=><option value={id} key={id}>{n}</option>)}</select><input aria-label="搜索本页互动记忆" placeholder="搜索本页记忆" value={query} onChange={e=>setQuery(e.target.value)}/></div>
  </div>
  {error&&<p role="alert">{error} <button type="button" onClick={()=>void load()}>重新读取</button></p>}
  {!view&&!error&&<p role="status">正在读取校园互动记忆…</p>}
  {view&&<><div className="semantic-memory-setting"><button type="button" className={'semantic-memory-toggle'+(view.enabledSince?' is-on':'')} role="switch" aria-label="保存本人分身互动记忆" aria-checked={!!view.enabledSince} disabled={busy||!view.policyEnabled&&!view.enabledSince} onClick={()=>void mutate('interaction-consent',{enabled:!view.enabledSince,version:view.version})}><span className="semantic-memory-indicator"/>{view.enabledSince?'已开启互动记忆':'开启互动记忆'}</button><small>{!view.policyEnabled?'管理员未启用互动记忆。':'只从现在开始；关闭会清除已存互动记忆，不影响原会话。'}</small></div>
   <div className="interaction-memory-list">{view.rows.filter(r=>(!avatar||avatar===r.avatarId)&&[name(r),r.title,r.content,r.participantName].join(' ').toLowerCase().includes(query.trim().toLowerCase())).map(r=><article className="interaction-memory-row" key={r.id}><div className="interaction-memory-main"><div className="interaction-memory-heading"><div className="interaction-memory-title"><b>{r.title}</b><span>{r.kind}</span></div><div className="interaction-memory-actions"><button type="button" disabled={busy} onClick={()=>setDraft({row:r,content:r.content})}>编辑</button><button type="button" className="memory-danger" disabled={busy} onClick={()=>setDeletion(r)}>删除</button></div></div><div className="interaction-memory-meta"><span>本人：{r.participantName}</span><span>分身：{name(r)}</span><span>更新于 {new Date(r.updatedAt).toLocaleString('zh-CN')}</span></div><div className="interaction-memory-expand"><details className="interaction-memory-detail"><summary>查看互动记忆</summary><p>{r.content}</p></details><details className="interaction-memory-sources"><summary>查看来源会话</summary>{r.sourceTurns?.map(t=><div key={t.ref}><p><strong>提问：</strong>{t.question}</p><p><strong>分身回复：</strong>{t.answer}</p></div>)}</details></div></div></article>)}</div>
   {!view.rows.length&&<div className="empty">还没有符合当前授权的互动记忆。</div>}<div className="study-pagination"><small>共 {view.total} 条互动记忆</small><button disabled={busy||page<=1} onClick={()=>setPage(p=>p-1)}>上一页</button><button disabled={busy||page*view.pageSize>=view.total} onClick={()=>setPage(p=>p+1)}>下一页</button></div></>}
  {draft&&view&&<div className="overlay"><form className="modal memory-modal" role="dialog" aria-modal="true" aria-label="编辑互动记忆" onSubmit={e=>{e.preventDefault();void mutate('interaction-edit',{id:draft.row.id,version:draft.row.version,content:draft.content.trim()})}}><h2>编辑互动记忆</h2><label className="field">记忆内容<textarea required maxLength={1000} value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})}/></label><p>仅修改记忆，不改写来源会话。</p><div className="modal-actions"><button type="button" onClick={()=>setDraft(undefined)}>取消</button><button className="primary" disabled={busy||!draft.content.trim()}>保存</button></div></form></div>}
  {deletion&&view&&<div className="overlay"><div className="modal memory-modal" role="dialog" aria-label="删除互动记忆" aria-modal="true"><h2>删除互动记忆</h2><p>删除此条记忆不会删除原会话。</p><div className="modal-actions"><button onClick={()=>setDeletion(undefined)}>取消</button><button disabled={busy} className="primary memory-danger-solid" onClick={()=>void mutate('interaction-delete',{id:deletion.id,version:deletion.version})}>确认删除</button></div></div></div>}
 </section>;
}
