import {randomId} from './random-id.ts';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {roundPoints} from './identity';
import {allocationRecipients,type AllocationRole} from './credit-allocation';
import {createDistributionJob,distributionCounts,DISTRIBUTION_BATCH_SIZE,processDistributionBatch,retryDistributionFailures,scopedDistributionRecipients,recentMatchingDistribution,type DistributionJob} from './credit-distribution-jobs';
import {organizationTreeRows,organizationPath,organizationPathItems} from './organization-tree';
import {activityPartial} from './activity-records';
import type {RosterDraft} from './roster-draft';
import type {Edit} from './points-selection';
import {useRead} from './artifact-reader';
import {recipientPage,editSelection,type JobRequest,scopeOptions,jobPage as readJobs,jobDetail,previewJob,startJob,advanceDistribution} from './points-distribution';
import type {JobRow} from './points-projection';
import {currentProject,historyContext,persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {remoteAccountCredits,grantAccountCredits,creditsChanged,remoteAccountId} from './account-credits-client';
import {ProfilePhoto} from './profile-photo-field';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
const roles:AllocationRole[]=['教师端','学生端','访客端'];
const points=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const roleLabel=(r:AllocationRole)=>r.replace('端','');

type ReviewedRequest=JobRequest&{previous?:number};
export function useDistributionRunner({store,user,setStore,notify}:Props,reload?:()=>void){
 const latest=useRef(store),running=useRef(''),mounted=useRef(true);
 const [runningId,setRunningId]=useState('');
 useEffect(()=>{latest.current=store},[store]);
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[]);
 function save(next:Store){
  if(next===latest.current)return;
  persistEditorStore(next,latest.current);
  latest.current=next;setStore(next);
 }
 async function runIndexed(id:string,retry=false){
  if(running.current)return;
  running.current=id;setRunningId(id);
  try{
   let current=latest.current;
   while(mounted.current&&historyContext(current)?.actor===user.id){
    const {counts:c,store:next}=await advanceDistribution(current,id,retry);
    retry=false;
    if(!c.pending){
     if(mounted.current)notify(c.failed?'发放结束，'+c.failed+' 个账户失败，可在发放记录中重试。':'积分发放完成，共 '+c.success+' 个账户。');
     break;
    }
    current=next;
    await new Promise(resolve=>setTimeout(resolve,80));
   }
  }catch(e){if(mounted.current)notify('发放已暂停。'+(e instanceof Error?e.message:'请核对记录后继续。'))}
  finally{running.current='';if(mounted.current)setRunningId('')}
 }
 async function run(id:string){
  if(running.current)return;
  running.current=id;setRunningId(id);
  try{
   while(mounted.current){
    const next=processDistributionBatch(latest.current,user,id);
    if(next===latest.current)break;
    if(remoteAccountCredits){
     const before=latest.current.creditDistributionJobs?.find(j=>j.id===id);
     const after=next.creditDistributionJobs?.find(j=>j.id===id);
     const pending=new Set(before?.recipients.filter(r=>r.status==='pending').map(r=>r.id));
     const ids=after?.recipients.filter(r=>r.status==='success'&&pending.has(r.id)).map(r=>r.id)||[];
     if(ids.length&&after)await grantAccountCredits(user.id,id+':'+after.sequence,ids.map(id=>remoteAccountId(id,after.role)),after.amount,after.note);
    }
    save(next);
    if(remoteAccountCredits)creditsChanged();
    await new Promise(resolve=>setTimeout(resolve,80));
   }
   if(mounted.current){
    const job=latest.current.creditDistributionJobs?.find(j=>j.id===id);
   if(job){const c=distributionCounts(job);notify(c.pending?'发放已暂停，可在发放记录中继续。':c.failed?'发放结束，'+c.failed+' 个账户失败，可在发放记录中重试。':'积分发放完成，共 '+c.success+' 个账户。');}
   }
  }catch(e){if(mounted.current)notify('发放已暂停。'+(e instanceof Error?e.message:'请核对记录后继续。'))}
  finally{running.current='';if(mounted.current)setRunningId('')}
 }
 async function start(request:ReviewedRequest){
  if(running.current)throw new Error('已有发放任务正在处理，请稍后再试。');
  if(store.school){
   if(request.recipientIds.length>1000)throw Error('每次最多发放 1000 个账户，请分批核对。');
   if(request.previous===undefined)throw Error('请重新核对发放记录。');
   running.current=request.id;setRunningId(request.id);
   try{
    const result=await grantAccountCredits(user.id,request.id,request.recipientIds,request.amount,request.note,
     {role:request.role,previous:request.previous});
    if(result.id!==request.id||result.count!==request.recipientIds.length)throw Error('发放结果待核对。');
    if(mounted.current){notify('积分发放完成，共 '+result.count+' 个账户。');creditsChanged();reload?.()}
   }catch(e){
    if((e as {status?:number}).status===409&&mounted.current){notify('发放记录已更新，请重新核对。');reload?.()}
    throw e;
   }finally{running.current='';if(mounted.current)setRunningId('')}
   return;
  }
  if(request.draft||activityPartial(latest.current,'creditDistributionJobs')){
   await startJob(latest.current,request);
   latest.current=currentProject();
   void runIndexed(request.id);
   return;
  }
  save(createDistributionJob(latest.current,user,request));void run(request.id);
 }
 function resume(id:string,retry=false){
  if(running.current)return;
  try{
   if(activityPartial(latest.current,'creditDistributionJobs')){void runIndexed(id,retry);return}
   if(retry)save(retryDistributionFailures(latest.current,user,id));
   void run(id);
  }catch(e){notify(e instanceof Error?e.message:'操作失败，请重试。')}
 }
 return {runningId,start,resume};
}
type Runner=ReturnType<typeof useDistributionRunner>;

