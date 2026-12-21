import {useState} from 'react';
import type {Store,User} from './identity';
import {automationRule,automationSnapshot,applyAutomationAwards,saveAutomationRule} from './credit-automation-store';
import {automationRuleIssues,type AutomationAward} from './credit-automation-engine';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Status={configured:boolean;revision:string;enabled:boolean;updatedAt?:string;lastRun?:string;issues:string[];awards:AutomationAward[]};
export function CreditAutomationServiceUI({store,user,setStore,notify,dirty}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;dirty:boolean}){
 const [token,setToken]=useState(''),[status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[action,setAction]=useState<'publish'|'sync'|'pause'|null>(null);
 const dialog=useDialogKeyboard(!!action,()=>{if(!busy)setAction(null)});
 const known=new Set((store.creditAutomationAwards||[]).map(a=>a.id));
 const pending=status?.awards.filter(a=>!known.has(a.id))||[];
 const localAmounts=new Map((store.creditAutomationAwards||[]).map(a=>[a.id,a.amount]));
 const mismatch=!!status?.awards.some(a=>localAmounts.has(a.id)&&localAmounts.get(a.id)!==a.amount);
 const users=new Map(store.users.map(u=>[u.id,u])),visitors=new Map((store.visitorAccounts||[]).map(v=>[v.id,v]));
 const eligible=pending.filter(a=>{
  const account=a.role==='访客端'?visitors.get(a.accountId):users.get(a.accountId);
  const balance=a.role==='访客端'?visitors.get(a.accountId)?.points:store.personal[a.accountId]?.points??0;
  return !!account&&account.status!=='停用'&&(a.role==='访客端'||users.get(a.accountId)?.role===a.role)&&Number.isFinite(balance)&&balance!>=0&&balance!+a.amount<=Number.MAX_SAFE_INTEGER/10000;
 });
 const eligibleIds=new Set(eligible.map(a=>a.id));
 async function request(body?:unknown):Promise<Status>{
  if(location.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('请通过 HTTPS 连接调度服务。');
  const response=await fetch('/api/credit-automation',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!response.headers.get('content-type')?.includes('application/json'))throw Error('当前站点没有提供自动调度服务，请检查服务端部署。');
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'调度服务不可用');
  if(!data.configured||!Array.isArray(data.awards)||!Array.isArray(data.issues))throw Error('调度服务响应无效。');
  return data as Status;
 }
 async function refresh(){
  setBusy(true);setError('');
  try{
   const result=await request();setStatus(result);
   if((result.enabled||result.awards.some(a=>!known.has(a.id)))&&!store.creditAutomationRemote?.enabled){
    const next={...store,creditAutomationRemote:{revision:result.revision,enabled:true}};
    persistEditorStore(next,store);setStore(next);notify('服务端调度已启用，已锁定本地自动发放');
   }
  }catch(e){setError((e instanceof Error?e.message:'连接失败')+'。若服务端已启用，请暂停本地规则并检查存储状态。')}finally{setBusy(false)}
 }
 async function send(){
  if(!status||dirty||pending.length&&automationRule(store).enabled)return;
  setBusy(true);setError('');
  try{
   const rule=automationRule(store),issues=automationRuleIssues(rule);
   if(issues.length)throw Error(issues.join(' '));
   // Stop local scheduling before sending. A lost response can still mean the server accepted the request.
   const guarded={...store,creditAutomationRemote:{revision:status.revision,enabled:true}};
   persistEditorStore(guarded,store);setStore(guarded);
   const result=await request({action:'publish',revision:status.revision,rule,snapshot:automationSnapshot(store),awards:store.creditAutomationAwards||[]});
   setStatus(result);setAction(null);
   const next={...guarded,creditAutomationRemote:{revision:result.revision,enabled:result.enabled||result.awards.some(a=>!known.has(a.id))}};
   persistEditorStore(next,guarded);setStore(next);notify('规则与账户名单已发布至调度服务');
  }catch(e){setError((e instanceof Error?e.message:'发布失败')+'。本地调度可能已锁定，请重新连接核对服务端状态。');setAction(null)}finally{setBusy(false)}
 }
 function sync(){
  if(!status)return;
  try{
   if(mismatch)throw Error('本地与服务端同编号金额不同，请先核对账本。');
   const next=applyAutomationAwards(store,user,eligible);
   if(next!==store){persistEditorStore(next,store);setStore(next)}
   notify('已同步 '+eligible.length+' 笔发放记录');setError('');setAction(null);
  }catch(e){setError(e instanceof Error?e.message:'同步失败');setAction(null)}
 }
 async function pause(){
  if(!status)return;
  setBusy(true);setError('');let remotePaused=false;
  try{
   const result=await request({action:'pause',revision:status.revision});remotePaused=!result.enabled;setStatus(result);
   let next=store;const rule=automationRule(store);
   if(rule.enabled)next=saveAutomationRule(store,user,{...rule,enabled:false},rule.version);
   const awaiting=result.awards.some(a=>!known.has(a.id));
   next={...next,creditAutomationRemote:{revision:result.revision,enabled:awaiting}};
   persistEditorStore(next,store);setStore(next);notify(awaiting?'调度已暂停，请同步剩余凭据后解除本地锁定':'服务端调度和本地规则已停用');
  }catch(e){setError((remotePaused?'服务端已暂停，本地状态尚未保存。':'停用结果未确认，请刷新服务端状态。')+(e instanceof Error?e.message:''))}
  finally{setBusy(false);setAction(null)}
 }
 if(import.meta.env.VITE_STATIC_PREVIEW==='true')return <section className="ca-panel">
  <h3>服务端定时调度</h3>
  <p>当前为静态预览站点，无法连接调度服务。浏览器打开期间可使用本地自动发放。</p>
  <p>需要关闭浏览器后继续调度时，请在已部署调度服务的站点配置并同步凭据。</p>
 </section>;
 return <div className="ca-root"><section className="ca-panel"><h3>服务端定时调度</h3>
  <p>配置服务后，服务端每分钟检查到期规则并生成持久化发放凭据。当前钱包保存在浏览器，凭据需同步后才能在钱包中看到。</p>
  <label className="ca-field">调度管理令牌<input type="password" disabled={busy} autoComplete="off" value={token} placeholder="输入服务端配置的管理令牌" onChange={e=>{setToken(e.target.value);setStatus(null);setError('')}}/><small>令牌仅保留在当前页面内存中。</small></label>
  <div className="ca-actions"><button disabled={!token||busy} onClick={refresh}>{busy?'读取中…':status?'刷新调度状态':'连接并读取状态'}</button>
   {token&&<button disabled={busy} onClick={()=>{setToken('');setStatus(null);setError('')}}>清除令牌</button>}</div>
  {error&&<p role="alert" className="ca-warning">{error}</p>}
  {status&&<><div className="ca-metrics"><span>调度状态 <b>{status.enabled?'已启用':'已停用'}</b></span><span>待同步 <b>{pending.length} 笔</b></span>
   <span>最近生成 <b>{status.lastRun?new Date(status.lastRun).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'暂无'}</b></span></div>
   {status.issues.map(i=><p className="ca-warning" role="alert" key={i}>{i}</p>)}
   <div className="ca-actions">{automationRule(store).enabled&&<button className="ca-primary" disabled={busy||dirty||!!pending.length} onClick={()=>setAction('publish')}>发布规则与名单</button>}
    {!!pending.length&&<button disabled={busy||!eligible.length||mismatch} onClick={()=>setAction('sync')}>核对并同步钱包</button>}
    {status.enabled?<button disabled={busy} onClick={()=>setAction('pause')}>暂停服务端调度</button>:
     store.creditAutomationRemote?.enabled&&!pending.length&&<button disabled={busy} onClick={()=>setAction('pause')}>确认停用并解除本地锁定</button>}</div>
   {dirty&&<p>请先保存当前规则。</p>}
   {!!pending.length&&<p>待入账凭据会保留。启用新配置前请先同步。</p>}
   {mismatch&&<p className="ca-warning" role="alert">本地与服务端存在同编号不同金额的记录，已暂停同步，请核对账本。</p>}
   {eligible.length<pending.length&&<div className="ca-warning"><p>有 {pending.length-eligible.length} 笔账户缺失、停用或余额异常，暂不入账。请核对账户后重试。</p>
    <details><summary>查看待核对账户</summary>{pending.filter(a=>!eligibleIds.has(a.id)).slice(0,20).map(a=><div key={a.id}>{a.role} · {a.accountId} · {a.amount} 积分</div>)}
     {pending.length-eligible.length>20&&<p>仅显示前 20 笔。</p>}</details></div>}
  </>}
  <p>账户、班级或课程变更后需重新发布名单。调度服务需配置持久化状态文件，且仅支持单进程运行。</p>
 </section>
 {action&&<div className="overlay" onClick={()=>{if(!busy)setAction(null)}}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label={action==='publish'?'确认发布调度配置':action==='pause'?'确认暂停调度':'确认同步钱包'} onClick={e=>e.stopPropagation()}>
  <h2>{action==='publish'?'发布规则与名单':action==='pause'?(status?.enabled?'暂停服务端调度':'解除本地调度锁定'):'同步至本地钱包'}</h2>
  <p>{action==='publish'?'将向当前站点发送账户编号、姓名、专业及授课关系，覆盖服务端规则和名单。历史凭据会保留。':action==='pause'?(status?.enabled?'暂停后服务端不再生成新凭据，本地自动规则也将停用。历史凭据仍可同步。':'服务端已停用。确认后解除本地锁定，并停用本地自动规则。'):'将同步 '+eligible.length+' 笔，共 '+eligible.reduce((n,a)=>n+a.amount,0).toLocaleString('zh-CN',{maximumFractionDigits:4})+' 积分。无法入账的凭据将保留待核对。'}</p>
  <div className="modal-actions"><button disabled={busy} onClick={()=>setAction(null)}>取消</button><button className="ca-primary" disabled={busy||action==='publish'&&dirty||action==='sync'&&(!eligible.length||mismatch)} onClick={()=>action==='publish'?void send():action==='pause'?void pause():sync()}>{busy?'处理中…':action==='publish'?'确认发布':action==='pause'?(status?.enabled?'确认暂停':'确认解除'):'确认同步'}</button></div>
 </div></div>}
 </div>;
}
