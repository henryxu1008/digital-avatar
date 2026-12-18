import {useState} from 'react';
import type {Store,User} from './identity';
import {creditCodesFor,codeUses,createCreditCode,toggleCreditCode,reconciliationRows,reviewReconciliation} from './credit-governance';
import type {WalletKind} from './student-wallet';
type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
export function CreditCodesPanel({store,user,setStore,notify}:Props){
 const [code,setCode]=useState(''),[amount,setAmount]=useState(''),[kind,setKind]=useState<WalletKind>('赠送'),[limit,setLimit]=useState(''),[expiry,setExpiry]=useState('');
 const rows=creditCodesFor(store,user);
 function save(){const date=new Date(expiry);if(!Number.isFinite(+date)){notify('请选择有效截止时间');return}const next=createCreditCode(store,user,{code,amount:+amount,kind,limit:+limit,expiresAt:date.toISOString()});if(next===store){notify('请检查兑换码、积分、数量及截止时间');return}setStore(next);setCode('');setAmount('');setLimit('');setExpiry('');notify('兑换码已创建')}
 return <section className="table-wrap"><h2>兑换码管理</h2><p className="muted">每个账号每码限用一次。已创建的金额不可修改，可停用后使用新兑换码创建。</p><form onSubmit={e=>{e.preventDefault();save()}}>
 <label className="field">兑换码<input maxLength={40} value={code} onChange={e=>setCode(e.target.value)}/></label>
 <label className="field">积分数量<input type="number" min="0.0001" max="100000" step="0.0001" required value={amount} onChange={e=>setAmount(e.target.value)}/></label>
 <label className="field">积分类型<select value={kind} onChange={e=>setKind(e.target.value as WalletKind)}>{['赠送','订阅','充值'].map(k=><option key={k}>{k}</option>)}</select></label>
 <label className="field">可兑换人数<input type="number" min="1" max="100000" step="1" required value={limit} onChange={e=>setLimit(e.target.value)}/></label>
 <label className="field">截止时间<input type="datetime-local" required value={expiry} onChange={e=>setExpiry(e.target.value)}/></label><button className="primary">创建兑换码</button></form>
 <table><thead><tr><th>兑换码</th><th>积分</th><th>使用人数</th><th>截止时间</th><th>状态</th><th>操作</th></tr></thead><tbody>{rows.map(c=><tr key={c.code}><td>{c.code}</td><td>{c.amount} {c.kind}</td><td>{codeUses(store,c.code)} / {c.limit}</td><td>{new Date(c.expiresAt).toLocaleString('zh-CN')}</td><td>{!c.enabled?'已停用':Date.parse(c.expiresAt)<=Date.now()?'已过期':codeUses(store,c.code)>=c.limit?'已用完':'可用'}</td><td><button onClick={()=>{const next=toggleCreditCode(store,user,c.code);if(next!==store){setStore(next);notify('状态已更新')}}}>{c.enabled?'停用':'启用'}</button></td></tr>)}</tbody></table>{!rows.length&&<p className="muted">暂无自建兑换码</p>}</section>
}
export function ReconciliationPanel({store,user,setStore,notify}:Props){
 const rows=reconciliationRows(store,user),[selected,setSelected]=useState(''),[reason,setReason]=useState('');
 return <section className="table-wrap"><h2>账本差异核查</h2><p className="muted">比较当前余额与历史流水合计。人工核查仅记录意见，不自动修改历史账单或余额。</p>
 {rows.map(r=><article className="studio-task-row" key={r.ownerId}><div><b>{r.name} · {r.ownerId}</b><small>余额 {r.balance} · 流水合计 {r.ledgerTotal} · 差额 {r.difference}</small>{r.review&&<small>已核查 · {r.review.reason}</small>}</div>{!r.review&&<button onClick={()=>{setSelected(r.ownerId);setReason('')}}>记录核查</button>}</article>)}
 {!rows.length&&<p className="muted">当前未发现余额与流水合计差异</p>}
 {selected&&<div className="overlay" onClick={()=>setSelected('')}><div className="modal" role="dialog" aria-label="记录核查" onClick={e=>e.stopPropagation()}><h2>记录人工核查</h2><label className="field">核查说明<textarea maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="modal-actions"><button onClick={()=>setSelected('')}>取消</button><button className="primary" disabled={!reason.trim()} onClick={()=>{const next=reviewReconciliation(store,user,selected,reason);if(next===store){notify('核查记录未保存');return}setStore(next);setSelected('');notify('核查意见已保存')}}>保存核查</button></div></div></div>}</section>
}
