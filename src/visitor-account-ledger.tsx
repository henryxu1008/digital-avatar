import {useState} from 'react';
import type {VisitorAccount} from './market-conversations';
import {getLanguage,translate as t} from './i18n';

type Props={
  ledger:VisitorAccount['ledger'];
  orderNames:Map<string,string>;
  usageNames:Map<string,string>;
  onOpen:(kind:'orderId'|'usageId',id:string)=>void;
  onBrowse:()=>void;
};

const pageSize=15;

export function VisitorAccountLedger({ledger,orderNames,usageNames,onOpen,onBrowse}:Props){
  const [query,setQuery]=useState(''),[direction,setDirection]=useState('全部'),[page,setPage]=useState(1);
  function source(id:string){
    if(usageNames.has(id))return '会话扣费';
    if(orderNames.has(id))return '历史订单';
    if(id.startsWith('recharge:'))return '模拟充值';
    if(id.startsWith('allocation:'))return '管理端分配';
    if(id.startsWith('opening:'))return '初始余额';
    return '其他变动';
  }
  const label=(id:string)=>usageNames.get(id)||orderNames.get(id)||'';
  const filtered=ledger.filter(row=>
    (direction==='全部'||(direction==='收入'?row.amount>0:row.amount<0))&&
    [source(row.orderId),t(source(row.orderId)),label(row.orderId),row.orderId].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  ).sort((a,b)=>(Date.parse(b.time)||0)-(Date.parse(a.time)||0));
  const pages=Math.max(1,Math.ceil(filtered.length/pageSize)),current=Math.min(page,pages);
  return <section className="visitor-account-ledger">
    <h2>{t('积分流水')}</h2>
    {ledger.length>pageSize&&<div className="visitor-ledger-filters">
      <input aria-label={t('搜索积分流水')} placeholder={t('搜索记录来源或编号')} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
      <select aria-label={t('积分变动类型')} value={direction} onChange={e=>{setDirection(e.target.value);setPage(1)}}>
        {['全部','收入','支出'].map(v=><option key={v} value={v}>{t(v)}</option>)}
      </select>
    </div>}
    {filtered.length?<div className="visitor-table-wrap"><table className="visitor-ledger">
      <colgroup><col className="visitor-ledger-time-col"/><col className="visitor-ledger-amount-col"/><col/></colgroup>
      <thead><tr><th>{t('时间')}</th><th>{t('变动积分')}</th><th>{t('关联记录')}</th></tr></thead>
      <tbody>{filtered.slice((current-1)*pageSize,current*pageSize).map((row,i)=><tr key={row.orderId+':'+row.time+':'+i}>
        <td><time dateTime={row.time}>{new Date(row.time).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB',{hour12:false})}</time></td>
        <td><strong className={`visitor-ledger-amount ${row.amount>0?'ledger-income':row.amount<0?'ledger-expense':''}`}>{row.amount>0?'+':''}{row.amount.toFixed(4)}</strong></td>
        <td><div className="visitor-ledger-record">
          <span className="visitor-ledger-kind">{t(source(row.orderId))}</span>
          <span className="visitor-ledger-record-name" title={label(row.orderId)||row.orderId}>{label(row.orderId)||row.orderId}</span>
          {usageNames.has(row.orderId)?<button className="visitor-ledger-detail" onClick={()=>onOpen('usageId',row.orderId)}>{t('查看会话计量')} <span aria-hidden="true">→</span></button>:
          orderNames.has(row.orderId)?<button className="visitor-ledger-detail" onClick={()=>onOpen('orderId',row.orderId)}>{t('查看订单')} <span aria-hidden="true">→</span></button>:null}
        </div></td>
      </tr>)}</tbody>
    </table></div>:<div className="visitor-empty">
      <p>{t(ledger.length?'没有匹配的积分流水。':'暂无积分流水。充值或使用服务后可查看积分变动。')}</p>
      {ledger.length?<button onClick={()=>{setQuery('');setDirection('全部');setPage(1)}}>{t('清除筛选')}</button>:
        <button onClick={onBrowse}>{t('浏览资源广场')}</button>}
    </div>}
    {pages>1&&<div className="visitor-ledger-pagination">
      <span>{getLanguage()==='zh'?`共 ${filtered.length} 条 · 第 ${current}/${pages} 页`:`${filtered.length} records · Page ${current}/${pages}`}</span>
      <button disabled={current===1} onClick={()=>setPage(current-1)}>{t('上一页')}</button>
      <button disabled={current===pages} onClick={()=>setPage(current+1)}>{t('下一页')}</button>
    </div>}
  </section>;
}
