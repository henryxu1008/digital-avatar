import {useEffect,useMemo,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {roundPoints} from './identity';
import type {AllocationRole} from './credit-allocation';
import {createDistributionJob,distributionCounts,DISTRIBUTION_BATCH_SIZE,processDistributionBatch,retryDistributionFailures,scopedDistributionRecipients,type DistributionJob,type DistributionRequest,type DistributionScope} from './credit-distribution-jobs';
import {organizationTreeRows,organizationPath} from './organization-tree';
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
    if(job){const c=distributionCounts(job);notify(c.failed?'发放结束，'+c.failed+' 个账户失败，可在发放记录中重试。':'积分发放完成，共 '+c.success+' 个账户。');}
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
 const [role,setRole]=useState<AllocationRole>('教师端'),[kind,setKind]=useState<''|DistributionScope['kind']>(''),[scopeId,setScopeId]=useState('');
 const [amount,setAmount]=useState(''),[note,setNote]=useState(''),[pending,setPending]=useState<DistributionRequest|null>(null),[error,setError]=useState('');
 const confirming=useRef(false),dialog=useDialogKeyboard(!!pending,()=>setPending(null));
 const scope:DistributionScope={kind:kind||'all',id:scopeId};
 const recipients=useMemo(()=>kind?scopedDistributionRecipients(store,role,scope):[],[store,role,kind,scopeId]);
 const validAmount=/^\d+(?:\.\d{1,4})?$/.test(amount.trim())&&Number(amount)>0&&Number(amount)<=1000000;
 const label=kind==='all'?'全部启用'+roleLabel(role):kind==='org'?organizationPath(store,scopeId):kind==='class'?store.classes.find(c=>c.id===scopeId)?.name||'':'';
 function preview(){
  if(!kind||!label||!recipients.length||!validAmount)return;
  confirming.current=false;setError('');
  setPending({id:crypto.randomUUID(),role,amount:Number(amount),note:note.trim(),scopeLabel:label,recipientIds:recipients.map(r=>r.id)});
 }
 function confirm(){
  if(!pending||confirming.current)return;
  confirming.current=true;
  try{runner.start(pending);setPending(null);setAmount('');setNote('');setKind('');setScopeId('')}
  catch(e){confirming.current=false;setError(e instanceof Error?e.message:'发放失败，请重试。')}
 }
 return <div className="cw-allocation">
  <section className="cw-panel cw-scope-panel">
   <div className="cw-section-head"><div><h2>选择发放范围</h2><p>按组织或班级批量发放，系统自动分批处理。</p></div></div>
   <div className="cw-segment" aria-label="账户类型">{roles.map(r=><button key={r} aria-pressed={role===r} onClick={()=>{setRole(r);setKind('');setScopeId('')}}>{roleLabel(r)}</button>)}</div>
   <div className="cw-scope-options">
    {([['all','全部启用账户','当前类型的全部启用账户'],...(role==='访客端'?[]:[['org','所属组织','包含所选组织及下级组织'],['class','关联班级','按班级关联的账户发放']])] as string[][]).map(([value,title,desc])=>
     <label className={'cw-scope-option '+(kind===value?'active':'')} key={value}><input type="radio" name="distribution-scope" checked={kind===value} onChange={()=>{setKind(value as DistributionScope['kind']);setScopeId('')}}/><span><b>{title}</b><small>{desc}</small></span></label>)}
   </div>
   {kind==='org'&&<label className="cw-scope-select">选择组织<select value={scopeId} onChange={e=>setScopeId(e.target.value)}><option value="">请选择组织</option>{organizationTreeRows(store).map(({org,depth})=><option key={org.id} value={org.id}>{'　'.repeat(depth)}{org.name}</option>)}</select></label>}
   {kind==='class'&&<label className="cw-scope-select">选择班级<select value={scopeId} onChange={e=>setScopeId(e.target.value)}><option value="">请选择班级</option>{store.classes.map(c=><option key={c.id} value={c.id}>{c.name} · {organizationPath(store,c.orgId)} · {c.id}</option>)}</select></label>}
   <div className="cw-scope-result"><strong>{points(recipients.length)}</strong><span>个匹配的启用账户</span></div>
   {kind&&label&&!recipients.length&&<p>当前范围没有可发放的账户，请检查组织、班级和账户状态。</p>}
   <p className="cw-scope-hint">组织范围包含下级组织。确认时锁定账户名单，每批最多 {DISTRIBUTION_BATCH_SIZE} 个账户。</p>
  </section>
  <section className="cw-panel cw-summary"><h2>发放额度</h2><p>积分进入账户共享余额。</p>
   <label>每人积分<input type="number" min="0.0001" max="1000000" step="0.0001" placeholder="输入积分数量" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   {amount&&!validAmount&&<small className="cw-error">请输入有效数值，最多四位小数。</small>}
   <label>发放备注（选填）<input maxLength={200} placeholder="如：学期实训额度" value={note} onChange={e=>setNote(e.target.value)}/></label>
   <div className="cw-totals"><div><span>发放人数</span><b>{points(recipients.length)}</b></div><div><span>分批数量</span><b>{Math.ceil(recipients.length/DISTRIBUTION_BATCH_SIZE)}</b></div><div><span>发放总额</span><strong>{points(validAmount?roundPoints(Number(amount)*recipients.length):0)} <small>积分</small></strong></div></div>
   <button className="cw-primary" disabled={!recipients.length||!validAmount||!!runner.runningId} onClick={preview}>核对发放范围</button>
   {runner.runningId&&<small>正在分批发放，请保持页面打开。</small>}
  </section>
  {pending&&<div className="overlay" onClick={()=>setPending(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认批量发放" onClick={e=>e.stopPropagation()}>
   <h2>确认批量发放</h2><p>确认后将按锁定名单分批入账。请先核对范围，重复创建任务会再次发放。</p>
   <div className="cw-totals"><div><span>账户类型</span><b>{roleLabel(pending.role)}</b></div><div><span>发放范围</span><b>{pending.scopeLabel}</b></div><div><span>人数</span><b>{points(pending.recipientIds.length)}</b></div><div><span>每人积分</span><b>{points(pending.amount)}</b></div><div><span>发放总额</span><strong>{points(roundPoints(pending.amount*pending.recipientIds.length))}</strong></div></div>
   {pending.note&&<p>备注 · {pending.note}</p>}{error&&<p className="cw-error" role="alert">{error}</p>}
   <div className="modal-actions"><button onClick={()=>setPending(null)}>取消</button><button className="cw-primary" onClick={confirm}>确认发放</button></div>
  </div></div>}
 </div>;
}

export function DistributionJobs({store,runner}:{store:Store;runner:Runner}){
 const [detailId,setDetailId]=useState(''),[page,setPage]=useState(0),[filter,setFilter]=useState<'all'|'failed'|'pending'|'success'>('all');
 const dialog=useDialogKeyboard(!!detailId,()=>setDetailId(''));
 const jobs=store.creditDistributionJobs||[],detail=jobs.find(j=>j.id===detailId);
 if(!jobs.length)return null;
 function status(j:DistributionJob){const c=distributionCounts(j);return runner.runningId===j.id?'处理中':c.pending?'待继续':c.failed?'部分失败':'已完成'}
 const list=detail?.recipients.filter(r=>filter==='all'||r.status===filter)||[],last=Math.max(0,Math.ceil(list.length/20)-1),current=Math.min(page,last);
 return <section className="cw-panel"><h2>批量发放任务</h2><p>查看分批进度。中断后可继续，失败账户可单独重试。</p>
  <div className="cw-table-scroll"><table><thead><tr><th>范围</th><th>进度</th><th>状态</th><th>操作</th></tr></thead><tbody>{jobs.map(j=>{const c=distributionCounts(j);return <tr key={j.id}><td>{j.scopeLabel} · {roleLabel(j.role)}</td><td>成功 {c.success} / {c.total} · 失败 {c.failed}</td><td>{status(j)}</td><td><div className="cw-row-actions"><button onClick={()=>{setDetailId(j.id);setPage(0);setFilter('all')}}>查看任务</button>{c.pending>0&&<button disabled={!!runner.runningId} onClick={()=>runner.resume(j.id)}>继续发放</button>}{!c.pending&&c.failed>0&&<button disabled={!!runner.runningId} onClick={()=>runner.resume(j.id,true)}>重试失败</button>}</div></td></tr>})}</tbody></table></div>
  {detail&&<div className="overlay" onClick={()=>setDetailId('')}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="发放任务详情" onClick={e=>e.stopPropagation()}>
   <h2>发放任务详情</h2><p>{detail.scopeLabel} · 每人 {points(detail.amount)} 积分 · {status(detail)}</p>
   <div className="cw-totals">{Object.entries(distributionCounts(detail)).map(([key,n])=><div key={key}><span>{{success:'成功',failed:'失败',pending:'待处理',total:'总人数'}[key]}</span><b>{points(n)}</b></div>)}</div>
   <label className="cw-scope-select">账户状态<select value={filter} onChange={e=>{setFilter(e.target.value as typeof filter);setPage(0)}}><option value="all">全部</option><option value="success">成功</option><option value="failed">失败</option><option value="pending">待处理</option></select></label>
   <div className="cw-preview-names">{list.slice(current*20,current*20+20).map(r=><div key={r.id}>{r.name} · {r.id} · {r.status==='success'?'成功':r.status==='failed'?r.error:'待处理'}</div>)}</div>
   <div className="cw-pagination"><span>{list.length} 个账户</span><div><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button></div></div>
   <div className="modal-actions"><button onClick={()=>setDetailId('')}>关闭</button></div>
  </div></div>}
 </section>;
}
