import {useProductPage} from './product-pages';
import {HistoryReadStatus,useHistoryRead} from './history-list';
import {productSummary,productDetail,productPageSize,selectedProducts,type Detail} from './business-query';
import {ListFilter,X,ChevronRight} from 'lucide-react';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {weekRange} from './business-overview';
import './business-overview.css';


export type BusinessTarget={page:string;status?:string;id?:string};
const dateTime=(value:number)=>new Date(value).toLocaleString('zh-CN',{hour12:false});

export function BusinessOverviewPanel({store,user,navigate}:{store:Store;user:User;weekly?:boolean;navigate:(p:string,target?:BusinessTarget)=>void}){
 const [period,setPeriod]=useState('本周'),[offset,setOffset]=useState(0),[productId,setProductId]=useState(''),[detail,setDetail]=useState<Detail|null>(null),[detailProduct,setDetailProduct]=useState(''),[detailPage,setDetailPage]=useState(1),[page,setPage]=useState(1);
 const detailRef=useRef<HTMLElement>(null),returnFocus=useRef<HTMLElement|null>(null),scrollDetail=useRef(false);
 const weekly=period==='按周查看',range=useMemo(()=>weekRange(weekly?offset:0),[weekly,offset]);
 const start=useMemo(()=>weekly||period==='本周'?range.start:period==='近30天'?new Date(Date.now()-30*86400000):undefined,[weekly,period,range,store]);
 const end=weekly||period==='本周'?range.end:undefined;
 const periodRange=useMemo(()=>({start:start?.getTime()??-Infinity,end:end?.getTime()??Infinity}),[start,end]);
 const {page:meta}=useProductPage(store,{kind:'business',page,id:productId||undefined});
 const local=useMemo(()=>store.school?[]:selectedProducts(store,user),[store,user]);
 const selected=store.school||local.some(p=>p.id===productId)?productId:'';
 const current=selected?1:store.school?page:Math.min(page,Math.max(1,Math.ceil((meta?.total??local.length)/productPageSize)));
 const request=useMemo(()=>(signal:AbortSignal)=>productSummary(store,user,periodRange,selected,current,signal),
  [store,user,periodRange,selected,current]);
 const status=useHistoryRead(request),rows=status.data?.rows??[];
 const products=status.data?.options??local;
 const names=new Map(products.map(p=>[p.id,p.name]));
 const count=selected?1:store.school?products.length:meta?.total??products.length,pages=Math.max(1,Math.ceil(count/productPageSize));
 useEffect(()=>{if(store.school&&status.data&&page>pages)setPage(pages)},[store.school,status.data,page,pages]);
 const detailScope=detailProduct||selected;
 const details=useMemo(()=>detail?(signal:AbortSignal)=>productDetail(store,user,periodRange,detailScope,detail,detailPage,signal):undefined,
  [store,user,periodRange,detailScope,detail,detailPage]);
 const history=useHistoryRead(details);
 const leads=detailProduct?rows.find(r=>r.product.id===detailProduct)?.leads:status.data?.totals.leads;
 const detailOptions:Detail[]=['访问','使用人数','对话','收益',...(leads?['咨询' as const]:[])];
 useEffect(()=>{if(detail&&scrollDetail.current&&detailRef.current){scrollDetail.current=false;detailRef.current.focus({preventScroll:true});detailRef.current.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'nearest'})}},[detail,detailProduct]);
 function selectDetail(value:Detail,id:string,trigger:HTMLElement){
  returnFocus.current=trigger;
  if(detail===value&&detailProduct===id){detailRef.current?.focus({preventScroll:true});detailRef.current?.scrollIntoView({block:'nearest'});return}
  scrollDetail.current=true;setDetailProduct(id);setDetail(value);setDetailPage(1);
 }
 function closeDetail(){setDetail(null);setDetailProduct('');returnFocus.current?.focus()}
 function changePeriod(value:string){setPeriod(value);setOffset(0);setDetail(null);setDetailProduct('')}
 const title=detail==='访问'?'商品访问明细':detail==='使用人数'?'使用者明细':detail==='对话'?'服务对话明细':detail==='收益'?'收益明细':'商品咨询明细';
 const total=history.data?.total??0;
 const records=(history.data?.rows??[]).map(r=>({
  id:r.id,text:detail==='使用人数'?'使用者 '+(Number(r.id)+1):r.name||names.get(r.product||'')||'商品咨询',
  sub:detail==='使用人数'?'按账号去重':dateTime(r.time!),
  value:detail==='访问'?(r.source||'资源广场'):detail==='使用人数'?r.count+' 轮对话':detail==='收益'?(r.share===undefined?'历史分成未记录':r.share.toFixed(4)+' 积分'):detail==='对话'?'1 轮对话':r.status
 }));
 if(!status.data)return <HistoryReadStatus {...status}/>;
 const {visits,shared,users,calls,revenue}=status.data.totals;
 const metrics:[Detail,string,string][]=[['访问',String(visits),'分享链接 '+shared+' 次 · 含资源广场入口'],['使用人数',String(users),'按使用者去重'],['对话',String(calls),'有效服务调用轮次'],['收益',revenue.toFixed(4),store.school?'已计提分成 · 积分':'结算分成 · 积分']];
 return <div className="business-overview product-overview">
  <div className="product-overview-heading"><div><div className="product-overview-kicker">资源运营</div><h1>经营看板</h1><p>查看发布到资源广场的商品表现与积分收益。</p></div><button type="button" onClick={()=>navigate('技能商品')}>管理智能服务</button></div>
  <div className="product-overview-toolbar">
   <label>统计周期<select value={period} onChange={e=>changePeriod(e.target.value)}>{['本周','按周查看','近30天','全部时间'].map(p=><option key={p}>{p}</option>)}</select></label>
   {weekly&&<div className="product-week-picker"><button onClick={()=>{setOffset(n=>n-1);setDetail(null)}}>上一周</button><strong>{range.start.toLocaleDateString('zh-CN')} — {new Date(range.end.getTime()-1).toLocaleDateString('zh-CN')}</strong><button disabled={offset===0} onClick={()=>{setOffset(n=>n+1);setDetail(null)}}>下一周</button></div>}
   <label>商品<select aria-label="商品" value={productId} onChange={e=>{setProductId(e.target.value);setPage(1);setDetail(null)}}><option value="">全部商品</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
  </div>
  <div className="product-metric-grid">{metrics.map(([key,value,caption])=><button key={key} type="button" className={'product-metric '+(detail===key&&!detailProduct?'active':'')} aria-expanded={detail===key&&!detailProduct} onClick={e=>{if(detail===key&&!detailProduct){closeDetail();return}selectDetail(key,'',e.currentTarget)}}><span>{key==='访问'?'商品访问量':key==='对话'?'对话轮次':key==='收益'?'收益积分':key}</span><strong>{value}</strong><small>{caption}</small></button>)}</div>
  <section className="product-performance"><div className="product-section-heading"><div><h2>商品表现</h2><p>包含已发布及曾发布的商品，历史记录保留。</p></div><span>{count} 个商品</span></div>
   {rows.length?<div className="product-table-wrap"><table><thead><tr><th>商品</th><th>状态</th><th>访问</th><th>使用人数</th><th>对话</th><th>收益积分</th><th>操作</th></tr></thead><tbody>{rows.map(r=><tr key={r.product.id}><td data-label="商品"><strong>{r.product.name}</strong></td><td data-label="状态"><span className={'product-state '+(r.product.status==='已发布'?'published':'')}>{r.product.status}</span></td><td data-label="访问">{r.visits}</td><td data-label="使用人数">{r.users}</td><td data-label="对话">{r.calls}</td><td data-label="收益积分">{r.revenue.toFixed(4)}</td><td data-label="操作"><button type="button" aria-label={'查看 '+r.product.name+' 明细'} aria-expanded={detailProduct===r.product.id&&!!detail} onClick={e=>selectDetail('对话',r.product.id,e.currentTarget)}>查看明细</button></td></tr>)}</tbody></table></div>:
    <div className="product-overview-empty"><strong>暂无已发布商品</strong><p>商品发布到资源广场后，会在这里显示运营数据。</p></div>}
   {pages>1&&<div className="sw-pages"><button disabled={current===1} onClick={()=>{setPage(current-1);setDetail(null)}}>上一页</button><span>{current}/{pages}</span><button disabled={current===pages} onClick={()=>{setPage(current+1);setDetail(null)}}>下一页</button></div>}
  </section>
  {detail&&<section ref={detailRef} tabIndex={-1} className="product-detail product-detail-refined" aria-label={title}>
   <div className="detail-panel-heading"><div className="detail-panel-title"><span className="detail-panel-icon" aria-hidden="true"><ListFilter size={19}/></span><div><h2>{title}</h2><p>{detailProduct?names.get(detailProduct):productId?names.get(productId):'全部商品'}</p></div></div>
    <button type="button" className="detail-close" onClick={closeDetail} aria-label="收起明细"><X size={18}/></button>
   </div>
   <div className="detail-panel-controls">
    <div className="product-detail-tabs" aria-label="明细类型">{detailOptions.map(d=><button type="button" key={d} aria-pressed={detail===d} onClick={()=>{setDetail(d);setDetailPage(1)}}>{d}</button>)}</div>
    {detailProduct&&<button type="button" className="detail-scope-reset" onClick={()=>{setDetailProduct('');setDetailPage(1)}}>查看全部商品 <ChevronRight size={15}/></button>}
   </div>
   <div className="detail-list-heading"><span>记录</span><span>共 {total} 条</span></div>
   {history.loading||history.failed?<HistoryReadStatus {...history}/>:records.length?<div className="product-detail-records">{records.map(r=><div className="detail-record-row" key={r.id}>
     <span className="detail-record-copy"><strong>{r.text}</strong><small>{r.sub}</small></span>
     <span className="detail-record-value">{r.value}</span>
     {detail==='咨询'&&<button type="button" onClick={()=>navigate('线索管理',{page:'线索管理',id:r.id})}>查看线索</button>}
    </div>)}</div>:<div className="detail-list-empty">所选范围暂无对应记录。</div>}
   {total>10&&<div className="sw-pages"><button disabled={detailPage===1} onClick={()=>setDetailPage(detailPage-1)}>上一页</button><span>{detailPage}/{Math.ceil(total/10)}</span><button disabled={detailPage*10>=total} onClick={()=>setDetailPage(detailPage+1)}>下一页</button></div>}
  </section>}
  <p className="product-overview-note">访问按资源广场进入会话及分享链接实际打开统计，复制链接不计数，所有者本人访问不计入，使用人数按产生有效调用的账号去重。未关联商品的历史记录和课程专属服务不计入。数据保存在当前浏览器。</p>
 </div>;
}
