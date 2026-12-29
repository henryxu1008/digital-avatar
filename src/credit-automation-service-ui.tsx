import {requestBody} from '../shared/request-limits.mjs';
import {useMemo,useState} from 'react';
import {useRead} from './artifact-reader';
import {activityPartial} from './activity-records';
import {checkRemoteAwards,syncRemoteAwards} from './points-remote-awards';
import type {Store,User} from './identity';
import {automationRule,applyAutomationAwards,saveAutomationRule} from './credit-automation-store';
import {withoutRetiredCreditSettings,type AutomationAward} from './credit-automation-engine';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Status={configured:boolean;revision:string;enabled:boolean;updatedAt?:string;lastRun?:string;issues:string[];awards:AutomationAward[]};
export function CreditAutomationServiceUI({store,user,setStore,notify,dirty}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;dirty:boolean}){
 const [token,setToken]=useState(''),[status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[action,setAction]=useState<'sync'|'pause'|null>(null);
 const dialog=useDialogKeyboard(!!action,()=>{if(!busy)setAction(null)});
 const indexed=activityPartial(store,'creditAutomationAwards');
 const lookup=useRead(useMemo(()=>indexed&&status?(signal:AbortSignal)=>checkRemoteAwards(store,status.awards,signal):undefined,[store,status,indexed]));
 const localAmounts=lookup.data?.known??new Map((store.creditAutomationAwards||[]).map(a=>[a.id,a.amount]));
 const known=new Set(localAmounts.keys());
 const pending=status?.awards.filter(a=>!known.has(a.id))||[];
 const mismatch=!!status?.awards.some(a=>localAmounts.has(a.id)&&localAmounts.get(a.id)!==a.amount);
 const users=new Map(store.users.map(u=>[u.id,u])),visitors=new Map((store.visitorAccounts||[]).map(v=>[v.id,v]));
 const eligible=pending.filter(a=>{
  if(indexed)return lookup.data?.eligible.has(a.id);
  const account=a.role==='访客端'?visitors.get(a.accountId):users.get(a.accountId);
  const balance=a.role==='访客端'?visitors.get(a.accountId)?.points:store.personal[a.accountId]?.points??0;
  return !!account&&account.status!=='停用'&&(a.role==='访客端'||users.get(a.accountId)?.role===a.role)&&Number.isFinite(balance)&&balance!>=0&&balance!+a.amount<=Number.MAX_SAFE_INTEGER/10000;
 });
 const eligibleIds=new Set(eligible.map(a=>a.id));
 async function request(body?:unknown):Promise<Status>{
  if(location.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('请通过 HTTPS 连接调度服务。');
  const response=await fetch('/api/credit-automation',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:requestBody('/api/credit-automation',body)}:{}),cache:'no-store',signal:AbortSignal.timeout(20000)});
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
 async function sync(){
  if(!status||busy)return;
  setBusy(true);
  try{
   if(mismatch)throw Error('本地与服务端同编号金额不同，请先核对账本。');
   if(indexed)setStore(await syncRemoteAwards(store,user,eligible));
   else{
    const next=applyAutomationAwards(store,user,eligible);
    if(next!==store){persistEditorStore(next,store);setStore(next)}
   }
   notify('已同步 '+eligible.length+' 笔发放记录');setError('');setAction(null);
  }catch(e){setError(e instanceof Error?e.message:'同步失败');setAction(null)}finally{setBusy(false)}
 }
 async function pause(){
  if(!status)return;
  setBusy(true);setError('');let remotePaused=false;
  try{
   const result=await request({action:'pause',revision:status.revision});remotePaused=!result.enabled;setStatus(result);
   let next=store;const rule=automationRule(store);
   if(rule.enabled)next=saveAutomationRule(store,user,{...withoutRetiredCreditSettings(rule),enabled:false},rule.version);
   const saved=indexed?(await checkRemoteAwards(store,result.awards)).known:known;
   const awaiting=result.awards.some(a=>!saved.has(a.id));
   next={...next,creditAutomationRemote:{revision:result.revision,enabled:awaiting}};
   persistEditorStore(next,store);setStore(next);notify(awaiting?'调度已暂停，请同步剩余凭据后解除本地锁定':'服务端调度和本地规则已停用');
  }catch(e){setError((remotePaused?'服务端已暂停，本地状态尚未保存。':'停用结果未确认，请刷新服务端状态。')+(e instanceof Error?e.message:''))}
  finally{setBusy(false);setAction(null)}
 }
 if(import.meta.env.VITE_STATIC_PREVIEW==='true')return <section className="ca-panel">
  <h3>历史调度记录</h3>
  <p>静态预览无法连接历史服务。请在原服务站点核对并同步凭据。</p>
 </section>;
 return <div className="ca-root"><section className="ca-panel"><h3>历史调度记录</h3>
  <p>服务端调度已停用。连接历史服务后，可核对并同步已有凭据。</p>
  <label className="ca-field">调度管理令牌<input type="password" disabled={busy} autoComplete="off" value={token} placeholder="输入服务端配置的管理令牌" onChange={e=>{setToken(e.target.value);setStatus(null);setError('')}}/><small>令牌仅保留在当前页面内存中。</small></label>
  <div className="ca-actions"><button disabled={!token||busy} onClick={refresh}>{busy?'读取中…':status?'刷新调度状态':'连接并读取状态'}</button>
   {token&&<button disabled={busy} onClick={()=>{setToken('');setStatus(null);setError('')}}>清除令牌</button>}</div>
  {error&&<p role="alert" className="ca-warning">{error}</p>}
  {lookup.error&&<p role="alert">{lookup.error}<button onClick={lookup.retry}>重试</button></p>}
  {status&&!lookup.loading&&!lookup.error&&<><div className="ca-metrics"><span>调度状态 <b>{status.enabled?'已启用':'已停用'}</b></span><span>待同步 <b>{pending.length} 笔</b></span>
   <span>最近生成 <b>{status.lastRun?new Date(status.lastRun).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'暂无'}</b></span></div>
   {status.issues.map(i=><p className="ca-warning" role="alert" key={i}>{i}</p>)}
   <div className="ca-actions">
    {!!pending.length&&<button disabled={busy||!eligible.length||mismatch} onClick={()=>setAction('sync')}>核对并同步钱包</button>}
    {status.enabled?<button disabled={busy} onClick={()=>setAction('pause')}>暂停服务端调度</button>:
     store.creditAutomationRemote?.enabled&&!pending.length&&<button disabled={busy} onClick={()=>setAction('pause')}>确认停用并解除本地锁定</button>}</div>

   {!!pending.length&&<p>待入账凭据会保留。启用新配置前请先同步。</p>}
   {mismatch&&<p className="ca-warning" role="alert">本地与服务端存在同编号不同金额的记录，已暂停同步，请核对账本。</p>}
   {eligible.length<pending.length&&<div className="ca-warning"><p>有 {pending.length-eligible.length} 笔账户缺失、停用或余额异常，暂不入账。请核对账户后重试。</p>
    <details><summary>查看待核对账户</summary>{pending.filter(a=>!eligibleIds.has(a.id)).slice(0,20).map(a=><div key={a.id}>{a.role} · {a.accountId} · {a.amount} 积分</div>)}
     {pending.length-eligible.length>20&&<p>仅显示前 20 笔。</p>}</details></div>}
  </>}
 </section>
 {action&&<div className="overlay" onClick={()=>{if(!busy)setAction(null)}}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label={action==='pause'?'确认暂停调度':'确认同步钱包'} onClick={e=>e.stopPropagation()}>
  <h2>{action==='pause'?(status?.enabled?'暂停服务端调度':'解除本地调度锁定'):'同步至本地钱包'}</h2>
  <p>{action==='pause'?(status?.enabled?'暂停后服务端不再生成新凭据，本地自动规则也将停用。历史凭据仍可同步。':'服务端已停用。确认后解除本地锁定，并停用本地自动规则。'):'将同步 '+eligible.length+' 笔，共 '+eligible.reduce((n,a)=>n+a.amount,0).toLocaleString('zh-CN',{maximumFractionDigits:4})+' 积分。无法入账的凭据将保留待核对。'}</p>
  <div className="modal-actions"><button disabled={busy} onClick={()=>setAction(null)}>取消</button><button className="ca-primary" disabled={busy||action==='sync'&&(!eligible.length||mismatch)} onClick={()=>action==='pause'?void pause():sync()}>{busy?'处理中…':action==='pause'?(status?.enabled?'确认暂停':'确认解除'):'确认同步'}</button></div>
 </div></div>}
 </div>;
}
