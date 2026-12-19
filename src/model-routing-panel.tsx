import {useState} from 'react';
import type {Store,User} from './identity';
import {routingFor,routingScenes,saveRouting,resolveModelRoute} from './model-routing';
import type {ModelRouting} from './model-routing';
export function ModelRoutingPanel({store,user,setStore,notify,page}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;page:string}){
 const [draft,setDraft]=useState<ModelRouting>(()=>structuredClone(routingFor(store))),[testUser,setTestUser]=useState('S001'),[testCourse,setTestCourse]=useState(''),[testScene,setTestScene]=useState<typeof routingScenes[number]>('课堂答疑'),[result,setResult]=useState('');
 const modelOptions=<><option value="">未配置</option>{store.models.filter(m=>m.enabled).map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</>;
 const patch=(p:Partial<ModelRouting>)=>setDraft(d=>({...d,...p}));
 function save(){const next=saveRouting(store,user,draft,page==='本地模型'?'本地模型':'场景路由');if(next===store){notify('保存失败，请检查模型、端点及授权配置');return}setStore(next);notify('路由配置已保存')}
 function check(){const u=store.users.find(u=>u.id===testUser);if(!u){setResult('请选择有效用户');return}const r=resolveModelRoute(store,u,testScene,testCourse?+testCourse:undefined);setResult(r.error||('配置命中 · '+(store.models.find(m=>m.id===r.modelId)?.name||'')+' · '+(r.local?'本地':'云端')))}
 return <section className="table-wrap"><h2>{page==='本地模型'?'本地模型配置':'模型场景路由'}</h2><p className="muted">保存本地配置并验证路由规则。实际模型连接及热生效需接入服务端。</p>
 {page==='本地模型'?<>{store.models.map(m=><label className="field" key={m.id}>{m.provider} · {m.name}<input type="url" placeholder="本地服务地址，留空移除" value={draft.localEndpoints[m.id]||''} onChange={e=>{const next={...draft.localEndpoints};if(e.target.value)next[m.id]=e.target.value;else delete next[m.id];patch({localEndpoints:next})}}/></label>)}</>:<>
 <label className="field">默认模型<select value={draft.defaultModelId||''} onChange={e=>patch({defaultModelId:e.target.value?+e.target.value:undefined})}>{modelOptions}</select></label>
 {routingScenes.map(scene=><label className="field" key={scene}>{scene}<select value={draft.scenes[scene]||''} onChange={e=>{const scenes={...draft.scenes};if(e.target.value)scenes[scene]=+e.target.value;else delete scenes[scene];patch({scenes})}}>{modelOptions}</select></label>)}
 <h3>敏感课程仅使用本地模型</h3>{store.courses.map(c=><label className="source" key={c.id}><input type="checkbox" checked={draft.sensitiveCourseIds.includes(c.id)} onChange={e=>patch({sensitiveCourseIds:e.target.checked?[...draft.sensitiveCourseIds,c.id]:draft.sensitiveCourseIds.filter(id=>id!==c.id)})}/>{c.name}</label>)}
 <label className="source"><input type="checkbox" checked={!!draft.allowCourseWebSearch} onChange={e=>patch({allowCourseWebSearch:e.target.checked})}/>允许课程助教联网检索</label>
 <p className="muted">默认关闭。敏感课程始终禁止外网检索。实际检索服务尚需接入。</p>
 <label className="source"><input type="checkbox" checked={draft.restrictUsers} onChange={e=>patch({restrictUsers:e.target.checked})}/>启用调用用户白名单</label>
 {draft.restrictUsers&&store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role)).map(u=><label className="source" key={u.id}><input type="checkbox" checked={draft.allowedUserIds.includes(u.id)} onChange={e=>patch({allowedUserIds:e.target.checked?[...draft.allowedUserIds,u.id]:draft.allowedUserIds.filter(id=>id!==u.id)})}/>{u.name} · {u.id}</label>)}</>}
 <div className="modal-actions"><button onClick={()=>setDraft(structuredClone(routingFor(store)))}>重置未保存修改</button><button className="primary" onClick={save}>保存配置</button></div>
 {page==='场景路由'&&<><h3>验证已保存的路由</h3><div className="course-filters"><select aria-label="测试用户" value={testUser} onChange={e=>{setTestUser(e.target.value);setResult('')}}>{store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role)).map(u=><option key={u.id} value={u.id}>{u.name} · {u.id}</option>)}</select><select aria-label="测试课程" value={testCourse} onChange={e=>{setTestCourse(e.target.value);setResult('')}}><option value="">无课程</option>{store.courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><select aria-label="测试场景" value={testScene} onChange={e=>{setTestScene(e.target.value as typeof testScene);setResult('')}}>{routingScenes.map(s=><option key={s}>{s}</option>)}</select><button onClick={check}>验证路由</button></div>{result&&<p role="status">{result}</p>}</>}
 </section>
}
