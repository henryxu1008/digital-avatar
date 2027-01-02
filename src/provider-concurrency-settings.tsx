import {useCallback,useEffect,useState} from 'react';
import {courseAIGateway} from './course-ai-gateway';
import './provider-concurrency-settings.css';

type Settings={maxConcurrency:number;queueTimeoutMs:number;revision:number;source:string;updatedAt?:number};

export function ProviderConcurrencySettings(){
 const [settings,setSettings]=useState<Settings|null>(null),[maxConcurrency,setMaxConcurrency]=useState('40'),[queueSeconds,setQueueSeconds]=useState('120');
 const [busy,setBusy]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
 const refresh=useCallback(async()=>{
  setBusy(true);setError('');
  try{
   const result=await courseAIGateway<{settings:Settings}>('provider-concurrency-config',{operation:'read'});
   setSettings(result.settings);setMaxConcurrency(String(result.settings.maxConcurrency));setQueueSeconds(String(Math.round(result.settings.queueTimeoutMs/1000)));
  }catch(e){setError(e instanceof Error?e.message:'读取并发设置失败。')}
  finally{setBusy(false)}
 },[]);
 useEffect(()=>{void refresh()},[refresh]);
 const save=async()=>{
  if(!settings)return;
  const concurrency=Number(maxConcurrency),seconds=Number(queueSeconds);
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>500){setError('并发上限请输入 1–500 之间的整数。');return}
  if(!Number.isInteger(seconds)||seconds<1||seconds>120){setError('最长排队时间请输入 1–120 秒。');return}
  setSaving(true);setError('');setSaved('');
  try{
   const result=await courseAIGateway<{settings:Settings}>('provider-concurrency-config',{operation:'save',revision:settings.revision,maxConcurrency:concurrency,queueTimeoutMs:seconds*1000});
   setSettings(result.settings);setMaxConcurrency(String(result.settings.maxConcurrency));setQueueSeconds(String(Math.round(result.settings.queueTimeoutMs/1000)));setSaved('设置已保存，新的模型请求会按此并发上限排队。');
  }catch(e){setError(e instanceof Error?e.message:'保存并发设置失败。')}
  finally{setSaving(false)}
 };
 return <section className="provider-concurrency-settings" aria-labelledby="provider-concurrency-title">
  <div className="provider-concurrency-heading">
   <div><span className="provider-concurrency-eyebrow">平台运行</span><h2 id="provider-concurrency-title">服务并发控制</h2><p>设置同一模型服务地址同时处理的请求数；超出上限的请求会进入队列等待。</p></div>
   <span className="provider-concurrency-source">{busy?'读取设置中':settings?.source||'配置不可用'}</span>
  </div>
  <div className="provider-concurrency-fields">
   <label><span>供应商最大并发数</span><div className="provider-concurrency-input"><input aria-label="供应商最大并发数" type="number" min="1" max="500" step="1" value={maxConcurrency} disabled={busy||saving} onChange={e=>setMaxConcurrency(e.target.value)}/><span>个请求</span></div><small>同一个供应商服务地址最多同时处理 {maxConcurrency||'—'} 个请求，范围 1–500。</small></label>
   <label><span>最长排队时间</span><div className="provider-concurrency-input"><input aria-label="最长排队时间" type="number" min="1" max="120" step="1" value={queueSeconds} disabled={busy||saving} onChange={e=>setQueueSeconds(e.target.value)}/><span>秒</span></div><small>超过此时间仍未获得并发名额时，系统会提示稍后重试。</small></label>
   <div className="provider-concurrency-actions"><span className="provider-concurrency-note">适用于该平台所有模型实例；多个服务地址分别计数。</span><button className="primary" disabled={busy||saving||!settings} onClick={()=>void save()}>{saving?'保存中…':'保存设置'}</button></div>
  </div>
  {error&&<p className="provider-concurrency-message is-error" role="alert">{error}</p>}
  {saved&&<p className="provider-concurrency-message is-success" role="status">{saved}</p>}
 </section>;
}
