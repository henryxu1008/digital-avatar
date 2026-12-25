import {ReceiptText,Search,ArrowUpRight} from 'lucide-react';
import {translate as t,getLanguage} from './i18n';
import {canManageAdminPage} from './admin-roles';
import {useEffect,useRef,useState} from 'react';
import type {Store} from './identity';
import {activeUser} from './identity';
export function ServiceUsagePanel({store,principalId,mode='buyer',onSession,onBrowse,focusedId}:{store:Store;principalId:string;mode?:'buyer'|'seller'|'admin';onSession?:(id:string)=>void;onBrowse?:()=>void;focusedId?:string}){
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('全部');
 const [page,setPage]=useState(()=>{
  const rows=(store.serviceUsage||[]).filter(x=>mode==='admin'||(mode==='seller'?x.ownerId===principalId:x.buyerId===principalId));
  const index=rows.findIndex(x=>x.id===focusedId);return index<0?1:Math.floor(index/15)+1;
 });
 const focusedRow=useRef<HTMLTableRowElement>(null);
 const actor=activeUser(store,principalId);
 const rows=(store.serviceUsage||[]).filter(x=>mode==='admin'||(mode==='seller'?x.ownerId===principalId:x.buyerId===principalId));
 const name=(id:string)=>id==='platform'?'平台':store.users.find(u=>u.id===id)?.name||store.visitorAccounts?.find(v=>'visitor:'+v.id===id)?.name||id;
 const filtered=rows.filter(x=>(filter==='全部'||(filter==='本人使用'?x.buyerId===x.ownerId:x.buyerId!==x.ownerId))&&[x.productName,x.productId,x.sessionId,x.id,name(x.buyerId),name(x.ownerId)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const total=(values:number[])=> (values.reduce((a,b)=>a+b,0)).toFixed(4);
 const pages=Math.max(1,Math.ceil(filtered.length/15)),current=Math.min(page,pages);
 useEffect(()=>{
  if(focusedId&&focusedRow.current){focusedRow.current.scrollIntoView({block:'nearest'});focusedRow.current.focus()}
 },[focusedId,current]);
 if(mode==='admin'&&(!actor||!canManageAdminPage(store,actor,'服务结算'))||mode==='seller'&&(!actor||!['学生端','教师端'].includes(actor.role)))return null;

 if(mode==='buyer')return <section className="training-table customer-usage">
  <div className="customer-usage-head">
   <div className="customer-usage-title"><span className="customer-usage-icon" aria-hidden="true"><ReceiptText size={20}/></span><div><h2>{t('会话使用记录')}</h2><p>{t('查看每次服务使用的实际扣费和会话记录。')}</p></div></div>
   {rows.length>0&&<div className="customer-usage-total"><span>{t('筛选结果扣费')}</span><strong>{total(filtered.map(x=>x.points))} <small>{t('积分')}</small></strong></div>}
  </div>
  {rows.length>0&&<div className="customer-usage-search"><Search size={17} aria-hidden="true"/><input aria-label={t('搜索计量记录')} placeholder={t('搜索服务或会话编号')} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>{query&&<button type="button" onClick={()=>{setQuery('');setPage(1)}}>{t('清除筛选')}</button>}</div>}
  {filtered.length?<><div className="customer-usage-table"><table><thead><tr><th>{t('服务名称')}</th><th>{t('使用时间')}</th><th>{t('扣费积分')}</th>{onSession&&<th>{t('操作')}</th>}</tr></thead><tbody>
   {filtered.slice((current-1)*15,current*15).map(x=><tr key={x.id} ref={x.id===focusedId?focusedRow:undefined} tabIndex={x.id===focusedId?-1:undefined} className={x.id===focusedId?'service-usage-focused':undefined}>
    <td><strong>{x.productName||x.productId}</strong></td>
    <td><time dateTime={x.time}>{new Date(x.time).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}</time></td>
    <td><span className="customer-usage-points">{x.points.toFixed(4)}</span> <span className="customer-usage-unit">{t('积分')}</span></td>
    {onSession&&<td>{(store.marketConversations||[]).some(c=>c.id===x.sessionId&&c.principalId===principalId)?<button type="button" className="customer-usage-link" onClick={()=>onSession(x.sessionId)}>{t('查看会话')} <ArrowUpRight size={15} aria-hidden="true"/></button>:<span className="customer-usage-unavailable">{t('会话不可用')}</span>}</td>}
   </tr>)}
  </tbody></table></div>
  <div className="customer-usage-pagination"><span>{t('共')} {filtered.length} {t('条')} · {current}/{pages}</span>{pages>1&&<><button type="button" disabled={current===1} onClick={()=>setPage(current-1)}>{t('上一页')}</button><button type="button" disabled={current===pages} onClick={()=>setPage(current+1)}>{t('下一页')}</button></>}</div></>:<div className="customer-usage-empty"><ReceiptText size={24} aria-hidden="true"/><p>{t(rows.length?'没有匹配的使用记录':'暂无使用记录')}</p>{rows.length>0?<button type="button" onClick={()=>{setQuery('');setPage(1)}}>{t('清除筛选')}</button>:onBrowse&&<button type="button" onClick={onBrowse}>{t('浏览资源广场')}</button>}</div>}
 </section>;


 return <section className="training-table">
  <h2>{t(mode==='seller'?'服务使用与收益':'服务计量与结算记录')}</h2>
  <p className="muted">真实调用使用供应商返回的 Token，演示记录使用估算值。本人使用照常扣费，作者不获得自有收益。</p>
  {rows.length>0&&<><p className="muted">当前筛选 · 扣费 {total(filtered.map(x=>x.points))} 积分 · 作者收益 {total(filtered.map(x=>x.authorShare??0))} · 平台留存 {total(filtered.map(x=>x.platformRetained??0))}</p>
  <div className="course-filters"><input aria-label={t('搜索计量记录')} placeholder={t('服务、账号或会话编号')} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
  <select aria-label="使用类型" value={filter} onChange={e=>{setFilter(e.target.value);setPage(1)}}>{['全部','本人使用','他人使用'].map(v=><option key={v}>{v}</option>)}</select></div></>}
  {filtered.length?<><div className="table-wrap"><table><thead><tr><th>{t('服务')}</th>{mode==='admin'&&<th>调用者 / 作者</th>}<th>{t('输入 / 输出 Token')}</th><th>{t('扣费积分')}</th><th>作者收益</th><th>平台留存</th><th>{t('时间')}</th>{onSession&&<th>{t('操作')}</th>}</tr></thead><tbody>
  {filtered.slice((current-1)*15,current*15).map(x=><tr key={x.id} ref={x.id===focusedId?focusedRow:undefined} tabIndex={x.id===focusedId?-1:undefined} className={x.id===focusedId?'service-usage-focused':undefined}>
   <td>{x.productName||x.productId}<small className="training-sub">{x.pricingMultiplier?'平台基础费率 · ':''}输入 {x.inputRate} / 输出 {x.outputRate} 积分 / 1000 Token{x.pricingMultiplier&&' · '+x.pricingMultiplier+' 倍'}</small><small className="training-sub">会话 {x.sessionId}</small><small className="training-sub">版本 {x.version}</small></td>
   {mode==='admin'&&<td>{name(x.buyerId)}<small className="training-sub">作者 · {name(x.ownerId)}</small></td>}
   <td>{x.inputTokens} / {x.outputTokens}<small className="training-sub">{x.estimated?'演示估算':'供应商用量'}</small>{x.modelProvider&&<small className="training-sub">{x.modelProvider} · {x.modelName}</small>}{x.fallbackFrom&&<small className="training-sub">由 {x.fallbackFrom} 自动切换{x.fallbackReason&&' · '+x.fallbackReason}{x.requestMs!==undefined&&' · '+x.requestMs+' ms'}</small>}</td>
   <td>{x.points.toFixed(4)}{x.basePoints!==undefined&&<small className="training-sub">基础费 {x.basePoints.toFixed(4)}</small>}</td>
   <td>{x.authorShare===undefined?'历史记录':x.authorShare.toFixed(4)}</td><td>{x.platformRetained===undefined?'历史记录':x.platformRetained.toFixed(4)}{x.commissionRate!==undefined&&<small className="training-sub">抽成比例 {x.commissionRate}%{x.pricingMultiplier&&' · 仅对加价部分'}</small>}</td>
   <td>{new Date(x.time).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB')}</td>
   {onSession&&<td>{(store.marketConversations||[]).some(c=>c.id===x.sessionId&&c.principalId===principalId)?<button onClick={()=>onSession(x.sessionId)}>{t('查看会话')}</button>:<span className="muted">{t('会话不可用')}</span>}</td>}
  </tr>)}</tbody></table></div>
  <div className="course-filters"><span>共 {filtered.length} 条 · 第 {current}/{pages} 页</span>{pages>1&&<><button disabled={current===1} onClick={()=>setPage(current-1)}>{t('上一页')}</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>{t('下一页')}</button></>}</div></>:<div className="service-usage-empty"><p className="muted">{t(rows.length?'没有匹配的使用记录':'暂无使用记录')}{rows.length>0&&<button onClick={()=>{setQuery('');setFilter('全部');setPage(1)}}>{t('清除筛选')}</button>}</p>{!rows.length&&onBrowse&&<button type="button" onClick={onBrowse}>{t('浏览资源广场')}</button>}</div>}
 </section>;
}