function ScopeOptions({store,lane,id,onChange}:{store:Store;lane:'orgs'|'classes';id:string;onChange:(id:string)=>void}){
 const [page,setPage]=useState(1);
 const {data,error,retry}=useRead(useMemo(()=>(signal:AbortSignal)=>scopeOptions(store,lane,page,id,signal),[store,lane,page,id]));
 return <div><label>{lane==='orgs'?'所属组织':'关联班级'}<select value={id} onChange={e=>onChange(e.target.value)}>
  <option value="">{lane==='orgs'?'全部组织':'全部班级'}</option>
  {data?.rows.map(o=><option key={o.id} value={o.id}>{o.name} · {o.id}</option>)}
 </select></label>
 {error&&<p role="alert">{error}<button onClick={retry}>重试</button></p>}
 {data&&data.pages>1&&<div className="cw-pagination"><button disabled={data.current===1} onClick={()=>setPage(data.current-1)}>上一页</button>
  <span>{data.current}/{data.pages}</span><button disabled={data.current===data.pages} onClick={()=>setPage(data.current+1)}>下一页</button></div>}</div>
}
export function ScopeAllocationForm({store,runner}:{store:Store;runner:Runner}){
 const [role,setRole]=useState<AllocationRole>('教师端'),[org,setOrg]=useState(''),[cls,setCls]=useState(''),[query,setQuery]=useState('');
 const [switchRole,setSwitchRole]=useState<AllocationRole|null>(null);
 const [selected,setSelected]=useState<Set<string>>(new Set()),[onlySelected,setOnlySelected]=useState(false),[page,setPage]=useState(0);
 const [draft,setDraft]=useState<RosterDraft>();
 const [clearedSelection,setClearedSelection]=useState<{selected:Set<string>;draft?:RosterDraft}|null>(null);
 const [amount,setAmount]=useState(''),[note,setNote]=useState(''),[pending,setPending]=useState<ReviewedRequest|null>(null),[error,setError]=useState(''),[previewPage,setPreviewPage]=useState(0);
 const [repeatConfirmed,setRepeatConfirmed]=useState(false);
 const confirming=useRef(false),allBox=useRef<HTMLInputElement>(null),dialog=useDialogKeyboard(!!pending,()=>setPending(null));
 const switchDialog=useDialogKeyboard(!!switchRole,()=>setSwitchRole(null));
 const partial=!!draft||activityPartial(store,'creditDistributionJobs');
 const indexed=!!draft||partial&&!selected.size;
 const selectionSize=draft?.count??selected.size;
 const filter=useMemo(()=>indexed?{role,cls,org,query,page,draft,onlySelected}:undefined,[indexed,role,cls,org,query,page,draft,onlySelected]);
 const request=useRead(useMemo(()=>filter?(signal:AbortSignal)=>recipientPage(store,filter,signal):undefined,[store,filter]));
 const check=useRead(useMemo(()=>partial&&pending?(signal:AbortSignal)=>previewJob(store,pending,previewPage,signal):undefined,[store,partial,pending,previewPage]));
 const [selecting,setSelecting]=useState<boolean>();
 const bulk=useRef<AbortController|null>(null);
 useEffect(()=>{setSelecting(undefined);return()=>{bulk.current?.abort();bulk.current=null}},[store]);
 const accounts=useMemo(()=>indexed?request.data?.rows??[]:allocationRecipients(store,role),[store,role,indexed,request.data]);
 const byId=useMemo(()=>new Map(accounts.map(a=>[a.id,a])),[accounts]);
 const orgPaths=useMemo(()=>indexed?new Map(request.data?.rows.map(row=>[row.orgId,row.path])):new Map(store.orgs.map(o=>[o.id,organizationPathItems(store,o.id)])),[store,indexed,request.data]);
 const filtered=useMemo(()=>{
  if(indexed)return accounts;
  const classIds=cls?new Set(scopedDistributionRecipients(store,role,{kind:'class',id:cls}).map(a=>a.id)):null;
  const term=query.trim().toLowerCase();
  return accounts.filter(a=>(!org||orgPaths.get(a.orgId)?.some(o=>o.id===org))&&(!classIds||classIds.has(a.id))&&
   (!term||[a.name,a.id,a.number,...(orgPaths.get(a.orgId)||[]).map(o=>o.name)].join(' ').toLowerCase().includes(term)));
 },[accounts,store,role,cls,org,query,orgPaths,indexed]);
 const visible=onlySelected?accounts.filter(a=>selected.has(a.id)):filtered;
 const total=indexed?(request.data?.total??0):visible.length;
 const filterCount=indexed?total:filtered.length;
 const selectedInFilter=indexed?(request.data?.inFilter??0):filtered.filter(a=>selected.has(a.id)).length;
 const missing=indexed?(request.data?.missing??0):[...selected].filter(id=>!byId.has(id)).length;
 const pageSize=10,last=Math.max(0,Math.ceil(total/pageSize)-1),current=Math.min(page,last);
 const validAmount=/^\d+(?:\.\d{1,4})?$/.test(amount.trim())&&Number(amount)>0&&Number(amount)<=1000000;
 const matchingJob=useMemo(()=>partial?check.data?.matching:pending?recentMatchingDistribution(store,pending):undefined,[store,pending,partial,check.data]);
 const pendingMissing=!!pending&&(indexed?!!missing:pending.recipientIds.some(id=>!byId.has(id)));
 useEffect(()=>{if(allBox.current)allBox.current.indeterminate=selectedInFilter>0&&selectedInFilter<filterCount},[selectedInFilter,filterCount,onlySelected]);
 function changeRole(r:AllocationRole){
  if(r===role)return;
  if(selectionSize||amount||note){setSwitchRole(r);return}
  applyRole(r);
 }
 function applyRole(r:AllocationRole){
  setRole(r);setDraft(undefined);setOrg('');setCls('');setQuery('');setSelected(new Set());setClearedSelection(null);setOnlySelected(false);setPage(0);setError('');
  setSwitchRole(null);
 }
 async function editDraft(edit:Edit){
  if(!filter||bulk.current)return;
  const controller=new AbortController();
  bulk.current=controller;
  setSelecting(edit==='include');
  setError('');
  try{
   const result=await editSelection(store,filter,edit,controller.signal);
   if(!controller.signal.aborted)setDraft(result);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'无法打开核对窗口，请重试。')}
  finally{if(bulk.current===controller){bulk.current=null;setSelecting(undefined)}}
 }
 function toggleAll(){
  setClearedSelection(null);
  if(filter){void editDraft(selectedInFilter===filterCount?'exclude':'include');return}
  setSelected(prev=>{const next=new Set(prev),remove=filtered.every(a=>prev.has(a.id));for(const a of filtered){if(remove)next.delete(a.id);else next.add(a.id)}return next});
 }
 function toggle(id:string){setClearedSelection(null);if(filter){void editDraft({id,checked:!request.data?.checked.has(id)});return}setSelected(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next})}
 function preview(){
  if(!selectionSize||!validAmount)return;
  if(store.school&&selectionSize>1000){setError('每次最多发放 1000 个账户，请分批核对。');return}
  if(missing){setError('部分已选账户已停用，请在已选名单中移除后重试。');return}
  confirming.current=false;setError('');setPreviewPage(0);setRepeatConfirmed(false);
  try{
   setPending({id:randomId(),role,...(store.school?{previous:store.creditDistributionJobs?.length??0}:{}),amount:Number(amount),note:note.trim(),scopeLabel:'筛选与勾选 · '+selectionSize+' 人',recipientIds:[...selected],draft});
  }catch(e){setError(e instanceof Error?e.message:'无法打开核对窗口，请重试。')}
 }
 async function confirm(){
  if(!pending||confirming.current||pendingMissing||matchingJob&&!repeatConfirmed||runner.runningId)return;
  confirming.current=true;
  try{await runner.start(pending);setPending(null);setAmount('');setNote('');setSelected(new Set());setDraft(undefined);setClearedSelection(null);setOnlySelected(false);setPage(0)}
  catch(e){confirming.current=false;setError(e instanceof Error?e.message:'发放失败，请重试。')}
 }
 const previewTotal=pending?.draft?.count??pending?.recipientIds.length??0,previewLast=Math.max(0,Math.ceil(previewTotal/20)-1);
 const previewIds=pending?.draft?check.data?.ids??[]:pending?.recipientIds.slice(previewPage*20,previewPage*20+20)??[];
 return <div className="cw-allocation">
  <section className="cw-panel cw-scope-panel">
   <div className="cw-section-head"><div><h2>选择发放对象</h2><p>筛选账户后可全选筛选结果，也可逐个勾选。</p></div></div>
   <div className="cw-segment" aria-label="账户类型">{roles.map(r=><button key={r} disabled={selecting!==undefined} aria-pressed={role===r} onClick={()=>changeRole(r)}>{roleLabel(r)}</button>)}</div>
   {!onlySelected&&<div className="cw-filters">
    <label>搜索账户<input placeholder="姓名、账号或工学号" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
    {indexed&&role!=='访客端'?<><ScopeOptions store={store} lane="orgs" id={org} onChange={value=>{setOrg(value);setPage(0)}}/>
    <ScopeOptions store={store} lane="classes" id={cls} onChange={value=>{setCls(value);setPage(0)}}/></>:role!=='访客端'&&<><label>所属组织<select value={org} onChange={e=>{setOrg(e.target.value);setPage(0)}}><option value="">全部组织</option>{organizationTreeRows(store).map(({org:o,depth})=><option key={o.id} value={o.id}>{'　'.repeat(depth)}{o.name}</option>)}</select></label>
    <label>关联班级<select value={cls} onChange={e=>{setCls(e.target.value);setPage(0)}}><option value="">全部班级</option>{store.classes.map(c=><option key={c.id} value={c.id}>{c.name} · {organizationPath(store,c.orgId)} · {c.id}</option>)}</select></label></>}
   </div>}
   <div className="cw-list-head cw-selection-head">
    {!onlySelected?<label><input ref={allBox} type="checkbox" checked={selecting??(!!filterCount&&selectedInFilter===filterCount)} disabled={!filterCount||selecting!==undefined} onChange={toggleAll}/>选择全部筛选结果</label>:<span>已选账户</span>}
    <label><input type="checkbox" checked={onlySelected} disabled={!selectionSize&&!onlySelected} onChange={e=>{setOnlySelected(e.target.checked);setPage(0)}}/>仅看已选</label>
    <span>共 {points(total)} 人</span>
   </div>
   {request.error&&<p role="alert">{request.error}<button onClick={request.retry}>重试</button></p>}
   <div className="cw-accounts">{(indexed?accounts:visible.slice(current*pageSize,(current+1)*pageSize)).map(a=><label className="cw-account" key={a.id}>
    <input type="checkbox" disabled={selecting!==undefined} checked={indexed?!!request.data?.checked.has(a.id):selected.has(a.id)} onChange={()=>toggle(a.id)}/><ProfilePhoto className="cw-avatar" photo={a.profilePhoto} name={a.name}/>
    <span className="cw-person"><b>{a.name}</b><small>{a.number} · {a.id}</small></span>
    <span className="cw-org">{(orgPaths.get(a.orgId)||[]).map(o=>o.name).join(' / ')||'—'}</span>
   </label>)}</div>
   {!request.loading&&!request.error&&!total&&<div className="cw-empty">暂无符合条件的账户。{!onlySelected&&(query||org||cls)&&<button className="cw-quiet" onClick={()=>{setQuery('');setOrg('');setCls('');setPage(0)}}>清除筛选</button>}</div>}
   <div className="cw-pagination"><span>已选 {points(selectionSize)} 人{!onlySelected&&selectionSize>selectedInFilter&&' · 部分已选账户在当前筛选外'}{missing>0&&' · '+missing+' 人已失效'}</span><div>{selectionSize>0&&<button disabled={selecting!==undefined} onClick={()=>{setClearedSelection({selected,draft});setSelected(new Set());setDraft(undefined);setOnlySelected(false);setPage(0)}}>清空选择</button>}{clearedSelection&&<button onClick={()=>{setSelected(clearedSelection.selected);setDraft(clearedSelection.draft);setClearedSelection(null)}}>撤销清空</button>}{last>0&&<><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button></>}</div></div>
   {missing>0&&<p className="cw-error" role="alert">部分已选账户已停用或不存在。 <button onClick={()=>indexed?editDraft('removeInvalid'):setSelected(prev=>new Set([...prev].filter(id=>byId.has(id))))}>移除失效账户</button></p>}
   <p className="cw-scope-hint">全选包含所有分页的筛选结果。切换筛选条件会保留已选账户，切换账户类型需确认清空选择。</p>
   {error&&!pending&&<p role="alert" className="cw-error">{error}</p>}
  </section>
  <section className="cw-panel cw-summary"><h2>发放额度</h2><p>积分进入账户可用余额。</p>
   <label>每人积分<input type="number" min="0.0001" max="1000000" step="0.0001" placeholder="输入积分数量" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   {amount&&!validAmount&&<small className="cw-error">请输入有效数值，最多四位小数。</small>}
   <label>发放备注（选填）<input maxLength={200} placeholder="如：学期实训额度" value={note} onChange={e=>setNote(e.target.value)}/></label>
   <div className="cw-totals"><div><span>发放人数</span><b>{points(selectionSize)}</b></div><div><span>分批数量</span><b>{Math.ceil(selectionSize/(store.school?1000:DISTRIBUTION_BATCH_SIZE))}</b></div><div><span>发放总额</span><strong>{points(validAmount?roundPoints(Number(amount)*selectionSize):0)} <small>积分</small></strong></div></div>
   <button className="cw-primary" disabled={selecting!==undefined||request.loading||!!request.error||!selectionSize||!validAmount||!!missing||!!runner.runningId} onClick={preview}>核对发放</button>
   {runner.runningId&&<small>{store.school?'正在提交发放，请保持页面打开。':'正在分批发放，请保持页面打开。'}</small>}
  </section>
  {switchRole&&<div className="overlay" onClick={()=>setSwitchRole(null)}><div ref={switchDialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="切换账户类型" onClick={e=>e.stopPropagation()}>
   <h2>切换账户类型</h2><p>切换至{roleLabel(switchRole)}将清空已选的 {points(selectionSize)} 位人员。已填写的积分和备注将保留，请核对。</p>
   <div className="modal-actions"><button onClick={()=>setSwitchRole(null)}>取消</button><button className="cw-primary" onClick={()=>applyRole(switchRole)}>确认切换</button></div>
  </div></div>}
  {pending&&<div className="overlay" onClick={()=>setPending(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认批量发放" onClick={e=>e.stopPropagation()}>
   <h2>确认批量发放</h2><p>{store.school?'确认后将核对名单并整批入账。':'确认后将锁定名单并分批入账。'}重复创建任务会再次发放。</p>
   <div className="cw-totals"><div><span>账户类型</span><b>{roleLabel(pending.role)}</b></div><div><span>人数</span><b>{points(previewTotal)}</b></div><div><span>每人积分</span><b>{points(pending.amount)}</b></div><div><span>发放总额</span><strong>{points(roundPoints(pending.amount*previewTotal))}</strong></div></div>
   <div className="cw-preview-names">{previewIds.slice(previewPage*20,(previewPage+1)*20).map(id=><div key={id}>{byId.get(id)?.name||check.data?.known.get(id)||'账户已失效'} · {id}</div>)}</div>
   {previewLast>0&&<div className="cw-pagination"><span>名单 {previewPage+1} / {previewLast+1}</span><div><button disabled={!previewPage} onClick={()=>setPreviewPage(previewPage-1)}>上一页</button><button disabled={previewPage===previewLast} onClick={()=>setPreviewPage(previewPage+1)}>下一页</button></div></div>}
   {pending.note&&<p>备注 · {pending.note}</p>}
   {check.error&&<p role="alert">{check.error}<button onClick={check.retry}>重试</button></p>}
   {pendingMissing&&<p className="cw-error" role="alert">部分账户已停用，请取消后重新核对名单。</p>}
   {matchingJob&&<div className="cw-inline-warning" role="alert"><p>24 小时内已有相同人员和额度的发放任务，请先核对发放记录。</p><label><input type="checkbox" checked={repeatConfirmed} onChange={e=>setRepeatConfirmed(e.target.checked)}/>确认需要再次发放</label></div>}
   {error&&<p className="cw-error" role="alert">{error}</p>}
   <div className="modal-actions"><button onClick={()=>setPending(null)}>取消</button><button className="cw-primary" disabled={request.loading||!!request.error||check.loading||!!check.error||pendingMissing||!!matchingJob&&!repeatConfirmed||!!runner.runningId} onClick={confirm}>确认发放</button></div>
  </div></div>}
 </div>;
}

export function DistributionJobs({store,runner}:{store:Store;runner:Runner}){
 const [detailId,setDetailId]=useState(''),[page,setPage]=useState(0),[filter,setFilter]=useState<'all'|'failed'|'pending'|'success'>('all');
 const [jobPage,setJobPage]=useState(0),[action,setAction]=useState<{id:string;retry:boolean}|null>(null);
 const dialog=useDialogKeyboard(!!detailId,()=>setDetailId(''));
 const actionDialog=useDialogKeyboard(!!action,()=>setAction(null));
 const partial=activityPartial(store,'creditDistributionJobs');
 const loaded=useRead(useMemo(()=>partial?(signal:AbortSignal)=>readJobs(store,jobPage+1,signal):undefined,[partial,store,jobPage]));
 const loadedDetail=useRead(useMemo(()=>partial&&detailId?(signal:AbortSignal)=>jobDetail(store,detailId,signal,page,filter):undefined,[partial,store,detailId,page,filter]));
 const jobs=partial?(loaded.data?.rows??[]):store.creditDistributionJobs||[];
 const total=partial?(loaded.data?.total??0):jobs.length;
 const detail=partial?loadedDetail.data:store.creditDistributionJobs?.find(j=>j.id===detailId);
 const jobCounts=(j:DistributionJob|JobRow)=>'counts' in j?j.counts:distributionCounts(j);
 if(loaded.error||loadedDetail.error)return <p role="alert">{loaded.error||loadedDetail.error}<button onClick={loaded.error?loaded.retry:loadedDetail.retry}>重试</button></p>;
 if(!jobs.length)return null;
 function status(j:DistributionJob|JobRow){const c=jobCounts(j);return runner.runningId===j.id?'处理中':c.pending?'待继续':c.failed?'部分失败':'已完成'}
 const list=detail?.recipients.filter(r=>filter==='all'||r.status===filter)||[];
 const listTotal=detail?jobCounts(detail)[filter==='all'?'total':filter]:0;
 const last=Math.max(0,Math.ceil(listTotal/20)-1),current=Math.min(page,last);
 const jobLast=Math.max(0,Math.ceil(total/10)-1),jobCurrent=Math.min(jobPage,jobLast),actionJob=jobs.find(j=>j.id===action?.id);
 function confirmAction(){if(!action||!actionJob||runner.runningId)return;runner.resume(action.id,action.retry);setAction(null)}
 return <section className="cw-panel"><h2>批量发放任务</h2><p>查看分批进度，中断后可继续，失败账户可重试。</p>
  <div className="cw-table-scroll"><table><thead><tr><th>范围</th><th>进度</th><th>状态</th><th>操作</th></tr></thead><tbody>{(partial?jobs:jobs.slice(jobCurrent*10,jobCurrent*10+10)).map(j=>{const c=jobCounts(j);return <tr key={j.id}><td>{j.scopeLabel} · {roleLabel(j.role)}</td><td>成功 {c.success} / {c.total} · 失败 {c.failed}</td><td>{status(j)}</td><td><div className="cw-row-actions"><button onClick={()=>{setDetailId(j.id);setPage(0);setFilter('all')}}>查看任务</button>{c.pending>0&&runner.runningId!==j.id&&<button disabled={!!runner.runningId} onClick={()=>setAction({id:j.id,retry:false})}>继续发放</button>}{!c.pending&&c.failed>0&&<button disabled={!!runner.runningId} onClick={()=>setAction({id:j.id,retry:true})}>重试失败</button>}</div></td></tr>})}</tbody></table></div>
  {jobLast>0&&<div className="cw-pagination"><span>共 {total} 个任务</span><div><button disabled={!jobCurrent} onClick={()=>setJobPage(jobCurrent-1)}>上一页</button><span>{jobCurrent+1} / {jobLast+1}</span><button disabled={jobCurrent===jobLast} onClick={()=>setJobPage(jobCurrent+1)}>下一页</button></div></div>}
  {action&&actionJob&&<div className="overlay" onClick={()=>setAction(null)}><div ref={actionDialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认继续发放" onClick={e=>e.stopPropagation()}>
   <h2>{action.retry?'确认重试失败账户':'确认继续发放'}</h2><p>{actionJob.scopeLabel} · 每人 {points(actionJob.amount)} 积分</p>
   <p>本次处理 {points(action.retry?jobCounts(actionJob).failed:jobCounts(actionJob).pending)} 个账户。已成功入账的账户不会重复发放。</p>
   <div className="modal-actions"><button onClick={()=>setAction(null)}>取消</button><button className="cw-primary" disabled={!!runner.runningId} onClick={confirmAction}>确认{action.retry?'重试':'继续'}</button></div>
  </div></div>}
  {detail&&<div className="overlay" onClick={()=>setDetailId('')}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="发放任务详情" onClick={e=>e.stopPropagation()}>
   <h2>发放任务详情</h2><p>{detail.scopeLabel} · 每人 {points(detail.amount)} 积分 · {status(detail)}</p>
   <div className="cw-totals">{Object.entries(jobCounts(detail)).map(([key,n])=><div key={key}><span>{{success:'成功',failed:'失败',pending:'待处理',total:'总人数'}[key]}</span><b>{points(n)}</b></div>)}</div>
   <label className="cw-scope-select">账户状态<select value={filter} onChange={e=>{setFilter(e.target.value as typeof filter);setPage(0)}}><option value="all">全部</option><option value="success">成功</option><option value="failed">失败</option><option value="pending">待处理</option></select></label>
   <div className="cw-preview-names">{list.length?(partial?list:list.slice(current*20,current*20+20)).map(r=><div key={r.id}>{r.name} · {r.id} · {r.status==='success'?'成功':r.status==='failed'?r.error:'待处理'}</div>):'暂无符合条件的账户。'}</div>
   <div className="cw-pagination"><span>{listTotal} 个账户</span>{last>0&&<div><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>
   <div className="modal-actions"><button onClick={()=>setDetailId('')}>关闭</button></div>
  </div></div>}
 </section>;
}
