import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {businessOverview,weekRange} from './business-overview';
import './business-overview.css';

export type BusinessTarget={page:string;status?:string;id?:string};
type Detail='访问'|'使用人数'|'对话'|'收益'|'咨询'|'订单';
const dateTime=(value:string)=>new Date(value).toLocaleString('zh-CN',{hour12:false});

export function BusinessOverviewPanel({store,user,weekly,navigate}:{store:Store;user:User;weekly:boolean;navigate:(p:string,target?:BusinessTarget)=>void}){
 const [period,setPeriod]=useState('本周'),[offset,setOffset]=useState(0),[productId,setProductId]=useState(''),[detail,setDetail]=useState<Detail|null>(null),[detailProduct,setDetailProduct]=useState(''),[limit,setLimit]=useState(10);
 const detailRef=useRef<HTMLElement>(null),returnFocus=useRef<HTMLElement|null>(null),scrollDetail=useRef(false);
 const range=weekRange(offset),start=weekly?range.start:period==='本周'?weekRange().start:period==='近30天'?new Date(Date.now()-30*86400000):undefined;
 const stats=businessOverview(store,user,start,weekly?range.end:period==='本周'?weekRange().end:undefined);
 const rows=stats.rows.filter(r=>!productId||r.product.id===productId);
 const visits=rows.flatMap(r=>r.visits.map(v=>({...v,name:r.product.name}))),usage=rows.flatMap(r=>r.usage),leads=rows.flatMap(r=>r.leads),orders=rows.flatMap(r=>r.orders);
 const users=new Set(usage.map(x=>x.buyerId).filter(Boolean)),revenue=rows.reduce((n,r)=>n+r.revenue,0);
 const names=new Map(rows.map(r=>[r.product.id,r.product.name]));
 const metrics:[Detail,string,string][]=[['访问',String(visits.length),'资源广场商品入口'],['使用人数',String(users.size),'按使用者去重'],['对话',String(usage.length),'有效服务调用轮次'],['收益',revenue.toFixed(4),'结算分成 · 积分']];
 const detailRows=rows.filter(r=>!detailProduct||r.product.id===detailProduct);
 const detailIds=new Set(detailRows.map(r=>r.product.id));
 const detailVisits=visits.filter(v=>!!v.productId&&detailIds.has(v.productId)).sort((a,b)=>b.time.localeCompare(a.time));
 const detailUsage=usage.filter(v=>detailIds.has(v.productId)).sort((a,b)=>b.time.localeCompare(a.time));
 const detailLeads=leads.filter(v=>!!v.productId&&detailIds.has(v.productId)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const detailOrders=orders.filter(v=>detailIds.has(v.productId)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const detailUsers=new Set(detailUsage.map(x=>x.buyerId).filter(Boolean));
 const detailOptions:Detail[]=['访问','使用人数','对话','收益',...(detailLeads.length?['咨询' as const]:[]),...(detailOrders.length?['订单' as const]:[])];
 useEffect(()=>{if(detail&&scrollDetail.current&&detailRef.current){scrollDetail.current=false;detailRef.current.focus({preventScroll:true});detailRef.current.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'nearest'})}},[detail,detailProduct]);
 function selectDetail(value:Detail,id:string,trigger:HTMLElement){
  returnFocus.current=trigger;
  if(detail===value&&detailProduct===id){detailRef.current?.focus({preventScroll:true});detailRef.current?.scrollIntoView({block:'nearest'});return}
  scrollDetail.current=true;setDetailProduct(id);setDetail(value);setLimit(10);
 }
 function closeDetail(){setDetail(null);setDetailProduct('');returnFocus.current?.focus()}
 function changePeriod(value:string){setPeriod(value);setDetail(null);setDetailProduct('')}
 const title=detail==='访问'?'商品访问明细':detail==='使用人数'?'使用者明细':detail==='对话'?'服务对话明细':detail==='收益'?'收益明细':detail==='咨询'?'商品咨询明细':'商品订单明细';
 const records=detail==='访问'?detailVisits.map(v=>({id:v.id,text:v.name,sub:dateTime(v.time)})):
  detail==='使用人数'?[...detailUsers].map((id,i)=>({id,text:'使用者 '+(i+1),sub:detailUsage.filter(x=>x.buyerId===id).length+' 轮对话'})):
  detail==='对话'||detail==='收益'?detailUsage.map(x=>({id:x.id,text:names.get(x.productId)||x.productName,sub:dateTime(x.time)+' · '+(detail==='收益'?(x.authorShare===undefined?'历史分成未记录':x.authorShare.toFixed(4)+' 积分'):x.inputTokens+' / '+x.outputTokens+' Token')})):
  detail==='咨询'?detailLeads.map(l=>({id:l.id,text:names.get(l.productId||'')||'商品咨询',sub:l.status+' · '+dateTime(l.createdAt)})):
  detailOrders.map(o=>({id:o.id,text:o.productName,sub:o.status+' · '+dateTime(o.createdAt)}));
 return <div className="business-overview product-overview">
  <div className="product-overview-heading"><div><div className="product-overview-kicker">资源运营</div><h1>{weekly?'经营周报':'经营看板'}</h1><p>查看发布到资源广场的商品表现与积分收益。</p></div><button type="button" onClick={()=>navigate('技能商品')}>管理智能服务</button></div>
  <div className="product-overview-toolbar">
   {weekly?<div className="product-week-picker"><button onClick={()=>{setOffset(n=>n-1);setDetail(null)}}>上一周</button><strong>{range.start.toLocaleDateString('zh-CN')} — {new Date(range.end.getTime()-1).toLocaleDateString('zh-CN')}</strong><button disabled={offset===0} onClick={()=>{setOffset(n=>n+1);setDetail(null)}}>下一周</button></div>:
    <label>统计周期<select value={period} onChange={e=>changePeriod(e.target.value)}>{['本周','近30天','全部时间'].map(p=><option key={p}>{p}</option>)}</select></label>}
   <label>商品<select aria-label="商品" value={productId} onChange={e=>{setProductId(e.target.value);setDetail(null)}}><option value="">全部商品</option>{stats.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
  </div>
  <div className="product-metric-grid">{metrics.map(([key,value,caption])=><button key={key} type="button" className={'product-metric '+(detail===key&&!detailProduct?'active':'')} aria-expanded={detail===key&&!detailProduct} onClick={e=>{if(detail===key&&!detailProduct){closeDetail();return}selectDetail(key,'',e.currentTarget)}}><span>{key==='访问'?'商品访问量':key==='对话'?'对话轮次':key==='收益'?'收益积分':key}</span><strong>{value}</strong><small>{caption}</small></button>)}</div>
  {detail&&<section ref={detailRef} tabIndex={-1} className="product-detail" aria-label={title}><div className="product-section-heading"><div><h2>{title}</h2><p>{detailProduct?names.get(detailProduct):productId?names.get(productId):'当前筛选范围内的全部商品'}</p></div><button type="button" onClick={closeDetail}>收起</button></div>
   <div className="product-detail-tabs" aria-label="明细类型">{detailOptions.map(d=><button type="button" key={d} aria-pressed={detail===d} onClick={()=>{setDetail(d);setLimit(10)}}>{d}</button>)}</div>
   {detailProduct&&<button type="button" onClick={()=>{setDetailProduct('');setLimit(10)}}>查看当前范围全部商品</button>}
   {records.length?<div className="product-detail-records">{records.slice(0,limit).map(r=><div key={r.id}><span><strong>{r.text}</strong><small>{r.sub}</small></span>{detail==='咨询'&&<button type="button" onClick={()=>navigate('线索管理',{page:'线索管理',id:r.id})}>查看线索</button>}{detail==='订单'&&<button type="button" onClick={()=>navigate('订单管理',{page:'订单管理',id:r.id})}>查看订单</button>}</div>)}</div>:<p className="product-detail-empty">所选范围暂无对应记录。</p>}
   {records.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+10)}>显示更多</button>}
  </section>}
  <section className="product-performance"><div className="product-section-heading"><div><h2>商品表现</h2><p>包含已发布及曾发布的商品，历史记录保留。</p></div><span>{rows.length} 个商品</span></div>
   {rows.length?<div className="product-table-wrap"><table><thead><tr><th>商品</th><th>状态</th><th>访问</th><th>使用人数</th><th>对话</th><th>收益积分</th><th>操作</th></tr></thead><tbody>{rows.map(r=><tr key={r.product.id}><td data-label="商品"><strong>{r.product.name}</strong></td><td data-label="状态"><span className={'product-state '+(r.product.status==='已发布'?'published':'')}>{r.product.status}</span></td><td data-label="访问">{r.visits.length}</td><td data-label="使用人数">{r.users}</td><td data-label="对话">{r.usage.length}</td><td data-label="收益积分">{r.revenue.toFixed(4)}</td><td data-label="操作"><button type="button" aria-label={'查看 '+r.product.name+' 明细'} onClick={e=>selectDetail('对话',r.product.id,e.currentTarget)}>查看明细</button></td></tr>)}</tbody></table></div>:
    <div className="product-overview-empty"><strong>暂无已发布商品</strong><p>商品发布到资源广场后，会在这里显示运营数据。</p></div>}
  </section>
  <p className="product-overview-note">访问按从资源广场进入商品会话统计，使用人数按产生有效调用的账号去重。未关联商品的历史记录和课程专属服务不计入。数据保存在当前浏览器。</p>
 </div>;
}
