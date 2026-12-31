import {differencesPage} from './points-query';
import {directoryState} from './directory-state';
import {HistoryReadStatus,useHistoryRead} from './history-list';
import {useEffect,useState,useMemo} from 'react';
import type {Store,User} from './identity';
import {creditCodesFor,codeUses,createCreditCode,toggleCreditCode,reconciliationRows,saveReconciliationReview,campusDateTime} from './credit-governance';
import type {WalletKind} from './student-wallet';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {remoteAccountCredits,accountCreditCode,creditDifferences,reviewDifference} from './account-credits-client';
type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
export function CreditCodesPanel({store,user,setStore,notify}:Props){
 const [code,setCode]=useState(''),[amount,setAmount]=useState(''),[kind,setKind]=useState<WalletKind>('赠送'),[limit,setLimit]=useState(''),[expiry,setExpiry]=useState('');
 const [busy,setBusy]=useState(false);
 const rows=creditCodesFor(store,user);
 const [statuses,setStatuses]=useState<Record<string,{published?:boolean;uses?:number;enabled?:boolean;limit?:number}>>({});
 const codesKey=rows.filter(c=>!c.code.startsWith('DEMO-')).map(c=>c.code).join(',');
 useEffect(()=>{
  if(!remoteAccountCredits||!codesKey)return;
  let live=true;
  void Promise.all(codesKey.split(',').map(async c=>[c,await accountCreditCode(user.id,'status',c)] as const))
   .then(entries=>{if(live)setStatuses(Object.fromEntries(entries))}).catch(()=>{});
  return()=>{live=false};
 },[codesKey,user.id,busy]);
 async function publish(c:typeof rows[number]){
  if(busy)return;setBusy(true);
  try{await accountCreditCode(user.id,'create',c.code,{amount:c.amount,limit:c.limit,expiresAt:c.expiresAt});
   if(!c.enabled)await accountCreditCode(user.id,'toggle',c.code,{enabled:false});notify('兑换码已发布至服务端。')}
  catch(e){notify(e instanceof Error?e.message:'发布失败。')}finally{setBusy(false)}
 }
 async function save(){const date=campusDateTime(expiry);if(!date||busy){if(!date)notify('请选择有效的北京时间');return}const next=createCreditCode(store,user,{code,amount:+amount,kind,limit:+limit,expiresAt:date.toISOString()});if(next===store){notify('请检查兑换码、积分、数量及截止时间');return}
  setBusy(true);try{if(remoteAccountCredits)await accountCreditCode(user.id,'create',code,{amount:+amount,limit:+limit,expiresAt:date.toISOString()});setStore(next);setCode('');setAmount('');setLimit('');setExpiry('');notify('兑换码已创建')}
  catch(e){notify(e instanceof Error?e.message:'兑换码创建失败。')}finally{setBusy(false)}
 }
 async function toggle(c:typeof rows[number]){
  if(busy)return;const next=toggleCreditCode(store,user,c.code);if(next===store)return;
  setBusy(true);try{if(remoteAccountCredits)await accountCreditCode(user.id,'toggle',c.code,{enabled:!c.enabled});setStore(next);notify('状态已更新')}
  catch(e){notify(e instanceof Error?e.message:'状态更新失败。')}finally{setBusy(false)}
 }
 return <section className="table-wrap"><h2>兑换码管理</h2><p className="muted">每个账号每码限用一次。已创建的金额不可修改，可停用后使用新兑换码创建。</p><form onSubmit={e=>{e.preventDefault();save()}}>
 <label className="field">兑换码<input required pattern="[A-Za-z0-9-]{6,40}" title="6 至 40 位字母、数字或连字符" maxLength={40} value={code} onChange={e=>setCode(e.target.value)}/></label>
 <label className="field">积分数量<input type="number" min="0.0001" max="100000" step="0.0001" required value={amount} onChange={e=>setAmount(e.target.value)}/></label>
 <label className="field">积分类型<select value={kind} onChange={e=>setKind(e.target.value as WalletKind)}>{['赠送','订阅','充值'].map(k=><option key={k}>{k}</option>)}</select></label>
 <label className="field">可兑换人数<input type="number" min="1" max="100000" step="1" required value={limit} onChange={e=>setLimit(e.target.value)}/></label>
 <label className="field">截止时间（北京时间）<input type="datetime-local" required value={expiry} onChange={e=>setExpiry(e.target.value)}/></label><button className="primary" disabled={busy}>创建兑换码</button></form>
 <table><thead><tr><th>兑换码</th><th>积分</th><th>使用人数</th><th>截止时间</th><th>状态</th><th>操作</th></tr></thead><tbody>{rows.filter(c=>!remoteAccountCredits||!c.code.startsWith('DEMO-')).map(c=>{
  const remote=statuses[c.code],enabled=remoteAccountCredits?(remote?.enabled??c.enabled):c.enabled;
  return <tr key={c.code}><td>{c.code}</td><td>{c.amount} {c.kind}</td><td>{remoteAccountCredits?(remote?.published?remote.uses+' / '+remote.limit:'—'):codeUses(store,c.code)+' / '+c.limit}</td><td>{new Date(c.expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</td><td>{remoteAccountCredits&&remote?.published===false?'未发布':!enabled?'已停用':Date.parse(c.expiresAt)<=Date.now()?'已过期':(remoteAccountCredits?(remote?.uses??0):codeUses(store,c.code))>=c.limit?'已用完':'可用'}</td><td>{remoteAccountCredits&&remote?.published===false?<button disabled={busy||Date.parse(c.expiresAt)<=Date.now()} onClick={()=>void publish(c)}>发布到服务端</button>:<button disabled={busy||remoteAccountCredits&&!remote||!enabled&&(Date.parse(c.expiresAt)<=Date.now()||(remoteAccountCredits?(remote?.uses??0):codeUses(store,c.code))>=c.limit)} onClick={()=>void toggle({...c,enabled})}>{enabled?'停用':'启用'}</button>}</td></tr>
 })}</tbody></table></section>
}
export function ReconciliationPanel({store,user,setStore,notify}:Props){
 const [page,setPage]=useState(1);
 const history=useHistoryRead(useMemo(()=>store.school?(signal:AbortSignal)=>creditDifferences(user.id,page,signal):
  directoryState(store)?(signal:AbortSignal)=>differencesPage(store,page,signal):undefined,[store,page,user.id]));
 const rows=store.school||directoryState(store)?history.data?.rows??[]:reconciliationRows(store,user);
 const [selected,setSelected]=useState(''),[reason,setReason]=useState('');
 const dialogRef=useDialogKeyboard(!!selected,()=>setSelected('')),current=rows.find(r=>JSON.stringify([r.ownerId,r.fingerprint])===selected);
 return <section className="table-wrap"><h2>账本差异核查</h2><p className="muted">比较当前余额与历史流水合计。人工核查仅记录意见，不自动修改历史账单或余额。</p>
 {rows.map(r=><article className="studio-task-row" key={r.ownerId}><div><b>{r.name} · {r.ownerId}</b><small>余额 {r.balance} · 流水合计 {r.ledgerTotal} · 差额 {r.difference}</small>{r.review&&<small>已核查 · {r.review.reason}</small>}</div>{!r.review&&<button onClick={()=>{setSelected(JSON.stringify([r.ownerId,r.fingerprint]));setReason('')}}>记录核查</button>}</article>)}
 <HistoryReadStatus {...history}/>
 {history.data&&history.data.pages>1&&<div className="cw-pagination"><button disabled={history.data.current===1} onClick={()=>setPage(history.data!.current-1)}>上一页</button><span>{history.data.current}/{history.data.pages}</span><button disabled={history.data.current===history.data.pages} onClick={()=>setPage(history.data!.current+1)}>下一页</button></div>}
 {!history.loading&&!history.failed&&!rows.length&&<p className="muted">当前未发现余额与流水合计差异</p>}
 {selected&&<div className="overlay" onClick={()=>setSelected('')}><div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label="记录核查" onClick={e=>e.stopPropagation()}><h2>记录人工核查</h2>{current?<p>{current.name} · 余额 {current.balance} · 流水 {current.ledgerTotal} · 差额 {current.difference}</p>:<p role="status">差异已消失，请关闭窗口。</p>}<label className="field">核查说明<textarea maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="modal-actions"><button onClick={()=>setSelected('')}>取消</button><button className="primary" disabled={!reason.trim()||!current||!!current.review} onClick={async()=>{if(store.school&&current){
   try{await reviewDifference(user.id,current.ownerId,current.fingerprint,reason);setSelected('');notify('核查意见已保存')}
   catch(e){notify(e instanceof Error?e.message:'核查记录未保存')}
   finally{history.retry()}
   return;
  }
  const next=saveReconciliationReview(store,user,current,reason);if(next===store){notify('核查记录未保存');return}setStore(next);setSelected('');notify('核查意见已保存')}}>保存核查</button></div></div></div>}</section>
}
