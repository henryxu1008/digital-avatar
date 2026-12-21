import {useEffect,useMemo,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {roundPoints} from './identity';
import {allocationRecipients,type AllocationRole} from './credit-allocation';
import {createDistributionJob,distributionCounts,processDistributionBatch,retryDistributionFailures,type DistributionJob,type DistributionRequest} from './credit-distribution-jobs';
import {organizationTreeRows,organizationPath,organizationPathItems} from './organization-tree';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
const roles:AllocationRole[]=['教师端','学生端','访客端'];
const points=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const roleLabel=(r:AllocationRole)=>r.replace('端','');

export function useDistributionRunner({store,user,setStore,notify}:Props){
 const latest=useRef(store),running=useRef(''),mounted=useRef(true);
 const [runningId,setRunningId]=useState('');
 useEffect(()=>{latest.current=store},[store]);
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[]);
 function save(next:Store){
  if(next===latest.current)return;
  persistEditorStore(next,latest.current);
  latest.current=next;setStore(next);
 }
 async function run(id:string){
  if(running.current)return;
  running.current=id;setRunningId(id);
  try{
   while(mounted.current){
    const next=processDistributionBatch(latest.current,user,id);
    if(next===latest.current)break;
    save(next);
    await new Promise(resolve=>setTimeout(resolve,80));
   }
   if(mounted.current){
    const job=latest.current.creditDistributionJobs?.find(j=>j.id===id);
   if(job){const c=distributionCounts(job);notify(c.pending?'发放已暂停，可在发放记录中继续。':c.failed?'发放结束，'+c.failed+' 个账户失败，可在发放记录中重试。':'积分发放完成，共 '+c.success+' 个账户。');}
   }
  }catch(e){if(mounted.current)notify('发放已暂停。'+(e instanceof Error?e.message:'请核对记录后继续。'))}
  finally{running.current='';if(mounted.current)setRunningId('')}
 }
 function start(request:DistributionRequest){
  if(running.current)throw new Error('已有发放任务正在处理，请稍后再试。');
  save(createDistributionJob(latest.current,user,request));void run(request.id);
 }
 function resume(id:string,retry=false){
  if(running.current)return;
  try{
   if(retry)save(retryDistributionFailures(latest.current,user,id));
   void run(id);
  }catch(e){notify(e instanceof Error?e.message:'操作失败，请重试。')}
 }
 return {runningId,start,resume};
}
type Runner=ReturnType<typeof useDistributionRunner>;

