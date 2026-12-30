import {marketEnabled} from './service-market-route';
import {marketWorkspace} from './market-workspace-data';
import {earningsTotals,earningsSource} from './market-earnings';
import {settlementTotals} from './operations-query';
import {commerceSnapshot,mediaTotal,serviceBuckets} from './commerce-index';
import {settlementSource,settlementSummary} from './settlement-source';
import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Download,Search,FileText,Layers,Wallet,ShieldCheck} from 'lucide-react';
import type {Store,User} from './identity';
import {CreditRules} from './credit-workspace';
import {activeUser,roundPoints} from './identity';
import {canManageAdminPage} from './admin-roles';
import {kindName,settlementBounds} from './settlement-records';
import {HistoryReadStatus,useHistoryPage,useHistoryRead} from './history-list';
import {historyTotal} from './account-history';
import {type HistorySource} from './history-page';
import type {SettlementRow} from './settlement-records';
import {SkillCreationUsagePanel} from './skill-creation-usage-panel';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './settlement-workbench.css';

type Tab='调用记录'|'收益分账'|'模型用量'|'异常记录'|'结算规则';
const tabs:Tab[]=['调用记录','收益分账','模型用量','异常记录','结算规则'];
const points=(n:number)=>n.toLocaleString('zh-CN',{minimumFractionDigits:4,maximumFractionDigits:4});
const dateFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'});
const time=(s:string)=>dateFormat.format(new Date(s));
async function exportRows(source:HistorySource<SettlementRow>,admin:boolean,signal:AbortSignal){
 const cell=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
 const header=admin?['时间','类型','服务或场景','调用账号','模型','积分','作者','作者收益','平台留存','记录编号']:['时间','服务','本人收益','记录编号'];
 // Flush CSV data in chunks instead of retaining model objects or a second
 // full text copy. A permission or filter change cancels the pending file.
 const chunks:Blob[]=[];
 let text='\uFEFF'+header.map(cell).join(',');
 function add(r:SettlementRow){
  const fields=admin?[time(r.time),kindName[r.kind],r.title,r.actor,r.model,points(r.points),r.owner||'',r.share===undefined?'':points(r.share),r.retained===undefined?'':points(r.retained),r.id]:[time(r.time),r.title,r.share===undefined?'':points(r.share),r.id];
  text+='\r\n'+fields.map(cell).join(',');
  if(text.length>65536){chunks.push(new Blob([text]));text=''}
 }
 await source(add,signal,0);
 signal.throwIfAborted();
 const url=URL.createObjectURL(new Blob([...chunks,text],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download='服务结算记录.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function SettlementWorkbench({store,userId,admin=false,onSession,setStore,notify,leaveGuard}:{store:Store;userId:string;admin?:boolean;onSession?:(id:string)=>void;setStore?:(s:Store)=>void;notify?:(s:string)=>void;leaveGuard?:{current:(()=>boolean)|null}}){
 const [tab,setTab]=useState<Tab>(admin?'调用记录':'收益分账'),[period,setPeriod]=useState('本月'),[query,setQuery]=useState(''),[kind,setKind]=useState('全部'),[page,setPage]=useState(1),[selected,setSelected]=useState<SettlementRow|null>(null);
 const dialog=useDialogKeyboard(!!selected,()=>setSelected(null));
 const user=activeUser(store,userId);
 const actor=marketWorkspace(store)?.state.actor;
 const allowed=!!user&&(!marketEnabled||actor?.sub===userId&&(!admin||actor.permissions.includes('credits:manage')))&&(admin?canManageAdminPage(store,user,'服务结算'):['学生端','教师端'].includes(user.role));
 const range=useMemo(()=>settlementBounds(period),[period,store]);
 const projected=marketEnabled||!!commerceSnapshot(store);
 const request=useMemo(()=>allowed&&projected?(signal:AbortSignal)=>marketEnabled?earningsTotals(userId,admin,range,signal):settlementTotals(store,userId,admin,range,signal):undefined,
  [allowed,projected,store,userId,admin,range]);
 const totals=useHistoryRead(request),status=totals.loading||totals.failed?<HistoryReadStatus {...totals}/>:null;
 const summary=totals.data??settlementSummary(projected?[]:serviceBuckets(store,range.start,range.end,admin?undefined:userId)??[],userId,admin);
 const term=query.trim().toLowerCase();
 const source=useMemo(()=>allowed&&(!projected||totals.data)&&tab!=='结算规则'?marketEnabled?earningsSource(userId,admin,range,term):settlementSource(store,userId,admin,range,
  tab==='模型用量'?kind:undefined,tab==='异常记录',term):undefined,[store,userId,admin,range,tab,kind,term,allowed,projected,totals.data]);
 let size:number|undefined;
 if(!term&&totals.data){
  size=tab==='异常记录'?totals.data.issues:tab!=='模型用量'?summary.calls:
   kind===kindName.token?totals.data.token:kind===kindName.media?totals.data.media:totals.data.model;
 }else if(!term&&tab!=='异常记录'&&!status){
  if(tab!=='模型用量')size=summary.calls;
  else if(user&&period==='全部时间'){
   const tokens=kind===kindName.media?0:historyTotal(store,user,'token');
   if(tokens!==undefined)size=tokens+(kind===kindName.token?0:mediaTotal(store));
  }
 }
 const history=useHistoryPage(source,page,size);
 const filtered=history.data;
 useLayoutEffect(()=>{if(marketEnabled&&!allowed)setSelected(null)},[userId,allowed]);
 const {pages=1,current=1,total=0,rows=[]}=filtered??{};
 const changeTab=(t:Tab)=>{setTab(t);setQuery('');setKind('全部');setPage(1)};
 const [exporting,setExporting]=useState(false),[exportFailed,setExportFailed]=useState(false);
 const pending=useRef<AbortController|null>(null);
 useLayoutEffect(()=>{
  setExporting(false);setExportFailed(false);
  return ()=>{pending.current?.abort();pending.current=null};
 },[source]);
 async function download(){
  if(!allowed||!source||pending.current||!total)return;
  const controller=new AbortController();pending.current=controller;
  setExportFailed(false);setExporting(true);
  try{await exportRows(source,admin,controller.signal)}
  catch{if(!controller.signal.aborted)setExportFailed(true)}
  finally{if(pending.current===controller){pending.current=null;setExporting(false)}}
 }
 const metrics=admin?[
  ['服务调用',String(summary.calls),'次',FileText],['扣费积分',points(roundPoints(summary.points)),'积分',Wallet],
  ['作者收益',points(roundPoints(summary.share)),'积分',Layers],['平台留存',points(roundPoints(summary.retained)),'积分',ShieldCheck]
 ] as const:[
  ['本人收益',points(roundPoints(summary.share)),'积分',Layers],['获益调用',String(summary.paid),'次',FileText]
 ] as const;
 if(!allowed)return null;
 return <div className="settlement-workbench">
  <header className="sw-heading"><div><div className="sw-eyebrow">结算工作台</div><h1>服务结算</h1><p>{admin?marketEnabled?'查看已确认的服务扣费与收益分账。':'查看服务调用、积分流向与模型计量。':'查看已发布服务产生的积分收益。'}</p></div>
   <label className="sw-period">统计周期 <select value={period} onChange={e=>{setPeriod(e.target.value);setPage(1)}}>{['本月','近30天','全部时间'].map(p=><option key={p}>{p}</option>)}</select></label>
  </header>
  {status}<div className="sw-metrics">{metrics.map(([label,value,unit,Icon])=><div className="sw-metric" key={label}><div className="sw-metric-top"><span>{label}</span><Icon size={17}/></div><strong>{value}</strong><small>{unit}</small></div>)}</div>
  <p className="sw-caption">概况统计服务对话记录 · 北京时间 · {admin?'全平台':'本人相关记录'}{summary.issue&&' · 部分记录需核对分账'}</p>
  <section className="sw-panel">
   <div className="sw-tabs" role="tablist" aria-label="结算分类">{tabs.filter(t=>(!marketEnabled||t==='调用记录'||t==='收益分账')&&(admin||t==='收益分账')&&(t!=='结算规则'||!!(admin&&user&&setStore&&notify&&canManageAdminPage(store,user,'额度与兑换码')))).map(t=><button role="tab" aria-selected={tab===t} tabIndex={tab===t?0:-1} onKeyDown={e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();const buttons=Array.from(e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const i=buttons.indexOf(e.currentTarget),next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
    buttons[next].focus();buttons[next].click();
   }} className={tab===t?'active':''} key={t} onClick={()=>changeTab(t)}>{t}{t==='异常记录'&&summary.issue&&<span className="sw-dot"/>}</button>)}</div>
   <div role="tabpanel" className="sw-body">
    {!marketEnabled&&admin&&user&&setStore&&notify&&canManageAdminPage(store,user,'额度与兑换码')&&<div hidden={tab!=='结算规则'}><CreditRules {...{store,user,setStore,notify,leaveGuard}}/></div>}
    {tab==='结算规则'?null:<>
    <div className="sw-toolbar"><div><h2>{tab}</h2><p>{tab==='调用记录'?'按次查看服务对话及扣费。':tab==='收益分账'?'查看服务收益与平台留存的分配。':tab==='模型用量'?'查看文本及媒体模型的计量记录。':'查看缺少分账信息或金额不一致的记录。'}</p></div>
     <button className="sw-export" disabled={!total||exporting} onClick={()=>void download()}><Download size={15}/> {tab==='模型用量'?'导出表内记录':'导出明细'}</button>
    </div>
    <div className="sw-filters"><label className="sw-search"><Search size={16}/><input aria-label="搜索结算记录" placeholder={admin?"搜索服务、账号或模型":"搜索服务名称"} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label>
     {tab==='模型用量'&&<select aria-label="计量类型" value={kind} onChange={e=>{setKind(e.target.value);setPage(1)}}>{['全部','文本调用','媒体生成'].map(k=><option key={k}>{k}</option>)}</select>}
     {query&&<button onClick={()=>{setQuery('');setPage(1)}}>清除搜索</button>}
    </div>
    {exportFailed&&<p role="alert">记录导出失败。</p>}
    <HistoryReadStatus {...history}/>
    {filtered&&(total?<><div className="sw-table-wrap"><table className="sw-table"><thead><tr><th>{tab==='模型用量'?'场景':'服务'}</th><th>{tab==='收益分账'&&admin?'服务作者':admin?'调用账号':'相关账号'}</th><th>{tab==='收益分账'?(admin?'作者收益':'本人收益'):'扣费积分'}</th><th>时间</th><th>操作</th></tr></thead>
    <tbody>{rows.map(r=><tr key={r.id}><td><b>{r.title}</b>{admin&&<small>{kindName[r.kind]} · {r.model}</small>}</td><td>{tab==='收益分账'&&admin?r.owner:r.actor}</td><td className="sw-number">{tab==='收益分账'?(r.share===undefined?'未记录':points(r.share)):points(r.points)}{tab==='收益分账'&&admin&&r.retained!==undefined&&<small>平台 {points(r.retained)}</small>}</td><td>{time(r.time)}</td><td><button className="sw-link" onClick={()=>setSelected(r)}>查看详情</button></td></tr>)}</tbody></table></div>
     <div className="sw-pages"><span>共 {total} 条 · {current} / {pages} 页</span>{pages>1&&<><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></>}</div>
    </>:<div className="sw-empty"><FileText size={24}/><b>{query||kind!=='全部'?'没有匹配的记录':tab==='异常记录'?'暂无异常记录记录':'暂无相关记录'}</b><span>{query||kind!=='全部'?'试试调整搜索条件。':'记录产生后将在这里显示。'}</span></div>)}
    {tab==='模型用量'&&<div className="sw-remote"><SkillCreationUsagePanel store={store} userId={userId} admin={admin}/><p className="sw-caption">技能创建用量来自独立服务，按服务端返回的记录展示。</p></div>}
   </>}</div>
  </section>
  {selected&&<div className="overlay" onClick={()=>setSelected(null)}><div ref={dialog} className="sw-dialog" role="dialog" aria-modal="true" aria-label="结算详情" onClick={e=>e.stopPropagation()}>
   <div className="sw-dialog-head"><div><div className="sw-eyebrow">计量明细</div><h2>结算详情</h2></div><button aria-label="关闭详情" onClick={()=>setSelected(null)}>×</button></div>
   <div className="sw-detail-amount"><span>{selected.title}</span><strong>{points(admin?selected.points:(selected.share??0))} <small>积分</small></strong></div>
   <dl className="sw-details">{[['时间',time(selected.time)],['类型',kindName[selected.kind]],['调用账号',selected.actor],...(admin?[['模型',selected.model]]:[]),
    ...(admin&&selected.owner?[['服务作者',selected.owner]]:[]),
    ...((admin||selected.ownerId===userId)&&selected.share!==undefined?[['作者收益',points(selected.share)]]:[]),
    ...(admin&&selected.retained!==undefined?[['平台留存',points(selected.retained)]]:[]),...(admin||marketEnabled?selected.fields:[['记录编号',selected.id]])].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
   {selected.issue&&<p className="sw-warning">{selected.issue}</p>}
   <div className="sw-dialog-actions">{onSession&&selected.sessionId&&(store.marketConversations||[]).some(c=>c.id===selected.sessionId&&c.principalId===userId)&&<button onClick={()=>{onSession(selected.sessionId!);setSelected(null)}}>查看会话</button>}<button onClick={()=>setSelected(null)}>关闭</button></div>
  </div></div>}
 </div>;
}
