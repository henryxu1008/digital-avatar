import {randomId} from './random-id.ts';
import {useEffect,useMemo,useRef,useState,type SyntheticEvent} from 'react';
import type {Store,User} from './identity';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {CreditAutomationServiceUI} from './credit-automation-service-ui';
import {CalendarDays, ChevronDown} from 'lucide-react';
import {automationSnapshot,automationRule,saveAutomationRule,runLocalAutomation} from './credit-automation-store';
import {automationRuleIssues,automationWorkload,automationStudentWorkload,defaultCreditAutomation,planCreditAutomation,campusDate,creditRoles,type AutomationSnapshot,type CreditAutomationRule,type CreditRole} from './credit-automation-engine';
import './credit-automation.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
const tabs=['规则设置','发放记录'] as const;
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
export function CreditAutomationUI({store,user,setStore,notify,leaveGuard}:Props){
 const saved=automationRule(store);
 const [draft,setDraft]=useState<CreditAutomationRule>(()=>structuredClone(saved));
 const [baseline,setBaseline]=useState(()=>JSON.stringify(saved));
 const [tab,setTab]=useState<typeof tabs[number]>('规则设置');
 const [expanded,setExpanded]=useState({teaching:true,special:true,budget:true,service:true});
 function toggleSection(key:keyof typeof expanded,e:SyntheticEvent<HTMLDetailsElement>){
  if(e.target!==e.currentTarget)return;
  const open=e.currentTarget.open;
  setExpanded(previous=>previous[key]===open?previous:{...previous,[key]:open});
 }
 const serviceRef=useRef<HTMLDetailsElement>(null);
 const ruleRef=useRef<HTMLDetailsElement>(null);
 const specialRef=useRef<HTMLDetailsElement>(null);
 const budgetRef=useRef<HTMLDetailsElement>(null);
 const [confirm,setConfirm]=useState<'run'|'enable'|'discard'|'disable'|'update'|null>(null),[error,setError]=useState(''),[query,setQuery]=useState(''),[role,setRole]=useState(''),[page,setPage]=useState(0);
 const [today,setToday]=useState(()=>campusDate(new Date()));
 const [recordMonth,setRecordMonth]=useState(''),[recordKind,setRecordKind]=useState('');
 useEffect(()=>{const refresh=()=>setToday(campusDate(new Date()));const timer=window.setInterval(refresh,30000);window.addEventListener('focus',refresh);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh)}},[]);
 const [budgetChoice,setBudgetChoice]=useState(''),[budgetSearch,setBudgetSearch]=useState(''),[specialName,setSpecialName]=useState(''),[specialRole,setSpecialRole]=useState<CreditRole>('学生端'),[specialAmount,setSpecialAmount]=useState(''),[specialStart,setSpecialStart]=useState(campusDate(new Date())),[specialEnd,setSpecialEnd]=useState(campusDate(new Date())),[specialRepeat,setSpecialRepeat]=useState<'once'|'monthly'>('once'),[specialEdit,setSpecialEdit]=useState<string|null>(null);
 const [undo,setUndo]=useState<CreditAutomationRule|null>(null);
 const specialDefaultDate=useRef(specialStart);
 const [courseCap,setCourseCap]=useState<number|undefined>(undefined);
 const [ruleKind,setRuleKind]=useState<'major'|'course'|null>(null),[ruleSearch,setRuleSearch]=useState(''),[ruleTarget,setRuleTarget]=useState(''),[ruleAmount,setRuleAmount]=useState(0);
 const snapshot=useMemo(()=>automationSnapshot(store),[store]);
 const workload=useMemo(()=>automationWorkload(snapshot),[snapshot,today]);
 const issues=automationRuleIssues(draft),dirty=JSON.stringify(draft)!==baseline,conflict=JSON.stringify(saved)!==baseline;
 const hasAwards=[...Object.values(draft.registration),...Object.values(draft.monthly),draft.teacherCourse,draft.teacherClass,draft.teacherStudent,draft.studentCourse,
  ...Object.values(draft.courseRates),...Object.values(draft.majorRates),...draft.specials.map(x=>x.amount)].some(n=>n>0);
 const budgetCount=Object.keys(draft.roleBudgets).length+Object.keys(draft.courseBudgets).length+(draft.monthlyBudget===undefined?0:1);
 const preview=useMemo(()=>planCreditAutomation(snapshot,draft,store.creditAutomationAwards||[]),[snapshot,draft,store.creditAutomationAwards,today]);
 const names=useMemo(()=>new Map([...snapshot.users.map(u=>[u.role+':'+u.id,u.name] as const),...snapshot.visitors.map(v=>['访客端:'+v.id,v.name] as const)]),[snapshot]);
 const name=(id:string,r:CreditRole)=>names.get(r+':'+id)||id;
 const rows=preview.awards.filter(a=>(!role||a.role===role)&&(!query||[name(a.accountId,a.role),a.accountId,...a.lines.map(l=>l.label)].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
 const records=(store.creditAutomationAwards||[]).filter(a=>(!recordMonth||a.period===recordMonth)&&(!recordKind||a.kind===recordKind)&&(!role||a.role===role)&&(!query||[name(a.accountId,a.role),a.accountId,...a.lines.map(l=>l.label)].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
 const list=tab==='发放记录'?records:rows, pages=Math.max(1,Math.ceil(list.length/10)),p=Math.min(page,pages-1);
 const groups=[...new Map(snapshot.courses.map(c=>[c.courseGroupId||String(c.id),c.name])).entries()];
 const majors=[...new Set(snapshot.users.map(u=>u.major).filter((x):x is string=>!!x))].sort();
 const availableMajors=majors.filter(m=>!Object.hasOwn(draft.majorRates,m)&&m.toLowerCase().includes(ruleSearch.trim().toLowerCase()));
 const availableCourses=groups.filter(([k,n])=>!Object.hasOwn(draft.courseRates,k)&&[k,n].join(' ').toLowerCase().includes(ruleSearch.trim().toLowerCase()));
 const availableBudgets=groups.filter(([k,n])=>draft.courseBudgets[k]===undefined&&[k,n].join(' ').toLowerCase().includes(budgetSearch.trim().toLowerCase()));
 const budgetTotals=useMemo(()=>{
  function summarize(list:typeof preview.awards){
   const roles=new Map<string,number>(),courses=new Map<string,number>();let total=0;
   for(const a of list){total+=a.amount;roles.set(a.role,(roles.get(a.role)||0)+a.amount);
    for(const l of a.lines)if(l.courseKey)courses.set(l.courseKey,(courses.get(l.courseKey)||0)+l.amount);
   }return {total,roles,courses};
  }
  return {used:summarize((store.creditAutomationAwards||[]).filter(a=>a.period===preview.period)),pending:summarize(preview.awards)};
 },[store.creditAutomationAwards,preview]);
 const budgetUsage=(r?:CreditRole,group?:string)=>{
  const amount=(s:typeof budgetTotals.used)=>group?s.courses.get(group)||0:r?s.roles.get(r)||0:s.total;
  return {used:amount(budgetTotals.used),pending:amount(budgetTotals.pending)};
 };
 const usageText=(cap:number|undefined,r?:CreditRole,group?:string)=>{
  const {used,pending}=budgetUsage(r,group);
  const remaining=cap===undefined?undefined:Math.round((cap-used-pending)*10000)/10000;
  return '本月已发 '+fmt(used)+' · 本次预计 '+fmt(pending)+(remaining===undefined?' · 未设上限':remaining<0?' · 超出 '+fmt(-remaining):' · 发放后剩余 '+fmt(remaining));
 };
 function change(patch:Partial<CreditAutomationRule>){setDraft(d=>({...d,...patch}));setUndo(null);setError('')}
 function navigate(t:typeof tab){if(t===tab)return;setTab(t);setQuery('');setRole('');setRecordMonth('');setRecordKind('');setPage(0);setError('')}
 function clearFilters(){setRecordMonth('');setRecordKind('');setQuery('');setRole('');setPage(0)}
 function showService(){navigate('规则设置');requestAnimationFrame(()=>{if(serviceRef.current){serviceRef.current.open=true;serviceRef.current.scrollIntoView({behavior:'smooth',block:'start'})}})}
 function showSpecial(){navigate('规则设置');requestAnimationFrame(()=>{if(specialRef.current){specialRef.current.open=true;specialRef.current.scrollIntoView({behavior:'smooth',block:'start'});specialRef.current.querySelector('input')?.focus({preventScroll:true})}})}
 function showBudget(){navigate('规则设置');requestAnimationFrame(()=>{if(budgetRef.current){budgetRef.current.open=true;budgetRef.current.scrollIntoView({behavior:'smooth',block:'start'})}})}
 function showRule(){navigate('规则设置');setExpanded(p=>({...p,teaching:true}));requestAnimationFrame(()=>{if(ruleRef.current){ruleRef.current.open=true;ruleRef.current.scrollIntoView({behavior:'smooth',block:'start'})}})}
 const kindLabel=(kind:string)=>kind==='registration'?'注册赠送':kind==='monthly'?'月度赠送':'专项补贴';
 function exportRecords(){
  const cell=(value:unknown)=>{let s=String(value??'');if(/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const csv=[['凭据编号','月份','账户类型','账户编号','姓名','来源','积分','计算明细','入账时间'],
   ...records.map(a=>[a.id,a.period,a.role,a.accountId,name(a.accountId,a.role),kindLabel(a.kind),a.amount,a.lines.map(l=>l.label+' '+l.amount).join('；'),new Date(a.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})])]
   .map(row=>row.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
  link.href=url;link.download='自动积分发放记录.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function clearSpecial(){const date=campusDate(new Date());specialDefaultDate.current=date;setSpecialEdit(null);setSpecialName('');setSpecialAmount('');setSpecialRole('学生端');setSpecialRepeat('once');setSpecialStart(date);setSpecialEnd(date)}
 function clearRule(){setRuleKind(null);setRuleSearch('');setRuleTarget('');setRuleAmount(0)}
 function addRule(){
  if(!ruleKind||!ruleTarget||!Number.isFinite(ruleAmount)||ruleAmount<0||ruleAmount>100000000)return;
  if(ruleKind==='major'&&availableMajors.includes(ruleTarget))change({majorRates:{...draft.majorRates,[ruleTarget]:ruleAmount}});
  else if(ruleKind==='course'&&availableCourses.some(([k])=>k===ruleTarget))change({courseRates:{...draft.courseRates,[ruleTarget]:ruleAmount}});
  else return;
  clearRule();
 }
 function reload(){setDraft(structuredClone(saved));setBaseline(JSON.stringify(saved));setError('');setUndo(null);clearSpecial();clearRule();setBudgetChoice('');setCourseCap(undefined);setConfirm(null)}
 function removeWithUndo(patch:Partial<CreditAutomationRule>){setDraft(d=>({...d,...patch}));setUndo(structuredClone(draft));setError('')}
 const specialPending=!!specialEdit||!!specialName.trim()||!!specialAmount.trim()||specialRole!=='学生端'||specialRepeat!=='once'||specialStart!==specialDefaultDate.current||specialEnd!==specialDefaultDate.current;
 const budgetPending=!!budgetChoice&&courseCap!==undefined,rulePending=ruleKind!==null;
 function updateFromService(next:Store){
  if(!dirty&&!specialPending&&!budgetPending&&!rulePending){const rule=automationRule(next);setDraft(structuredClone(rule));setBaseline(JSON.stringify(rule))}
  setStore(next);
 }
 useEffect(()=>{
  if(!dirty&&!specialPending&&!budgetPending&&!rulePending)return;
  const guard=()=>window.confirm('自动发放规则有未保存修改，确认离开？');
  const unload=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  if(leaveGuard)leaveGuard.current=guard;
  window.addEventListener('beforeunload',unload);
  return()=>{window.removeEventListener('beforeunload',unload);if(leaveGuard?.current===guard)leaveGuard.current=null};
 },[dirty,specialPending,budgetPending,rulePending,leaveGuard]);
 function save(){
  if(rulePending){showRule();setError('请先添加或取消正在编辑的特殊积分规则。');return}
  if(specialPending){setTab('规则设置');if(specialRef.current)specialRef.current.open=true;setError('请先添加、更新或取消正在编辑的专项补贴。');return}
  if(budgetPending){showBudget();setError('请先添加或取消正在填写的课程上限。');return}
  if(draft.enabled&&!saved.enabled&&confirm!=='enable'){setConfirm('enable');return}
  if(!draft.enabled&&saved.enabled&&confirm!=='disable'){setConfirm('disable');return}
  if(draft.enabled&&saved.enabled&&confirm!=='update'){setConfirm('update');return}
  try{const next=saveAutomationRule(store,user,draft,JSON.parse(baseline).version);persistEditorStore(next,store);setStore(next);
   const rule=automationRule(next);setDraft(structuredClone(rule));setBaseline(JSON.stringify(rule));setConfirm(null);setUndo(null);notify('自动发放规则已保存');setError('');
  }catch(e){setConfirm(null);setError(e instanceof Error?e.message:'保存失败')}
 }
 function execute(){
  try{const next=runLocalAutomation(store,user);if(next===store){setConfirm(null);notify('当前没有待发放积分');return}
   persistEditorStore(next,store);setStore(next);setConfirm(null);notify('积分已入账，发放记录已更新');
  }catch(e){setConfirm(null);setError(e instanceof Error?e.message:'发放失败')}
 }
 const dialog=useDialogKeyboard(!!confirm,()=>setConfirm(null));
 function addSpecial(){
  if(!specialName.trim()||numberIssue(specialAmount)||Number(specialAmount)<=0||!specialStart||!specialEnd||specialEnd<specialStart){setError('请填写专项名称、有效积分和日期范围。');return}
  const item={id:specialEdit||randomId(),name:specialName.trim(),role:specialRole,amount:Number(specialAmount),start:specialStart,end:specialEnd,repeat:specialRepeat};
  change({specials:specialEdit?draft.specials.map(x=>x.id===specialEdit?item:x):[...draft.specials,item]});
  clearSpecial();
 }
 function editSpecial(x:CreditAutomationRule['specials'][number]){
  setSpecialEdit(x.id);setSpecialName(x.name);setSpecialRole(x.role);setSpecialAmount(String(x.amount));setSpecialStart(x.start);setSpecialEnd(x.end);setSpecialRepeat(x.repeat);setError('');
 }
 return <section className="ca-root">
  <header className="ca-header"><div><h2>自动积分发放</h2><p>按账户、授课关系和实际修读课程制定积分规则。</p></div>
   <span className={'ca-badge '+(saved.enabled?'on':'')}>{saved.enabled?'规则已启用':'规则未启用'}</span></header>
  {conflict&&<p className="ca-warning" role="alert">规则已在其他页面更新。<button onClick={()=>dirty||specialPending||budgetPending||rulePending?setConfirm('discard'):reload()}>载入最新规则</button></p>}
  {undo&&<p className="ca-note">已从草稿移除。<button onClick={()=>{setDraft(undo);setUndo(null);setError('')}}>撤销移除</button></p>}
  {error&&<p className="ca-warning" role="alert">{error}</p>}
  {store.creditAutomationRemote?.enabled&&<div className="ca-warning"><p>本地自动发放已锁定。服务端可能仍在运行，或有待同步凭据。</p>
   <button onClick={showService}>查看调度状态</button></div>}
  {specialPending&&<div className="ca-note ca-inline-notice">专项补贴尚未加入草稿，请先完成或取消编辑。<button onClick={showSpecial}>继续编辑</button><button onClick={clearSpecial}>取消专项草稿</button></div>}
  {rulePending&&<div className="ca-note ca-inline-notice">特殊积分规则尚未添加。<button onClick={showRule}>继续编辑</button><button onClick={clearRule}>取消规则草稿</button></div>}
  {budgetPending&&<div className="ca-note ca-inline-notice">课程上限尚未添加。<button onClick={showBudget}>继续设置</button><button onClick={()=>{setBudgetChoice('');setCourseCap(undefined)}}>取消上限草稿</button></div>}
  {dirty&&issues.length>0&&<p className="ca-warning" role="alert">{issues.join(' ')}</p>}
  <nav className="ca-tabs" role="tablist" aria-label="自动发放" onKeyDown={e=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
   e.preventDefault();const i=tabs.indexOf(tab),next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
   navigate(tabs[next]);e.currentTarget.querySelectorAll('button')[next]?.focus();
  }}>{tabs.map((t,i)=><button key={t} role="tab" id={'ca-tab-'+i} aria-selected={tab===t} aria-controls="ca-content" tabIndex={tab===t?0:-1} onClick={()=>navigate(t)}>{t}</button>)}</nav>
  <div className="ca-content" id="ca-content" role="tabpanel" aria-labelledby={'ca-tab-'+tabs.indexOf(tab)}>
  {tab==='规则设置'&&<>
   <section className="ca-overview" aria-label="本期发放概况">
    <div className="ca-overview-main"><div className="ca-eyebrow"><CalendarDays size={15}/> {preview.period} · 北京时间</div>
     <h3>{dirty?'草稿预览':saved.enabled?'本期发放概况':'先设置发放规则'}</h3>
     <p>{dirty?'当前数据按未保存草稿计算。':saved.enabled?(store.creditAutomationRemote?.enabled?'服务端调度已锁定本地发放，请核对调度状态。':'本地模式仅在浏览器打开时检查并入账。'):'按需设置赠送积分和生效时间。启用后，本地模式在浏览器打开时自动检查。'}</p>
     <div className="ca-overview-numbers"><div><small>待发账户</small><strong>{fmt(new Set(preview.awards.map(a=>a.role+':'+a.accountId)).size)}<em>人</em></strong></div>
      <div><small>待发笔数</small><strong>{fmt(preview.awards.length)}<em>笔</em></strong></div><div><small>预计积分</small><strong>{fmt(preview.total)}<em>积分</em></strong></div></div>
    </div>
    {saved.enabled&&!dirty&&!specialPending&&!budgetPending&&!rulePending&&!!preview.awards.length&&!store.creditAutomationRemote?.enabled&&<div className="ca-overview-action">
     <button className="ca-primary" disabled={!!preview.issues.length||conflict} onClick={()=>setConfirm('run')}>核对并发放</button><small>确认后写入钱包</small></div>}
   </section>
   {preview.issues.map(i=><p className="ca-warning" role="alert" key={i}>{i}</p>)}
   {draft.enabled&&!hasAwards&&<p className="ca-warning" role="status">尚未设置赠送积分。请填写账户基础赠送、教学积分或专项补贴，规则启用后才会产生发放记录。</p>}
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
   </div>
   <div className="ca-options-layout">
   <details open={expanded.teaching} onToggle={e=>toggleSection('teaching',e)} className="ca-expand"><summary><span><b>教学积分</b><small>按课程、班级和修读人数分配 · {Object.values({course:draft.teacherCourse,cls:draft.teacherClass,student:draft.teacherStudent,study:draft.studentCourse}).filter(n=>n>0).length+Object.keys(draft.majorRates).length+Object.keys(draft.courseRates).length} 项设置</small></span><ChevronDown size={17}/></summary><section className="ca-panel"><p>共同授课时，相应教学积分按教师人数均分。</p>
    <div className="ca-grid ca-three"><Amount title="教师 · 每门课程" value={draft.teacherCourse} onChange={n=>change({teacherCourse:n??0})}/>
     <Amount title="教师 · 每个班级" value={draft.teacherClass} onChange={n=>change({teacherClass:n??0})}/>
     <Amount title="教师 · 每名课程学生" value={draft.teacherStudent} onChange={n=>change({teacherStudent:n??0})}/>
     <Amount title="学生 · 每门修读课程" value={draft.studentCourse} onChange={n=>change({studentCourse:n??0})} hint="同一课程跨班去重。"/></div>
    <div className="ca-teaching-details">
    <details ref={ruleRef} className="ca-teaching-detail"><summary><span><b>特殊积分规则</b><small>按专业或课程单独设置 · {Object.keys(draft.majorRates).length+Object.keys(draft.courseRates).length} 项</small></span><ChevronDown size={16}/></summary>
     <div className="ca-teaching-body"><p>仅在需要不同积分时添加。课程规则优先，其次专业规则，最后使用学生默认积分。</p>
      {([['course','课程',draft.courseRates],['major','专业',draft.majorRates]] as const).flatMap(([kind,title,rates])=>Object.entries(rates).map(([k,v])=><div className="ca-teaching-rule" key={kind+':'+k}>
       <div><small>{title}</small><b>{kind==='course'?(groups.find(([id])=>id===k)?.[1]||k):k}</b></div>
       <Amount title="每门课程积分" value={v} onChange={n=>change(kind==='course'?{courseRates:{...draft.courseRates,[k]:n??0}}:{majorRates:{...draft.majorRates,[k]:n??0}})}/>
       <button aria-label={'移除'+title+'规则 '+k} onClick={()=>{if(kind==='course'){const next={...draft.courseRates};delete next[k];removeWithUndo({courseRates:next})}else{const next={...draft.majorRates};delete next[k];removeWithUndo({majorRates:next})}}}>移除</button>
      </div>))}
      {!ruleKind?<button onClick={()=>{setRuleKind('course');setRuleAmount(Number.isFinite(draft.studentCourse)?draft.studentCourse:0)}}>添加规则</button>:
       <div className="ca-teaching-form"><div className="ca-grid">
        <label className="ca-field">规则类型<select value={ruleKind} onChange={e=>{setRuleKind(e.target.value as 'course'|'major');setRuleTarget('');setRuleSearch('')}}><option value="course">指定课程</option><option value="major">指定专业</option></select></label>
        <label className="ca-field">搜索{ruleKind==='course'?'课程':'专业'}<input value={ruleSearch} placeholder={ruleKind==='course'?'课程名称或编号':'专业名称'} onChange={e=>{setRuleSearch(e.target.value);setRuleTarget('')}}/></label>
        <label className="ca-field">选择{ruleKind==='course'?'课程':'专业'}<select value={ruleTarget} onChange={e=>setRuleTarget(e.target.value)}><option value="">请选择</option>
         {ruleKind==='course'?availableCourses.map(([k,n])=><option key={k} value={k}>{n} · {k}</option>):availableMajors.map(k=><option key={k} value={k}>{k}</option>)}</select></label>
        <Amount title="每门课程积分" value={ruleAmount} onChange={n=>setRuleAmount(n??0)}/>
       </div>
       {!(ruleKind==='course'?availableCourses.length:availableMajors.length)&&<p>暂无匹配且未配置的对象。</p>}
       <div className="ca-actions"><button className="ca-primary" disabled={!ruleTarget||!Number.isFinite(ruleAmount)} onClick={addRule}>添加规则</button><button onClick={clearRule}>取消</button></div></div>}
     </div>
    </details>
    <WorkloadPanel snapshot={snapshot} teachers={workload} draft={draft} today={today}/>
    </div>
   </section></details>
   <details open={expanded.special} onToggle={e=>toggleSection('special',e)} ref={specialRef} className="ca-expand"><summary><span><b>专项补贴</b><small>按日期设置额外赠送 · {draft.specials.length} 项</small></span><ChevronDown size={17}/></summary><section className="ca-panel"><p>为指定账户类型设置一次性或每月补贴。</p>
    <div className="ca-grid ca-three"><label className="ca-field">补贴名称<input maxLength={80} value={specialName} onChange={e=>setSpecialName(e.target.value)}/></label>
     <label className="ca-field">发放对象<select disabled={!!specialEdit} value={specialRole} onChange={e=>setSpecialRole(e.target.value as CreditRole)}>{creditRoles.map(r=><option key={r} value={r}>{label(r)}</option>)}</select></label>
     <label className="ca-field">每人积分<input type="number" min="0.0001" step="0.0001" value={specialAmount} onChange={e=>setSpecialAmount(e.target.value)}/></label>
     <label className="ca-field">开始日期<input type="date" value={specialStart} onChange={e=>setSpecialStart(e.target.value)}/></label>
     <label className="ca-field">结束日期<input type="date" value={specialEnd} onChange={e=>setSpecialEnd(e.target.value)}/></label>
     <label className="ca-field">发放频率<select disabled={!!specialEdit} value={specialRepeat} onChange={e=>setSpecialRepeat(e.target.value as 'once'|'monthly')}><option value="once">一次</option><option value="monthly">每月</option></select></label></div>
    <div className="ca-actions"><button disabled={!specialName.trim()||numberIssue(specialAmount)||Number(specialAmount)<=0||!specialStart||!specialEnd||specialEnd<specialStart} onClick={addSpecial}>{specialEdit?'更新补贴':'添加补贴'}</button>
     {specialPending&&<button onClick={clearSpecial}>取消编辑</button>}</div>
    {specialAmount&&numberIssue(specialAmount)&&<p className="ca-error-text">请输入不超过 100000000 的积分，最多四位小数。</p>}
    {specialEnd<specialStart&&<p className="ca-error-text">结束日期不能早于开始日期。</p>}
    {specialEdit&&<p>编辑时保留发放对象和频率，以免重复发放。已发放记录不会重新计算。</p>}
    {draft.specials.map(x=><div className="ca-list-row" key={x.id}><span>{x.name} · {label(x.role)} · {fmt(x.amount)} · {x.start} 至 {x.end} · {x.repeat==='once'?'一次':'每月'}</span>
     <div className="ca-actions"><button disabled={!!specialEdit} onClick={()=>editSpecial(x)}>编辑</button><button disabled={!!specialEdit} onClick={()=>removeWithUndo({specials:draft.specials.filter(y=>y.id!==x.id)})}>移除</button></div></div>)}
   </section></details>
   <details open={expanded.budget} onToggle={e=>toggleSection('budget',e)} ref={budgetRef} className="ca-expand"><summary><span><b>预算上限</b><small>仅限制系统自动赠送 · {budgetCount?budgetCount+' 项限制':'未设置上限'}</small></span><ChevronDown size={17}/></summary>
   <section className="ca-panel"><h3>月度自动发放预算</h3><p>超出任一预算时整次执行暂停，需调整预算。</p>
    <div className="ca-grid"><Amount title="平台月度上限" optional value={draft.monthlyBudget} hint={usageText(draft.monthlyBudget)} onChange={n=>change({monthlyBudget:n})}/>
     {creditRoles.map(r=><Amount key={r} title={label(r)+'月度上限'} optional value={draft.roleBudgets[r]} hint={usageText(draft.roleBudgets[r],r)} onChange={n=>{const next={...draft.roleBudgets};if(n===undefined)delete next[r];else next[r]=n;change({roleBudgets:next})}}/>)}</div>
    <p>统计基于本地已同步流水。服务端尚未同步的凭据请在「服务端调度」核对。</p>
   </section>
   <section className="ca-panel"><h3>课程月度上限</h3><p>限制按课程计算的自动赠送。教师使用自身余额向学生发放不受此上限影响。</p>
    <label className="ca-field">搜索预算课程<input placeholder="课程名称或编号" value={budgetSearch} onChange={e=>{setBudgetSearch(e.target.value);setBudgetChoice('');setCourseCap(undefined)}}/></label>
    <div className="ca-inline"><select aria-label="选择预算课程" disabled={!availableBudgets.length} value={budgetChoice} onChange={e=>{setBudgetChoice(e.target.value);setCourseCap(undefined)}}><option value="">选择课程</option>{availableBudgets.map(([k,n])=><option key={k} value={k}>{n} · {k}</option>)}</select></div>
    {!availableBudgets.length&&<p className="ca-note">{budgetSearch?'没有匹配的未配置课程。':'暂无可添加预算的课程。'}</p>}
    {budgetChoice&&<div className="ca-inline"><Amount title="课程月度上限" optional placeholder="输入积分上限" value={courseCap} onChange={setCourseCap}/>
     <button disabled={courseCap===undefined||!Number.isFinite(courseCap)||courseCap<0||draft.courseBudgets[budgetChoice]!==undefined} onClick={()=>{if(courseCap===undefined)return;change({courseBudgets:{...draft.courseBudgets,[budgetChoice]:courseCap}});setBudgetChoice('');setCourseCap(undefined)}}>添加上限</button>
     <button onClick={()=>{setBudgetChoice('');setCourseCap(undefined)}}>取消</button></div>}
    {budgetChoice&&courseCap===0&&<p className="ca-note">上限为 0 时，该课程的自动教学积分将暂停发放。</p>}
    {Object.entries(draft.courseBudgets).map(([k,v])=><div className="ca-inline" key={k}><Amount title={groups.find(([id])=>id===k)?.[1]||k} value={v} hint={usageText(v,undefined,k)} onChange={n=>change({courseBudgets:{...draft.courseBudgets,[k]:n??0}})}/>
     <button aria-label={'移除课程预算 '+k} onClick={()=>{const next={...draft.courseBudgets};delete next[k];removeWithUndo({courseBudgets:next})}}>移除</button></div>)}
   </section></details>
   <details open={expanded.service} onToggle={e=>toggleSection('service',e)} ref={serviceRef} className="ca-expand"><summary><span><b>服务端调度</b><small>{store.creditAutomationRemote?.enabled?'请核对调度状态':(import.meta.env.VITE_STATIC_PREVIEW==='true'?'静态站点未接入服务端调度':'关闭浏览器后仍需调度时使用')}</small></span><ChevronDown size={17}/></summary><CreditAutomationServiceUI store={store} user={user} setStore={updateFromService} notify={notify} dirty={dirty||conflict||specialPending||budgetPending||rulePending}/></details>
   {!!preview.awards.length&&<details className="ca-expand"><summary><span><b>本期待发明细</b><small>{preview.awards.length} 笔 · {fmt(preview.total)} 积分</small></span><ChevronDown size={17}/></summary>
    <div className="ca-inline"><input aria-label="搜索待发明细" placeholder="搜索姓名、账号或来源" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
     <select aria-label="待发账户类型" value={role} onChange={e=>{setRole(e.target.value);setPage(0)}}><option value="">全部账户</option>{creditRoles.map(r=><option key={r} value={r}>{label(r)}</option>)}</select></div>
    {!!rows.length&&<div className="ca-table"><table><thead><tr><th>账户</th><th>计算明细</th><th>积分</th></tr></thead><tbody>{rows.slice(p*10,(p+1)*10).map(a=><tr key={a.id}>
     <td>{name(a.accountId,a.role)}<small>{label(a.role)} · {a.accountId}</small></td><td>{a.lines.map((l,i)=><div key={i}>{l.label} · {fmt(l.amount)}</div>)}</td><td>{fmt(a.amount)}</td></tr>)}</tbody></table></div>}
    {!rows.length&&<div className="ca-empty"><p>没有符合筛选条件的待发积分。</p><button onClick={clearFilters}>清除筛选</button></div>}
    <div className="ca-pagination"><span>共 {rows.length} 笔</span>{pages>1&&<><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1}/{pages}</span><button disabled={p===pages-1} onClick={()=>setPage(p+1)}>下一页</button></>}</div>
   </details>}
   </div>
  </>}
  {tab==='发放记录'&&<section className="ca-panel"><div className="ca-section-head"><h3>自动发放记录</h3>
   {tab==='发放记录'&&!!records.length&&<button onClick={exportRecords}>导出筛选记录</button>}</div>
   {(store.creditAutomationAwards||[]).length===0?<div className="ca-empty"><b>暂无发放记录</b><p>积分入账后，这里会显示账户、来源和计算明细。</p><button onClick={()=>navigate('规则设置')}>前往规则设置</button></div>:<>
   <div className="ca-inline"><input aria-label="搜索自动发放明细" placeholder="搜索姓名、账号或发放来源" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
    <select aria-label="账户类型" value={role} onChange={e=>{setRole(e.target.value);setPage(0)}}><option value="">全部账户</option>{creditRoles.map(r=><option value={r} key={r}>{label(r)}</option>)}</select></div>
   {tab==='发放记录'&&<div className="ca-inline"><label className="ca-field">发放月份<input type="month" value={recordMonth} onChange={e=>{setRecordMonth(e.target.value);setPage(0)}}/></label>
    <label className="ca-field">发放来源<select value={recordKind} onChange={e=>{setRecordKind(e.target.value);setPage(0)}}><option value="">全部来源</option><option value="registration">注册赠送</option><option value="monthly">月度赠送</option><option value="special">专项补贴</option></select></label>
    {!!list.length&&(recordMonth||recordKind||query||role)&&<button onClick={clearFilters}>清除筛选</button>}</div>}
   {!!list.length&&<div className="ca-table"><table><thead><tr><th>账户</th><th>来源与计算</th><th>积分</th><th>入账时间</th></tr></thead>
    <tbody>{list.slice(p*10,(p+1)*10).map(a=><tr key={a.id}><td>{name(a.accountId,a.role)}<small>{label(a.role)} · {a.accountId}</small></td>
     <td>{tab==='发放记录'&&<small>{kindLabel(a.kind)} · {a.period}</small>}{a.lines.filter(l=>l.amount>0).map((l,i)=><div key={i}>{l.label} · {fmt(l.amount)}</div>)}</td><td>{fmt(a.amount)}</td>
     <td>{new Date(a.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}</td></tr>)}</tbody></table></div>}
   {!list.length&&<div className="ca-empty"><p>没有符合筛选条件的发放记录。</p><button onClick={clearFilters}>清除筛选</button></div>}
   <div className="ca-pagination"><span>共 {list.length} 笔</span>{pages>1&&<><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1}/{pages}</span><button disabled={p===pages-1} onClick={()=>setPage(p+1)}>下一页</button></>}</div></>}
  </section>}
  </div>
  {(dirty||specialPending||budgetPending||rulePending)&&<div className="ca-savebar"><div><b>有未保存修改</b><small>{specialPending||budgetPending||rulePending?'请先完成或取消正在编辑的项目。':conflict?'规则已变更，请载入最新规则。':issues.length?'请先修正填写错误。':'保存后将按新规则执行。'}</small></div>
   <div className="ca-actions"><button onClick={()=>setConfirm('discard')}>放弃修改</button><button className="ca-primary" disabled={!dirty||!!issues.length||conflict||specialPending||budgetPending||rulePending} onClick={save}>保存规则</button></div></div>}
  {confirm&&<div className="overlay" onClick={()=>setConfirm(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label={confirm==='enable'?'确认启用自动发放':confirm==='discard'?'确认放弃修改':confirm==='disable'?'确认停用规则':confirm==='update'?'确认更新规则':'确认自动积分发放'} onClick={e=>e.stopPropagation()}>
   <h2>{confirm==='enable'?'启用自动发放':confirm==='discard'?'放弃未保存修改':confirm==='disable'?'停用本地规则':confirm==='update'?'更新自动发放规则':'确认自动积分发放'}</h2>
   <p>{confirm==='enable'?'保存后，本地浏览器打开期间会定期检查并自动入账。请先核对预览与预算。':confirm==='discard'?'将载入已保存规则，未保存的修改和正在编辑的内容会丢失。':confirm==='disable'?'保存后停止本地自动发放。已发布的服务端调度需单独暂停。':confirm==='update'?'更新将影响后续尚未发放的积分，已入账记录保持不变。已发布的服务端配置需重新发布。':'将为 '+new Set(preview.awards.map(a=>a.role+':'+a.accountId)).size+' 个账户发放 '+fmt(preview.total)+' 积分。确认后写入钱包和流水。'}</p>
   {(confirm==='enable'||confirm==='update')&&<div className="ca-metrics"><span>生效日期 <b>{draft.effectiveDate}</b></span><span>本期待发 <b>{preview.awards.length} 笔</b></span><span>预计 <b>{fmt(preview.total)} 积分</b></span></div>}
   {(confirm==='enable'||confirm==='update')&&preview.issues.map(i=><p key={i} className="ca-warning">{i} 当前预算不足时调度会暂停发放。</p>)}
   <div className="modal-actions"><button onClick={()=>setConfirm(null)}>取消</button>{confirm==='discard'?<button className="ca-primary" onClick={reload}>确认放弃</button>:confirm==='enable'||confirm==='disable'||confirm==='update'?<button className="ca-primary" onClick={save}>{confirm==='enable'?'确认启用并保存':confirm==='disable'?'确认停用并保存':'确认更新并保存'}</button>:<button className="ca-primary" disabled={dirty||conflict||!saved.enabled||!!preview.issues.length||!preview.awards.length} onClick={execute}>确认发放</button>}</div>
  </div></div>}
 </section>;
}

function WorkloadPanel({snapshot,teachers,draft,today}:{snapshot:AutomationSnapshot;teachers:ReturnType<typeof automationWorkload>;draft:CreditAutomationRule;today:string}){
 const [role,setRole]=useState<'教师端'|'学生端'>('教师端'),[query,setQuery]=useState(''),[account,setAccount]=useState('');
 const students=useMemo(()=>automationStudentWorkload(snapshot),[snapshot,today]);
 const accounts=snapshot.users.filter(u=>u.role===role&&u.status==='启用'&&[u.name,u.id,u.major||''].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const selected=accounts.find(u=>u.id===account);
 const plan=useMemo(()=>selected?planCreditAutomation(snapshot,{...defaultCreditAutomation(),enabled:true,effectiveDate:today,day:1,
  teacherCourse:draft.teacherCourse,teacherClass:draft.teacherClass,teacherStudent:draft.teacherStudent,studentCourse:draft.studentCourse,
  courseRates:draft.courseRates,majorRates:draft.majorRates},[]):null,[selected,snapshot,draft.teacherCourse,draft.teacherClass,draft.teacherStudent,draft.studentCourse,draft.courseRates,draft.majorRates,today]);
 const award=selected?plan?.awards.find(a=>a.role===role&&a.accountId===selected.id&&a.kind==='monthly'):undefined;
 const workload=selected?teachers.get(selected.id):undefined;
 return <details className="ca-teaching-detail"><summary><span><b>计算预览</b><small>选择账户，查看教学积分的计算明细</small></span><ChevronDown size={16}/></summary>
  <div className="ca-teaching-body"><p>按当前草稿和有效授课关系试算，仅展示教学积分，不包含基础赠送和专项补贴。</p>
   <div className="ca-grid"><label className="ca-field">账户类型<select value={role} onChange={e=>{setRole(e.target.value as typeof role);setAccount('');setQuery('')}}><option>教师端</option><option>学生端</option></select></label>
    <label className="ca-field">搜索预览对象<input placeholder="姓名、账号或专业" value={query} onChange={e=>{setQuery(e.target.value);setAccount('')}}/></label>
    <label className="ca-field">选择预览账户<select value={account} onChange={e=>setAccount(e.target.value)}><option value="">请选择账户</option>{accounts.map(u=><option key={u.id} value={u.id}>{u.name} · {u.id}</option>)}</select></label></div>
   {!accounts.length&&<p>暂无匹配的启用账户。</p>}
   {selected&&<div className="ca-teaching-preview">
    <b>{selected.name} · {role==='教师端'?'授课统计':'修读统计'}</b>
    <p>{role==='教师端'?'课程 '+(workload?.courses||0)+' 门 · 班级 '+(workload?.classes||0)+' 个 · 课程学生关系 '+(workload?.studentCourses||0)+' 条':'修读 '+(students.get(selected.id)||0)+' 门课程 · 专业 '+(selected.major||'未填写')}</p>
    {!!plan?.issues.length?<p className="ca-error-text">请先修正积分规则中的数值。</p>:<>
     {award?.lines.map((l,i)=><div className="ca-teaching-line" key={i}><span>{l.label}</span><b>{fmt(l.amount)}</b></div>)}
     {!award&&<p>按当前规则暂无教学积分。</p>}
     <div className="ca-teaching-line ca-teaching-total"><span>预计教学积分</span><b>{fmt(award?.amount||0)} 积分</b></div>
    </>}
   </div>}
  </div>
 </details>;
}
