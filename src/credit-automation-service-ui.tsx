import {useState} from 'react';
import type {Store,User} from './identity';
import {automationRule,automationSnapshot,applyAutomationAwards} from './credit-automation-store';
import {automationRuleIssues,type AutomationAward} from './credit-automation-engine';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Status={configured:boolean;revision:string;enabled:boolean;updatedAt?:string;lastRun?:string;issues:string[];awards:AutomationAward[]};
export function CreditAutomationServiceUI({store,user,setStore,notify,dirty}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;dirty:boolean}){
 const [token,setToken]=useState(''),[status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[publish,setPublish]=useState(false);
 const dialog=useDialogKeyboard(publish,()=>setPublish(false));
 const known=new Set((store.creditAutomationAwards||[]).map(a=>a.id));
 const pending=status?.awards.filter(a=>!known.has(a.id))||[];
 async function request(body?:unknown):Promise<Status>{
  if(location.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('请通过 HTTPS 连接调度服务。');
  const response=await fetch('/api/credit-automation',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store'});
  if(!response.headers.get('content-type')?.includes('application/json'))throw Error('当前站点没有提供自动调度服务，请检查服务端部署。');
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'调度服务不可用');
  if(!data.configured||!Array.isArray(data.awards)||!Array.isArray(data.issues))throw Error('调度服务响应无效。');
  return data as Status;
 }
 async function refresh(){
  setBusy(true);setError('');
  try{setStatus(await request())}catch(e){setStatus(null);setError(e instanceof Error?e.message:'连接失败')}finally{setBusy(false)}
 }
 async function send(){
  if(!status||dirty||pending.length&&automationRule(store).enabled)return;
  setBusy(true);setError('');
  try{
   const rule=automationRule(store),issues=automationRuleIssues(rule);
   if(issues.length)throw Error(issues.join(' '));
   const result=await request({action:'publish',revision:status.revision,rule,snapshot:automationSnapshot(store),awards:store.creditAutomationAwards||[]});
   setStatus(result);setPublish(false);
   const next={...store,creditAutomationRemote:{revision:result.revision,enabled:result.enabled}};
   persistEditorStore(next,store);setStore(next);notify('规则与账户名单已发布至调度服务');
  }catch(e){setError(e instanceof Error?e.message:'发布失败');setPublish(false)}finally{setBusy(false)}
 }
 function sync(){
  if(!status)return;
  try{
   const local=new Map((store.creditAutomationAwards||[]).map(a=>[a.id,a]));
   if(status.awards.some(a=>local.has(a.id)&&local.get(a.id)!.amount!==a.amount))throw Error('本地与服务端同编号金额不同，请先核对账本。');
   const next=applyAutomationAwards(store,user,pending);
   if(next!==store){persistEditorStore(next,store);setStore(next)}
   notify('已同步 '+pending.length+' 笔发放记录');setError('');
  }catch(e){setError(e instanceof Error?e.message:'同步失败')}
 }
 return <div className="ca-root"><section className="ca-panel"><h3>服务端定时调度</h3>
  <p>配置服务后，服务端每分钟检查到期规则并生成持久化发放凭据。当前钱包保存在浏览器，凭据需同步后才能在钱包中看到。</p>
  <label className="ca-field">调度管理令牌<input type="password" autoComplete="off" value={token} placeholder="输入服务端配置的管理令牌" onChange={e=>{setToken(e.target.value);setStatus(null)}}/><small>令牌仅保留在当前页面内存中。</small></label>
  <div className="ca-actions"><button disabled={!token||busy} onClick={refresh}>连接并读取状态</button>
   {token&&<button disabled={busy} onClick={()=>{setToken('');setStatus(null);setError('')}}>清除令牌</button>}</div>
  {error&&<p role="alert" className="ca-warning">{error}</p>}
  {status&&<><div className="ca-metrics"><span>调度状态 <b>{status.enabled?'已启用':'已停用'}</b></span><span>待同步 <b>{pending.length} 笔</b></span>
   <span>最近生成 <b>{status.lastRun?new Date(status.lastRun).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'暂无'}</b></span></div>
   {status.issues.map(i=><p className="ca-warning" role="alert" key={i}>{i}</p>)}
   <div className="ca-actions"><button className="ca-primary" disabled={busy||dirty||!!pending.length&&automationRule(store).enabled} onClick={()=>setPublish(true)}>{automationRule(store).enabled?'发布规则与名单':'发布停用配置'}</button>
    <button disabled={busy||!pending.length} onClick={sync}>同步至本地钱包</button></div>
   {dirty&&<p>请先保存当前规则。</p>}
   {!!pending.length&&<p>待入账凭据会保留。启用新配置前请先同步。</p>}
  </>}
  <p>账户、班级或课程变更后需重新发布名单。调度服务需配置持久化状态文件，且仅支持单进程运行。</p>
 </section>
 {publish&&<div className="overlay" onClick={()=>setPublish(false)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认发布调度配置" onClick={e=>e.stopPropagation()}>
  <h2>发布规则与名单</h2><p>将向当前站点的调度服务发送账户编号、姓名、专业及授课关系，并覆盖服务端规则和名单。历史凭据会保留。</p>
  <div className="modal-actions"><button onClick={()=>setPublish(false)}>取消</button><button className="ca-primary" disabled={busy} onClick={send}>确认发布</button></div>
 </div></div>}
 </div>;
}