export function ScopeAllocationForm({store,runner}:{store:Store;runner:Runner}){
 const [role,setRole]=useState<AllocationRole>('教师端'),[mode,setMode]=useState<''|'all'|'manual'>('');
 const [query,setQuery]=useState(''),[org,setOrg]=useState(''),[page,setPage]=useState(0),[selected,setSelected]=useState<string[]>([]);
 const [selectedOnly,setSelectedOnly]=useState(false);
 const [amount,setAmount]=useState(''),[note,setNote]=useState(''),[pending,setPending]=useState<DistributionRequest|null>(null),[error,setError]=useState('');
 const [switchRole,setSwitchRole]=useState<AllocationRole|null>(null);
 const confirming=useRef(false),dialog=useDialogKeyboard(!!pending,()=>setPending(null)),switchDialog=useDialogKeyboard(!!switchRole,()=>setSwitchRole(null));
 const recipients=useMemo(()=>allocationRecipients(store,role),[store,role]);
 const selectedIds=useMemo(()=>new Set(selected),[selected]);
 const paths=useMemo(()=>new Map([...new Set(recipients.map(r=>r.orgId))].map(id=>[id,organizationPathItems(store,id)])),[store,recipients]);
 const term=query.trim().toLowerCase();
 const recipientMap=useMemo(()=>new Map(recipients.map(r=>[r.id,r])),[recipients]);
 const filtered=useMemo(()=>selectedOnly?selected.map(id=>recipientMap.get(id)||{id,name:id,number:id,orgId:'',balance:0}):recipients.filter(r=>(!org||(paths.get(r.orgId)||[]).some(o=>o.id===org))&&
  (!term||[r.name,r.id,r.number].join(' ').toLowerCase().includes(term))),[recipients,org,paths,term,selectedOnly,selected,recipientMap]);
 const size=10,last=Math.max(0,Math.ceil(filtered.length/size)-1),current=Math.min(page,last);
 const allFiltered=filtered.length>0&&filtered.every(r=>selectedIds.has(r.id));
 const targets=mode==='all'?recipients:mode==='manual'?recipients.filter(r=>selectedIds.has(r.id)):[];
 const pendingIds=useMemo(()=>new Set(pending?.recipientIds||[]),[pending]);
 const validAmount=/^\d+(?:\.\d{1,4})?$/.test(amount.trim())&&Number(amount)>0&&Number(amount)<=1000000;
 const validSelection=mode!=='manual'||targets.length===selected.length;
 function changeRole(r:AllocationRole){
  if(r===role)return;
  if(selected.length){setSwitchRole(r);return}
  applyRole(r);
 }
 function applyRole(r:AllocationRole){setRole(r);setMode('');setSelected([]);setQuery('');setOrg('');setSelectedOnly(false);setPage(0);setSwitchRole(null)}
 function toggle(id:string){setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id])}
 function toggleFiltered(){
  const ids=new Set(filtered.map(r=>r.id));
  setSelected(old=>allFiltered?old.filter(id=>!ids.has(id)):[...new Set([...old,...ids])]);
 }
 function preview(){
  if(!mode||!targets.length||!validAmount||!validSelection)return;
  confirming.current=false;setError('');
  setPending({id:crypto.randomUUID(),role,amount:Number(amount),note:note.trim(),scopeLabel:mode==='all'?'全部启用'+roleLabel(role):'指定'+roleLabel(role),recipientIds:targets.map(r=>r.id)});
 }
 function confirm(){
  if(!pending||confirming.current)return;
  confirming.current=true;
  try{runner.start(pending);setPending(null);setAmount('');setNote('');setSelected([]);setQuery('');setOrg('');setSelectedOnly(false);setPage(0);setMode('')}
  catch(e){confirming.current=false;setError(e instanceof Error?e.message:'发放失败，请重试。')}
 }
 return <div className="cw-allocation">
  <section className="cw-panel cw-scope-panel">
   <div className="cw-section-head"><div><h2>选择发放对象</h2><p>选择账户类型和发放人员。</p></div></div>
   <div className="cw-segment" aria-label="账户类型">{roles.map(r=><button key={r} aria-pressed={role===r} onClick={()=>changeRole(r)}>{roleLabel(r)}</button>)}</div>
   <div className="cw-choice-row" aria-label="发放人员">
    <button aria-pressed={mode==='all'} onClick={()=>{setMode('all');setSelectedOnly(false)}}>全部发放</button>
    <button aria-pressed={mode==='manual'} onClick={()=>setMode('manual')}>选择人员</button>
   </div>
   {mode==='all'&&<p className="cw-choice-hint">向该类型所有启用账户发放积分。</p>}
   {mode==='manual'&&<div className="cw-person-picker">
    {!selectedOnly&&<div className="cw-filters"><label>搜索账户<input placeholder="姓名、账号或工学号" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
     {role!=='访客端'&&<label>所属组织<select value={org} onChange={e=>{setOrg(e.target.value);setPage(0)}}><option value="">全部组织</option>{organizationTreeRows(store).map(({org:o,depth})=><option key={o.id} value={o.id}>{'　'.repeat(depth)}{o.name}</option>)}</select></label>}
    </div>}
    <div className="cw-list-head">{selectedOnly?<b>已选人员</b>:<label><input type="checkbox" checked={allFiltered} disabled={!filtered.length} ref={el=>{if(el)el.indeterminate=!allFiltered&&filtered.some(r=>selectedIds.has(r.id))}} onChange={toggleFiltered}/> 选择全部筛选结果</label>}
     <label><input type="checkbox" checked={selectedOnly} disabled={!selected.length&&!selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);setPage(0)}}/> 仅看已选</label><span>共 {points(filtered.length)} 人</span></div>
    <div className="cw-accounts">{filtered.slice(current*size,(current+1)*size).map(r=><label className="cw-account" key={r.id}>
     <input type="checkbox" checked={selectedIds.has(r.id)} onChange={()=>toggle(r.id)}/><span className="cw-avatar">{r.name.slice(0,1)}</span>
     <span className="cw-person"><strong>{r.name}</strong><small>{r.number} · {r.id}</small></span>
     <span className="cw-org">{!recipientMap.has(r.id)?'账户已停用或不存在':r.orgId?organizationPath(store,r.orgId):'访客账户'}</span>
    </label>)}{!filtered.length&&<div className="cw-empty">暂无匹配账户</div>}</div>
    <div className="cw-pagination"><span>已选 {points(selected.length)} 人 {selected.length>0&&<button className="cw-quiet" onClick={()=>setSelected([])}>清空选择</button>}</span>
     {last>0&&<div><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>
   </div>}
   <div className="cw-scope-result"><strong>{points(targets.length)}</strong><span>位发放对象</span></div>
   {mode==='all'&&!targets.length&&<p>当前没有启用账户。</p>}
   {mode==='manual'&&!validSelection&&<p className="cw-error" role="alert">部分账户已停用或不存在，请在「仅看已选」中取消勾选。</p>}
   <p className="cw-scope-hint">确认后锁定名单，系统自动分批处理。</p>
  </section>
  <section className="cw-panel cw-summary"><h2>填写积分</h2><p>积分进入账户共享余额。</p>
   <label>每人积分<input type="number" min="0.0001" max="1000000" step="0.0001" placeholder="输入积分数量" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   {amount&&!validAmount&&<small className="cw-error">请输入有效数值，最多四位小数。</small>}
   <label>发放备注（选填）<input maxLength={200} placeholder="如：学期实训额度" value={note} onChange={e=>setNote(e.target.value)}/></label>
   <div className="cw-totals"><div><span>发放人数</span><b>{points(targets.length)}</b></div><div><span>发放总额</span><strong>{points(validAmount?roundPoints(Number(amount)*targets.length):0)} <small>积分</small></strong></div></div>
   <button className="cw-primary" disabled={!targets.length||!validAmount||!validSelection||!!runner.runningId} onClick={preview}>核对发放</button>
   {runner.runningId&&<small>正在分批发放，请保持页面打开。</small>}
  </section>
  {pending&&<div className="overlay" onClick={()=>setPending(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认批量发放" onClick={e=>e.stopPropagation()}>
   <h2>确认发放积分</h2><p>确认后将按名单分批入账。再次提交会重复发放，请核对人数和总额。</p>
   <div className="cw-totals"><div><span>账户类型</span><b>{roleLabel(pending.role)}</b></div><div><span>发放范围</span><b>{pending.scopeLabel}</b></div>
    <div><span>人数</span><b>{points(pending.recipientIds.length)}</b></div><div><span>每人积分</span><b>{points(pending.amount)}</b></div>
    <div><span>发放总额</span><strong>{points(roundPoints(pending.amount*pending.recipientIds.length))}</strong></div></div>
   {pending.scopeLabel.startsWith('指定')&&<p className="cw-preview-names">{recipients.filter(r=>pendingIds.has(r.id)).slice(0,20).map(r=>r.name+' · '+r.id).join('、')}{pending.recipientIds.length>20?' 等':''}</p>}
   {pending.note&&<p>备注 · {pending.note}</p>}{error&&<p className="cw-error" role="alert">{error}</p>}
   <div className="modal-actions"><button onClick={()=>setPending(null)}>取消</button><button className="cw-primary" onClick={confirm}>确认发放</button></div>
  </div></div>}
  {switchRole&&<div className="overlay" onClick={()=>setSwitchRole(null)}><div ref={switchDialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="切换账户类型" onClick={e=>e.stopPropagation()}>
   <h2>切换账户类型</h2><p>切换至{roleLabel(switchRole)}将清空已选的 {selected.length} 位人员。</p>
   <div className="modal-actions"><button onClick={()=>setSwitchRole(null)}>取消</button><button className="cw-primary" onClick={()=>applyRole(switchRole)}>确认切换</button></div>
  </div></div>}
 </div>;
}


export function DistributionJobs({store,runner}:{store:Store;runner:Runner}){
 const [detailId,setDetailId]=useState(''),[page,setPage]=useState(0),[filter,setFilter]=useState<'all'|'failed'|'pending'|'success'>('all');
 const [jobPage,setJobPage]=useState(0),[action,setAction]=useState<{id:string;retry:boolean}|null>(null);
 const dialog=useDialogKeyboard(!!detailId,()=>setDetailId(''));
 const actionDialog=useDialogKeyboard(!!action,()=>setAction(null));
 const jobs=store.creditDistributionJobs||[],detail=jobs.find(j=>j.id===detailId);
 if(!jobs.length)return null;
 function status(j:DistributionJob){const c=distributionCounts(j);return runner.runningId===j.id?'处理中':c.pending?'待继续':c.failed?'部分失败':'已完成'}
 const list=detail?.recipients.filter(r=>filter==='all'||r.status===filter)||[],last=Math.max(0,Math.ceil(list.length/20)-1),current=Math.min(page,last);
 const jobLast=Math.max(0,Math.ceil(jobs.length/10)-1),jobCurrent=Math.min(jobPage,jobLast),actionJob=jobs.find(j=>j.id===action?.id);
 function confirmAction(){if(!action||!actionJob||runner.runningId)return;runner.resume(action.id,action.retry);setAction(null)}
 return <section className="cw-panel"><h2>批量发放任务</h2><p>查看分批进度，中断后可继续，失败账户可重试。</p>
  <div className="cw-table-scroll"><table><thead><tr><th>范围</th><th>进度</th><th>状态</th><th>操作</th></tr></thead><tbody>{jobs.slice(jobCurrent*10,jobCurrent*10+10).map(j=>{const c=distributionCounts(j);return <tr key={j.id}><td>{j.scopeLabel} · {roleLabel(j.role)}</td><td>成功 {c.success} / {c.total} · 失败 {c.failed}</td><td>{status(j)}</td><td><div className="cw-row-actions"><button onClick={()=>{setDetailId(j.id);setPage(0);setFilter('all')}}>查看任务</button>{c.pending>0&&runner.runningId!==j.id&&<button disabled={!!runner.runningId} onClick={()=>setAction({id:j.id,retry:false})}>继续发放</button>}{!c.pending&&c.failed>0&&<button disabled={!!runner.runningId} onClick={()=>setAction({id:j.id,retry:true})}>重试失败</button>}</div></td></tr>})}</tbody></table></div>
  {jobLast>0&&<div className="cw-pagination"><span>共 {jobs.length} 个任务</span><div><button disabled={!jobCurrent} onClick={()=>setJobPage(jobCurrent-1)}>上一页</button><span>{jobCurrent+1} / {jobLast+1}</span><button disabled={jobCurrent===jobLast} onClick={()=>setJobPage(jobCurrent+1)}>下一页</button></div></div>}
  {action&&actionJob&&<div className="overlay" onClick={()=>setAction(null)}><div ref={actionDialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认继续发放" onClick={e=>e.stopPropagation()}>
   <h2>{action.retry?'确认重试失败账户':'确认继续发放'}</h2><p>{actionJob.scopeLabel} · 每人 {points(actionJob.amount)} 积分</p>
   <p>本次处理 {points(action.retry?distributionCounts(actionJob).failed:distributionCounts(actionJob).pending)} 个账户。已成功入账的账户不会重复发放。</p>
   <div className="modal-actions"><button onClick={()=>setAction(null)}>取消</button><button className="cw-primary" disabled={!!runner.runningId} onClick={confirmAction}>确认{action.retry?'重试':'继续'}</button></div>
  </div></div>}
  {detail&&<div className="overlay" onClick={()=>setDetailId('')}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="发放任务详情" onClick={e=>e.stopPropagation()}>
   <h2>发放任务详情</h2><p>{detail.scopeLabel} · 每人 {points(detail.amount)} 积分 · {status(detail)}</p>
   <div className="cw-totals">{Object.entries(distributionCounts(detail)).map(([key,n])=><div key={key}><span>{{success:'成功',failed:'失败',pending:'待处理',total:'总人数'}[key]}</span><b>{points(n)}</b></div>)}</div>
   <label className="cw-scope-select">账户状态<select value={filter} onChange={e=>{setFilter(e.target.value as typeof filter);setPage(0)}}><option value="all">全部</option><option value="success">成功</option><option value="failed">失败</option><option value="pending">待处理</option></select></label>
   <div className="cw-preview-names">{list.length?list.slice(current*20,current*20+20).map(r=><div key={r.id}>{r.name} · {r.id} · {r.status==='success'?'成功':r.status==='failed'?r.error:'待处理'}</div>):'暂无符合条件的账户。'}</div>
   <div className="cw-pagination"><span>{list.length} 个账户</span>{last>0&&<div><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>
   <div className="modal-actions"><button onClick={()=>setDetailId('')}>关闭</button></div>
  </div></div>}
 </section>;
}
