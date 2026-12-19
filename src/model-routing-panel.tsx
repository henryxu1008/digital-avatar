import {useRef,useState} from 'react';
import type {Store,User} from './identity';
import {routingFor,routingScenes,saveRouting,resolveModelRoute,routingReferenceIssues,pruneRoutingReferences} from './model-routing';
import type {ModelRouting} from './model-routing';
import {modelConnection,isLocalConnection,validConnection,connectionLabels,configuredModel} from './model-connection';
import {canManageAdminPage} from './admin-roles';
export function ModelRoutingPanel({store,user,setStore,notify,page,onModels}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;page:string;onModels:()=>void}){
 const [draft,setDraft]=useState<ModelRouting>(()=>structuredClone(routingFor(store))),[testUser,setTestUser]=useState(()=>store.users.find(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role))?.id||''),[testCourse,setTestCourse]=useState(''),[testScene,setTestScene]=useState<typeof routingScenes[number]>('课堂答疑'),[result,setResult]=useState('');
 const baseline=useRef(JSON.stringify(routingFor(store)));
 const dirty=JSON.stringify(draft)!==baseline.current,conflict=JSON.stringify(routingFor(store))!==baseline.current;
 const issues=routingReferenceIssues(store,draft);
 const referencedIds=new Set([draft.defaultModelId,...Object.values(draft.scenes)]);
 const modelOptions=<><option value="">未配置</option>{store.models.filter(m=>m.enabled&&configuredModel(m)||referencedIds.has(m.id)).map(m=><option key={m.id} value={m.id} disabled={!m.enabled||!configuredModel(m)}>{m.provider} · {m.name}{!m.enabled?'（已停用）':!configuredModel(m)?'（待配置）':''}</option>)}{[...referencedIds].filter(id=>id!==undefined&&!store.models.some(m=>m.id===id)).map(id=><option key={id} value={id} disabled>已删除模型 · {id}</option>)}</>;
 const patch=(p:Partial<ModelRouting>)=>setDraft(d=>({...d,...p}));
 function reset(){const value=structuredClone(routingFor(store));baseline.current=JSON.stringify(value);setDraft(value);setResult('')}
 function save(){
  if(conflict){notify('路由已在其他页面更新，请重置后重新修改。');return}
  if(draft.restrictUsers&&!draft.allowedUserIds.length){notify('启用白名单时请至少选择一名用户。');return}
  const next=saveRouting(store,user,draft,'场景路由');if(next===store){notify('保存失败，请检查模型、端点及授权配置');return}
  baseline.current=JSON.stringify(routingFor(next));setDraft(structuredClone(routingFor(next)));setResult('');setStore(next);notify('路由配置已保存')
 }
 function check(){const u=store.users.find(u=>u.id===testUser);if(!u){setResult('请选择有效用户');return}const r=resolveModelRoute(store,u,testScene,testCourse?+testCourse:undefined);setResult(r.error||('配置命中 · '+(store.models.find(m=>m.id===r.modelId)?.name||'')+' · '+(r.local?'本地':'云端')))}
 return <section className="table-wrap"><h2>{page==='本地模型'?'本地模型配置':'模型场景路由'}</h2><p className="muted">保存本地配置并验证路由规则。实际模型连接及热生效需接入服务端。</p>
 {page==='本地模型'?<>{store.models.flatMap(m=>{const c=modelConnection(m);return c&&isLocalConnection(c)&&validConnection(c)?[<p key={m.id}>{m.name} · {connectionLabels[c.kind]} · {c.endpoint} · {m.enabled?'已启用':'已停用'}</p>]:!c&&draft.localEndpoints[m.id]?[<p key={m.id}>{m.name} · 旧本地地址 {draft.localEndpoints[m.id]} · 请在模型管理中补充接入方式</p>]:[]})}
 {!store.models.some(m=>isLocalConnection(modelConnection(m))||!modelConnection(m)&&draft.localEndpoints[m.id])&&<p className="muted">暂无本地接入模型。</p>}{canManageAdminPage(store,user,'模型管理')&&<button onClick={onModels}>前往模型管理</button>}</>:<>
 <label className="field">默认模型<select value={draft.defaultModelId||''} onChange={e=>patch({defaultModelId:e.target.value?+e.target.value:undefined})}>{modelOptions}</select></label>
 {routingScenes.map(scene=><label className="field" key={scene}>{scene}<select value={draft.scenes[scene]||''} onChange={e=>{const scenes={...draft.scenes};if(e.target.value)scenes[scene]=+e.target.value;else delete scenes[scene];patch({scenes})}}>{modelOptions}</select></label>)}
 <h3>敏感课程仅使用本地模型</h3>{store.courses.map(c=><label className="source" key={c.id}><input type="checkbox" checked={draft.sensitiveCourseIds.includes(c.id)} onChange={e=>patch({sensitiveCourseIds:e.target.checked?[...draft.sensitiveCourseIds,c.id]:draft.sensitiveCourseIds.filter(id=>id!==c.id)})}/>{c.name}</label>)}
 <label className="source"><input type="checkbox" checked={!!draft.allowCourseWebSearch} onChange={e=>patch({allowCourseWebSearch:e.target.checked})}/>允许课程助教联网检索</label>
 <p className="muted">默认关闭。敏感课程始终禁止外网检索。实际检索服务尚需接入。</p>
 <label className="source"><input type="checkbox" checked={draft.restrictUsers} onChange={e=>patch({restrictUsers:e.target.checked})}/>启用调用用户白名单</label>
 {draft.restrictUsers&&store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role)).map(u=><label className="source" key={u.id}><input type="checkbox" checked={draft.allowedUserIds.includes(u.id)} onChange={e=>patch({allowedUserIds:e.target.checked?[...draft.allowedUserIds,u.id]:draft.allowedUserIds.filter(id=>id!==u.id)})}/>{u.name} · {u.id}</label>)}</>}
 {page!=='本地模型'&&<>{conflict&&<p role="alert">路由配置已在其他页面更新，请重置后重新修改。</p>}
 {!!issues.length&&<div role="alert"><p>以下引用已失效，请检查后保存。</p><ul>{issues.map(issue=><li key={issue}>{issue}</li>)}</ul><button type="button" onClick={()=>{setDraft(d=>pruneRoutingReferences(store,d));setResult('')}}>从草稿移除失效引用</button><p className="muted">移除模型后请重新选择，未配置场景会使用默认模型。</p></div>}
 {draft.restrictUsers&&!draft.allowedUserIds.length&&<p role="alert">请选择至少一名允许调用的用户。</p>}
 {!!draft.sensitiveCourseIds.length&&<p className="muted">敏感课程只允许本地模型。路由指向外部模型时，该课程调用会被拒绝。</p>}
 <div className="modal-actions"><button disabled={!dirty&&!conflict} onClick={reset}>重置未保存修改</button><button className="primary" disabled={!dirty||conflict||!!issues.length||draft.restrictUsers&&!draft.allowedUserIds.length} onClick={save}>保存配置</button></div></>}
 {page==='场景路由'&&<><h3>验证已保存的路由</h3><div className="course-filters"><select aria-label="测试用户" value={testUser} onChange={e=>{setTestUser(e.target.value);setResult('')}}>{store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role)).map(u=><option key={u.id} value={u.id}>{u.name} · {u.id}</option>)}</select><select aria-label="测试课程" value={testCourse} onChange={e=>{setTestCourse(e.target.value);setResult('')}}><option value="">无课程</option>{store.courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><select aria-label="测试场景" value={testScene} onChange={e=>{setTestScene(e.target.value as typeof testScene);setResult('')}}>{routingScenes.map(s=><option key={s}>{s}</option>)}</select><button disabled={!testUser||!store.users.some(u=>u.id===testUser&&u.status==='启用')} onClick={check}>验证路由</button></div>{result&&<p role="status">{result}</p>}</>}
 </section>
}
