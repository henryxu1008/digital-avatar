import {useEffect,useMemo,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {CreditAutomationServiceUI} from './credit-automation-service-ui';
import {automationSnapshot,automationRule,saveAutomationRule,runLocalAutomation} from './credit-automation-store';
import {automationRuleIssues,automationWorkload,automationStudentWorkload,planCreditAutomation,campusDate,creditRoles,type AutomationSnapshot,type CreditAutomationRule,type CreditRole} from './credit-automation-engine';
import './credit-automation.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
const tabs=['概览与预览','发放规则','预算控制','执行记录','服务端调度'] as const;
const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const label=(r:CreditRole)=>r.replace('端','');
const numberIssue=(v:string)=>!/^\d+(?:\.\d{1,4})?$/.test(v)||Number(v)>100000000;
function Amount({title,value,onChange,optional=false,hint}:{title:string;value:number|undefined;onChange:(n:number|undefined)=>void;optional?:boolean;hint?:string}){
 const [text,setText]=useState(value===undefined?'':String(value)),last=useRef(value);
 useEffect(()=>{if(!Object.is(last.current,value)){last.current=value;setText(value===undefined?'':String(value))}},[value]);
 const valid=(v:string)=>/^(?:\d+(?:\.\d{0,4})?|\.\d{1,4})$/.test(v)&&Number(v)<=100000000;
 return <label className="ca-field">{title}<input type="text" inputMode="decimal" value={text} aria-invalid={!!text&&!valid(text)} placeholder={optional?'不设上限':'0'} onChange={e=>{
  const raw=e.target.value;setText(raw);const next=raw===''?(optional?undefined:0):valid(raw)?Number(raw):NaN;last.current=next;onChange(next);
 }}/>{!!text&&!valid(text)&&<small className="ca-error-text">请输入 0 至 100000000，最多四位小数。</small>}{hint&&<small>{hint}</small>}</label>;
}
export function CreditAutomationUI({store,user,setStore,notify,leaveGuard}:Props){
 const saved=automationRule(store);
 const [draft,setDraft]=useState<CreditAutomationRule>(()=>structuredClone(saved));
 const [baseline,setBaseline]=useState(()=>JSON.stringify(saved));
 const [tab,setTab]=useState<typeof tabs[number]>('概览与预览');
 const [confirm,setConfirm]=useState<'run'|'enable'|'discard'|'disable'|'update'|null>(null),[error,setError]=useState(''),[query,setQuery]=useState(''),[role,setRole]=useState(''),[page,setPage]=useState(0);
 const [today,setToday]=useState(()=>campusDate(new Date()));
 const [recordMonth,setRecordMonth]=useState(''),[recordKind,setRecordKind]=useState('');
 useEffect(()=>{const refresh=()=>setToday(campusDate(new Date()));const timer=window.setInterval(refresh,30000);window.addEventListener('focus',refresh);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh)}},[]);
 const [courseChoice,setCourseChoice]=useState(''),[budgetChoice,setBudgetChoice]=useState(''),[courseSearch,setCourseSearch]=useState(''),[budgetSearch,setBudgetSearch]=useState(''),[majorChoice,setMajorChoice]=useState(''),[specialName,setSpecialName]=useState(''),[specialRole,setSpecialRole]=useState<CreditRole>('学生端'),[specialAmount,setSpecialAmount]=useState(''),[specialStart,setSpecialStart]=useState(campusDate(new Date())),[specialEnd,setSpecialEnd]=useState(campusDate(new Date())),[specialRepeat,setSpecialRepeat]=useState<'once'|'monthly'>('once'),[specialEdit,setSpecialEdit]=useState<string|null>(null);
 const [undo,setUndo]=useState<CreditAutomationRule|null>(null);
 const [majorSearch,setMajorSearch]=useState('');
 const snapshot=useMemo(()=>automationSnapshot(store),[store]);
 const workload=useMemo(()=>automationWorkload(snapshot),[snapshot,today]);
 const issues=automationRuleIssues(draft),dirty=JSON.stringify(draft)!==baseline,conflict=JSON.stringify(saved)!==baseline;
 const preview=useMemo(()=>planCreditAutomation(snapshot,draft,store.creditAutomationAwards||[]),[snapshot,draft,store.creditAutomationAwards,today]);
 const names=useMemo(()=>new Map([...snapshot.users.map(u=>[u.role+':'+u.id,u.name] as const),...snapshot.visitors.map(v=>['访客端:'+v.id,v.name] as const)]),[snapshot]);
 const name=(id:string,r:CreditRole)=>names.get(r+':'+id)||id;
 const rows=preview.awards.filter(a=>(!role||a.role===role)&&(!query||[name(a.accountId,a.role),a.accountId,...a.lines.map(l=>l.label)].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
 const records=(store.creditAutomationAwards||[]).filter(a=>(!recordMonth||a.period===recordMonth)&&(!recordKind||a.kind===recordKind)&&(!role||a.role===role)&&(!query||[name(a.accountId,a.role),a.accountId,...a.lines.map(l=>l.label)].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
 const list=tab==='执行记录'?records:rows, pages=Math.max(1,Math.ceil(list.length/10)),p=Math.min(page,pages-1);
 const activeCourses=snapshot.courses.filter(c=>c.teachingStatus!=='未开始'&&c.teachingStatus!=='已结束'&&(!c.teachingStartDate||c.teachingStartDate<=today)&&(!c.teachingEndDate||c.teachingEndDate>=today));
 const groups=[...new Map(snapshot.courses.map(c=>[c.courseGroupId||String(c.id),c.name])).entries()];
 const majors=[...new Set(snapshot.users.map(u=>u.major).filter((x):x is string=>!!x))].sort();
 const counts=creditRoles.map(r=>({role:r,count:r==='访客端'?snapshot.visitors.filter(v=>v.status!=='停用').length:snapshot.users.filter(u=>u.role===r&&u.status==='启用').length}));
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
  return '本月已发 '+fmt(used)+' · 本次预计 '+fmt(pending)+(cap===undefined?' · 未设上限':' · 发放后剩余 '+fmt(cap-used-pending));
 };
 function change(patch:Partial<CreditAutomationRule>){setDraft(d=>({...d,...patch}));setUndo(null);setError('')}
 function navigate(t:typeof tab){setTab(t);setQuery('');setRole('');setPage(0);setError('')}
 const kindLabel=(kind:string)=>kind==='registration'?'注册赠送':kind==='monthly'?'月度赠送':'专项补贴';
 function exportRecords(){
  const cell=(value:unknown)=>{let s=String(value??'');if(/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const csv=[['凭据编号','月份','账户类型','账户编号','姓名','来源','积分','计算明细','入账时间'],
   ...records.map(a=>[a.id,a.period,a.role,a.accountId,name(a.accountId,a.role),kindLabel(a.kind),a.amount,a.lines.map(l=>l.label+' '+l.amount).join('；'),new Date(a.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})])]
   .map(row=>row.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
  link.href=url;link.download='自动积分发放记录.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function clearSpecial(){setSpecialEdit(null);setSpecialName('');setSpecialAmount('');setSpecialRole('学生端');setSpecialRepeat('once');setSpecialStart(campusDate(new Date()));setSpecialEnd(campusDate(new Date()))}
 function reload(){setDraft(structuredClone(saved));setBaseline(JSON.stringify(saved));setError('');setUndo(null);clearSpecial();setConfirm(null)}
 function removeWithUndo(patch:Partial<CreditAutomationRule>){setDraft(d=>({...d,...patch}));setUndo(structuredClone(draft));setError('')}
 const specialPending=!!specialEdit||!!specialName.trim()||!!specialAmount.trim();
 useEffect(()=>{
  if(!dirty&&!specialPending)return;
  const guard=()=>window.confirm('自动发放规则有未保存修改，确认离开？');
  const unload=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  if(leaveGuard)leaveGuard.current=guard;
  window.addEventListener('beforeunload',unload);
  return()=>{window.removeEventListener('beforeunload',unload);if(leaveGuard?.current===guard)leaveGuard.current=null};
 },[dirty,specialPending,leaveGuard]);
 function save(){
  if(specialPending){setError('请先添加、更新或取消正在编辑的专项补贴。');setTab('发放规则');return}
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
  const item={id:specialEdit||crypto.randomUUID(),name:specialName.trim(),role:specialRole,amount:Number(specialAmount),start:specialStart,end:specialEnd,repeat:specialRepeat};
  change({specials:specialEdit?draft.specials.map(x=>x.id===specialEdit?item:x):[...draft.specials,item]});
  clearSpecial();
 }
 function editSpecial(x:CreditAutomationRule['specials'][number]){
  setSpecialEdit(x.id);setSpecialName(x.name);setSpecialRole(x.role);setSpecialAmount(String(x.amount));setSpecialStart(x.start);setSpecialEnd(x.end);setSpecialRepeat(x.repeat);setError('');
 }
 return <section className="ca-root">
  <header className="ca-header"><div><h2>自动积分发放</h2><p>按账户、授课关系和实际修读课程制定积分规则。</p></div>
   <div className="ca-actions"><span className={'ca-badge '+(saved.enabled?'on':'')}>{saved.enabled?'规则已启用':'规则已停用'}</span>
    {(dirty||specialPending)&&<button onClick={()=>setConfirm('discard')}>放弃修改</button>}<button className="ca-primary" disabled={!dirty||!!issues.length||conflict||specialPending} onClick={save}>保存规则</button></div></header>
  {conflict&&<p className="ca-warning" role="alert">规则已在其他页面更新。<button onClick={()=>dirty||specialPending?setConfirm('discard'):reload()}>载入最新规则</button></p>}
  {undo&&<p className="ca-note">已从草稿移除。<button onClick={()=>{setDraft(undo);setUndo(null);setError('')}}>撤销移除</button></p>}
  {error&&<p className="ca-warning" role="alert">{error}</p>}
  {store.creditAutomationRemote?.enabled&&<div className="ca-warning"><p>本地自动发放已锁定。服务端可能仍在运行，或有待同步凭据。</p>
   {tab!=='服务端调度'&&<button onClick={()=>navigate('服务端调度')}>查看调度状态</button>}</div>}
  {specialPending&&<p className="ca-note">专项补贴尚未加入草稿，请先完成或取消编辑。</p>}
  {dirty&&issues.length>0&&<p className="ca-warning" role="alert">{issues.join(' ')}</p>}
  <nav className="ca-tabs" aria-label="自动发放设置">{tabs.map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>navigate(t)}>{t}</button>)}</nav>
  {tab==='概览与预览'&&<>
   <div className="ca-stats">{counts.map(c=><div key={c.role}><small>启用{label(c.role)}账户</small><strong>{c.count}</strong></div>)}
    <div><small>当前授课记录</small><strong>{activeCourses.length}</strong></div></div>
   <section className="ca-panel"><div className="ca-section-head"><div><h3>本期发放预览</h3><p>按北京时间 {preview.period} 计算。预览不会增加余额。</p></div>
    <button className="ca-primary" disabled={dirty||!!store.creditAutomationRemote?.enabled||!saved.enabled||!!preview.issues.length||!preview.awards.length} onClick={()=>setConfirm('run')}>核对并发放</button></div>
    <div className="ca-metrics"><span>待发账户 <b>{new Set(preview.awards.map(a=>a.role+':'+a.accountId)).size}</b></span><span>待发笔数 <b>{preview.awards.length}</b></span><span>预计积分 <b>{fmt(preview.total)}</b></span></div>
    {preview.issues.map(i=><p className="ca-warning" role="alert" key={i}>{i}</p>)}
    {!saved.enabled&&<p className="ca-note">请在发放规则中启用并保存后执行。月度发放从设定日期起计算，已发记录不会重复发放。</p>}
    {store.creditAutomationRemote?.enabled&&<p className="ca-note">本地自动发放已锁定，请在「服务端调度」核对状态并同步凭据。</p>}
    {dirty&&<p className="ca-note">当前为未保存草稿的预览。请先保存规则再执行。</p>}
   </section></>}
  {tab==='发放规则'&&<>
   <section className="ca-panel"><h3>启用与时间</h3><label className="ca-check"><input type="checkbox" checked={draft.enabled} onChange={e=>change({enabled:e.target.checked})}/>启用自动发放规则</label>
    <div className="ca-grid"><label className="ca-field">生效日期<input type="date" value={draft.effectiveDate} onChange={e=>change({effectiveDate:e.target.value})}/></label>
     <label className="ca-field">每月发放日<select value={draft.day} onChange={e=>change({day:Number(e.target.value)})}>{Array.from({length:28},(_,i)=><option key={i+1} value={i+1}>{i+1} 日</option>)}</select><small>北京时间，错过当月发放日可在当月补发。</small></label></div>
    <label className="ca-check"><input type="checkbox" checked={draft.prorateNewAccounts} onChange={e=>change({prorateNewAccounts:e.target.checked})}/>新账户当月基础赠送按剩余天数折算</label>
    <label className="ca-check"><input type="checkbox" checked={draft.includeExistingRegistration} onChange={e=>change({includeExistingRegistration:e.target.checked})}/>为生效日前已有账户补发一次注册赠送</label>
   </section>
   <section className="ca-panel"><h3>账户基础赠送</h3><p>注册赠送每个账户仅一次，月度赠送每月一次。积分进入共享赠送余额。</p>
    <div className="ca-grid ca-three">{creditRoles.map(r=><div className="ca-sub" key={r}><h4>{label(r)}</h4>
     <Amount title="注册赠送" value={draft.registration[r]} onChange={n=>change({registration:{...draft.registration,[r]:n??0}})}/>
     <Amount title="每月基础赠送" value={draft.monthly[r]} onChange={n=>change({monthly:{...draft.monthly,[r]:n??0}})}/></div>)}</div>
   </section>
   <section className="ca-panel"><h3>教学积分</h3><p>按在授课程、班级及课程学生关系统计。共同授课时相应教学积分按教师人数均分。</p>
    <div className="ca-grid ca-three"><Amount title="教师 · 每门课程" value={draft.teacherCourse} onChange={n=>change({teacherCourse:n??0})}/>
     <Amount title="教师 · 每个班级" value={draft.teacherClass} onChange={n=>change({teacherClass:n??0})}/>
     <Amount title="教师 · 每名课程学生" value={draft.teacherStudent} onChange={n=>change({teacherStudent:n??0})}/>
     <Amount title="学生 · 每门修读课程" value={draft.studentCourse} onChange={n=>change({studentCourse:n??0})} hint="同一课程跨班去重。"/></div>
    <h4>专业费率</h4><p>课程指定费率优先，其次专业费率，最后使用每门课程默认积分。</p>
    <label className="ca-field">搜索专业<input placeholder="输入专业名称" value={majorSearch} onChange={e=>{setMajorSearch(e.target.value);setMajorChoice('')}}/></label>
    <div className="ca-inline"><select aria-label="选择专业" value={majorChoice} onChange={e=>setMajorChoice(e.target.value)}><option value="">选择专业</option>{majors.filter(m=>!Object.hasOwn(draft.majorRates,m)&&m.toLowerCase().includes(majorSearch.trim().toLowerCase())).map(m=><option key={m}>{m}</option>)}</select>
     <button disabled={!majorChoice||Object.hasOwn(draft.majorRates,majorChoice)} onClick={()=>{change({majorRates:{...draft.majorRates,[majorChoice]:draft.studentCourse}});setMajorChoice('')}}>添加专业</button></div>
    {Object.entries(draft.majorRates).map(([k,v])=><div className="ca-inline" key={k}><Amount title={k} value={v} onChange={n=>change({majorRates:{...draft.majorRates,[k]:n??0}})}/><button aria-label={'移除专业 '+k} onClick={()=>{const next={...draft.majorRates};delete next[k];removeWithUndo({majorRates:next})}}>移除</button></div>)}
    <h4>指定课程费率</h4><label className="ca-field">搜索课程<input placeholder="课程名称或编号" value={courseSearch} onChange={e=>{setCourseSearch(e.target.value);setCourseChoice('')}}/></label>
    <div className="ca-inline"><select aria-label="选择课程" value={courseChoice} onChange={e=>setCourseChoice(e.target.value)}><option value="">选择课程</option>{groups.filter(([k,n])=>draft.courseRates[k]===undefined&&[k,n].join(' ').toLowerCase().includes(courseSearch.trim().toLowerCase())).map(([k,n])=><option key={k} value={k}>{n} · {k}</option>)}</select>
     <button disabled={!courseChoice||draft.courseRates[courseChoice]!==undefined} onClick={()=>{change({courseRates:{...draft.courseRates,[courseChoice]:draft.studentCourse}});setCourseChoice('')}}>添加课程</button></div>
    {Object.entries(draft.courseRates).map(([k,v])=><div className="ca-inline" key={k}><Amount title={groups.find(([id])=>id===k)?.[1]||k} value={v} onChange={n=>change({courseRates:{...draft.courseRates,[k]:n??0}})}/><button aria-label={'移除课程费率 '+k} onClick={()=>{const next={...draft.courseRates};delete next[k];removeWithUndo({courseRates:next})}}>移除</button></div>)}
   </section>
   <section className="ca-panel"><h3>专项补贴</h3><p>为指定账户类型设置一次性或每月补贴，日期范围内生效。</p>
    <div className="ca-grid ca-three"><label className="ca-field">补贴名称<input maxLength={80} value={specialName} onChange={e=>setSpecialName(e.target.value)}/></label>
     <label className="ca-field">发放对象<select disabled={!!specialEdit} value={specialRole} onChange={e=>setSpecialRole(e.target.value as CreditRole)}>{creditRoles.map(r=><option key={r} value={r}>{label(r)}</option>)}</select></label>
     <label className="ca-field">每人积分<input type="number" min="0.0001" step="0.0001" value={specialAmount} onChange={e=>setSpecialAmount(e.target.value)}/></label>
     <label className="ca-field">开始日期<input type="date" value={specialStart} onChange={e=>setSpecialStart(e.target.value)}/></label>
     <label className="ca-field">结束日期<input type="date" value={specialEnd} onChange={e=>setSpecialEnd(e.target.value)}/></label>
     <label className="ca-field">发放频率<select disabled={!!specialEdit} value={specialRepeat} onChange={e=>setSpecialRepeat(e.target.value as 'once'|'monthly')}><option value="once">一次</option><option value="monthly">每月</option></select></label></div>
    <div className="ca-actions"><button disabled={!specialName.trim()||numberIssue(specialAmount)||Number(specialAmount)<=0||!specialStart||!specialEnd||specialEnd<specialStart} onClick={addSpecial}>{specialEdit?'更新补贴':'添加补贴'}</button>
     {(specialEdit||specialName||specialAmount)&&<button onClick={clearSpecial}>取消编辑</button>}</div>
    {specialAmount&&numberIssue(specialAmount)&&<p className="ca-error-text">请输入不超过 100000000 的积分，最多四位小数。</p>}
    {specialEnd<specialStart&&<p className="ca-error-text">结束日期不能早于开始日期。</p>}
    {specialEdit&&<p>修改保留补贴编号，已发放记录不会重新计算。</p>}
    {draft.specials.map(x=><div className="ca-list-row" key={x.id}><span>{x.name} · {label(x.role)} · {fmt(x.amount)} · {x.start} 至 {x.end} · {x.repeat==='once'?'一次':'每月'}</span>
     <div className="ca-actions"><button disabled={!!specialEdit} onClick={()=>editSpecial(x)}>编辑</button><button disabled={!!specialEdit} onClick={()=>removeWithUndo({specials:draft.specials.filter(y=>y.id!==x.id)})}>移除</button></div></div>)}
   </section>
  </>}
  {tab==='预算控制'&&<>
   <section className="ca-panel"><h3>月度自动发放预算</h3><p>按北京时间自然月累计自动发放金额。超出任一预算时整次执行暂停，需调整预算。</p>
    <div className="ca-grid"><Amount title="平台月度上限" optional value={draft.monthlyBudget} hint={usageText(draft.monthlyBudget)} onChange={n=>change({monthlyBudget:n})}/>
     {creditRoles.map(r=><Amount key={r} title={label(r)+'月度上限'} optional value={draft.roleBudgets[r]} hint={usageText(draft.roleBudgets[r],r)} onChange={n=>{const next={...draft.roleBudgets};if(n===undefined)delete next[r];else next[r]=n;change({roleBudgets:next})}}/>)}</div>
    <p>统计基于本地已同步流水。服务端尚未同步的凭据请在「服务端调度」核对。</p>
   </section>
   <section className="ca-panel"><h3>课程月度上限</h3><p>限制按课程计算的自动赠送。教师手动发放额度在「规则与预算」中单独维护。</p>
    <label className="ca-field">搜索预算课程<input placeholder="课程名称或编号" value={budgetSearch} onChange={e=>{setBudgetSearch(e.target.value);setBudgetChoice('')}}/></label>
    <div className="ca-inline"><select aria-label="选择预算课程" value={budgetChoice} onChange={e=>setBudgetChoice(e.target.value)}><option value="">选择课程</option>{groups.filter(([k,n])=>draft.courseBudgets[k]===undefined&&[k,n].join(' ').toLowerCase().includes(budgetSearch.trim().toLowerCase())).map(([k,n])=><option key={k} value={k}>{n} · {k}</option>)}</select>
     <button disabled={!budgetChoice||draft.courseBudgets[budgetChoice]!==undefined} onClick={()=>{change({courseBudgets:{...draft.courseBudgets,[budgetChoice]:0}});setBudgetChoice('')}}>设置上限</button></div>
    {Object.entries(draft.courseBudgets).map(([k,v])=><div className="ca-inline" key={k}><Amount title={groups.find(([id])=>id===k)?.[1]||k} value={v} hint={usageText(v,undefined,k)} onChange={n=>change({courseBudgets:{...draft.courseBudgets,[k]:n??0}})}/>
     <button aria-label={'移除课程预算 '+k} onClick={()=>{const next={...draft.courseBudgets};delete next[k];removeWithUndo({courseBudgets:next})}}>移除</button></div>)}
   </section>
  </>}
  {tab==='服务端调度'&&<CreditAutomationServiceUI store={store} user={user} setStore={setStore} notify={notify} dirty={dirty||conflict}/>}
  {(tab==='概览与预览'||tab==='执行记录')&&<section className="ca-panel"><div className="ca-section-head"><h3>{tab==='执行记录'?'自动发放流水':'账户明细'}</h3>
   {tab==='执行记录'&&!!records.length&&<button onClick={exportRecords}>导出筛选记录</button>}</div>
   <div className="ca-inline"><input aria-label="搜索自动发放明细" placeholder="搜索姓名、账号或发放来源" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
    <select aria-label="账户类型" value={role} onChange={e=>{setRole(e.target.value);setPage(0)}}><option value="">全部账户</option>{creditRoles.map(r=><option value={r} key={r}>{label(r)}</option>)}</select></div>
   {tab==='执行记录'&&<div className="ca-inline"><label className="ca-field">发放月份<input type="month" value={recordMonth} onChange={e=>{setRecordMonth(e.target.value);setPage(0)}}/></label>
    <label className="ca-field">发放来源<select value={recordKind} onChange={e=>{setRecordKind(e.target.value);setPage(0)}}><option value="">全部来源</option><option value="registration">注册赠送</option><option value="monthly">月度赠送</option><option value="special">专项补贴</option></select></label>
    {(recordMonth||recordKind||query||role)&&<button onClick={()=>{setRecordMonth('');setRecordKind('');setQuery('');setRole('');setPage(0)}}>清除筛选</button>}</div>}
   <div className="ca-table"><table><thead><tr><th>账户</th><th>来源与计算</th><th>积分</th><th>{tab==='执行记录'?'入账时间':'状态'}</th></tr></thead>
    <tbody>{list.slice(p*10,(p+1)*10).map(a=><tr key={a.id}><td>{name(a.accountId,a.role)}<small>{label(a.role)} · {a.accountId}</small></td>
     <td>{tab==='执行记录'&&<small>{kindLabel(a.kind)} · {a.period}</small>}{a.lines.filter(l=>l.amount>0).map((l,i)=><div key={i}>{l.label} · {fmt(l.amount)}</div>)}</td><td>{fmt(a.amount)}</td>
     <td>{tab==='执行记录'?new Date(a.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'待发放'}</td></tr>)}</tbody></table></div>
   {!list.length&&<p className="ca-note">{tab==='执行记录'?'暂无自动发放记录。':'暂无符合条件的待发积分。'}</p>}
   <div className="ca-pagination"><span>共 {list.length} 笔</span>{pages>1&&<><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1}/{pages}</span><button disabled={p===pages-1} onClick={()=>setPage(p+1)}>下一页</button></>}</div>
  </section>}
  {tab==='概览与预览'&&<WorkloadPanel snapshot={snapshot} teachers={workload}/>}
  <p className="ca-note">本地模式在浏览器打开时每分钟检查并入账。服务端调度可在浏览器关闭时生成凭据，需同步至本地钱包。多人实时入账需要统一服务端钱包。</p>
  {confirm&&<div className="overlay" onClick={()=>setConfirm(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label={confirm==='enable'?'确认启用自动发放':confirm==='discard'?'确认放弃修改':confirm==='disable'?'确认停用规则':confirm==='update'?'确认更新规则':'确认自动积分发放'} onClick={e=>e.stopPropagation()}>
   <h2>{confirm==='enable'?'启用自动发放':confirm==='discard'?'放弃未保存修改':confirm==='disable'?'停用本地规则':confirm==='update'?'更新自动发放规则':'确认自动积分发放'}</h2>
   <p>{confirm==='enable'?'保存后，本地浏览器打开期间会定期检查并自动入账。请先核对预览与预算。':confirm==='discard'?'将载入已保存规则，未保存的修改和专项编辑内容会丢失。':confirm==='disable'?'保存后停止本地自动发放。已发布的服务端调度需单独暂停。':confirm==='update'?'更新将影响后续尚未发放的积分，已入账记录保持不变。已发布的服务端配置需重新发布。':'将为 '+new Set(preview.awards.map(a=>a.role+':'+a.accountId)).size+' 个账户发放 '+fmt(preview.total)+' 积分。确认后写入钱包和流水。'}</p>
   {(confirm==='enable'||confirm==='update')&&<div className="ca-metrics"><span>生效日期 <b>{draft.effectiveDate}</b></span><span>本期待发 <b>{preview.awards.length} 笔</b></span><span>预计 <b>{fmt(preview.total)} 积分</b></span></div>}
   {(confirm==='enable'||confirm==='update')&&preview.issues.map(i=><p key={i} className="ca-warning">{i} 当前预算不足时调度会暂停发放。</p>)}
   <div className="modal-actions"><button onClick={()=>setConfirm(null)}>取消</button>{confirm==='discard'?<button className="ca-primary" onClick={reload}>确认放弃</button>:confirm==='enable'||confirm==='disable'||confirm==='update'?<button className="ca-primary" onClick={save}>{confirm==='enable'?'确认启用并保存':confirm==='disable'?'确认停用并保存':'确认更新并保存'}</button>:<button className="ca-primary" disabled={dirty||conflict||!saved.enabled||!!preview.issues.length||!preview.awards.length} onClick={execute}>确认发放</button>}</div>
  </div></div>}
 </section>;
}

function WorkloadPanel({snapshot,teachers}:{snapshot:AutomationSnapshot;teachers:ReturnType<typeof automationWorkload>}){
 const [role,setRole]=useState<'教师端'|'学生端'>('教师端'),[query,setQuery]=useState(''),[page,setPage]=useState(0);
 const students=useMemo(()=>automationStudentWorkload(snapshot),[snapshot]);
 const rows=snapshot.users.filter(u=>u.role===role&&u.status==='启用'&&[u.name,u.id,u.major||''].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(rows.length/10)),p=Math.min(page,pages-1);
 return <details className="ca-panel"><summary>查看教学与修读统计</summary>
  <div className="ca-inline"><select aria-label="统计对象" value={role} onChange={e=>{setRole(e.target.value as typeof role);setPage(0)}}><option>教师端</option><option>学生端</option></select>
   <input aria-label="搜索统计账户" placeholder="搜索姓名、账号或专业" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></div>
  <div className="ca-table"><table><thead><tr><th>账户</th>{role==='教师端'?<><th>课程</th><th>班级</th><th>课程学生关系</th></>:<><th>专业</th><th>修读课程</th></>}</tr></thead><tbody>
   {rows.slice(p*10,(p+1)*10).map(u=>{const w=teachers.get(u.id);return <tr key={u.id}><td>{u.name} · {u.id}</td>
    {role==='教师端'?<><td>{w?.courses||0}</td><td>{w?.classes||0}</td><td>{w?.studentCourses||0}</td></>:<><td>{u.major||'未填写'}</td><td>{students.get(u.id)||0}</td></>}</tr>})}</tbody></table></div>
  {!rows.length&&<p>暂无符合条件的账户。</p>}
  <div className="ca-pagination"><span>共 {rows.length} 人</span>{pages>1&&<><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1}/{pages}</span><button disabled={p===pages-1} onClick={()=>setPage(p+1)}>下一页</button></>}</div>
 </details>;
}
