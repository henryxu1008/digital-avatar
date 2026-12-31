import {useEffect,useMemo,useState} from 'react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {ReconciliationPanel} from './credit-governance-panel';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {creditDirectory,remoteAccountCredits,accountBalances,accountLedger,initializeAccountCredits,creditsChanged,remoteAccountId,type AccountLedgerEntry} from './account-credits-client';
import {directoryState} from './directory-state';
import {ledgerLabels} from './directory-finance';
import {useRead} from './artifact-reader';
import {historyTotal} from './account-history';
import {visitAdminEntries} from './commerce-history';
import {visitorTotals} from './commerce-index';
import type {Ledger} from './identity';
import {accountsPage,ledgerPage} from './points-query';
import {HistoryReadStatus,useHistoryPage,useHistoryRead} from './history-list';
import {filterHistory,localHistoryPage,type HistorySource} from './history-page';
import './credit-workspace.css';

const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const date=(n:number)=>Number.isFinite(n)&&n>1000000000000?new Date(n).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'未记录';
type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
type AccountEntry={key:string;id:string;name:string;role:string;amount:number;reason:string;time:number;reference?:string;kind?:string;courseId?:number;classId?:string};
export function CreditAccounts({store,user,setStore,notify,initialReconcile=false}:Props & {initialReconcile?:boolean}){
 const reconcile=canManageAdminPage(store,user,'对账管理');
 const wallet=canManageAdminPage(store,user,'积分与账务');
 const [tab,setTab]=useState((initialReconcile||!wallet)&&reconcile?'对账核查':'账户总览'),[query,setQuery]=useState(''),[role,setRole]=useState(''),[direction,setDirection]=useState(''),[page,setPage]=useState(0);
 const [detail,setDetail]=useState<AccountEntry|null>(null);
 const labels=useRead(useMemo(()=>wallet&&detail&&directoryState(store)?.partial?
  (signal:AbortSignal)=>ledgerLabels(store,detail,signal):undefined,[wallet,store,detail]));
 const dialog=useDialogKeyboard(!!detail,()=>setDetail(null));
 const term=query.trim().toLowerCase(),paged=!!store.school||!!directoryState(store);
 const [selected,setSelected]=useState<{id:string;name:string;role:string}>();
 const overview=useHistoryRead(useMemo(()=>paged&&wallet&&tab==='账户总览'?
  (signal:AbortSignal)=>store.school?creditDirectory(user.id,page+1,role,term,signal):accountsPage(store,page+1,role,term,signal):undefined,[paged,wallet,tab,store,page,role,term]));
 const accounts=useMemo(()=>paged?overview.data?.rows??[]:[
  ...store.users.filter(u=>u.role==='教师端'||u.role==='学生端').map(u=>({id:u.id,name:u.name,role:u.role,balance:store.personal[u.id]?.points||0})),
  ...(store.visitorAccounts||[]).map(v=>({id:v.id,name:v.name,role:'访客端',balance:v.points}))
 ],[store,paged,overview.data]);
 const [remote,setRemote]=useState<{balances:Map<string,number>;error?:string}>();
 const [initializing,setInitializing]=useState(false);
 const [ledgerAccount,setLedgerAccount]=useState(''),[remoteLedger,setRemoteLedger]=useState<{id:string;entries?:AccountLedgerEntry[];truncated?:boolean;error?:string}>();
 useEffect(()=>{
  if(!remoteAccountCredits||!wallet||!ledgerAccount)return;
  let live=true,sequence=0;
  const load=()=>{const n=++sequence;accountLedger(user.id,remoteAccountId(ledgerAccount,selected?.role||'')).then(data=>{if(live&&n===sequence)setRemoteLedger({id:ledgerAccount,...data})})
   .catch(e=>{if(live&&n===sequence)setRemoteLedger({id:ledgerAccount,error:e instanceof Error?e.message:'流水读取失败。'})})};
  load();window.addEventListener('account-credits-changed',load);window.addEventListener('focus',load);window.addEventListener('online',load);
  return()=>{live=false;window.removeEventListener('account-credits-changed',load);window.removeEventListener('focus',load);window.removeEventListener('online',load)};
 },[ledgerAccount,user.id,wallet,selected]);
 async function initialize(id:string,amount:number){
  if(initializing||!Number.isFinite(amount)||amount<=0)return;
  if(!window.confirm('将浏览器记录中的 '+fmt(amount)+' 积分初始化到服务端账户 '+id+'？请先核对历史余额。已有服务端余额或流水时系统会拒绝。'))return;
  setInitializing(true);
  try{await initializeAccountCredits(user.id,remoteAccountId(id,accounts.find(a=>a.id===id)?.role||''),amount);creditsChanged();notify('账户余额已初始化。')}
  catch(e){notify(e instanceof Error?e.message:'初始化失败，请核对服务端记录。')}
  finally{setInitializing(false)}
 }
 const accountIds=JSON.stringify(accounts.map(a=>({id:a.id,key:remoteAccountId(a.id,a.role)})));
 useEffect(()=>{
  if(!remoteAccountCredits||!wallet)return;
  let live=true,sequence=0;
  const load=()=>{const n=++sequence;const keys:{id:string;key:string}[]=JSON.parse(accountIds);accountBalances(user.id,keys.map(k=>k.key)).then(rows=>{
   if(live&&n===sequence){const byKey=new Map(rows.map(r=>[r.id,r.balance]));setRemote({balances:new Map(keys.flatMap(k=>byKey.has(k.key)?[[k.id,byKey.get(k.key)!] as const]:[]))})}
  }).catch(e=>{if(live&&n===sequence)setRemote({balances:new Map(),error:e instanceof Error?e.message:'账户余额读取失败。'})})};
  load();window.addEventListener('account-credits-changed',load);window.addEventListener('focus',load);window.addEventListener('online',load);
  return()=>{live=false;window.removeEventListener('account-credits-changed',load);window.removeEventListener('focus',load);window.removeEventListener('online',load)};
 },[accountIds,user.id,wallet]);
 const {source,size,matches,filter}=useMemo(()=>{
  const matches=(a:{id:string;name:string;role:string;reason?:string})=>
   (!role||a.role===role)&&(!term||[a.id,a.name,a.reason||''].join(' ').toLowerCase().includes(term));
  const filter=(a:AccountEntry)=>matches({...a,reason:a.reason+' '+(a.reference??'')})&&(!direction||(direction==='收入'?a.amount>0:a.amount<0));
  if(paged||!wallet||remoteAccountCredits||tab!=='积分流水')return {matches,filter};
  const names=new Map(store.users.map(u=>[u.id,u]));
  const visitors=new Map(store.visitorAccounts?.map(v=>[v.id,v]));
  const merged:HistorySource<AccountEntry>=(visit,signal,offset)=>visitAdminEntries(store,user.id,'wallet',({owner,data})=>{
   if('orderId' in data){
    const v=visitors.get(owner);
    if(v)return visit({key:v.id+':'+data.orderId,id:v.id,name:v.name,role:'访客端',amount:data.amount,reason:data.orderId,time:Date.parse(data.time),reference:data.orderId});
    return;
   }
   const l=data as Ledger,u=names.get(owner);
   if(!u||u.role==='管理端')return;
   return visit({key:owner+':'+l.id,id:owner,name:u.name,role:u.role,amount:l.amount,reason:l.reason,time:l.id,
    reference:l.allocationId||l.grantId||l.redeemCode,kind:l.walletKind,courseId:l.courseId??l.grantCourseId,classId:l.classId});
  },signal,offset);
  const count=!term&&!role&&!direction?historyTotal(store,user,'ledger'):undefined;
  return {matches,filter,source:term||role||direction?filterHistory(merged,filter):merged,
   size:count===undefined?undefined:count+[...visitors.values()].reduce((sum,v)=>sum+visitorTotals(store,v).count,0)};
 },[store,user,wallet,tab,term,role,direction,paged]);
 const history=useHistoryPage(source,page+1,size);
 const entries=useHistoryRead(useMemo(()=>paged&&wallet&&!remoteAccountCredits&&tab==='积分流水'?
  (signal:AbortSignal)=>ledgerPage(store,page+1,direction||!selected&&(term||role)?filter:undefined,signal,selected):undefined,
  [paged,wallet,tab,store,page,term,role,direction,filter,selected]));
 const ledger:AccountEntry[]=remoteAccountCredits&&remoteLedger?.id===ledgerAccount?(remoteLedger.entries||[]).map((l,i)=>({
  key:ledgerAccount+':'+l.id+':'+i,id:ledgerAccount,name:selected?.name||ledgerAccount,
  role:selected?.role||'',amount:l.amount,reason:l.reason,time:Date.parse(l.time),courseId:l.courseId,reference:l.id
 })):[];
 const result=tab==='账户总览'?paged?overview.data:localHistoryPage(accounts.filter(matches),page+1):
  remoteAccountCredits?localHistoryPage(ledger.filter(filter),page+1):paged?entries.data:history.data;
 const rows=result?.rows??[],last=(result?.pages??1)-1,current=(result?.current??1)-1;
 function select(t:string){setSelected(undefined);setLedgerAccount('');setTab(t);setQuery('');setRole('');setDirection('');setPage(0)}
 if(!canManageAdminPage(store,user,'积分与账务')&&!reconcile)return null;
 return <section className="credit-workspace"><header className="cw-heading"><h1>积分账户</h1><p>查看账户余额、积分流水及账本差异。</p></header>
  <nav className="cw-tabs" aria-label="积分账户分区">{[...(wallet?['账户总览','积分流水']:[]),...(reconcile?['对账核查']:[])].map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>select(t)}>{t}</button>)}</nav>
  {tab==='对账核查'&&reconcile?<ReconciliationPanel {...{store,user,setStore,notify}}/>:
   !canManageAdminPage(store,user,'积分与账务')?<p>当前账号仅有对账核查权限。</p>:<section className="cw-panel">
    {tab==='账户总览'&&<div className="cw-totals"><div><span>账户数量</span><b>{overview.data?.accounts??accounts.length}</b></div><div><span>{remoteAccountCredits&&paged?'本页余额合计':'账户余额合计'}</span><b>{remoteAccountCredits?(remote&&!remote.error?fmt([...remote.balances.values()].reduce((n,v)=>n+v,0)):'—'):fmt(overview.data?.balance??accounts.reduce((n,a)=>n+a.balance,0))} 积分</b></div></div>}
    {tab==='账户总览'&&remote?.error&&<p role="alert">{remote.error}</p>}
    {tab==='积分流水'&&remoteAccountCredits&&paged&&(selected?<p>{selected.name} · {selected.id}</p>:<button onClick={()=>select('账户总览')}>请选择账户</button>)}
    {tab==='积分流水'&&remoteAccountCredits&&!paged&&<label>查看账户<select value={ledgerAccount} onChange={e=>{setLedgerAccount(e.target.value);setSelected(accounts.find(a=>a.id===e.target.value));setPage(0)}}><option value="">请选择账户</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>}
    {tab==='积分流水'&&remoteAccountCredits&&remoteLedger?.id===ledgerAccount&&remoteLedger.error&&<p role="alert">{remoteLedger.error}</p>}
    {tab==='积分流水'&&remoteAccountCredits&&remoteLedger?.id===ledgerAccount&&remoteLedger.truncated&&<p>仅显示每类最近 1000 条流水。</p>}
    <div className="cw-filters"><label>搜索<input placeholder="姓名、账号或业务" value={query} onChange={e=>{if(!remoteAccountCredits)setSelected(undefined);setQuery(e.target.value);setPage(0)}}/></label>
     <label>账户类型<select value={role} onChange={e=>{if(!remoteAccountCredits)setSelected(undefined);setRole(e.target.value);setPage(0)}}><option value="">全部类型</option>{['教师端','学生端','访客端'].map(r=><option key={r} value={r}>{r.replace('端','')}</option>)}</select></label>
     {tab==='积分流水'&&<label>收支<select value={direction} onChange={e=>{setDirection(e.target.value);setPage(0)}}><option value="">全部</option><option>收入</option><option>支出</option></select></label>}</div>
    <HistoryReadStatus {...history}/><HistoryReadStatus {...entries}/><HistoryReadStatus {...overview}/>
    <div className="cw-table-scroll"><table><thead><tr><th>账户</th><th>类型</th>{tab==='账户总览'?<><th>余额</th><th>操作</th></>:<><th>业务说明</th><th>积分变化</th><th>时间</th><th>操作</th></>}</tr></thead>
     <tbody>{rows.map((a,i)=><tr key={'key' in a?a.key+':'+i:a.id}><td>{a.name} · {a.id}</td><td>{a.role.replace('端','')}</td>
      {'balance' in a?<><td>{remoteAccountCredits?(remote?.balances.has(a.id)?fmt(remote.balances.get(a.id)!):'—'):fmt(a.balance)}</td><td><button onClick={()=>{select('积分流水');setSelected(a);setLedgerAccount(a.id);if(!remoteAccountCredits){setQuery(a.id);setRole(a.role)}}}>查看流水</button>{remoteAccountCredits&&remote?.balances.get(a.id)===0&&a.balance>0&&<button disabled={initializing} onClick={()=>void initialize(a.id,a.balance)}>核对并初始化</button>}</td></>:<><td>{a.reason}</td><td>{a.amount>0?'+':''}{fmt(a.amount)}</td><td>{date(a.time)}</td><td><button onClick={()=>setDetail(a)}>查看详情</button></td></>}</tr>)}</tbody></table></div>
    {result&&!rows.length&&<p className="cw-empty">暂无匹配记录。</p>}
    <div className="cw-pagination"><span>共 {result?.total??0} 条</span>{last>0&&<div><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>
   </section>}
  {wallet&&tab==='积分流水'&&detail&&<div className="overlay" onClick={()=>setDetail(null)}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="积分流水详情" onClick={e=>e.stopPropagation()}>
   <h2>积分流水详情</h2><div className="cw-totals">
    <div><span>账户</span><b>{detail.name} · {detail.id}</b></div><div><span>积分变化</span><b>{detail.amount>0?'+':''}{fmt(detail.amount)}</b></div>
    <div><span>时间</span><b>{date(detail.time)}</b></div>{detail.kind&&<div><span>积分类型</span><b>{detail.kind}</b></div>}
    {detail.reference&&<div><span>关联编号</span><b>{detail.reference}</b></div>}
    {detail.courseId!==undefined&&<div><span>课程</span><b>{labels.data?.course||store.courses.find(c=>c.id===detail.courseId)?.name||(labels.loading?'…':'历史课程')}</b></div>}
    {detail.classId&&<div><span>班级</span><b>{labels.data?.cls||store.classes.find(c=>c.id===detail.classId)?.name||detail.classId}</b></div>}
   </div>{labels.error&&<p role="alert">{labels.error} <button onClick={labels.retry}>重试</button></p>}<p>{detail.reason}</p><div className="modal-actions"><button onClick={()=>setDetail(null)}>关闭</button></div>
  </div></div>}
 </section>;
}
