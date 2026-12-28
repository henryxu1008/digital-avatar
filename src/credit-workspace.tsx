import {visitVisitorAllocations} from './commerce-history';
import {filterHistory,mergeHistory,readHistoryPage,type HistorySource} from './history-page';
import {HistoryReadStatus,useHistoryRead} from './history-list';
import {useEffect,useRef,useState,useMemo} from 'react';
import type {Store,User} from './identity';
import {roundPoints} from './identity';
import {type AllocationRole,type AllocationBatch} from './credit-allocation';


import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {CreditCodeWorkspace} from './credit-code-workspace';
import {commissionPolicy,saveCommissionPolicy} from './settlement-policy';
import {ScopeAllocationForm,DistributionJobs,useDistributionRunner} from './credit-distribution-workspace';
import {distributionCounts} from './credit-distribution-jobs';
import {CreditAutomationUI} from './credit-automation-ui';
import type {AutomationAward} from './credit-automation-engine';
import {canManageAdminPage} from './admin-roles';
import './credit-workspace.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
const roles:AllocationRole[]=['教师端','学生端','访客端'];
const roleLabel=(r:AllocationRole)=>r.replace('端','');
const points=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const date=(s:string)=>Number.isFinite(Date.parse(s))?new Date(s).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'时间未记录';
const tabs=['手动发放','自动发放','兑换码','发放记录','结算规则'] as const;

