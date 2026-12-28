import {useMemo} from 'react';
import {visitVisitorAllocations} from './commerce-history';
import {HistoryReadStatus,useHistoryPage} from './history-list';
import type {HistorySource} from './history-page';
import {canManageAdminPage} from './admin-roles';
import {useState} from 'react';
import type {Store,User} from './identity';
import {activeUser,isFull} from './identity';
import {commissionPolicy,saveCommissionPolicy} from './settlement-policy';
import {allocateTeacherPoints} from './teacher-credit-allocation';
import {allocateVisitorPoints} from './visitor-credit-allocation';
import {spendablePoints} from './wallet-allocation';
export function SettlementPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void}){
 const [rate,setRate]=useState(String(commissionPolicy(store).rate)),[teacher,setTeacher]=useState(''),[amount,setAmount]=useState('');
 const [visitor,setVisitor]=useState(''),[visitorAmount,setVisitorAmount]=useState('');
 const [page,setPage]=useState(1);
 const allocations=useMemo(()=>{
  const names=new Map(store.visitorAccounts?.map(v=>[v.id,v.name]));
  const source:HistorySource<{id:string;name:string;amount:number;time:string}>=(visit,signal,offset)=>visitVisitorAllocations(store,user.id,(row,id)=>{
   if(offset){offset--;return}
   return visit({id:id+':'+row.orderId,name:names.get(id)||id,amount:row.amount,time:row.time});
  },signal);
  return source;
 },[store,user.id]);
 const history=useHistoryPage(allocations,page);
 const {rows=[],current=1,pages=1}=history.data??{};
 const actor=activeUser(store,user.id);if(!actor||!canManageAdminPage(store,actor,'额度与兑换码'))return null;
 const teachers=store.users.filter(u=>u.role==='教师端'&&u.status==='启用'),policy=commissionPolicy(store);
 function save(next:Store,message:string){if(next===store){notify('操作未完成，请检查金额、权限或当前配置');return false}setStore(next);notify(message);return true}
 return <><section className="training-table"><h2>平台抽成规则</h2><p className="muted">倍数定价服务对加价部分抽成，原有定价服务对总扣费抽成。本人使用仍扣费，作者不获得自有收益。</p>
 <form onSubmit={e=>{e.preventDefault();if(save(saveCommissionPolicy(store,user,Number(rate)),'抽成规则已更新'))setRate(String(Number(rate)))}}>
 <label className="field">平台抽成比例（%）<input required type="number" min="0" max="100" step="0.01" value={rate} onChange={e=>setRate(e.target.value)}/></label>
 <p className="muted">当前 {policy.rate}% · 新规则仅影响后续调用。</p><button className="primary" disabled={rate.trim()===''||Number(rate)===policy.rate}>保存抽成规则</button></form></section>
 <section className="training-table"><h2>分配教师积分</h2><form onSubmit={e=>{e.preventDefault();if(!window.confirm('确认向所选教师分配 '+amount+' 积分？'))return;if(save(allocateTeacherPoints(store,user,teacher,Number(amount),crypto.randomUUID()),'教师积分已分配'))setAmount('')}}>
 <label className="field">教师<select aria-label="教师" required value={teacher} onChange={e=>setTeacher(e.target.value)}><option value="">选择教师</option>{teachers.map(u=><option key={u.id} value={u.id}>{u.name} · 可用 {(spendablePoints(store.personal[u.id]?.ledger||[])).toFixed(4)}</option>)}</select></label>
 <label className="field">分配积分<input aria-label="分配积分" required type="number" min="0.0001" max="1000000" step="0.0001" value={amount} onChange={e=>setAmount(e.target.value)}/></label><button className="primary" disabled={!teacher||!amount}>分配积分</button></form>
 <h3>分配记录</h3>{teachers.flatMap(u=>(store.personal[u.id]?.ledger||[]).filter(l=>l.allocationId&&l.amount>0).map(l=><p key={u.id+'-'+l.id}>{u.name} · {l.amount.toFixed(4)} 积分 · {new Date(l.id).toLocaleString('zh-CN')}</p>))}</section>
 <section className="training-table"><h2>分配访客积分</h2><p className="muted">访客注册后余额为零。核对访客账户编号后分配可用于服务对话的积分。</p>
 <form onSubmit={e=>{e.preventDefault();if(!window.confirm('确认向所选访客分配 '+visitorAmount+' 积分？'))return;if(save(allocateVisitorPoints(store,user,visitor,Number(visitorAmount),crypto.randomUUID()),'访客积分已分配'))setVisitorAmount('')}}>
 <label className="field">访客<select aria-label="访客" required value={visitor} onChange={e=>setVisitor(e.target.value)}><option value="">选择访客</option>{(store.visitorAccounts||[]).map(v=><option key={v.id} value={v.id}>{v.name} · {v.id} · {v.points.toFixed(4)} 积分</option>)}</select></label>
 <label className="field">访客分配积分<input aria-label="访客分配积分" required type="number" min="0.0001" max="1000000" step="0.0001" value={visitorAmount} onChange={e=>setVisitorAmount(e.target.value)}/></label><button className="primary" disabled={!visitor||!visitorAmount}>分配访客积分</button></form>
 {!(store.visitorAccounts||[]).length&&<p className="muted">暂无访客账户，请先完成访客注册。</p>}
 <h3>访客分配记录</h3><HistoryReadStatus {...history}/>{rows.map(l=><p key={l.id}>{l.name} · {l.amount.toFixed(4)} 积分 · {new Date(l.time).toLocaleString('zh-CN')}</p>)}
 {pages>1&&<><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></>}</section></>;
}
