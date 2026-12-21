import {useMemo,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {roundPoints} from './identity';
import {allocationIssue,allocationRecipients,allocateCreditBatch,type AllocationRole,type AllocationRequest,type AllocationBatch} from './credit-allocation';
import {organizationPath,organizationPathItems,organizationTreeRows} from './organization-tree';
import {classTeacherIds} from './class-teachers';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {CreditCodeWorkspace} from './credit-code-workspace';
import {CourseBudgetPanel} from './course-budget-panel';
import {commissionPolicy,saveCommissionPolicy} from './settlement-policy';
import {ScopeAllocationForm,DistributionJobs,useDistributionRunner} from './credit-distribution-workspace';
import {distributionCounts} from './credit-distribution-jobs';
import './credit-workspace.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
const roles:AllocationRole[]=['教师端','学生端','访客端'];
const roleLabel=(r:AllocationRole)=>r.replace('端','');
const points=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const date=(s:string)=>Number.isFinite(Date.parse(s))?new Date(s).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'时间未记录';
const tabs=['积分分配','兑换码','规则与预算','发放记录'] as const;

export function CreditWorkspace(props:Props){
 const [tab,setTab]=useState<typeof tabs[number]>('积分分配');
 const [mode,setMode]=useState<'scope'|'manual'>('scope');
 const runner=useDistributionRunner(props);
 return <div className="credit-workspace">
  <header className="cw-heading"><div><h1>额度与兑换码</h1><p>分配账户积分，管理兑换码与结算规则。</p></div></header>
  <nav className="cw-tabs" aria-label="额度管理分区">{tabs.map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  <div hidden={tab!=='积分分配'}>
   <div className="cw-segment cw-mode" aria-label="发放方式">
    <button aria-pressed={mode==='scope'} onClick={()=>setMode('scope')}>范围发放</button>
    <button aria-pressed={mode==='manual'} onClick={()=>setMode('manual')}>指定账户</button>
   </div>
   <div hidden={mode!=='scope'}><ScopeAllocationForm store={props.store} runner={runner}/></div>
   <div hidden={mode!=='manual'}><AllocationForm {...props}/></div>
  </div>
  <div hidden={tab!=='兑换码'}><CreditCodeWorkspace {...props}/></div>
  <div hidden={tab!=='规则与预算'}><CreditRules {...props}/><details className="cw-advanced"><summary>高级设置 · 课程月度预算</summary><CourseBudgetPanel {...props}/></details></div>
  <div hidden={tab!=='发放记录'}><DistributionJobs store={props.store} runner={runner}/><AllocationRecords {...props}/></div>
 </div>
}

function AllocationForm({store,user,setStore,notify}:Props){
 const [role,setRole]=useState<AllocationRole>('教师端'),[query,setQuery]=useState(''),[org,setOrg]=useState(''),[cls,setCls]=useState('');
 const [selected,setSelected]=useState<string[]>([]),[amount,setAmount]=useState(''),[page,setPage]=useState(0);
 const [selectedOnly,setSelectedOnly]=useState(false),[note,setNote]=useState(''),[switchTo,setSwitchTo]=useState<AllocationRole|null>(null);
 const [pending,setPending]=useState<AllocationRequest|null>(null);
 const saving=useRef(false),dialog=useDialogKeyboard(!!pending,()=>setPending(null));
 const switchDialog=useDialogKeyboard(!!switchTo,()=>setSwitchTo(null));
 const recipients=useMemo(()=>allocationRecipients(store,role),[store,role]);
 const selectedIds=useMemo(()=>new Set(selected),[selected]);
 const recipientIds=useMemo(()=>new Set(recipients.map(r=>r.id)),[recipients]);
 const paths=useMemo(()=>new Map([...new Set(recipients.map(r=>r.orgId))].map(id=>[id,organizationPathItems(store,id)])),[store,recipients]);
 const classroom=store.classes.find(c=>String(c.id)===cls),term=query.trim().toLowerCase();
 const filtered=recipients.filter(r=>{
  const path=paths.get(r.orgId)||[];
  return (!selectedOnly||selectedIds.has(r.id))&&(!org||path.some(o=>o.id===org))&&(!classroom||(role==='教师端'?classTeacherIds(classroom).includes(r.id):classroom.studentIds.includes(r.id)))&&
   (!term||[r.name,r.id,r.number,path.map(o=>o.name).join(' ')].join(' ').toLowerCase().includes(term));
 });
 const size=10,maxPage=Math.max(0,Math.ceil(filtered.length/size)-1),currentPage=Math.min(page,maxPage);
 const visible=filtered.slice(currentPage*size,(currentPage+1)*size);
 const allSelected=filtered.length>0&&filtered.every(r=>selectedIds.has(r.id));
 const unavailable=selected.filter(id=>!recipientIds.has(id));
 const validAmount=/^\d+(?:\.\d{1,4})?$/.test(amount.trim())&&Number(amount)>0&&Number(amount)<=1000000;
 const total=validAmount?roundPoints(Number(amount)*selected.length):0;
 function applyRole(r:AllocationRole){
  setRole(r);setSelected([]);setQuery('');setOrg('');setCls('');setPage(0);setSelectedOnly(false);setSwitchTo(null);setNote('');
 }
 function switchRole(r:AllocationRole){
  if(r===role)return;
  if(selected.length||note.trim()){setSwitchTo(r);return}
  applyRole(r);
 }
 function toggle(id:string){
  if(selected.includes(id))setSelected(selected.filter(x=>x!==id));
  else if(selected.length>=1000)notify('单次最多选择 1000 个账户');
  else setSelected([...selected,id]);
 }
 function selectAll(){
  if(allSelected){const ids=new Set(filtered.map(r=>r.id));setSelected(selected.filter(id=>!ids.has(id)));return}
  const next=[...new Set([...selected,...filtered.map(r=>r.id)])];
  if(next.length>1000){notify('单次最多选择 1000 个账户，请缩小筛选范围');return}
  setSelected(next);
 }
 function preview(){
  const req={id:crypto.randomUUID(),role,recipientIds:selected,amount:Number(amount),note:note.trim()};
  const issue=allocationIssue(store,user,req);
  if(!validAmount||issue){notify(issue||'请输入有效积分数量');return}
  saving.current=false;setPending(req);
 }
 function confirm(){
  if(!pending||saving.current)return;
  const issue=allocationIssue(store,user,pending);
  if(issue){notify(issue);setPending(null);return}
  saving.current=true;
  try{
   const next=allocateCreditBatch(store,user,pending);
   if(next===store)throw new Error('分配未完成，请核对账户。');
   persistEditorStore(next,store);setStore(next);setPending(null);setSelected([]);setAmount('');setNote('');setSelectedOnly(false);setPage(0);notify('积分已分配');
  }catch(e){saving.current=false;notify(e instanceof Error?e.message:'保存失败，请重试');}
 }
 const pendingNames=pending?.recipientIds.map(id=>{const r=recipients.find(r=>r.id===id);return r?r.name+' · '+r.id:id})||[];
 return <div className="cw-allocation">
  <div className="cw-panel cw-recipient-panel">
   <div className="cw-section-head"><div><h2>选择账户</h2><p>可跨筛选条件保留选择，单次最多 1000 个账户。</p></div></div>
   <div className="cw-segment" aria-label="账户类型">{roles.map(r=><button key={r} aria-pressed={role===r} onClick={()=>switchRole(r)}>{roleLabel(r)}</button>)}</div>
   <div className="cw-filters">
    <label>搜索账户<input placeholder="姓名、账号或工学号" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
    {role!=='访客端'&&<><label>所属组织<select value={org} onChange={e=>{setOrg(e.target.value);setCls('');setPage(0)}}><option value="">全部组织</option>{organizationTreeRows(store).map(({org:o,depth})=><option key={o.id} value={o.id}>{'　'.repeat(depth)}{o.name}</option>)}</select></label>
    <label>关联班级<select value={cls} onChange={e=>{setCls(e.target.value);setPage(0)}}><option value="">全部班级</option>{store.classes.filter(c=>!org||organizationPathItems(store,c.orgId).some(o=>o.id===org)).map(c=><option key={c.id} value={String(c.id)}>{c.name} · {c.id}</option>)}</select></label></>}
   </div>
   <div className="cw-list-head">{selectedOnly?<b>已选账户</b>:<label><input type="checkbox" checked={allSelected} disabled={!filtered.length} ref={el=>{if(el)el.indeterminate=!allSelected&&filtered.some(r=>selectedIds.has(r.id))}} onChange={selectAll}/> 选择筛选结果</label>}
    <label><input type="checkbox" checked={selectedOnly} disabled={!selected.length&&!selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);setQuery('');setOrg('');setCls('');setPage(0)}}/> 仅看已选</label><span>共 {filtered.length} 个账户</span></div>
   <div className="cw-accounts">{visible.map(r=><label className="cw-account" key={r.id}>
    <input type="checkbox" checked={selectedIds.has(r.id)} onChange={()=>toggle(r.id)}/>
    <span className="cw-avatar">{r.name.slice(0,1)}</span><span className="cw-person"><strong>{r.name}</strong><small>{r.number}{r.number!==r.id?' · '+r.id:''}</small></span>
    <span className="cw-org">{r.orgId?organizationPath(store,r.orgId):'访客账户'}<small>总余额 {points(r.balance)} 积分</small></span>
   </label>)}{!visible.length&&<div className="cw-empty">{selectedOnly?'暂无可显示的已选账户。':'没有匹配的账户，请调整筛选条件。'}</div>}</div>
   {unavailable.length>0&&<div className="cw-inline-warning">有 {unavailable.length} 个已选账户已不可用。<button onClick={()=>setSelected(selected.filter(id=>!unavailable.includes(id)))}>移除不可用账户</button></div>}
   <div className="cw-pagination"><span>已选 {selected.length} 个</span>{maxPage>0&&<div><button disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>上一页</button><span>{currentPage+1} / {maxPage+1}</span><button disabled={currentPage===maxPage} onClick={()=>setPage(currentPage+1)}>下一页</button></div>}</div>
  </div>
  <div className="cw-panel cw-summary"><h2>分配额度</h2><p>管理员直接发放到共享余额，供会话使用。</p>
   <label>每人积分<input type="number" min="0.0001" max="1000000" step="0.0001" placeholder="输入积分数量" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   {amount&&!validAmount&&<small className="cw-error">请输入大于零且不超过 1000000 的数值，最多四位小数。</small>}
   <label>发放备注（选填）<input maxLength={200} placeholder="如：课程实训补充" value={note} onChange={e=>setNote(e.target.value)}/></label>
   <div className="cw-totals"><div><span>所选账户</span><b>{selected.length} 个</b></div><div><span>分配总额</span><strong>{points(total)} <small>积分</small></strong></div></div>
   <button className="cw-primary" disabled={!selected.length||!validAmount||!!unavailable.length} onClick={preview}>核对并分配</button>
   {selected.length>0&&<button className="cw-quiet" onClick={()=>{setSelected([]);setSelectedOnly(false);setPage(0)}}>清空选择</button>}
  </div>
  {pending&&<div className="overlay" onClick={()=>setPending(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认积分分配" onClick={e=>e.stopPropagation()}>
   <h2>确认积分分配</h2><p>请核对账户和积分数量。确认后将立即入账。</p>
   <div className="cw-totals"><div><span>账户类型</span><b>{roleLabel(pending.role)}</b></div><div><span>每人积分</span><b>{points(pending.amount)}</b></div><div><span>人数</span><b>{pendingNames.length}</b></div><div><span>总额</span><strong>{points(roundPoints(pending.amount*pendingNames.length))}</strong></div></div>
   <div className="cw-preview-names">{pendingNames.join('、')}</div>
   {pending.note&&<p className="cw-note">备注 · {pending.note}</p>}
   <div className="modal-actions"><button onClick={()=>setPending(null)}>取消</button><button className="cw-primary" onClick={confirm}>确认分配</button></div>
  </div></div>}
  {switchTo&&<div className="overlay" onClick={()=>setSwitchTo(null)}><div ref={switchDialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="切换账户类型" onClick={e=>e.stopPropagation()}>
   <h2>切换账户类型</h2><p>切换至{roleLabel(switchTo)}将清空当前选择和备注。已选 {selected.length} 个账户。</p>
   <div className="modal-actions"><button onClick={()=>setSwitchTo(null)}>取消</button><button className="cw-primary" onClick={()=>applyRole(switchTo)}>确认切换</button></div>
  </div></div>}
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
