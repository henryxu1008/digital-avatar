import {useEffect,useState} from 'react';
import type {Store} from './identity';
import {configuredModel,modelConnection,isLocalConnection} from './model-connection';
import {validModelPointRates} from './model-point-pricing';
import {courseAIConfig,courseAIGateway} from './course-ai-gateway';
import type {CourseAIConfig} from './course-ai-gateway';

export function CourseAIAdmin({store,notify}:{store:Store;notify:(s:string)=>void}){
 const models=store.models.filter(m=>m.enabled&&configuredModel(m)&&validModelPointRates(m.pointRates));
 const [id,setId]=useState<number>(models[0]?.id||0),[config,setConfig]=useState<CourseAIConfig|null>(null);
 const [key,setKey]=useState(''),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const model=models.find(m=>m.id===id);
 useEffect(()=>{if(!models.some(m=>m.id===id))setId(models[0]?.id||0)},[store.models,id]);
 useEffect(()=>{setKey('')},[id]);
 useEffect(()=>{
  const controller=new AbortController();setConfig(null);setLoaded(false);setError('');
  if(!id)return;
  courseAIConfig(id,controller.signal).then(c=>{if(!controller.signal.aborted){setConfig(c);setLoaded(true)}}).catch(e=>{if(!controller.signal.aborted)setError(e.message||'网关不可用')});
  return()=>controller.abort();
 },[id,reload]);
 async function save(enabled:boolean){
  if(!model||!loaded||busy)return;
  const c=modelConnection(model),rates=model.pointRates;if(!c||!rates)return;
  if(!enabled&&!window.confirm('停用后，使用该模型的学生课程将回退到本地查阅。确认停用？'))return;
  setBusy(true);setError('');
  try{
   const result=await courseAIGateway<{revision:number}>('course-ai-configure',{modelId:id,revision:config?.revision||0,enabled,
    config:{kind:c.kind,endpoint:c.endpoint,region:c.region,model:model.name,...rates},provider:model.provider,apiKey:enabled?key:''});
   setKey('');notify(enabled?'课程 AI 模型已启用 · V'+result.revision:'课程 AI 模型已停用');
   try{setConfig(await courseAIConfig(id))}catch{setLoaded(false);setError('配置已保存，状态刷新失败，请重新连接。')}
  }catch(e){setError(e instanceof Error?e.message:'保存失败')}finally{setBusy(false)}
 }
 return <details className="skill-service-settings"><summary>学生课程 AI 答疑服务</summary>
  <p className="muted">选择模型并在服务端保存调用凭据。启用后，学生按场景路由使用该模型，积分按实际 Token 结算。修改模型地址或费率后，请重新保存并启用。</p>
  <label className="field">模型<select value={id} disabled={busy} onChange={e=>{if(key&&!window.confirm('切换模型会清除尚未保存的密钥，继续？'))return;setId(Number(e.target.value))}}>{!models.length&&<option value={0}>请先配置模型和积分费率</option>}{models.map(m=><option key={m.id} value={m.id}>{m.name} · {m.provider}</option>)}</select></label>
  {model&&<>{!isLocalConnection(modelConnection(model))&&<label className="field">API Key（仅提交至服务端）<input type="password" autoComplete="new-password" disabled={busy} value={key} onChange={e=>setKey(e.target.value)} placeholder="可复用已保存的同供应商密钥"/></label>}
   <p className="muted">{loaded?(config?.enabled?'已启用 · V'+config.revision:'尚未启用'):'等待服务端连接'}</p>
   {loaded&&config&&<p className="muted">服务端已保存 · {config.model} · 输入 {config.inputRate} / 输出 {config.outputRate} 积分每 1000 Token{config.hasKey?' · 已保存密钥':''}</p>}
   <div className="actions"><button className="primary" disabled={!loaded||busy} onClick={()=>void save(true)}>保存并启用</button>
    <button disabled={!loaded||busy||!config?.enabled} onClick={()=>void save(false)}>停用</button></div></>}
  {error&&<div role="alert"><p>{error}</p><button disabled={busy} onClick={()=>setReload(n=>n+1)}>重新连接</button></div>}
 </details>;
}
