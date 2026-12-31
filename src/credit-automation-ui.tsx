import {useEffect,useMemo,useRef,useState,type SyntheticEvent} from 'react';
import type {Store,User} from './identity';
import {activityPartial} from './activity-records';
import {previewAutomation} from './directory-automation';
import {runScheduledAwards} from './points-scheduler';
import {useRead} from './artifact-reader';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {CreditAutomationServiceUI} from './credit-automation-service-ui';
import {CalendarDays, ChevronDown} from 'lucide-react';
import {automationSnapshot,automationRule,saveAutomationRule} from './credit-automation-store';
import {automationRuleIssues,hasRetiredCreditSettings,withoutRetiredCreditSettings,planCreditAutomation,campusDate,creditRoles,type AutomationSnapshot,type CreditAutomationRule,type CreditRole} from './credit-automation-engine';
import {automationStatus,previewAutomationRule,commitAutomationRule,remoteAccountCredits,type AutomationStatus,type AutomationPreview} from './account-credits-client';
import './credit-automation.css';

type Props={visible?:boolean;store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const label=(r:CreditRole)=>r.replace('端','');
const numberIssue=(v:string)=>!/^\d+(?:\.\d{1,4})?$/.test(v)||Number(v)>100000000;
function Amount({title,value,onChange,optional=false,hint,placeholder}:{title:string;value:number|undefined;onChange:(n:number|undefined)=>void;optional?:boolean;hint?:string;placeholder?:string}){
 const [text,setText]=useState(value===undefined?'':String(value)),last=useRef(value);
 useEffect(()=>{if(!Object.is(last.current,value)){last.current=value;setText(value===undefined?'':String(value))}},[value]);
 const valid=(v:string)=>/^(?:\d+(?:\.\d{0,4})?|\.\d{1,4})$/.test(v)&&Number(v)<=100000000;
 return <label className="ca-field">{title}<input type="text" inputMode="decimal" value={text} aria-invalid={!!text&&!valid(text)} placeholder={placeholder??(optional?'不设上限':'0')} onChange={e=>{
  const raw=e.target.value;setText(raw);const next=raw===''?(optional?undefined:0):valid(raw)?Number(raw):NaN;last.current=next;onChange(next);
 }}/>{!!text&&!valid(text)&&<small className="ca-error-text">请输入 0 至 100000000，最多四位小数。</small>}{hint&&<small>{hint}</small>}</label>;
}
export function CreditAutomationUI({store,user,setStore,notify,leaveGuard,visible=true}:Props){
 const remote=!!store.school||remoteAccountCredits;
 const [status,setStatus]=useState<AutomationStatus>(),[generation,reloadServer]=useState(0),[busy,setBusy]=useState(false);
 const [forecast,setForecast]=useState<{value:AutomationPreview;draft:CreditAutomationRule}>();
 const saved=status?.rule??automationRule(store);
 const [draft,setDraft]=useState<CreditAutomationRule>(()=>withoutRetiredCreditSettings(structuredClone(saved)));
 const [baseline,setBaseline]=useState(()=>JSON.stringify(saved));
 const [expanded,setExpanded]=useState({teaching:true});
 function toggleSection(key:keyof typeof expanded,e:SyntheticEvent<HTMLDetailsElement>){
  if(e.target!==e.currentTarget)return;
  const open=e.currentTarget.open;
  setExpanded(previous=>previous[key]===open?previous:{...previous,[key]:open});
 }
 const [legacyOpen,setLegacyOpen]=useState(false);
 const [confirm,setConfirm]=useState<'run'|'enable'|'discard'|'disable'|'update'|null>(null),[error,setError]=useState(''),[query,setQuery]=useState(''),[role,setRole]=useState(''),[page,setPage]=useState(0);
 const [today,setToday]=useState(()=>campusDate(new Date()));
 useEffect(()=>{const refresh=()=>setToday(campusDate(new Date()));const timer=window.setInterval(refresh,30000);window.addEventListener('focus',refresh);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh)}},[]);
 const deferred=visible&&activityPartial(store,'creditAutomationAwards');
 const schedule=useRead(useMemo(()=>deferred?(signal:AbortSignal)=>previewAutomation(store,draft,query,role,page,signal):undefined,[deferred,store,draft,query,role,page,today]));
 const snapshot=useMemo(()=>automationSnapshot(store),[store]);
 const issues=automationRuleIssues(draft),dirty=JSON.stringify(draft)!==baseline,conflict=JSON.stringify(saved)!==baseline;
 const editing=useRef({dirty,draft});
 editing.current={dirty,draft};
 useEffect(()=>{
  if(!visible||!remote)return;
  const controller=new AbortController(),signal=controller.signal;
  automationStatus(user.id,signal).then(next=>{
   if(signal.aborted)return;
   setStatus(next);
   if(!editing.current.dirty||JSON.stringify(next.rule)===JSON.stringify(editing.current.draft)){setDraft(next.rule);setBaseline(JSON.stringify(next.rule))}
   setError(next.issue||'');
  }).catch(e=>{if(!signal.aborted)setError(e instanceof Error?e.message:'自动发放规则读取失败。')});
  return ()=>controller.abort();
 },[visible,remote,user.id,generation]);
 useEffect(()=>{
  setForecast(undefined);
  if(!visible||!remote||!status||!draft.enabled||issues.length||conflict)return;
  const controller=new AbortController(),signal=controller.signal;
  const timer=window.setTimeout(()=>{
   void previewAutomationRule(user.id,status.revision,draft,{role,query,page},signal)
    .then(value=>{if(!signal.aborted)setForecast({value,draft})})
    .catch(e=>{if(!signal.aborted)setError(e instanceof Error?e.message:'发放预览失败。')});
  },300);
  return ()=>{controller.abort();window.clearTimeout(timer)};
 },[status,remote,visible,user.id,draft,role,query,page,conflict,today]);
 const actual=forecast?.draft===draft?forecast.value:undefined;
 const hasAwards=[...Object.values(draft.registration),...Object.values(draft.monthly),draft.teacherCourse,draft.teacherClass,draft.teacherStudent,draft.studentCourse].some(n=>n>0);
 const local=useMemo(()=>planCreditAutomation(snapshot,draft,store.creditAutomationAwards||[]),[snapshot,draft,store.creditAutomationAwards,today]);
 const preview=remote?{...local,issues:[],awards:actual?.awards??[],period:actual?.period??local.period,total:actual?.total??0}:schedule.data??local;
 const recipients=remote?actual?.accounts??0:schedule.data?.accounts??new Set(local.awards.map(a=>a.role+':'+a.accountId)).size;
 const count=remote?actual?.count??0:schedule.data?.count??local.awards.length;
 const names=useMemo(()=>new Map([...snapshot.users.map(u=>[u.role+':'+u.id,u.name] as const),...snapshot.visitors.map(v=>['访客端:'+v.id,v.name] as const)]),[snapshot]);
 const name=(id:string,r:CreditRole)=>schedule.data?.names.get(r+':'+id)||names.get(r+':'+id)||id;
 const rows=actual?.awards??schedule.data?.awards??preview.awards.filter(a=>(!role||a.role===role)&&(!query||[name(a.accountId,a.role),a.accountId,...a.lines.map(l=>l.label)].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
 const matched=actual?.matched??schedule.data?.matched??rows.length;
 const pages=Math.max(1,Math.ceil(matched/10)),p=Math.min(page,pages-1);
 function change(patch:Partial<CreditAutomationRule>){setDraft(d=>({...d,...patch}));setError('')}
 function clearFilters(){setQuery('');setRole('');setPage(0)}
 function showService(){setLegacyOpen(true)}
 function reload(){setDraft(withoutRetiredCreditSettings(structuredClone(saved)));setBaseline(JSON.stringify(saved));setError('');setConfirm(null)}
 function updateFromService(next:Store){
  if(!dirty){const rule=automationRule(next);setDraft(withoutRetiredCreditSettings(structuredClone(rule)));setBaseline(JSON.stringify(rule))}
  setStore(next);
 }
 useEffect(()=>{
  if(!dirty)return;
  const guard=()=>window.confirm('自动发放规则有未保存修改，确认离开？');
  if(leaveGuard)leaveGuard.current=guard;
  return()=>{if(leaveGuard?.current===guard)leaveGuard.current=null};
 },[dirty,leaveGuard]);
 async function save(){
  if(busy||conflict||issues.length||remote&&(!status||draft.enabled&&!actual))return;
  if(hasRetiredCreditSettings(saved)&&draft.enabled){setError('请先关闭自动发放并保存清理后的规则，再重新启用。');return}
  if(draft.enabled&&!saved.enabled&&confirm!=='enable'){setConfirm('enable');return}
  if(!draft.enabled&&saved.enabled&&confirm!=='disable'){setConfirm('disable');return}
  if(draft.enabled&&saved.enabled&&confirm!=='update'){setConfirm('update');return}
  if(remote&&status){
   setBusy(true);
   try{
    const next=await commitAutomationRule(user.id,status.revision,draft,actual?.digest);
    setStatus(next);setDraft(next.rule);setBaseline(JSON.stringify(next.rule));setError('');notify('自动发放规则已保存');
   }catch(e){setError(e instanceof Error?e.message:'保存失败，请重新读取。');reloadServer(n=>n+1)}
   finally{setConfirm(null);setBusy(false)}
   return;
  }
  try{const next=saveAutomationRule(store,user,draft,JSON.parse(baseline).version);persistEditorStore(next,store);setStore(next);
   const rule=automationRule(next);setDraft(structuredClone(rule));setBaseline(JSON.stringify(rule));setConfirm(null);notify('自动发放规则已保存');setError('');
  }catch(e){setConfirm(null);setError(e instanceof Error?e.message:'保存失败')}
 }
 async function execute(){
  if(remote)return;
  try{const applied=await runScheduledAwards(store,setStore,()=>false);
   if(!applied){setConfirm(null);notify('当前没有待发放积分');return}
   setConfirm(null);notify('积分已入账，发放记录已更新');
  }catch(e){setConfirm(null);setError(e instanceof Error?e.message:'发放失败')}
 }
 const dialog=useDialogKeyboard(!!confirm,()=>setConfirm(null));
 const legacyDialog=useDialogKeyboard(legacyOpen,()=>setLegacyOpen(false));
 return <section className="ca-root">
  {schedule.error&&<p role="alert">{schedule.error} <button onClick={schedule.retry}>重试</button></p>}
  {schedule.loading&&<p role="status">正在读取目录…</p>}
  <header className="ca-header"><div><h2>自动积分发放</h2><p>按账户、授课关系和实际修读课程制定积分规则。</p></div>
   <span className={'ca-badge '+(saved.enabled?'on':'')}>{saved.enabled?'规则已启用':'规则未启用'}</span></header>
  {conflict&&<p className="ca-warning" role="alert">规则已在其他页面更新。<button onClick={()=>dirty?setConfirm('discard'):reload()}>载入最新规则</button></p>}
  {error&&<p className="ca-warning" role="alert">{error}</p>}
  {hasRetiredCreditSettings(saved)&&<p className="ca-warning" role="alert">旧版特殊积分规则、专项补贴和预算限制已停用。请核对基础及教学积分，保存后重新启用规则。</p>}
  {store.creditAutomationRemote?.enabled&&<div className="ca-warning"><p>本地自动发放已锁定。服务端可能仍在运行，或有待同步凭据。</p>
   <button onClick={showService}>核对历史调度</button></div>}
  {dirty&&issues.length>0&&<p className="ca-warning" role="alert">{issues.join(' ')}</p>}
  <div className="ca-content">
   <section className="ca-overview" aria-label="本期发放概况">
    <div className="ca-overview-main"><div className="ca-eyebrow"><CalendarDays size={15}/> {preview.period} · 北京时间</div>
     <h3>{dirty?'草稿预览':saved.enabled?'本期发放概况':'先设置发放规则'}</h3>
     <p>{remote?'按学校授权名单预览，由服务器按已保存规则执行。':dirty?'当前数据按未保存草稿计算。':saved.enabled?(store.creditAutomationRemote?.enabled?'历史调度尚未完成核对，请先核对历史调度。':'本地模式仅在浏览器打开时检查并入账。'):'按需设置赠送积分和生效时间。启用后，本地模式在浏览器打开时自动检查。'}</p>
     <div className="ca-overview-numbers"><div><small>待发账户</small><strong>{fmt(recipients)}<em>人</em></strong></div>
      <div><small>待发笔数</small><strong>{fmt(count)}<em>笔</em></strong></div><div><small>预计积分</small><strong>{fmt(preview.total)}<em>积分</em></strong></div></div>
    </div>
    {!remote&&saved.enabled&&!dirty&&!schedule.loading&&!schedule.error&&!!count&&!store.creditAutomationRemote?.enabled&&<div className="ca-overview-action">
     <button className="ca-primary" disabled={!!preview.issues.length||conflict} onClick={()=>setConfirm('run')}>核对并发放</button><small>确认后写入钱包</small></div>}
   </section>
   {preview.issues.map(i=><p className="ca-warning" role="alert" key={i}>{i}</p>)}
   {draft.enabled&&!hasAwards&&<p className="ca-warning" role="status">尚未设置赠送积分。请填写账户基础赠送或教学积分，规则启用后才会产生发放记录。</p>}
   {draft.enabled&&hasAwards&&draft.effectiveDate>today&&<p className="ca-note">规则将于 {draft.effectiveDate} 生效，当前不会发放。</p>}
   <div className="ca-settings-layout">
   <section className="ca-panel"><h3>启用与时间</h3><label className="ca-check ca-switch"><input type="checkbox" checked={draft.enabled} onChange={e=>change({enabled:e.target.checked})}/><span className="ca-switch-track" aria-hidden="true"/>启用自动发放规则</label>
    <div className="ca-grid ca-schedule-fields"><label className="ca-field">生效日期<input type="date" value={draft.effectiveDate} onChange={e=>change({effectiveDate:e.target.value})}/></label>
     <label className="ca-field">每月发放日<select value={draft.day} onChange={e=>change({day:Number(e.target.value)})}>{Array.from({length:28},(_,i)=><option key={i+1} value={i+1}>{i+1} 日</option>)}</select><small>北京时间，错过当月发放日可在当月补发。</small></label></div>
    <label className="ca-check"><input type="checkbox" checked={draft.prorateNewAccounts} onChange={e=>change({prorateNewAccounts:e.target.checked})}/>新账户当月基础赠送按剩余天数折算（注册赠送不折算）</label>
    <label className="ca-check"><input type="checkbox" checked={draft.includeExistingRegistration} onChange={e=>change({includeExistingRegistration:e.target.checked})}/>为生效日前已有账户补发一次注册赠送</label>
   </section>
   <section className="ca-panel"><h3>账户基础赠送</h3><p>注册赠送每个账户仅一次，月度赠送每月一次。</p>
    <div className="ca-grid ca-three">{creditRoles.map(r=><div className="ca-sub" role="group" aria-label={label(r)+'基础赠送'} key={r}><h4>{label(r)}</h4>
     <Amount title="注册赠送" value={draft.registration[r]} onChange={n=>change({registration:{...draft.registration,[r]:n??0}})}/>
     <Amount title="每月基础赠送" value={draft.monthly[r]} onChange={n=>change({monthly:{...draft.monthly,[r]:n??0}})}/></div>)}</div>
   </section>
   <details open={expanded.teaching} onToggle={e=>toggleSection('teaching',e)} className="ca-expand ca-teaching-panel"><summary><span><b>教学积分</b><small>按课程、班级和修读人数分配 · {Object.values({course:draft.teacherCourse,cls:draft.teacherClass,student:draft.teacherStudent,study:draft.studentCourse}).filter(n=>n>0).length} 项设置</small></span><ChevronDown size={17}/></summary><section className="ca-panel"><p>共同授课时，相应教学积分按教师人数均分。</p>
    <div className="ca-grid ca-three"><Amount title="教师 · 每门课程" value={draft.teacherCourse} onChange={n=>change({teacherCourse:n??0})}/>
     <Amount title="教师 · 每个班级" value={draft.teacherClass} onChange={n=>change({teacherClass:n??0})}/>
     <Amount title="教师 · 每名课程学生" value={draft.teacherStudent} onChange={n=>change({teacherStudent:n??0})}/>
     <Amount title="学生 · 每门修读课程" value={draft.studentCourse} onChange={n=>change({studentCourse:n??0})}/></div>
   </section></details>
   </div>
   <div className="ca-options-layout">
   {!!count&&<details className="ca-expand"><summary><span><b>本期待发明细</b><small>{count} 笔 · {fmt(preview.total)} 积分</small></span><ChevronDown size={17}/></summary>
    <div className="ca-inline"><input aria-label="搜索待发明细" placeholder="搜索姓名、账号或来源" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
     <select aria-label="待发账户类型" value={role} onChange={e=>{setRole(e.target.value);setPage(0)}}><option value="">全部账户</option>{creditRoles.map(r=><option key={r} value={r}>{label(r)}</option>)}</select></div>
    {!!rows.length&&<div className="ca-table"><table><thead><tr><th>账户</th><th>计算明细</th><th>积分</th></tr></thead><tbody>{(schedule.data||actual?rows:rows.slice(p*10,(p+1)*10)).map(a=><tr key={a.id}>
     <td>{name(a.accountId,a.role)}<small>{label(a.role)} · {a.accountId}</small></td><td>{a.lines.map((l,i)=><div key={i}>{l.label} · {fmt(l.amount)}</div>)}</td><td>{fmt(a.amount)}</td></tr>)}</tbody></table></div>}
    {!rows.length&&<div className="ca-empty"><p>没有符合筛选条件的待发积分。</p><button onClick={clearFilters}>清除筛选</button></div>}
    <div className="ca-pagination"><span>共 {matched} 笔</span>{pages>1&&<><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1}/{pages}</span><button disabled={p===pages-1} onClick={()=>setPage(p+1)}>下一页</button></>}</div>
   </details>}
   </div>
  </div>
  {(dirty)&&<div className="ca-savebar"><div><b>有未保存修改</b><small>{conflict?'规则已变更，请载入最新规则。':issues.length?'请先修正填写错误。':'保存后将按新规则执行。'}</small></div>
   <div className="ca-actions"><button onClick={()=>setConfirm('discard')}>放弃修改</button><button className="ca-primary" disabled={!dirty||!!issues.length||conflict||busy||remote&&(!status||draft.enabled&&!actual)} onClick={save}>保存规则</button></div></div>}
  {legacyOpen&&<div className="overlay" onClick={()=>setLegacyOpen(false)}><div ref={legacyDialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="历史调度核对" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>历史调度核对</h2><button aria-label="关闭" onClick={()=>setLegacyOpen(false)}>×</button></div><CreditAutomationServiceUI store={store} user={user} setStore={updateFromService} notify={notify} dirty={dirty||conflict}/></div></div>}
  {confirm&&<div className="overlay" onClick={()=>setConfirm(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label={confirm==='enable'?'确认启用自动发放':confirm==='discard'?'确认放弃修改':confirm==='disable'?'确认停用规则':confirm==='update'?'确认更新规则':'确认自动积分发放'} onClick={e=>e.stopPropagation()}>
   <h2>{confirm==='enable'?'启用自动发放':confirm==='discard'?'放弃未保存修改':confirm==='disable'?(remote?'停用已保存规则':'停用本地规则'):confirm==='update'?'更新自动发放规则':'确认自动积分发放'}</h2>
   <p>{remote&&confirm==='enable'?'保存后由服务器按学校名单自动执行，请核对预览。':remote&&confirm==='disable'?'保存后停止服务端自动发放。':confirm==='enable'?'保存后，本地浏览器打开期间会定期检查并自动入账。请先核对发放预览。':confirm==='discard'?'将载入已保存规则，未保存的修改和正在编辑的内容会丢失。':confirm==='disable'?'保存后停止本地自动发放。':confirm==='update'?'更新将影响后续尚未发放的积分，已入账记录保持不变。':'将为 '+recipients+' 个账户发放 '+fmt(preview.total)+' 积分。确认后写入钱包和流水。'}</p>
   {(confirm==='enable'||confirm==='update')&&<div className="ca-metrics"><span>生效日期 <b>{draft.effectiveDate}</b></span><span>本期待发 <b>{count} 笔</b></span><span>预计 <b>{fmt(preview.total)} 积分</b></span></div>}
   {(confirm==='enable'||confirm==='update')&&preview.issues.map(i=><p key={i} className="ca-warning">{i}</p>)}
   <div className="modal-actions"><button onClick={()=>setConfirm(null)}>取消</button>{confirm==='discard'?<button className="ca-primary" onClick={reload}>确认放弃</button>:confirm==='enable'||confirm==='disable'||confirm==='update'?<button className="ca-primary" onClick={save}>{confirm==='enable'?'确认启用并保存':confirm==='disable'?'确认停用并保存':'确认更新并保存'}</button>:<button className="ca-primary" disabled={schedule.loading||!!schedule.error||dirty||conflict||!saved.enabled||!!preview.issues.length||!count} onClick={execute}>确认发放</button>}</div>
  </div></div>}
 </section>;
}
