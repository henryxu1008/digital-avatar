import {visitCommerce} from './commerce-history';
import {serviceTotals} from './commerce-index';
import {marketWorkspace,workspaceCharges} from './market-workspace-data';
import {marketEnabled} from './service-market-route';
import {marketRequest} from './service-market-client';
import {localHistoryPage,readHistoryPage} from './history-page';
import {useHistoryRead,HistoryReadStatus} from './history-list';
import type {ServiceUsage} from './service-policy';
import {ReceiptText,Search,ArrowUpRight} from 'lucide-react';
import {translate as t,getLanguage} from './i18n';
import {canManageAdminPage} from './admin-roles';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {Store} from './identity';
import {activeUser} from './identity';
export function ServiceUsagePanel({store,principalId,mode='buyer',onSession,onBrowse,focusedId}:{store:Store;principalId:string;mode?:'buyer'|'seller'|'admin';onSession?:(id:string)=>void;onBrowse?:()=>void;focusedId?:string}){
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('全部');
 const [page,setPage]=useState(focusedId?0:1);
 const focusedRow=useRef<HTMLTableRowElement>(null);
 const actor=activeUser(store,principalId);
 const term=query.trim().toLowerCase();
 const names=useMemo(()=>new Map([
  ...store.users.map(u=>[u.id,u.name] as const),
  ...(store.visitorAccounts??[]).map(v=>['visitor:'+v.id,v.name] as const),['platform','平台'] as const
 ]),[store]);
 const name=(id:string)=>names.get(id)||id;
 const workspace=marketWorkspace(store);
 const records=useMemo(()=>marketEnabled&&mode==='buyer'?(workspace?workspaceCharges(workspace,principalId):[]):undefined,[workspace,principalId,mode]);
 const all=useMemo(()=>records?{count:records.length,units:records.reduce((sum,row)=>sum+Math.round(row.points*10000),0),share:0,retained:0}:
  serviceTotals(store,principalId,mode),[records,store,principalId,mode]);
 const cutoff=useRef<{principalId:string;term:string;at:string}|undefined>(undefined);
 const request=useMemo(()=>async(signal:AbortSignal)=>{
  if(records){
   const actor=workspace?.state.actor;
   // The workspace snapshot is already complete below its 100-row limit.
   // Fetch older receipts without loading historic conversation messages.
   if(workspace&&actor&&records.length>=100){
    const prior=cutoff.current;
    const asOf=page>1&&prior?.principalId===principalId&&prior.term===term?prior.at:undefined;
    const matching=term?workspace.state.items.filter(p=>p.name.toLowerCase().includes(term)).map(p=>p.id+'/'+p.version):[];
    const data=await marketRequest({action:'charge-history',actorId:actor.sub,page:page||1,
     asOf,term,matching,focusedId:page?undefined:focusedId},workspace.visitor?'/api/market/public':'/api/market',signal);
    signal.throwIfAborted();
    const units=Number(data.units);
    if(!Array.isArray(data.charges)||typeof data.asOf!=='string'||!Number.isSafeInteger(units)||
     !Number.isSafeInteger(data.total)||!Number.isSafeInteger(data.page))throw Error('服务记录读取失败。');
    cutoff.current={principalId,term,at:data.asOf};
    const rows:(Pick<ServiceUsage,'id'|'sessionId'|'productId'|'productName'|'points'|'time'>&Partial<ServiceUsage>)[]=
     workspaceCharges(workspace,principalId,data.charges);
    return {rows,total:data.total,current:data.page,pages:Math.max(1,Math.ceil(data.total/15)),
     stats:{...all,count:data.total,units}};
   }
   const filtered=term?records.filter(row=>[row.productName,row.productId,row.sessionId,row.id].join(' ').toLowerCase().includes(term)):records;
   const target=page||Math.floor(Math.max(0,filtered.findIndex(row=>row.id===focusedId))/15)+1;
   const stats={...all,count:filtered.length,units:filtered.reduce((sum,row)=>sum+Math.round(row.points*10000),0)};
   return {...localHistoryPage<Pick<ServiceUsage,'id'|'sessionId'|'productId'|'productName'|'points'|'time'>&Partial<ServiceUsage>>(filtered,target),stats};
  }
  const narrow=filter!=='全部'||!!term;
  const stats=narrow?{count:0,units:0,share:0,retained:0}:all;
  let target=page||1;
  if(!page&&focusedId){
   let n=0;
   await visitCommerce(store,principalId,'service',row=>{
    if(row.id===focusedId){target=Math.floor(n/15)+1;return false}
    n++;
   },signal,{mode});
  }
  // Display names are mutable. Only push a query into the secondary index
  // when every possible match lies in the immutable fields.
  const prefilter=term&&!/\s/.test(term)&&![...names.values()].some(n=>n.toLowerCase().includes(term))?term:undefined;
  const result=await readHistoryPage<ServiceUsage>((visit,signal,offset)=>visitCommerce(store,principalId,'service',x=>{
   if(narrow){
    if(filter!=='全部'&&(filter==='本人使用')!==(x.buyerId===x.ownerId))return;
    if(term&&![x.productName,x.productId,x.sessionId,x.id,names.get(x.buyerId)||x.buyerId,names.get(x.ownerId)||x.ownerId].join(' ').toLowerCase().includes(term))return;
    stats.count++;stats.units+=Math.round(x.points*10000);stats.share+=Math.round((x.authorShare??0)*10000);stats.retained+=Math.round((x.platformRetained??0)*10000);
   }
   return visit(x);
  },signal,{mode,offset,term:prefilter}),target,narrow?undefined:all.count,signal);
  return {...result,stats};
 },[page,store,principalId,mode,filter,term,all,names,focusedId,records,workspace]);
 const history=useHistoryRead(request);
 const {current=1,pages=1,rows:filtered=[],total:count=0,stats=all}=history.data??{};
 const total=(n:number)=>(n/10000).toFixed(4);
 useEffect(()=>{
  if(focusedId&&focusedRow.current){focusedRow.current.scrollIntoView({block:'nearest'});focusedRow.current.focus()}
 },[focusedId,current,history.data]);
 if(mode==='admin'&&(!actor||!canManageAdminPage(store,actor,'服务结算'))||mode==='seller'&&(!actor||!['学生端','教师端'].includes(actor.role)))return null;

 if(history.failed)return <HistoryReadStatus {...history}/>;
 if(mode==='buyer')return <section className="training-table customer-usage">
  <div className="customer-usage-head">
   <div className="customer-usage-title"><span className="customer-usage-icon" aria-hidden="true"><ReceiptText size={20}/></span><div><h2>{t('会话使用记录')}</h2><p>{t('查看每次服务使用的实际扣费和会话记录。')}</p></div></div>
   {all.count>0&&<div className="customer-usage-total"><span>{t('筛选结果扣费')}</span><strong>{total(stats.units)} <small>{t('积分')}</small></strong></div>}
  </div>
  {all.count>0&&<div className="customer-usage-search"><Search size={17} aria-hidden="true"/><input aria-label={t('搜索计量记录')} placeholder={t('搜索服务或会话编号')} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>{query&&<button type="button" onClick={()=>{setQuery('');setPage(1)}}>{t('清除筛选')}</button>}</div>}
  {!history.data?<HistoryReadStatus {...history}/>:count?<><div className="customer-usage-table"><table><thead><tr><th>{t('服务名称')}</th><th>{t('使用时间')}</th><th>{t('扣费积分')}</th>{onSession&&<th>{t('操作')}</th>}</tr></thead><tbody>
   {filtered.map(x=><tr key={x.id} ref={x.id===focusedId?focusedRow:undefined} tabIndex={x.id===focusedId?-1:undefined} className={x.id===focusedId?'service-usage-focused':undefined}>
    <td><strong>{x.productName||x.productId}</strong></td>
    <td><time dateTime={x.time}>{new Date(x.time).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}</time></td>
    <td><span className="customer-usage-points">{x.points.toFixed(4)}</span> <span className="customer-usage-unit">{t('积分')}</span></td>
    {onSession&&<td>{(workspace?.sessions??store.marketConversations??[]).some(c=>c.id===x.sessionId&&c.principalId===principalId)?<button type="button" className="customer-usage-link" onClick={()=>onSession(x.sessionId)}>{t('查看会话')} <ArrowUpRight size={15} aria-hidden="true"/></button>:<span className="customer-usage-unavailable">{t('会话不可用')}</span>}</td>}
   </tr>)}
  </tbody></table></div>
  <div className="customer-usage-pagination"><span>{t('共')} {count} {t('条')} · {current}/{pages}</span>{pages>1&&<><button type="button" disabled={current===1} onClick={()=>setPage(current-1)}>{t('上一页')}</button><button type="button" disabled={current===pages} onClick={()=>setPage(current+1)}>{t('下一页')}</button></>}</div></>:<div className="customer-usage-empty"><ReceiptText size={24} aria-hidden="true"/><p>{t(all.count?'没有匹配的使用记录':'暂无使用记录')}</p>{all.count>0?<button type="button" onClick={()=>{setQuery('');setPage(1)}}>{t('清除筛选')}</button>:onBrowse&&<button type="button" onClick={onBrowse}>{t('浏览资源广场')}</button>}</div>}
 </section>;


 return <section className="training-table">
  <h2>{t(mode==='seller'?'服务使用与收益':'服务计量与结算记录')}</h2>
  <p className="muted">真实调用使用供应商返回的 Token，演示记录使用估算值。本人使用照常扣费，作者不获得自有收益。</p>
  {all.count>0&&<><p className="muted">当前筛选 · 扣费 {total(stats.units)} 积分 · 作者收益 {total(stats.share)} · 平台留存 {total(stats.retained)}</p>
  <div className="course-filters"><input aria-label={t('搜索计量记录')} placeholder={t('服务、账号或会话编号')} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
  <select aria-label="使用类型" value={filter} onChange={e=>{setFilter(e.target.value);setPage(1)}}>{['全部','本人使用','他人使用'].map(v=><option key={v}>{v}</option>)}</select></div></>}
  {!history.data?<HistoryReadStatus {...history}/>:count?<><div className="table-wrap"><table><thead><tr><th>{t('服务')}</th>{mode==='admin'&&<th>调用者 / 作者</th>}<th>{t('输入 / 输出 Token')}</th><th>{t('扣费积分')}</th><th>作者收益</th><th>平台留存</th><th>{t('时间')}</th>{onSession&&<th>{t('操作')}</th>}</tr></thead><tbody>
  {filtered.map(x=><tr key={x.id} ref={x.id===focusedId?focusedRow:undefined} tabIndex={x.id===focusedId?-1:undefined} className={x.id===focusedId?'service-usage-focused':undefined}>
   <td>{x.productName||x.productId}<small className="training-sub">{x.pricingMultiplier?'平台基础费率 · ':''}输入 {x.inputRate} / 输出 {x.outputRate} 积分 / 1000 Token{x.pricingMultiplier&&' · '+x.pricingMultiplier+' 倍'}</small><small className="training-sub">会话 {x.sessionId}</small><small className="training-sub">版本 {x.version}</small></td>
   {mode==='admin'&&<td>{name(x.buyerId??'')}<small className="training-sub">作者 · {name(x.ownerId??'')}</small></td>}
   <td>{x.inputTokens} / {x.outputTokens}<small className="training-sub">{x.estimated?'演示估算':'供应商用量'}</small>{x.modelProvider&&<small className="training-sub">{x.modelProvider} · {x.modelName}</small>}{x.fallbackFrom&&<small className="training-sub">由 {x.fallbackFrom} 自动切换{x.fallbackReason&&' · '+x.fallbackReason}{x.requestMs!==undefined&&' · '+x.requestMs+' ms'}</small>}</td>
   <td>{x.points.toFixed(4)}{x.basePoints!==undefined&&<small className="training-sub">基础费 {x.basePoints.toFixed(4)}</small>}</td>
   <td>{x.authorShare===undefined?'历史记录':x.authorShare.toFixed(4)}</td><td>{x.platformRetained===undefined?'历史记录':x.platformRetained.toFixed(4)}{x.commissionRate!==undefined&&<small className="training-sub">抽成比例 {x.commissionRate}%{x.pricingMultiplier&&' · 仅对加价部分'}</small>}</td>
   <td>{new Date(x.time).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB')}</td>
   {onSession&&<td>{(store.marketConversations||[]).some(c=>c.id===x.sessionId&&c.principalId===principalId)?<button onClick={()=>onSession(x.sessionId)}>{t('查看会话')}</button>:<span className="muted">{t('会话不可用')}</span>}</td>}
  </tr>)}</tbody></table></div>
  <div className="course-filters"><span>共 {count} 条 · 第 {current}/{pages} 页</span>{pages>1&&<><button disabled={current===1} onClick={()=>setPage(current-1)}>{t('上一页')}</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>{t('下一页')}</button></>}</div></>:<div className="service-usage-empty"><p className="muted">{t(all.count?'没有匹配的使用记录':'暂无使用记录')}{all.count>0&&<button onClick={()=>{setQuery('');setFilter('全部');setPage(1)}}>{t('清除筛选')}</button>}</p>{!all.count&&onBrowse&&<button type="button" onClick={onBrowse}>{t('浏览资源广场')}</button>}</div>}
 </section>;
}
