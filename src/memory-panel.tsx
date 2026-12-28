import {useEffect,useMemo,useState} from 'react';
import {useResourceSearch} from './note-reader';
import {useMemoryPage} from './memory-reader';
import {ArtifactReadStatus} from './studio-run-history';
import {persistResourceEdit} from './local-persistence';
import {useMemoryDialog} from './memory-dialog';
import type {Store,User} from './identity';
import {courseIds} from './identity';
import {reviewRows} from './study-review';
import {sensitiveMemory,memoriesFor,matchesMemoryText,editMemoryContent,removeMemory,avatarMemoryEnabled,courseMemoryEnabled,memoryConversationSources,setAvatarMemoryEnabled,setCourseMemoryEnabled,saveMemory,syncCourseLearningMemories} from './avatar-memory';
type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
const PAGE=10;
export function MemoryPanel({store,user,setStore,notify}:Props){
 const [saving,setSaving]=useState(false);
 const [pendingSwitch,setPendingSwitch]=useState<{key:string;enabled:boolean}>();
 const avatars=store.personal[user.id]?.avatars||[],courses=store.courses.filter(c=>courseIds(store,user).includes(c.id)),memories=memoriesFor(store,user);
 const [scope,setScope]=useState('全部'),[target,setTarget]=useState('全部'),[query,setQuery]=useState(''),[targetQuery,setTargetQuery]=useState(''),[page,setPage]=useState(1),[draft,setDraft]=useState<{id:string;title:string;content:string;originalTitle:string;originalContent:string;updatedAt:string}|null>(null),[deleting,setDeleting]=useState<string|null>(null);
 const [creating,setCreating]=useState<{scope:'用户级'|'分身级';avatarId:number;title:string;content:string}|null>(null);
 const creatingSensitive=!!creating&&sensitiveMemory(creating.title+' '+creating.content);const editingSensitive=!!draft&&sensitiveMemory(draft.title+' '+draft.content);
 const enabledAvatars=avatars.filter(a=>avatarMemoryEnabled(store,user,a.id));
 const targetKey=(m:typeof memories[number])=>m.courseId!==undefined?'course:'+m.courseId:m.avatarId!==undefined?'avatar:'+m.avatarId:'user';
 const targetName=(m:typeof memories[number])=>m.courseId!==undefined?(courses.find(c=>c.id===m.courseId)?.name||'原课程已失效'):m.avatarId!==undefined?(avatars.find(a=>a.id===m.avatarId)?.name||'原分身已删除'):'本人已启用记忆的分身';
 const courseEvidence=new Map<number,ReturnType<typeof reviewRows>>();const activeCourseRows=(cid:number)=>{if(!courseEvidence.has(cid))courseEvidence.set(cid,reviewRows(store,user,user.id,[cid]));return courseEvidence.get(cid)!};
 const inactiveReason=(m:typeof memories[number])=>{
 if(!m.enabled)return '历史记录已停用';
 if(m.avatarId!==undefined&&!avatars.some(a=>a.id===m.avatarId))return '原分身已删除';
 if(m.courseId!==undefined&&!courses.some(c=>c.id===m.courseId))return '课程授权已失效';
 if(m.scope==='会话级'&&store.personal[user.id]?.memorySessions?.[String(m.avatarId)]!==m.sessionId&&!store.marketConversations?.some(c=>c.id===m.sessionId&&c.principalId===user.id&&!c.archivedAt))return '原会话已结束';
 if(m.courseId!==undefined&&m.source==='学习记录'&&!activeCourseRows(m.courseId).some(r=>r.point===(m.learningPoint||m.content.replace(/^需复习：/,''))&&r.status!=='已通过自测'))return '当前无待巩固依据';
 if(m.courseId!==undefined?!courseMemoryEnabled(store,user,m.courseId):m.avatarId!==undefined?!avatarMemoryEnabled(store,user,m.avatarId):!avatars.some(a=>avatarMemoryEnabled(store,user,a.id)))return '记忆权限未开启';
 if(m.suppressed)return '等待下次学习同步';
 return '';
 };
 const options=[...new Map(memories.map(m=>[targetKey(m),targetName(m)])).entries()];const shownOptions=options.filter(([key,name])=>key===target||name.toLowerCase().includes(targetQuery.trim().toLowerCase()));
 useEffect(()=>{if(target!=='全部'&&!options.some(([key])=>key===target)){setTarget('全部');setPage(1)}},[target,options.map(([key])=>key).join('|')]);
 const candidates=useMemo(()=>memories.filter(m=>(scope==='全部'||m.scope===scope)&&(target==='全部'||target===targetKey(m))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),[memories,scope,target]);
 const search=useResourceSearch(store,candidates,query);
 const filtered=query.trim()?candidates.filter(m=>search.matches?.has(m.id)):candidates;
 const pages=Math.max(1,Math.ceil(filtered.length/PAGE)),current=Math.min(page,pages),editing=memories.find(m=>m.id===draft?.id),removed=memories.find(m=>m.id===deleting);
 const pageRead=useMemoryPage(store,user,filtered.slice((current-1)*PAGE,current*PAGE));
 const hasFilters=scope!=='全部'||target!=='全部'||!!query.trim()||!!targetQuery.trim();
 const clearFilters=()=>{setScope('全部');setTarget('全部');setQuery('');setTargetQuery('');setPage(1)};
 useEffect(()=>{if(page>pages)setPage(pages)},[page,pages]);
 const dirty=!!draft&&(draft.title.trim()!==draft.originalTitle||draft.content.trim()!==draft.originalContent);const stale=!!draft&&!!editing&&(editing.updatedAt!==draft.updatedAt||editing.title!==draft.originalTitle||!matchesMemoryText(editing,draft.originalContent));
 const closeEdit=()=>{if(!dirty||window.confirm('尚有未保存的修改，确认放弃？'))setDraft(null)};
 useEffect(()=>{if(draft&&!editing){setDraft(null);notify('该记忆已不存在或权限已失效')}if(deleting&&!removed){setDeleting(null);notify('该记忆已不存在或权限已失效')}},[draft?.id,editing?.id,deleting,removed?.id]);
 useMemoryDialog(creating?'create':draft&&editing?'edit:'+draft.id:deleting&&removed?'delete:'+deleting:'',()=>{if(saving)return;if(creating)closeCreate();else if(draft)closeEdit();else setDeleting(null)});
 function closeCreate(){if(!creating||!creating.title.trim()&&!creating.content.trim()||window.confirm('放弃尚未保存的记忆？'))setCreating(null)}
 const commit=async(next:Store,msg:string)=>{
  if(saving)return false;
  if(next===store){notify('操作未保存，请检查当前记录及填写内容');return false}
  setSaving(true);
  try{
   const compact=await persistResourceEdit(next,store);
   setStore(compact);notify(msg);return true;
  }catch(e){notify(e instanceof Error?e.message:'操作未保存，请检查当前记录及填写内容');return false}
  finally{setSaving(false)}
 };
 const changeSwitch=async(key:string,enabled:boolean,next:Store,msg:string)=>{
  if(saving||next===store)return;
  setPendingSwitch({key,enabled});
  try{await commit(next,msg)}finally{setPendingSwitch(undefined)}
 };
 return <div className="memory-workspace" aria-busy={saving} onClickCapture={e=>{if(saving){e.preventDefault();e.stopPropagation()}}}>
 <section className="memory-settings-panel"><div className="memory-settings-head"><div><h2>记忆设置</h2><p>按分身或课程开启记忆。关闭后保留记录并停止召回。</p></div><button className="primary" disabled={saving||!enabledAvatars.length} onClick={()=>setCreating({scope:'分身级',avatarId:enabledAvatars[0].id,title:'',content:''})}>新增记忆</button></div>
 {!enabledAvatars.length&&<p className="muted">请先启用一个个人分身的记忆，随后可手动新增记忆。</p>}
 {avatars.length>0&&<div className="memory-setting-list">{avatars.map(a=><div className="memory-setting-item" key={a.id}><div><b>{a.name}</b><small>个人分身</small></div><label><input type="checkbox" role="switch" aria-label={a.name+'记忆'} disabled={saving} checked={pendingSwitch?.key==='avatar:'+a.id?pendingSwitch.enabled:avatarMemoryEnabled(store,user,a.id)} onChange={e=>{const next=setAvatarMemoryEnabled(store,user,a.id,e.target.checked);void changeSwitch('avatar:'+a.id,e.target.checked,next,e.target.checked?'分身记忆已开启':'分身记忆已关闭')}}/>启用</label></div>)}</div>}
 {user.role==='学生端'&&courses.length>0&&<details className="memory-course-settings"><summary>课程学习记忆</summary><div className="memory-setting-list">{courses.map(c=><div className="memory-setting-item" key={c.id}><div><b>{c.name}</b><small>仅关联本人待巩固知识点</small></div><label><input type="checkbox" role="switch" aria-label={c.name+'学习记忆'} disabled={saving} checked={pendingSwitch?.key==='course:'+c.id?pendingSwitch.enabled:courseMemoryEnabled(store,user,c.id)} onChange={e=>{const enabled=e.target.checked;let next=setCourseMemoryEnabled(store,user,c.id,enabled);if(enabled)next=syncCourseLearningMemories(next,user,c.id,reviewRows(next,user,user.id,[c.id]).filter(r=>r.point&&r.status!=='已通过自测').map(r=>({point:r.point!,ref:r.id})));void changeSwitch('course:'+c.id,enabled,next,enabled?'课程记忆已开启':'课程记忆已关闭')}}/>启用</label></div>)}</div></details>}
 <p className="muted">在本人已发布的分身服务会话中，可发送“请记住：我喜欢案例学习”记录偏好。个人记忆仅用于本人分身，启用后会随请求提供给所选模型。</p></section>
 <section className="table-wrap memory-records"><div className="course-list-toolbar"><h2>记忆记录</h2><div className="course-filters"><select aria-label="记忆类型" value={scope} onChange={e=>{setScope(e.target.value);setPage(1)}}><option value="全部">全部类型</option>{['用户级','分身级','会话级'].map(s=><option key={s}>{s}</option>)}</select>{options.length>10&&<input className="memory-target-search" aria-label="搜索关联分身" placeholder="搜索分身名称" value={targetQuery} onChange={e=>setTargetQuery(e.target.value)}/>}<select aria-label="关联分身" value={target} onChange={e=>{setTarget(e.target.value);setPage(1)}}><option value="全部">全部关联对象</option>{shownOptions.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><input aria-label="搜索记忆" placeholder="搜索记忆内容" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></div></div>
 <ArtifactReadStatus {...search}/><ArtifactReadStatus {...pageRead}/><div className="memory-table-scroll"><table><thead><tr><th>记忆内容</th><th>类型</th><th>关联分身</th><th>来源</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{pageRead.rows.map(m=><tr key={m.id}><td><b>{m.title}</b><p className="memory-summary">{m.content}</p>{inactiveReason(m)&&<small className="muted">{inactiveReason(m)} · 不参与召回</small>}</td><td>{m.scope}</td><td>{targetName(m)}</td><td>{m.source||'手动录入'}</td><td>{new Date(m.updatedAt).toLocaleString('zh-CN')}</td><td><div className="actions"><button onClick={()=>setDraft({id:m.id,title:m.title,content:m.content,originalTitle:m.title,originalContent:m.content,updatedAt:m.updatedAt})}>编辑</button><button className="memory-danger" onClick={()=>setDeleting(m.id)}>删除</button></div></td></tr>)}</tbody></table>{!search.loading&&!search.error&&!filtered.length&&<div className="empty"><span role="status">{memories.length?'暂无符合条件的记忆记录':'暂无记忆记录。开启记忆后可手动新增，或在本人分身服务会话中明确要求记住。'}</span>{memories.length>0&&hasFilters&&<div className="memory-empty-actions"><button onClick={clearFilters}>清除筛选</button></div>}</div>}</div><div className="study-pagination"><small>共 {filtered.length} 条记录</small>{pages>1&&<div><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pages}</span><button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</div></section>
 {creating&&<div className="overlay" onClick={closeCreate}><form className="modal memory-modal" role="dialog" aria-modal="true" aria-label="新增记忆" onClick={e=>e.stopPropagation()} onSubmit={async e=>{e.preventDefault();if(!creating)return;const next=saveMemory(store,user,{...creating,avatarId:creating.scope==='分身级'?creating.avatarId:undefined,enabled:true});if(await commit(next,'记忆已新增'))setCreating(null)}}><div className="modal-head"><h2>新增记忆</h2><button type="button" aria-label="关闭新增" onClick={closeCreate}>×</button></div>
 <label className="field">记忆范围<select data-memory-focus value={creating.scope} onChange={e=>setCreating({...creating,scope:e.target.value as '用户级'|'分身级'})}><option>分身级</option><option>用户级</option></select></label>
 {creating.scope==='分身级'&&<label className="field">关联分身<select value={creating.avatarId} onChange={e=>setCreating({...creating,avatarId:Number(e.target.value)})}>{enabledAvatars.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
 <label className="field">记忆标题<input required maxLength={120} readOnly={saving} value={creating.title} placeholder="例如 学习偏好" onChange={e=>setCreating({...creating,title:e.target.value})}/></label>
 <label className="field">记忆内容<textarea required maxLength={4000} rows={4} readOnly={saving} value={creating.content} placeholder="例如 我喜欢通过案例学习" onChange={e=>setCreating({...creating,content:e.target.value})}/></label>
 <p className={creatingSensitive?"memory-warning":"muted"} role={creatingSensitive?"alert":undefined}>{creatingSensitive?"请移除密码、验证码等敏感信息后保存。":"请勿填写密码、验证码等敏感信息。"}</p><div className="modal-actions"><button type="button" onClick={closeCreate}>取消</button><button className="primary" disabled={saving||creatingSensitive||!creating.title.trim()||!creating.content.trim()||!enabledAvatars.length}>保存记忆</button></div></form></div>}
 {draft&&editing&&<div className="overlay" onClick={closeEdit}><form className="modal memory-modal" role="dialog" aria-modal="true" aria-label="编辑记忆" onClick={e=>e.stopPropagation()} onSubmit={async e=>{e.preventDefault();if(!dirty||stale)return;if(await commit(editMemoryContent(store,user,draft.id,draft.title,draft.content),'记忆已更新'))setDraft(null)}}><div className="modal-head"><h2>编辑记忆</h2><button type="button" aria-label="关闭编辑" onClick={closeEdit}>×</button></div><div className="memory-meta"><div><small>记忆类型</small><b>{editing.scope}</b></div><div><small>关联分身</small><b>{targetName(editing)}</b></div><div><small>来源</small><b>{editing.source||'手动录入'}</b></div><div><small>更新时间</small><b>{new Date(editing.updatedAt).toLocaleString('zh-CN')}</b></div>{editing.sourceRef&&<div><small>来源记录</small><span>{(editing.sourceRefs||[editing.sourceRef]).length+' 条'}</span></div>}{editing.sessionId&&<div><small>关联会话</small><span>{store.personal[user.id]?.memorySessions?.[String(editing.avatarId)]===editing.sessionId?"当前会话":"历史会话"}</span></div>}</div>{editing.source==='受控会话提取'&&<details className="memory-source-detail"><summary>原始对话来源</summary>{memoryConversationSources(store,user,editing).map(x=><div key={x.ref}><small>{x.name}</small><p>{x.question}</p></div>)}{!memoryConversationSources(store,user,editing).length&&<p className="muted">原始对话已不可用</p>}</details>}{editing.courseId!==undefined&&editing.source==='学习记录'&&<details className="memory-source-detail"><summary>原始学习记录</summary>{activeCourseRows(editing.courseId).filter(r=>(editing.sourceRefs||[editing.sourceRef]).includes('course:'+editing.courseId+':'+r.id)).map(r=><div key={r.id}><small>{r.source} · {r.sourceTitle} · {r.status}</small><p>{r.title}</p></div>)}{!activeCourseRows(editing.courseId).some(r=>(editing.sourceRefs||[editing.sourceRef]).includes('course:'+editing.courseId+':'+r.id))&&<p className="muted">原始学习记录已不可用或权限已失效</p>}</details>}<label className="field">记忆标题<input data-memory-focus aria-label="记忆标题" required maxLength={120} readOnly={saving} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label className="field">记忆内容<textarea aria-label="记忆内容" required rows={5} maxLength={4000} readOnly={saving} value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})}/></label><p className="muted">修改只影响此记忆，不改变原始对话或考核成绩。</p>{editingSensitive&&<p className="memory-warning" role="alert">请移除密码、验证码等敏感信息后保存。</p>}{stale&&<p className="memory-warning" role="alert">此记录已更新，请关闭后重新编辑，避免覆盖新内容。</p>}<div className="modal-actions"><button type="button" onClick={closeEdit}>取消</button><button className="primary" disabled={saving||editingSensitive||!dirty||stale||!draft.title.trim()||!draft.content.trim()}>保存</button></div></form></div>}
 {removed&&<div className="overlay" onClick={()=>setDeleting(null)}><div className="modal memory-modal" role="dialog" aria-modal="true" aria-label="删除记忆" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>确认删除记忆</h2><button aria-label="关闭删除" onClick={()=>setDeleting(null)}>×</button></div><p>删除「{removed.title}」后，不再参与后续召回。原始对话及学习成绩仍保留；同一已处理来源不会重复生成此记忆。</p><div className="modal-actions"><button data-memory-focus onClick={()=>setDeleting(null)}>取消</button><button className="primary memory-danger-solid" disabled={saving} onClick={async()=>{if(await commit(removeMemory(store,user,removed.id),'记忆已删除'))setDeleting(null)}}>确认删除</button></div></div></div>}
 </div>
}
