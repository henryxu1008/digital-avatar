import {useState} from 'react';
import type {Store,User} from './identity';
import {roundPoints} from './identity';
import {type AllocationRole,type AllocationBatch} from './credit-allocation';


import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {CreditCodeWorkspace} from './credit-code-workspace';
import {CourseBudgetPanel} from './course-budget-panel';
import {commissionPolicy,saveCommissionPolicy} from './settlement-policy';
import {ScopeAllocationForm,DistributionJobs,useDistributionRunner} from './credit-distribution-workspace';
import {distributionCounts} from './credit-distribution-jobs';
import {CreditAutomationUI} from './credit-automation-ui';
import './credit-workspace.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
const roles:AllocationRole[]=['教师端','学生端','访客端'];
const roleLabel=(r:AllocationRole)=>r.replace('端','');
const points=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const date=(s:string)=>Number.isFinite(Date.parse(s))?new Date(s).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'时间未记录';
const tabs=['积分分配','自动发放','兑换码','规则与预算','发放记录'] as const;

export function CreditWorkspace(props:Props){
 const [tab,setTab]=useState<typeof tabs[number]>('积分分配');
 const runner=useDistributionRunner(props);
 return <div className="credit-workspace">
  <header className="cw-heading"><div><h1>额度与兑换码</h1><p>分配账户积分，管理兑换码与结算规则。</p></div></header>
  <nav className="cw-tabs" aria-label="额度管理分区">{tabs.map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  <div hidden={tab!=='积分分配'}>
   <ScopeAllocationForm store={props.store} runner={runner}/>
  </div>
  <div hidden={tab!=='自动发放'}><CreditAutomationUI {...props}/></div>
  <div hidden={tab!=='兑换码'}><CreditCodeWorkspace {...props}/></div>
  <div hidden={tab!=='规则与预算'}><CreditRules {...props}/><CourseBudgetPanel {...props}/></div>
  <div hidden={tab!=='发放记录'}><DistributionJobs store={props.store} runner={runner}/><AllocationRecords {...props}/></div>
 </div>
}

function CreditRules({store,user,setStore,notify}:Props){
 const policy=commissionPolicy(store),[draft,setDraft]=useState<{rate:string;version:string}|null>(null);
 const rate=draft?.rate??String(policy.rate),conflict=!!draft&&draft.version!==policy.version;
 function save(){
  if(conflict){notify('规则已在其他页面更新，请载入最新规则。');return}
  const next=saveCommissionPolicy(store,user,Number(rate));
  if(next===store){notify('规则未更新，请检查比例');return}
  try{persistEditorStore(next,store);setStore(next);setDraft(null);notify('抽成规则已更新')}
  catch(e){notify(e instanceof Error?e.message:'保存失败，请重试。')}
 }
 return <section className="cw-panel"><h2>平台抽成规则</h2><p>按实际计量积分结算。本人使用服务仍扣费，作者不获得自有收益。</p>
  <form className="cw-rule-form" onSubmit={e=>{e.preventDefault();save()}}>
   <label>抽成比例（%）<input required type="number" min="0" max="100" step="0.01" value={rate} disabled={conflict} onChange={e=>setDraft({rate:e.target.value,version:draft?.version??policy.version})}/></label>
   <button className="cw-primary" disabled={conflict||rate.trim()===''||Number(rate)===policy.rate}>保存规则</button>
  </form><small>当前 {policy.rate}% · 仅影响后续调用</small>
  {conflict&&<div className="cw-inline-warning" role="alert">规则已在其他页面更新。<button onClick={()=>setDraft(null)}>载入最新规则</button></div>}
 </section>
}

function allBatches(store:Store):AllocationBatch[]{
 const jobs=store.creditDistributionJobs||[],chunkIds=new Set(jobs.flatMap(j=>j.batchIds));
 const batches:AllocationBatch[]=[...(store.creditAllocationBatches||[]).filter(b=>!chunkIds.has(b.id))];
 for(const j of jobs){
  const successful=j.recipients.filter(r=>r.status==='success');
  if(successful.length)batches.push({id:j.id,role:j.role,amount:j.amount,recipients:successful.map(({id,name})=>({id,name})),actorId:j.actorId,time:j.createdAt,total:roundPoints(distributionCounts(j).success*j.amount),note:j.note});
 }
 for(const u of store.users){
  if(u.role!=='教师端')continue;
  for(const l of store.personal[u.id]?.ledger||[]){
   if(l.allocationId&&l.reason==='管理端分配教师积分'&&!l.allocationId.startsWith('batch:')&&l.amount>0&&Number.isFinite(new Date(l.id).getTime()))
    batches.push({id:'legacy-teacher-'+u.id+'-'+l.id,role:'教师端',amount:l.amount,total:l.amount,recipients:[{id:u.id,name:u.name}],actorId:'',time:new Date(l.id).toISOString()});
  }
 }
 for(const v of store.visitorAccounts||[])for(const l of v.ledger){
  if(l.orderId.startsWith('allocation:')&&!l.orderId.startsWith('allocation:batch:')&&l.amount>0)
   batches.push({id:'legacy-visitor-'+v.id+'-'+l.orderId,role:'访客端',amount:l.amount,total:l.amount,recipients:[{id:v.id,name:v.name}],actorId:'',time:l.time});
 }
 return batches.sort((a,b)=>b.time.localeCompare(a.time));
}
function AllocationRecords({store}:Props){
 const [query,setQuery]=useState(''),[role,setRole]=useState(''),[page,setPage]=useState(0),[detail,setDetail]=useState<AllocationBatch|null>(null);
 const [from,setFrom]=useState(''),[to,setTo]=useState('');
 const dialog=useDialogKeyboard(!!detail,()=>setDetail(null));
 const rows=allBatches(store).filter(b=>{
  const timestamp=Date.parse(b.time),day=Number.isFinite(timestamp)?new Date(timestamp+8*3600000).toISOString().slice(0,10):'';
  return (!role||b.role===role)&&(!from||!!day&&day>=from)&&(!to||!!day&&day<=to)&&
   (!query.trim()||[b.id,b.note||'',store.users.find(u=>u.id===b.actorId)?.name||'',...b.recipients.flatMap(r=>[r.id,r.name])].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 });
 const max=Math.max(0,Math.ceil(rows.length/10)-1),p=Math.min(page,max);
 function exportRows(){
  const cell=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const csv=[['批次编号','发放时间（北京时间）','账户类型','账户编号','姓名','每人积分','批次总额','操作人','备注'],
   ...rows.flatMap(b=>b.recipients.map(r=>[b.id,date(b.time),roleLabel(b.role),r.id,r.name,b.amount,b.total,store.users.find(u=>u.id===b.actorId)?.name||'历史记录',b.note||'']))]
   .map(row=>row.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='积分发放记录.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <section className="cw-panel"><div className="cw-code-toolbar"><div><h2>发放记录</h2><p>查看每批积分的账户、金额和操作时间。</p></div>
  {rows.length>0&&<button onClick={exportRows}>导出筛选结果</button>}</div>
  <div className="cw-filters"><label>搜索记录<input placeholder="姓名、账号、批次或备注" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
  <label>账户类型<select value={role} onChange={e=>{setRole(e.target.value);setPage(0)}}><option value="">全部类型</option>{roles.map(r=><option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>
  <label>开始日期<input type="date" value={from} max={to||undefined} onChange={e=>{setFrom(e.target.value);setPage(0)}}/></label>
  <label>结束日期<input type="date" value={to} min={from||undefined} onChange={e=>{setTo(e.target.value);setPage(0)}}/></label></div>
  {(query||role||from||to)&&<button className="cw-quiet" onClick={()=>{setQuery('');setRole('');setFrom('');setTo('');setPage(0)}}>清除筛选</button>}
  <div className="cw-table-scroll"><table><thead><tr><th>发放时间</th><th>账户类型</th><th>人数</th><th>每人积分</th><th>总额</th><th>操作</th></tr></thead>
  <tbody>{rows.slice(p*10,(p+1)*10).map(b=><tr key={b.id}><td>{date(b.time)}</td><td>{roleLabel(b.role)}</td><td>{b.recipients.length}</td><td>{points(b.amount)}</td><td>{points(b.total)}</td><td><button onClick={()=>setDetail(b)}>查看详情</button></td></tr>)}</tbody></table></div>
  {!rows.length&&<div className="cw-empty">暂无符合条件的发放记录。</div>}
  <div className="cw-pagination"><span>共 {rows.length} 条</span>{max>0&&<div><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1} / {max+1}</span><button disabled={p===max} onClick={()=>setPage(p+1)}>下一页</button></div>}</div>
  {detail&&<div className="overlay" onClick={()=>setDetail(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="发放详情" onClick={e=>e.stopPropagation()}>
   <h2>发放详情</h2><p>{date(detail.time)} · {roleLabel(detail.role)} · {detail.recipients.length} 人</p>
   <div className="cw-totals"><div><span>每人积分</span><b>{points(detail.amount)}</b></div><div><span>总额</span><b>{points(detail.total)}</b></div><div><span>操作人</span><b>{store.users.find(u=>u.id===detail.actorId)?.name||'历史记录'}</b></div></div>
   <div className="cw-preview-names">{detail.recipients.map(r=>r.name+' · '+r.id).join('、')}</div>
   {detail.note&&<p className="cw-note">备注 · {detail.note}</p>}
   <div className="modal-actions"><button onClick={()=>setDetail(null)}>关闭</button></div>
  </div></div>}
 </section>
}
