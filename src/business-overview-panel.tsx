import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {businessOverview,weekRange} from './business-overview';
import './business-overview.css';

export type BusinessTarget={page:string;status?:string;id?:string};
export function BusinessOverviewPanel({store,user,weekly,navigate}:{store:Store;user:User;weekly:boolean;navigate:(p:string,target?:BusinessTarget)=>void}){
 const [period,setPeriod]=useState('本周'),[offset,setOffset]=useState(0),[detail,setDetail]=useState(''),[limit,setLimit]=useState(10);
 const detailRef=useRef<HTMLElement>(null);
 useEffect(()=>{if(detail&&detailRef.current){detailRef.current.focus({preventScroll:true});detailRef.current.scrollIntoView({block:'nearest'})}},[detail]);
 const range=weekRange(offset),start=weekly?range.start:period==='本周'?weekRange().start:period==='近30天'?new Date(Date.now()-30*86400000):undefined;
 const end=weekly?range.end:undefined,stats=businessOverview(store,user,start,end);
 const pending=weekly?stats.leads.filter(l=>l.status==='待跟进'):stats.pendingLeads;
 const tiles=[
  ['主页访问',stats.visits.length,'访问记录'],['新增咨询',stats.leads.length,'按提交时间统计'],
  ['待跟进',pending.length,weekly?'所选周咨询中当前待处理':'全部尚未跟进的咨询'],['订单',stats.orders.length,'按订单创建时间统计'],
  ['已交付',stats.delivered,'所选订单当前状态'],['已退款',stats.refunded,'所选订单当前状态'],
  ['商品对话轮次',stats.usage.length,'按 Token 计量'],['商品收益',stats.revenue.toFixed(4),'按会话结算积分']
 ] as const;
 const shown=detail==='新增咨询'?stats.leads:detail==='待跟进'?pending:[];
 const shownOrders=detail==='订单'?stats.orders:detail==='已交付'?stats.orders.filter(o=>o.status==='已交付'):detail==='已退款'?stats.orders.filter(o=>o.status==='已退款'):[];
 const shownUsage=detail==='商品对话轮次'?stats.usage:detail==='商品收益'?stats.usage.filter(x=>(x.authorShare??x.points)>0):[];
 return <div className="business-overview">
  <div className="heading"><div><h1>{weekly?'经营周报':'经营看板'}</h1><p>{weekly?'按自然周回顾本人分身的访问、咨询与订单。':'查看本人分身的经营数据与待处理事项。'}</p></div><div className="business-actions"><button onClick={()=>navigate('线索管理')}>查看线索</button><button onClick={()=>navigate('技能商品')}>智能服务</button><button onClick={()=>navigate('订单管理')}>查看订单</button></div></div>
  <div className="business-period">{weekly?<><button onClick={()=>{setOffset(n=>n-1);setDetail('')}}>上一周</button><b>{range.start.toLocaleDateString('zh-CN')} — {new Date(range.end.getTime()-1).toLocaleDateString('zh-CN')}</b><button disabled={offset===0} onClick={()=>{setOffset(n=>n+1);setDetail('')}}>下一周</button></>:<label>统计周期 <select value={period} onChange={e=>{setPeriod(e.target.value);setDetail('')}}>{['本周','近30天','全部时间'].map(p=><option key={p}>{p}</option>)}</select></label>}</div>
  <div className="business-tiles">{tiles.map(([label,value,sub])=>label==='主页访问'?<div key={label} className="business-tile"><span>{label}</span><strong>{value}</strong><small>按下方分身表查看来源</small></div>:<button key={label} className={'business-tile '+(detail===label?'selected':'')} aria-expanded={detail===label} onClick={()=>{setDetail(d=>d===label?'':label);setLimit(10)}}><span>{label==='商品对话轮次'?'服务对话轮次':label==='商品收益'?'服务收益':label}</span><strong>{value}</strong><small>{sub} · 查看明细</small></button>)}</div>
  <div className="business-panels">
   <section><h2>分身访问与咨询</h2>{stats.sources.length?<div className="table-wrap"><table><thead><tr><th>来源分身</th><th>访问次数</th><th>咨询数</th></tr></thead><tbody>{stats.sources.map(s=><tr key={s.id}><td>{s.name}</td><td>{s.visits}</td><td>{s.leads}</td></tr>)}</tbody></table></div>:<p className="muted">所选周期暂无访问或咨询记录。</p>}</section>
   <section><h2>经营进度</h2><div className="business-progress">{[['跟进中',stats.following],['待成交',stats.leads.filter(l=>l.status==='待成交').length],['当前商品草稿',stats.products.filter(p=>p.status==='草稿').length],['当前待审核商品',stats.products.filter(p=>p.status==='待审核').length]].map(([label,n])=><div key={label}><span>{label==='当前商品草稿'?'当前服务草稿':label==='当前待审核商品'?'当前待审核服务':label}</span><b>{n}</b></div>)}</div><p className="muted">服务数量为当前快照，订单履约以现有模拟记录为准。</p></section>
  </div>
  {detail&&<section id="business-detail" ref={detailRef} tabIndex={-1} aria-label={(detail==='商品对话轮次'?'服务对话轮次':detail==='商品收益'?'服务收益':detail)+'明细'}><div className="business-actions"><h2>{detail==='商品对话轮次'?'服务对话轮次':detail==='商品收益'?'服务收益':detail}明细</h2><button onClick={()=>setDetail('')}>收起</button></div>
   {shown.length?shown.slice(0,limit).map(l=><div className="business-record" key={l.id}><span>{l.name} · {l.avatarName} · {l.status} · {new Date(l.createdAt).toLocaleDateString('zh-CN')}</span><button onClick={()=>navigate('线索管理',{page:'线索管理',id:l.id})}>查看线索</button></div>):shownOrders.length?shownOrders.slice(0,limit).map(o=><div className="business-record" key={o.id}><span>{o.productName} · {o.status} · {o.id}</span><button onClick={()=>navigate('订单管理',{page:'订单管理',id:o.id})}>查看订单</button></div>):shownUsage.length?shownUsage.slice(0,limit).map(x=><div className="business-record" key={x.id}><span>{x.productName} · 输入 {x.inputTokens} / 输出 {x.outputTokens} Token · {detail==='商品收益'?(x.authorShare??x.points).toFixed(4)+' 收益积分':x.points.toFixed(4)+' 扣费积分'} · {new Date(x.time).toLocaleString('zh-CN')}</span></div>):<div><p className="muted">所选周期暂无对应记录。</p>{detail!=='商品对话轮次'&&detail!=='商品收益'&&<button onClick={()=>navigate(detail==='新增咨询'||detail==='待跟进'?'线索管理':'订单管理')}>查看{detail==='新增咨询'||detail==='待跟进'?'线索管理':'订单管理'}</button>}</div>}
   {(shown.length>limit||shownOrders.length>limit||shownUsage.length>limit)&&<button onClick={()=>setLimit(n=>n+10)}>显示更多</button>}
  </section>}
  <p className="muted business-foot">统计基于当前浏览器中本人业务记录。周期按访问、咨询或订单创建时间筛选，状态为当前状态。正式跨设备统计及履约服务仍待接入。</p>
 </div>
}
