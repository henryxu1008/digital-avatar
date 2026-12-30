import {useEffect,useRef,useState} from 'react';
import {requestBody} from '../shared/request-limits.mjs';
import {schoolFetch} from './school-session';
import {automationRuleIssues,type CreditAutomationRule as Rule} from './credit-automation-engine';
import './credit-automation.css';

type Saved={revision:string;rule:Rule;lastCheck?:string;issue?:string};
type Preview={digest:string;period:string;prior:number;count:number;total:number};
type Props={actorId:string;localRule?:Rule;leaveGuard?:{current:(()=>boolean)|null}};
const path='/api/account-credits';
const teachingRates=[
 ['teacherCourse','教师 · 每门课程'],['teacherClass','教师 · 每个班级'],
 ['teacherStudent','教师 · 每名课程学生'],['studentCourse','学生 · 每门修读课程']
] as const;

export default function ServerCreditAutomation({actorId,localRule,leaveGuard}:Props){
 const [saved,setSaved]=useState<Saved>();
 const [draft,setDraft]=useState<Rule>();
 const [preview,setPreview]=useState<Preview>();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const request=useRef<AbortController|null>(null);
 const dirty=draft&&JSON.stringify(draft)!==JSON.stringify(saved?.rule);
 const discard=()=>!dirty||window.confirm('自动发放规则有未保存修改，确认离开？');
 function edit(change:Partial<Rule>){
  setDraft({...draft!,...change});setPreview(undefined);setError('');
 }
 async function send(action:'automation-status'|'automation-preview'|'automation-save',rule?:Rule){
  request.current?.abort();
  const controller=new AbortController();request.current=controller;
  setBusy(true);setError('');
  try{
   const response=await schoolFetch(path,{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]),headers:{'Content-Type':'application/json'},
    body:requestBody(path,{action,actorId,rule,revision:saved?.revision,digest:preview?.digest})});
   const data=await response.json();
   if(controller.signal.aborted)return;
   if(!response.ok)throw Error(data.error||'账户积分服务暂不可用，请联系管理员。');
   if(action==='automation-preview'){setPreview(data);return}
   if(typeof data.revision!=='string'||automationRuleIssues(data.rule).length)throw Error('规则格式无效，请重新载入规则。');
   setSaved(data);setDraft(data.rule);setPreview(undefined);
  }catch(e){
   if(controller.signal.aborted)return;
   setPreview(undefined);
   setError(e instanceof Error&&!(e instanceof TypeError)&&!(e instanceof DOMException)?e.message:'请求结果待核对，请重新读取规则。');
  }finally{if(!controller.signal.aborted)setBusy(false)}
 }
 useEffect(()=>{
  setSaved(undefined);setDraft(undefined);setPreview(undefined);void send('automation-status');
  return ()=>request.current?.abort();
 },[actorId]);
 useEffect(()=>{
  if(!dirty||!leaveGuard)return;
  leaveGuard.current=discard;
  return()=>{if(leaveGuard.current===discard)leaveGuard.current=null};
 },[dirty,leaveGuard]);
 const amount=(label:string,n:number,update:(value:number)=>void)=><label key={label} className="ca-field">{label}
  <input type="number" inputMode="decimal" min="0" max="100000000" step="0.0001" required
   value={Number.isFinite(n)?n:''} onChange={e=>update(e.target.valueAsNumber)}/></label>;
 return <section className="ca-root">
  <header className="ca-header"><div><h2>自动积分发放</h2>
   <p>后台按学校名单执行，关闭浏览器后继续发放。旧浏览器规则需重新核对。</p></div>
   {saved&&<span className={'ca-badge '+(saved.rule.enabled?'on':'')}>{saved.rule.enabled?'规则已启用':'规则未启用'}</span>}
   <button disabled={busy} onClick={()=>{if(discard())void send('automation-status')}}>重新读取规则</button>
  </header>
  {saved?.lastCheck&&<p>最近检查 <time>{new Date(saved.lastCheck).toLocaleString()}</time></p>}
  {saved?.issue&&<p className="ca-warning" role="status">{saved.issue}</p>}
  {error&&<p role="alert" className="ca-warning">{error}</p>}
  {draft&&saved&&<form className="ca-panel" onSubmit={e=>{
   e.preventDefault();
   const rule={...draft,enabled:true},issues=automationRuleIssues(rule);
   if(issues.length){setError(issues.join(' '));return}
   void send(preview?'automation-save':'automation-preview',rule);
  }}>
   <fieldset disabled={busy} style={{border:0,padding:0,minWidth:0}}>
    {localRule&&!saved.revision&&!automationRuleIssues(localRule).length&&!localRule.monthly.访客端&&!localRule.registration.访客端&&
     <button type="button" onClick={()=>edit(localRule)}>载入本机规则草稿</button>}
    <div className="ca-grid ca-schedule-fields">
     <label className="ca-field">生效日期<input type="date" value={draft.effectiveDate} required onChange={e=>edit({effectiveDate:e.target.value})}/></label>
     <label className="ca-field">每月发放日<select value={draft.day} onChange={e=>edit({day:Number(e.target.value)})}>
      {Array.from({length:28},(_,i)=><option value={i+1} key={i}>{i+1}</option>)}</select></label>
    </div>
    <p>北京时间，错过当月发放日可在当月补发。</p>
    <label className="ca-check"><input type="checkbox" checked={draft.prorateNewAccounts} onChange={e=>edit({prorateNewAccounts:e.target.checked})}/>新账户当月基础赠送按剩余天数折算（注册赠送不折算）</label>
    <label className="ca-check"><input type="checkbox" checked={draft.includeExistingRegistration} onChange={e=>edit({includeExistingRegistration:e.target.checked})}/>为生效日前已有账户补发一次注册赠送</label>
    <div className="ca-grid ca-three">
     {(['教师端','学生端'] as const).map(role=><div key={role} className="ca-sub" role="group" aria-label={role}><h3>{role}</h3>
      {amount('注册赠送',draft.registration[role],n=>edit({registration:{...draft.registration,[role]:n}}))}
      {amount('每月基础赠送',draft.monthly[role],n=>edit({monthly:{...draft.monthly,[role]:n}}))}
     </div>)}
     <div className="ca-sub"><h3>教学积分</h3>
      {teachingRates.map(([key,label])=>amount(label,draft[key],n=>edit({[key]:n})))}
     </div>
    </div>
    {preview&&<p role="status">{preview.period} · 已核对历史发放 <b>{preview.prior}</b> 笔 · 待发笔数 <b>{preview.count}</b> · 预计积分 <b>{preview.total}</b></p>}
    <div className="ca-actions">
     <button className="ca-primary" type="submit">{preview?'确认启用并保存':'核对发放预览'}</button>
     {saved.rule.enabled&&<button type="button" onClick={()=>{
      if(window.confirm('确认停用规则'))void send('automation-save',{...saved.rule,enabled:false});
     }}>停用规则</button>}
    </div>
   </fieldset>
  </form>}
 </section>;
}
