import {visitCommerce} from './commerce-history';
import {visitorTotals} from './commerce-index';
import {HistoryReadStatus,useHistoryRead} from './history-list';
import {readHistoryPage} from './history-page';
import type {Store} from './identity';
import {useMemo,useState} from 'react';
import type {VisitorAccount} from './market-conversations';
import {getLanguage,translate as t} from './i18n';

type Props={
  store:Store;
  visitor:VisitorAccount;
  onOpen:(kind:'orderId'|'usageId',id:string)=>void;
  onBrowse:()=>void;
};

const pageSize=15;

export function VisitorAccountLedger({store,visitor,onOpen,onBrowse}:Props){
  const [query,setQuery]=useState(''),[direction,setDirection]=useState('全部'),[page,setPage]=useState(1);
  const term=query.trim().toLowerCase(),language=getLanguage(),count=visitorTotals(store,visitor).count;
  const request=useMemo(()=>async(signal:AbortSignal)=>{
    const narrow=term||direction!=='全部';
    type Row=VisitorAccount['ledger'][number]&{label?:string;source:string};
    return readHistoryPage<Row>((visit,signal,offset)=>visitCommerce(store,visitor.id,'visitor',(row,_,label)=>{
      if(direction!=='全部'&&!(direction==='收入'?row.amount>0:row.amount<0))return;
      const id=row.orderId;
      const source=label!==undefined?'会话扣费':id.startsWith('recharge:')?'模拟充值':
       id.startsWith('allocation:')?'管理端分配':id.startsWith('opening:')?'初始余额':'其他变动';
      if(term&&![source,t(source),label,id].join(' ').toLowerCase().includes(term))return;
      return visit({...row,label,source});
    },signal,{offset,visitorLabels:true}),page,narrow?undefined:count,signal);
  },[term,direction,store,visitor.id,count,page,language]);
  const history=useHistoryRead(request);
  const {pages=1,current=1,total=0,rows=[]}=history.data??{};
  return <section className="visitor-account-ledger">
    <h2>{t('积分流水')}</h2>
    {count>pageSize&&<div className="visitor-ledger-filters">
      <input aria-label={t('搜索积分流水')} placeholder={t('搜索记录来源或编号')} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
      <select aria-label={t('积分变动类型')} value={direction} onChange={e=>{setDirection(e.target.value);setPage(1)}}>
        {['全部','收入','支出'].map(v=><option key={v} value={v}>{t(v)}</option>)}
      </select>
    </div>}
    {!history.data?<HistoryReadStatus {...history}/>:total?<div className="visitor-table-wrap"><table className="visitor-ledger">
      <colgroup><col className="visitor-ledger-time-col"/><col className="visitor-ledger-amount-col"/><col/></colgroup>
      <thead><tr><th>{t('时间')}</th><th>{t('变动积分')}</th><th>{t('关联记录')}</th></tr></thead>
      <tbody>{rows.map((row,i)=><tr key={row.orderId+':'+row.time+':'+i}>
        <td><time dateTime={row.time}>{new Date(row.time).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB',{hour12:false})}</time></td>
        <td><strong className={`visitor-ledger-amount ${row.amount>0?'ledger-income':row.amount<0?'ledger-expense':''}`}>{row.amount>0?'+':''}{row.amount.toFixed(4)}</strong></td>
        <td><div className="visitor-ledger-record">
          <span className="visitor-ledger-kind">{t(row.source)}</span>
          <span className="visitor-ledger-record-name" title={row.label||row.orderId}>{row.label||row.orderId}</span>
          {row.label!==undefined?<button className="visitor-ledger-detail" onClick={()=>onOpen('usageId',row.orderId)}>{t('查看会话计量')} <span aria-hidden="true">→</span></button>:null}
        </div></td>
      </tr>)}</tbody>
    </table></div>:<div className="visitor-empty">
      <p>{t(count?'没有匹配的积分流水。':'暂无积分流水。充值或使用服务后可查看积分变动。')}</p>
      {count?<button onClick={()=>{setQuery('');setDirection('全部');setPage(1)}}>{t('清除筛选')}</button>:
        <button onClick={onBrowse}>{t('浏览资源广场')}</button>}
    </div>}
    {pages>1&&<div className="visitor-ledger-pagination">
      <span>{getLanguage()==='zh'?`共 ${total} 条 · 第 ${current}/${pages} 页`:`${total} records · Page ${current}/${pages}`}</span>
      <button disabled={current===1} onClick={()=>setPage(current-1)}>{t('上一页')}</button>
      <button disabled={current===pages} onClick={()=>setPage(current+1)}>{t('下一页')}</button>
    </div>}
  </section>;
}