export function CreditWorkspace(props:Props){
 const [tab,setTab]=useState<typeof tabs[number]>('手动发放');
 const showRules=!canManageAdminPage(props.store,props.user,'服务结算');
 const automationGuard=useRef<(()=>boolean)|null>(null),rulesGuard=useRef<(()=>boolean)|null>(null);
 const leaveGuard=props.leaveGuard;
 useEffect(()=>{
  if(!leaveGuard)return;
  const guard=()=> (!automationGuard.current||automationGuard.current())&&(!rulesGuard.current||rulesGuard.current());
  leaveGuard.current=guard;
  return()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[leaveGuard]);
 const runner=useDistributionRunner(props);
 return <div className="credit-workspace">
  <header className="cw-heading"><div><h1>积分发放</h1><p>管理手动发放、自动赠送和兑换码。</p></div></header>
  <nav className="cw-tabs" aria-label="积分发放分区">{tabs.filter(t=>t!=='结算规则'||showRules).map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  <div hidden={tab!=='手动发放'}>
   <ScopeAllocationForm store={props.store} runner={runner}/>
  </div>
  <div hidden={tab!=='自动发放'}><CreditAutomationUI {...props} visible={tab==='自动发放'} leaveGuard={automationGuard}/></div>
  <div hidden={tab!=='兑换码'}><CreditCodeWorkspace {...props}/></div>
  {showRules&&<div hidden={tab!=='结算规则'}><CreditRules {...props} leaveGuard={rulesGuard}/></div>}
  <div hidden={tab!=='发放记录'}><DistributionJobs store={props.store} runner={runner}/><AllocationRecords {...props}/></div>
 </div>
}

export function CreditRules({store,user,setStore,notify,leaveGuard}:Props){
 const policy=commissionPolicy(store),[draft,setDraft]=useState<{rate:string;version:string}|null>(null);
 const rate=draft?.rate??String(policy.rate),conflict=!!draft&&draft.version!==policy.version;
 const dirty=!!draft&&Number(draft.rate)!==policy.rate;
 useEffect(()=>{
  if(!dirty)return;
  const guard=()=>window.confirm('结算规则尚未保存，确认离开？');
  const unload=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  if(leaveGuard)leaveGuard.current=guard;
  window.addEventListener('beforeunload',unload);
  return()=>{window.removeEventListener('beforeunload',unload);if(leaveGuard?.current===guard)leaveGuard.current=null};
 },[dirty,leaveGuard]);
 function save(){
  if(conflict){notify('规则已在其他页面更新，请载入最新规则。');return}
  const next=saveCommissionPolicy(store,user,Number(rate));
  if(next===store){notify('规则未更新，请检查比例');return}
  try{persistEditorStore(next,store);setStore(next);setDraft(null);notify('抽成规则已更新')}
  catch(e){notify(e instanceof Error?e.message:'保存失败，请重试。')}
 }
 return <section className="cw-panel"><h2>平台抽成规则</h2><p>倍数定价服务先扣除平台基础费，再对加价部分抽成。原有定价服务按总扣费抽成。本人使用仍扣费，作者不获得自有收益。</p>
  <form className="cw-rule-form" onSubmit={e=>{e.preventDefault();save()}}>
   <label>抽成比例（%）<input required type="number" min="0" max="100" step="0.01" value={rate} disabled={conflict} onChange={e=>setDraft({rate:e.target.value,version:draft?.version??policy.version})}/></label>
   <button className="cw-primary" disabled={conflict||rate.trim()===''||Number(rate)===policy.rate}>保存规则</button>
  </form><small>当前 {policy.rate}% · 仅影响后续调用</small>
  {conflict&&<div className="cw-inline-warning" role="alert">规则已在其他页面更新。<button onClick={()=>setDraft(null)}>载入最新规则</button></div>}
 </section>
}

type RecordBatch=AllocationBatch & {automatic?:AutomationAward};
function allBatches(store:Store):RecordBatch[]{
 const jobs=store.creditDistributionJobs||[],chunkIds=new Set(jobs.flatMap(j=>j.batchIds));
 const batches:RecordBatch[]=[...(store.creditAllocationBatches||[]).filter(b=>!chunkIds.has(b.id))];
 for(const a of store.creditAutomationAwards||[]){
  const name=a.role==='访客端'?store.visitorAccounts?.find(v=>v.id===a.accountId)?.name:store.users.find(u=>u.id===a.accountId&&u.role===a.role)?.name;
  batches.push({id:a.id,role:a.role,amount:a.amount,total:a.amount,recipients:[{id:a.accountId,name:name||a.accountId}],actorId:'',time:a.createdAt,automatic:a});
 }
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
 return batches.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
}
function AllocationRecords({store,user,notify}:Props){
 const [query,setQuery]=useState(''),[role,setRole]=useState(''),[source,setSource]=useState(''),[page,setPage]=useState(0),[detail,setDetail]=useState<RecordBatch|null>(null);
 const [from,setFrom]=useState(''),[to,setTo]=useState('');
 const dialog=useDialogKeyboard(!!detail,()=>setDetail(null));
 const stream=useMemo(()=>{
  const names=new Map(store.visitorAccounts?.map(v=>[v.id,v.name]));
  const legacy:HistorySource<RecordBatch>=(visit,signal,offset)=>visitVisitorAllocations(store,user.id,(l,id)=>{
   if(offset){offset--;return}
   return visit({id:'legacy-visitor-'+id+'-'+l.orderId,role:'访客端',amount:l.amount,total:l.amount,recipients:[{id,name:names.get(id)||id}],actorId:'',time:l.time});
  },signal,true);
  return filterHistory(mergeHistory(legacy,allBatches(store),row=>Date.parse(row.time)),b=>{
  const timestamp=Date.parse(b.time),day=Number.isFinite(timestamp)?new Date(timestamp+8*3600000).toISOString().slice(0,10):'';
  return (!role||b.role===role)&&(!source||(source==='auto'?!!b.automatic:!b.automatic))&&(!from||!!day&&day>=from)&&(!to||!!day&&day<=to)&&
   (!query.trim()||[b.id,b.note||'',...b.automatic?.lines.map(l=>l.label)||[],store.users.find(u=>u.id===b.actorId)?.name||'',...b.recipients.flatMap(r=>[r.id,r.name])].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  });
 },[store,user.id,role,source,from,to,query]);
 const request=useMemo(()=>(signal:AbortSignal)=>readHistoryPage(stream,page+1,undefined,signal,10),[stream,page]);
 const history=useHistoryRead(request);
 const {rows=[],total=0,pages=1,current=1}=history.data??{},p=current-1,max=pages-1;
 const download=useRef<AbortController|null>(null);
 useEffect(()=>()=>{download.current?.abort();download.current=null},[stream]);
 async function exportRows(){
  if(download.current)return;
  const controller=new AbortController();download.current=controller;
  try{
  const cell=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const parts:Blob[]=[];
  let csv='\uFEFF'+['批次编号','发放时间（北京时间）','来源','账户类型','账户编号','姓名','每人积分','批次总额','操作人','备注'].map(cell).join(',');
  await stream(b=>{
   for(const r of b.recipients){
    csv+='\r\n'+[b.id,date(b.time),b.automatic?'自动发放':'手动发放',roleLabel(b.role),r.id,r.name,b.amount,b.total,b.automatic?'系统自动':store.users.find(u=>u.id===b.actorId)?.name||'历史记录',b.automatic?.lines.map(l=>l.label+' '+l.amount).join('；')||b.note||''].map(cell).join(',');
    if(csv.length>=65536){parts.push(new Blob([csv]));csv=''}
   }
  },controller.signal,0);
  controller.signal.throwIfAborted();
  const url=URL.createObjectURL(new Blob([...parts,csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='积分发放记录.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){if(!controller.signal.aborted)notify(e instanceof Error?e.message:'记录读取失败。')}
  finally{if(download.current===controller)download.current=null}
 }
 return <section className="cw-panel"><div className="cw-code-toolbar"><div><h2>发放记录</h2><p>查看每批积分的账户、金额和操作时间。</p></div>
  {rows.length>0&&<button onClick={exportRows}>导出筛选结果</button>}</div>
  <div className="cw-filters"><label>搜索记录<input placeholder="姓名、账号、批次或备注" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
  <label>账户类型<select value={role} onChange={e=>{setRole(e.target.value);setPage(0)}}><option value="">全部类型</option>{roles.map(r=><option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>
  <label>发放来源<select value={source} onChange={e=>{setSource(e.target.value);setPage(0)}}><option value="">全部来源</option><option value="auto">自动发放</option><option value="manual">手动发放</option></select></label>
  <label>开始日期<input type="date" value={from} max={to||undefined} onChange={e=>{setFrom(e.target.value);setPage(0)}}/></label>
  <label>结束日期<input type="date" value={to} min={from||undefined} onChange={e=>{setTo(e.target.value);setPage(0)}}/></label></div>
  {(query||role||source||from||to)&&<button className="cw-quiet" onClick={()=>{setQuery('');setRole('');setSource('');setFrom('');setTo('');setPage(0)}}>清除筛选</button>}
  <div className="cw-table-scroll"><table><thead><tr><th>发放时间</th><th>来源</th><th>账户类型</th><th>人数</th><th>每人积分</th><th>总额</th><th>操作</th></tr></thead>
  <tbody>{rows.map(b=><tr key={b.id}><td>{date(b.time)}</td><td>{b.automatic?'自动发放':'手动发放'}</td><td>{roleLabel(b.role)}</td><td>{b.recipients.length}</td><td>{points(b.amount)}</td><td>{points(b.total)}</td><td><button onClick={()=>setDetail(b)}>查看详情</button></td></tr>)}</tbody></table></div>
  <HistoryReadStatus {...history}/>{history.data&&!total&&<div className="cw-empty">暂无符合条件的发放记录。</div>}
  <div className="cw-pagination"><span>共 {total} 条</span>{max>0&&<div><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1} / {max+1}</span><button disabled={p===max} onClick={()=>setPage(p+1)}>下一页</button></div>}</div>
  {detail&&<div className="overlay" onClick={()=>setDetail(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="发放详情" onClick={e=>e.stopPropagation()}>
   <h2>发放详情</h2><p>{date(detail.time)} · {roleLabel(detail.role)} · {detail.recipients.length} 人</p>
   <div className="cw-totals"><div><span>每人积分</span><b>{points(detail.amount)}</b></div><div><span>总额</span><b>{points(detail.total)}</b></div><div><span>操作人</span><b>{detail.automatic?'系统自动':store.users.find(u=>u.id===detail.actorId)?.name||'历史记录'}</b></div></div>
   {detail.automatic&&<div className="cw-preview-names">{detail.automatic.lines.map((l,i)=><div key={i}>{l.label} · {points(l.amount)} 积分</div>)}</div>}
   <div className="cw-preview-names">{detail.recipients.map(r=>r.name+' · '+r.id).join('、')}</div>
   {detail.note&&<p className="cw-note">备注 · {detail.note}</p>}
   <div className="modal-actions"><button onClick={()=>setDetail(null)}>关闭</button></div>
  </div></div>}
 </section>
}
