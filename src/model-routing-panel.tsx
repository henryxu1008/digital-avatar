import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {routingFor,routingScenes,saveRouting,resolveModelRoute,routingReferenceIssues,pruneRoutingReferences} from './model-routing';
import type {ModelRouting} from './model-routing';
import {configuredModel,isLocalConnection,modelConnection} from './model-connection';
import {canManageAdminPage} from './admin-roles';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function ModelRoutingPanel({store,user,setStore,notify,page,onModels}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;page:string;onModels:()=>void}){
 const [draft,setDraft]=useState<ModelRouting>(()=>structuredClone(routingFor(store)));
 const baseline=useRef(JSON.stringify(routingFor(store)));
 const [tab,setTab]=useState<'courses'|'products'>('courses'),[query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[pageNo,setPageNo]=useState(1);
 const [editing,setEditing]=useState<{id:string;name:string;model:number;sensitive:boolean}|null>(null),[backup,setBackup]=useState('');
 const [testUser,setTestUser]=useState(()=>store.users.find(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role))?.id||''),[testCourse,setTestCourse]=useState(''),[testScene,setTestScene]=useState<typeof routingScenes[number]>('课堂答疑'),[result,setResult]=useState('');
 const [userQuery,setUserQuery]=useState(''),[userLimit,setUserLimit]=useState(20);
 const [testUserQuery,setTestUserQuery]=useState(''),[testCourseQuery,setTestCourseQuery]=useState('');
 const savedSnapshot=JSON.stringify([routingFor(store),store.models,store.courses.map(c=>[c.id,c.classId]),store.classes,store.users]);
 useEffect(()=>{setResult('')},[savedSnapshot]);
 const dirty=JSON.stringify(draft)!==baseline.current,conflict=JSON.stringify(routingFor(store))!==baseline.current;
 const issues=routingReferenceIssues(store,draft),failover=draft.failover||{enabled:false,modelIds:[],timeoutSeconds:30,platformProducts:false};
 const models=store.models.filter(m=>m.enabled&&configuredModel(m));
 const blockedSensitive=draft.sensitiveCourseIds.filter(id=>store.courses.some(c=>c.id===id)&&routingScenes.some(scene=>{
  const modelId=draft.courseModels?.[id]??draft.scenes[scene]??draft.defaultModelId;
  const model=models.find(m=>m.id===modelId);
  return !model||!isLocalConnection(modelConnection(model));
 }));
 const patch=(p:Partial<ModelRouting>)=>setDraft(d=>({...d,...p}));
 const setFail=(p:Partial<typeof failover>)=>patch({failover:{...failover,...p}});
 const closeEdit=()=>setEditing(null),dialog=useDialogKeyboard(!!editing,closeEdit);
 const options=<><option value="">{tab==='courses'?'继承场景 / 默认配置':'使用商品绑定模型'}</option>{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</>;
 const eligibleUsers=store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role));
 const matchingUsers=eligibleUsers.filter(u=>[u.name,u.id].join(' ').toLowerCase().includes(userQuery.trim().toLowerCase()));
 const testUsers=eligibleUsers.filter(u=>u.id===testUser||[u.name,u.id].join(' ').toLowerCase().includes(testUserQuery.trim().toLowerCase()));
 const testCourses=store.courses.filter(c=>String(c.id)===testCourse||[c.name,String(c.id)].join(' ').toLowerCase().includes(testCourseQuery.trim().toLowerCase()));
 const rows=(tab==='courses'?store.courses.map(c=>({id:String(c.id),name:c.name,model:draft.courseModels?.[c.id]||0,sensitive:draft.sensitiveCourseIds.includes(c.id)})):
  (store.platformServices||[]).map(p=>({id:p.id,name:p.name,model:draft.productModels?.[p.id]||0,sensitive:false})));
 const filtered=rows.filter(r=>r.name.toLowerCase().includes(query.trim().toLowerCase())&&(filter==='all'||filter==='custom'&&r.model>0||filter==='default'&&!r.model||filter==='sensitive'&&r.sensitive));
 const pages=Math.max(1,Math.ceil(filtered.length/10)),currentPage=Math.min(pageNo,pages);
 function reset(){const value=structuredClone(routingFor(store));baseline.current=JSON.stringify(value);setDraft(value);setResult('');setBackup('')}
 function save(){
  if(conflict||issues.length||failover.enabled&&!failover.modelIds.length)return;
  if(draft.defaultModelId!==routingFor(store).defaultModelId){
   const inherited=store.courses.filter(c=>!draft.courseModels?.[c.id]).length;
   if(!window.confirm('更改默认模型可能影响 '+inherited+' 门未单独指定模型的课程。确定保存？'))return;
  }
  const next=saveRouting(store,user,draft,'场景路由');if(next===store){notify('保存失败，请检查模型及授权配置。');return}
  baseline.current=JSON.stringify(routingFor(next));setDraft(structuredClone(routingFor(next)));setStore(next);setResult('');notify('模型分配已保存。');
 }
 const editingExists=!!editing&&rows.some(r=>r.id===editing.id);
 const editingModel=!editing?.model?undefined:models.find(m=>m.id===editing.model);
 const editingValid=editingExists&&(!editing?.model||!!editingModel)&&(!editing?.sensitive||!editing.model||isLocalConnection(modelConnection(editingModel||{provider:''})));
 function applyRow(){if(!editing||!editingValid)return;const map:Record<string,number>={...(tab==='courses'?draft.courseModels:draft.productModels)};
  if(editing.model)map[editing.id]=editing.model;else delete map[editing.id];
  if(tab==='courses'){const ids=draft.sensitiveCourseIds.filter(id=>id!==+editing.id);if(editing.sensitive)ids.push(+editing.id);patch({courseModels:map,sensitiveCourseIds:ids})}
  else patch({productModels:map});closeEdit();
 }
 function move(i:number,delta:number){const ids=[...failover.modelIds];[ids[i],ids[i+delta]]=[ids[i+delta],ids[i]];setFail({modelIds:ids})}
 function check(){const u=eligibleUsers.find(u=>u.id===testUser);if(!u||testCourse&&!store.courses.some(c=>c.id===+testCourse)){setResult('请选择有效用户和课程。');return}const r=resolveModelRoute(store,u,testScene,testCourse?+testCourse:undefined);setResult(r.error||('配置命中 · '+(store.models.find(m=>m.id===r.modelId)?.name||'')+' · '+(r.local?'本地':'外部')))}
 if(page==='本地模型')return <section className="table-wrap"><h2>本地模型</h2><p>本地模型已统一在模型目录中管理。</p>{canManageAdminPage(store,user,'模型管理')&&<button onClick={onModels}>前往模型目录</button>}</section>;
 return <section className="table-wrap model-allocation"><div className="course-list-toolbar"><div><h2>模型分配</h2><p className="muted">设置默认模型、文本故障切换和特殊课程或平台商品的模型。</p></div>
 <div className="actions">{(dirty||conflict)&&<button onClick={reset}>重置修改</button>}<button className="primary" disabled={!dirty||conflict||!!issues.length||failover.enabled&&!failover.modelIds.length} onClick={save}>保存配置</button></div></div>
 {conflict&&<p role="alert">配置已在其他页面更新，请重置后重新修改。</p>}
 {!!issues.length&&<div role="alert"><ul>{issues.map(i=><li key={i}>{i}</li>)}</ul><button onClick={()=>{if(window.confirm('移除失效引用后，部分课程或商品可能恢复继承，备用切换也可能关闭。仅修改草稿，是否继续？'))setDraft(d=>pruneRoutingReferences(store,d))}}>从草稿移除失效引用</button></div>}
 <section className="training-table"><h3>默认模型</h3><label className="field">文本默认模型<select value={draft.defaultModelId||''} onChange={e=>patch({defaultModelId:+e.target.value||undefined})}><option value="">请选择默认模型</option>{draft.defaultModelId&&!models.some(m=>m.id===draft.defaultModelId)&&<option value={draft.defaultModelId}>已失效模型</option>}{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>
 <p className="muted">未单独指定且无场景配置的课程使用默认模型。平台商品优先使用商品绑定的模型。</p>
 {!models.length&&<p role="status">暂无可用文本模型。{canManageAdminPage(store,user,'模型管理')&&<button onClick={onModels}>前往模型目录</button>}</p>}</section>
 <section className="training-table"><label className="source"><input type="checkbox" checked={failover.enabled} onChange={e=>setFail({enabled:e.target.checked})}/>启用文本故障自动切换</label>
 <p className="muted">连接失败、超时、限流或服务端异常时依次尝试备用模型。超时请求可能已产生费用。</p>
 {failover.enabled&&<><p>主模型使用当前分配结果，备用模型按以下顺序尝试。</p>
 {!failover.modelIds.length&&<p role="alert">请添加至少一个备用模型后保存。</p>}
 {failover.modelIds.map((id,i)=><div className="course-list-toolbar" key={id}><span>{i+1}. {store.models.find(m=>m.id===id)?.name||'已失效模型'}</span><div className="actions"><button disabled={i===0} onClick={()=>move(i,-1)}>上移</button><button disabled={i===failover.modelIds.length-1} onClick={()=>move(i,1)}>下移</button><button onClick={()=>setFail({modelIds:failover.modelIds.filter(x=>x!==id)})}>移除</button></div></div>)}
 {failover.modelIds.length<3&&<div className="course-filters"><select aria-label="添加备用模型" value={backup} onChange={e=>setBackup(e.target.value)}><option value="">选择备用模型</option>{models.filter(m=>!failover.modelIds.includes(m.id)).map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
 <button disabled={!backup||!models.some(m=>m.id===+backup)||failover.modelIds.includes(+backup)} onClick={()=>{setFail({modelIds:[...failover.modelIds,+backup]});setBackup('')}}>添加备用</button></div>}
 <small className="muted">最多设置 3 个备用。与当前主模型相同的备用会自动跳过。</small>
 <label className="field">单次等待时间<select value={failover.timeoutSeconds} onChange={e=>setFail({timeoutSeconds:+e.target.value})}>{[15,30,60].map(n=><option key={n} value={n}>{n} 秒</option>)}</select></label>
 <label className="source"><input type="checkbox" checked={failover.platformProducts} onChange={e=>setFail({platformProducts:e.target.checked})}/>允许平台商品使用备用模型</label><small className="muted">可能改变回答效果。课程服务按课程策略切换，敏感课程仅使用本地模型，个人广场商品不自动切换。</small></>}</section>
 <section className="training-table"><h3>特殊分配</h3><div className="actions">{(['courses','products'] as const).map(t=><button key={t} className={tab===t?'primary':''} onClick={()=>{setTab(t);setQuery('');setFilter('all');setPageNo(1)}}>{t==='courses'?'课程':'平台商品'}</button>)}</div>
 <div className="course-filters"><input aria-label="搜索分配对象" placeholder={tab==='courses'?'搜索课程':'搜索商品'} value={query} onChange={e=>{setQuery(e.target.value);setPageNo(1)}}/><select aria-label="分配状态" value={filter} onChange={e=>{setFilter(e.target.value);setPageNo(1)}}><option value="all">全部状态</option><option value="custom">单独指定</option><option value="default">继承配置</option>{tab==='courses'&&<option value="sensitive">敏感课程</option>}</select></div>
 <div className="table-wrap"><table><thead><tr><th>名称</th><th>使用模型</th><th>分配方式</th><th>操作</th></tr></thead><tbody>{filtered.slice((currentPage-1)*10,currentPage*10).map(r=><tr key={r.id}><td>{r.name}{r.sensitive&&<small className="muted"> · 仅本地</small>}</td><td>{r.model?(store.models.find(m=>m.id===r.model)?.name||'模型已失效'):tab==='courses'?'继承场景 / 默认':'商品绑定模型'}</td><td>{r.model?'单独指定':'继承配置'}</td><td><div className="actions"><button onClick={()=>setEditing(r)}>设置</button>{!!r.model&&<button onClick={()=>{const map:Record<string,number>={...(tab==='courses'?draft.courseModels:draft.productModels)};delete map[r.id];patch(tab==='courses'?{courseModels:map}:{productModels:map})}}>恢复继承</button>}</div></td></tr>)}</tbody></table></div>
 {!filtered.length&&<p className="muted">暂无匹配记录。</p>}<div className="points-pagination">共 {filtered.length} 条 {pages>1&&<><button disabled={currentPage===1} onClick={()=>setPageNo(currentPage-1)}>上一页</button><span>{currentPage}/{pages}</span><button disabled={currentPage===pages} onClick={()=>setPageNo(currentPage+1)}>下一页</button></>}</div></section>
 <details className="training-table"><summary>教学场景设置</summary><p className="muted">课程单独指定优先于场景设置，场景未指定时使用默认模型。</p>{routingScenes.map(scene=><label className="field" key={scene}>{scene}<select value={draft.scenes[scene]||''} onChange={e=>{const scenes={...draft.scenes};if(e.target.value)scenes[scene]=+e.target.value;else delete scenes[scene];patch({scenes})}}>{options}</select></label>)}</details>
 <details className="training-table"><summary>安全与调用限制</summary><p className="muted">敏感课程在上方课程分配中设置，只允许本地模型。</p>
 {!!blockedSensitive.length&&<p role="alert">有 {blockedSensitive.length} 门敏感课程的部分场景未配置本地模型，调用时将被拒绝。请在课程设置中指定本地模型。</p>}
 <label className="source"><input type="checkbox" checked={!!draft.allowCourseWebSearch} onChange={e=>patch({allowCourseWebSearch:e.target.checked})}/>允许课程助教联网检索</label><p className="muted">实际检索服务仍需接入，敏感课程始终禁止联网检索。</p>
 <label className="source"><input type="checkbox" checked={draft.restrictUsers} onChange={e=>patch({restrictUsers:e.target.checked})}/>启用调用用户白名单</label>
 {draft.restrictUsers&&<><p className="muted">已选择 {draft.allowedUserIds.length} 人。可直接移除已选用户。</p>
 <div className="actions">{draft.allowedUserIds.map(id=><button key={id} onClick={()=>patch({allowedUserIds:draft.allowedUserIds.filter(x=>x!==id)})} aria-label={'移除白名单用户 '+id}>{eligibleUsers.find(u=>u.id===id)?.name||id} · {id} ×</button>)}</div>
 <input aria-label="搜索白名单用户" placeholder="搜索姓名或账号" value={userQuery} onChange={e=>{setUserQuery(e.target.value);setUserLimit(20)}}/>{matchingUsers.slice(0,userLimit).map(u=><label className="source" key={u.id}><input type="checkbox" checked={draft.allowedUserIds.includes(u.id)} onChange={e=>patch({allowedUserIds:e.target.checked?[...draft.allowedUserIds,u.id]:draft.allowedUserIds.filter(id=>id!==u.id)})}/>{u.name} · {u.id}</label>)}
 {!matchingUsers.length&&<p className="muted">没有匹配用户。</p>}{matchingUsers.length>userLimit&&<button onClick={()=>setUserLimit(n=>n+20)}>显示更多用户</button>}</>}</details>
 <details className="training-table"><summary>检查已保存的配置</summary><p className="muted">验证已保存配置的路由命中，不发送模型请求。请先保存草稿修改。</p>
 <div className="course-filters"><input aria-label="搜索测试用户" placeholder="搜索用户" value={testUserQuery} onChange={e=>setTestUserQuery(e.target.value)}/>
 <select aria-label="测试用户" value={eligibleUsers.some(u=>u.id===testUser)?testUser:''} onChange={e=>{setTestUser(e.target.value);setResult('')}}><option value="">选择用户</option>{testUsers.map(u=><option key={u.id} value={u.id}>{u.name} · {u.id}</option>)}</select>
 <input aria-label="搜索测试课程" placeholder="搜索课程" value={testCourseQuery} onChange={e=>setTestCourseQuery(e.target.value)}/>
 <select aria-label="测试课程" value={store.courses.some(c=>String(c.id)===testCourse)?testCourse:''} onChange={e=>{setTestCourse(e.target.value);setResult('')}}><option value="">无课程</option>{testCourses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
 <select aria-label="测试场景" value={testScene} onChange={e=>{setTestScene(e.target.value as typeof testScene);setResult('')}}>{routingScenes.map(s=><option key={s}>{s}</option>)}</select><button disabled={!eligibleUsers.some(u=>u.id===testUser)||!!testCourse&&!store.courses.some(c=>c.id===+testCourse)} onClick={check}>验证路由</button></div>{result&&<p role="status">{result}</p>}</details>
 {editing&&<div className="overlay" onClick={closeEdit}><div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label="设置模型分配" onClick={e=>e.stopPropagation()}><h2>设置 · {editing.name}</h2><label className="field">指定模型<select value={editing.model||''} onChange={e=>setEditing({...editing,model:+e.target.value})}>{options}</select></label>{tab==='courses'&&<label className="source"><input type="checkbox" checked={editing.sensitive} onChange={e=>setEditing({...editing,sensitive:e.target.checked})}/>敏感课程仅使用本地模型</label>}
 {editing.sensitive&&editing.model===0&&<p className="muted">继承的场景或默认模型须为本地接口，否则该课程调用会被拒绝。</p>}
 {!editingExists&&<p role="alert">分配对象已删除，请关闭窗口。</p>}
 {!!editing.model&&!editingModel&&<p role="alert">所选模型已失效，请重新选择。</p>}
 {editing.sensitive&&editing.model>0&&!isLocalConnection(modelConnection(editingModel||{provider:''}))&&<p role="alert">敏感课程指定的模型必须为本地接口。</p>}
 <div className="modal-actions"><button onClick={closeEdit}>取消</button><button className="primary" onClick={applyRow} disabled={!editingValid}>应用到草稿</button></div></div></div>}
 </section>
}
