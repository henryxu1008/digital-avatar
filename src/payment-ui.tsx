import {requestBody} from '../shared/request-limits.mjs';
import {useEffect,useState,useRef} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import {createPortal} from 'react-dom';
import {Check, PencilLine, X, Wallet, CreditCard, Settings2, ReceiptText, ShieldCheck, RefreshCw, Search, Inbox} from 'lucide-react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {translate as t,getLanguage} from './i18n';
import {schoolFetch} from './school-session';
import './payments.css';
import './payment-admin.css';

type Channel='alipay'|'wechat';
type Package={id:string;name:string;fen:number;points:number};
type CustomRecharge={enabled:boolean;minFen:number;maxFen:number;pointsPerYuan:number};
type Config={channels:Record<Channel,boolean>;packages:Package[];custom:CustomRecharge};
type Refund={status:string;reason:string;note?:string};
type PaymentAttempt={key:string;id:string;packageId?:string;customFen?:number;channel:Channel};
type Order={paymentReference?:string;external?:{reference:string;reversed_at?:string};finance?:{reference:string;note:string;actor:string;created:string};providerState?:string;refund?:Refund;id:string;owner?:string;channel:Channel;fen:number;points:number;name:string;status:string;created:string;expiresAt?:number;checkout?:{url?:string;qr?:string}};
export type PaymentLedger={id?:string;orderId:string;amount:number;time:string;channel:string};
type State={canRecordFinance?:boolean;configVersion?:string;credentialStatus?:Record<string,boolean>;page?:number;pageSize?:number;total?:number;audit?:{actor:string;event:string;time:string}[];credentialEditing?:boolean;ledger?:PaymentLedger[];ready:boolean;config?:Config;configured?:Record<Channel,boolean>;channels?:Record<Channel,boolean>;packages?:Package[];custom?:CustomRecharge;orders:Order[];balance?:number|null;owner?:string};
export const marketPayments=typeof document!=='undefined'&&!!document.querySelector('meta[name="market-payments"][content="enabled"]');
const paymentOwner=(id:string)=>marketPayments?id:'visitor:'+id;
export const remotePayments=marketPayments||import.meta.env.VITE_PAYMENT_SERVICE==='true'||(import.meta.env.PROD&&import.meta.env.VITE_STATIC_PREVIEW!=='true');
const labels:Record<Channel,string>={alipay:'支付宝',wechat:'微信支付'};
const configKey='digital-avatar-demo-payment-config',ordersKey='digital-avatar-demo-payment-orders';
const defaultCustom:CustomRecharge={enabled:true,minFen:100,maxFen:100000,pointsPerYuan:100};
const initial:Config={channels:{alipay:true,wechat:true},packages:[{id:'basic',name:'基础充值',fen:1000,points:1000},{id:'standard',name:'标准充值',fen:5000,points:5000}],custom:defaultCustom};
function read<T>(key:string,fallback:T):T{try{return JSON.parse(localStorage.getItem(key)||'null')??structuredClone(fallback)}catch{return structuredClone(fallback)}}
function write(key:string,value:unknown){localStorage.setItem(key,JSON.stringify(value))}
class PaymentError extends Error {constructor(message:string,public status:number){super(message)}}
async function call(op:string,data:object={}):Promise<State&{order?:Order}>{
 const visitor=marketPayments&&'expectedOwner' in data;
 const res=await (visitor?fetch:schoolFetch)(visitor?'/api/market/payments':'/api/payments',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:requestBody('/api/payments',{op,...data},()=>new PaymentError('请求过大，请缩减内容后再提交。',413)),signal:AbortSignal.timeout(20000)});
 const result=await res.json().catch(()=>null);if(!res.ok||!result)throw new PaymentError(result?.error||'支付服务不可用，请联系管理员。',res.status);return result;
}
const money=(fen:number)=>(fen/100).toFixed(2)+' 元';
const parseFen=(value:string):number|null=>{const s=value.trim();if(!/^\d{1,6}(\.\d{1,2})?$/.test(s))return null;const [y,f='']=s.split('.');return Number(y)*100+Number(f.padEnd(2,'0'))};
const statusLabel=(s:string)=>({pending:'待支付',credited:'已到账',paid_pending_credit:'到账处理中',creation_failed:'下单异常',closed:'已关闭',review_required:'需财务核对'} as Record<string,string>)[s]||s;
const uid=()=>crypto.randomUUID();
const refundStatus=(s:string)=>({requested:'待审核',forwarded:'已转交财务处理',rejected:'已拒绝',received:'回单已核对，待积分冲正',reversing:'积分冲正处理中',reversed:'积分已冲正，待财务登记',recorded:'已登记线下财务处理'} as Record<string,string>)[s]||s;
const financeAction=(s?:string)=>({forwarded:'核对退款回单',received:'冲正积分',reversing:'核对冲正结果',reversed:'登记财务处理'} as Record<string,string>)[s||''];
function readAttempt(key:string):PaymentAttempt|null{
 if(!remotePayments)return null;
 try{const r=JSON.parse(sessionStorage.getItem(key)||'null');return r&&typeof r.id==='string'&&typeof r.key==='string'&&['alipay','wechat'].includes(r.channel)&&(typeof r.packageId==='string'||Number.isSafeInteger(r.customFen))?r:null}catch{return null}
}
function storeAttempt(key:string,value:PaymentAttempt|null){try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{/* Storage may be unavailable. */}}
function MoneyField({value,onChange,disabled}:{value:number;onChange:(v:number)=>void;disabled:boolean}){
 const [text,setText]=useState(value?(value/100).toFixed(2):'');
 const emitted=useRef(value);
 useEffect(()=>{if(value!==emitted.current){emitted.current=value;setText(value?(value/100).toFixed(2):'')}},[value]);
 return <input type="text" inputMode="decimal" disabled={disabled} value={text} onChange={e=>{
  const next=e.target.value;if(next.length>9)return;
  setText(next);const fen=parseFen(next)??0;emitted.current=fen;onChange(fen);
 }} onBlur={()=>{const fen=parseFen(text);if(fen!==null)setText((fen/100).toFixed(2))}}/>;
}
function demoState(owner:string):State{
 const saved=read(configKey,initial),config={...saved,custom:saved.custom||defaultCustom},orders=read<Order[]>(ordersKey,[]).filter(o=>o.owner===owner);
 return {ready:true,config,channels:config.channels,packages:config.packages,custom:config.custom,orders,configured:{alipay:true,wechat:true}};
}
export function VisitorRecharge({visitorId,setStore,onBalance,onLedger,onBalanceError,balanceRefresh=0}:{visitorId:string;setStore:Dispatch<SetStateAction<Store>>;onBalance:(n:number|null)=>void;onLedger:(l:PaymentLedger[])=>void;onBalanceError?:(message:string)=>void;balanceRefresh?:number}){
 const [open,setOpen]=useState(false),[state,setState]=useState<State|null>(null),[pkg,setPkg]=useState(''),[channel,setChannel]=useState<Channel>('alipay');
 const [customMode,setCustomMode]=useState(false),[amount,setAmount]=useState('');
 const [allPackages,setAllPackages]=useState(false);
 const [order,setOrder]=useState<Order|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{if(!open||!order?.expiresAt)return;const delay=order.expiresAt-Date.now();if(delay<=0){setNow(Date.now());return}const timer=window.setTimeout(()=>setNow(Date.now()),delay+20);return()=>window.clearTimeout(timer)},[open,order?.expiresAt]);
 const attemptKey='digital-avatar-payment-attempt:'+visitorId;
 const request=useRef<PaymentAttempt|null>(readAttempt(attemptKey)),alive=useRef(true);
 const [uncertain,setUncertain]=useState(!!request.current);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 const [refundReason,setRefundReason]=useState(''),[refundOpen,setRefundOpen]=useState(false);
 const owner=paymentOwner(visitorId);
 const visitorCall=(op:string,data:object={})=>call(op,{...data,expectedOwner:owner});
 const rules=state?.custom,customFen=parseFen(amount);
 const validCustom=!!rules?.enabled&&customFen!==null&&customFen>=rules.minFen&&customFen<=rules.maxFen;
 const selectedPackage=state?.packages?.find(p=>p.id===pkg);
 const visiblePackages=allPackages?state?.packages:(state?.packages||[]).slice(0,6);
 const displayPackages=!allPackages&&!customMode&&selectedPackage&&!visiblePackages?.some(p=>p.id===pkg)?[...(visiblePackages||[]).slice(0,5),selectedPackage]:visiblePackages;
 const selectedFen=customMode?(validCustom?customFen!:0):(selectedPackage?.fen||0);
 const selectedPoints=customMode?(validCustom?Math.floor(customFen!*rules!.pointsPerYuan/100):0):(selectedPackage?.points||0);
 const close=()=>{if(!busy&&(!refundOpen||!refundReason.trim()||window.confirm('放弃尚未提交的退款原因？'))){setOpen(false);setOrder(null);setError('');setRefundOpen(false);setRefundReason('')}};
 const dialog=useDialogKeyboard(open,close);
 async function load(){
  const next=remotePayments?await visitorCall('state'):demoState(owner);
  if(remotePayments&&next.owner!==owner)throw Error('服务端登录身份与当前访客不一致。');
  setState(next);if(remotePayments&&alive.current){onBalance(next.balance??null);onLedger(next.ledger??[]);onBalanceError?.(next.balance==null?'余额暂不可用，请重试。':'')}
  return next;
 }
 useEffect(()=>{if(remotePayments){let live=true;visitorCall('state').then(s=>{if(s.owner!==owner)throw Error('服务端登录身份与当前访客不一致。');if(live){onBalance(s.balance??null);onLedger(s.ledger??[]);onBalanceError?.(s.balance==null?'余额暂不可用，请重试。':'')}}).catch(e=>{if(live)onBalanceError?.(e instanceof Error?e.message:'余额加载失败，请重试。')});return()=>{live=false}}},[owner,onBalance,onLedger,onBalanceError,balanceRefresh]);
 async function show(){setOpen(true);setBusy(true);setError('');setOrder(null);setState(null);setRefundOpen(false);setRefundReason('');setCustomMode(false);setAmount('');setAllPackages(false);
  try{const s=await load();setPkg(s.packages?.[0]?.id||'');setChannel(s.channels?.alipay?'alipay':'wechat')}
  catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function create(retry=false){
  if(!retry&&(!selectedFen||!selectedPoints||!state?.channels?.[channel]||uncertain))return;
  if(retry&&!request.current)return;
  setBusy(true);setError('');
  try{
   let next:Order;
   if(remotePayments){const key=(customMode?'custom:'+selectedFen:pkg)+':'+channel;
    if(!retry&&request.current?.key!==key)request.current={key,id:uid(),channel,...(customMode?{customFen:selectedFen}:{packageId:pkg})};
    const r=request.current!;storeAttempt(attemptKey,r);const result=await visitorCall('create',{...(r.customFen!==undefined?{customFen:r.customFen}:{packageId:r.packageId}),channel:r.channel,requestId:r.id});if(!result.order)throw Error('订单创建失败');next=result.order}
   else{next={id:'recharge:'+uid(),owner,channel,fen:selectedFen,points:selectedPoints,name:customMode?'自定义充值':selectedPackage!.name,status:'pending',created:new Date().toISOString()};
    write(ordersKey,[next,...read<Order[]>(ordersKey,[])]);}
   request.current=null;storeAttempt(attemptKey,null);setUncertain(false);setOrder(next);await load();
  }catch(e){
   if(remotePayments&&request.current){if(e instanceof PaymentError&&[400,413].includes(e.status)){request.current=null;storeAttempt(attemptKey,null);setUncertain(false)}else setUncertain(true)}
   setError((e as Error).message)
  }finally{setBusy(false)}
 }
 async function refresh(){
  if(!order)return;setBusy(true);setError('');
  try{
   if(remotePayments){const r=await visitorCall('check',{id:order.id});if(r.order)setOrder(r.order)}
   await load();
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function moreOrders(){
  if(!remotePayments||busy)return;setBusy(true);setError('');
  try{const next=await visitorCall('state',{page:(state?.page||1)+1});
   if(next.owner!==owner)throw Error('服务端登录身份与当前访客不一致。');
   setState(prev=>({...next,orders:[...(prev?.orders||[]),...next.orders.filter(o=>!prev?.orders.some(p=>p.id===o.id))]}));
   if(alive.current){onBalance(next.balance??null);onLedger(next.ledger??[])}
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function resume(){
  if(!order||!remotePayments)return;setBusy(true);setError('');
  try{const r=await visitorCall('resume',{id:order.id});if(r.order)setOrder(r.order);await load()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function selectOrder(o:Order){
  setOrder(o);setError('');setRefundOpen(false);setRefundReason('');
  if(remotePayments){setBusy(true);try{const r=await visitorCall('order',{id:o.id});if(r.order)setOrder(r.order)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 }
 async function requestRefund(){
  if(!order||!refundReason.trim())return;setBusy(true);setError('');
  try{const r=await visitorCall('refund-request',{id:order.id,reason:refundReason});if(r.order)setOrder(r.order);setRefundOpen(false);setRefundReason('');await load()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function simulate(){
  if(remotePayments||!order||order.status!=='pending')return;
  const all=read<Order[]>(ordersKey,[]),stored=all.find(o=>o.id===order.id&&o.owner===owner);
  if(!stored||stored.status!=='pending')return;
  const paid={...stored,status:'credited'};write(ordersKey,all.map(o=>o.id===paid.id?paid:o));
  setStore(s=>({...s,visitorAccounts:s.visitorAccounts?.map(v=>v.id===visitorId&&!v.ledger.some(l=>l.orderId===paid.id)?
   {...v,points:Math.round((v.points+paid.points)*10000)/10000,ledger:[{orderId:paid.id,amount:paid.points,time:new Date().toISOString()},...v.ledger]}:v)}));
  setOrder(paid);await load();
 }
 return <><button type="button" className="payment-recharge-button" onClick={()=>void show()}>{t('充值积分')}</button>
 {open&&createPortal(<div className="overlay payment-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div ref={dialog} className="modal payment-dialog" role="dialog" aria-modal="true" aria-label="充值积分">
  <div className="payment-head"><div><h2>充值积分</h2><p>{remotePayments?'选择金额和支付方式，到账后可在账户流水查看。':'演示支付 · 不会产生真实扣款'}</p></div><button type="button" className="payment-close" aria-label="关闭充值" onClick={close} disabled={busy}><X size={18}/></button></div>
  {error&&<div role="alert" className="payment-error">{error}{!state&&<button disabled={busy} onClick={()=>void show()}>重新加载</button>}</div>}
  {busy&&<p role="status">正在处理…</p>}
  {!order&&state&&<>
   {uncertain&&<div className="payment-note" role="alert"><b>上次下单结果尚未确认</b><p>{request.current&&labels[request.current.channel]} · {request.current?.customFen!==undefined?money(request.current.customFen):state.packages?.find(p=>p.id===request.current?.packageId)?.name||'原充值套餐'}</p><p>支付渠道可能已创建订单。请先重试原订单或核对订单记录，避免重复付款。</p>
    <button type="button" disabled={busy} onClick={()=>void create(true)}>重试原订单</button> <button type="button" disabled={busy} onClick={()=>{if(window.confirm('请先核对订单记录。确认放弃重试并允许创建新订单？')){request.current=null;storeAttempt(attemptKey,null);setUncertain(false);setError('')}}}>放弃重试</button></div>}
   <div className="payment-section"><h3>充值金额</h3><div className="payment-packages">{displayPackages?.map(p=><button type="button" key={p.id} disabled={busy||uncertain} aria-pressed={!customMode&&pkg===p.id} onClick={()=>{setCustomMode(false);setPkg(p.id)}}><span className="payment-option-check" aria-hidden="true">{!customMode&&pkg===p.id&&<Check size={12} strokeWidth={3}/>}</span><b>{p.name}</b><strong>{money(p.fen)}</strong><small>{p.points.toLocaleString('zh-CN')} 积分</small></button>)}
   {rules?.enabled&&<button type="button" className="payment-custom-option" disabled={busy||uncertain} aria-pressed={customMode} onClick={()=>setCustomMode(true)}><span className="payment-option-check" aria-hidden="true">{customMode&&<Check size={12} strokeWidth={3}/>}</span><b>自定义金额</b><strong><PencilLine size={17}/> 输入金额</strong><small>按平台比例兑换</small></button>}</div>
   {(state.packages?.length||0)>6&&<button type="button" className="payment-expand" aria-expanded={allPackages} onClick={()=>setAllPackages(v=>!v)}>{allPackages?'收起套餐':'查看全部套餐'}</button>}
   {customMode&&rules&&<div className="payment-custom-entry"><label>充值金额（元）<input type="text" inputMode="decimal" maxLength={9} autoFocus disabled={uncertain||busy} value={amount} onChange={e=>setAmount(e.target.value)} placeholder="请输入金额" aria-describedby="payment-custom-help" aria-invalid={!!amount&&!validCustom}/></label>
    <small id="payment-custom-help">{money(rules.minFen)} 至 {money(rules.maxFen)}，最多两位小数。每元兑换 {rules.pointsPerYuan.toLocaleString('zh-CN')} 积分，到账积分向下取整。</small>
    {!!amount&&!validCustom&&<span role="alert">请输入范围内的有效金额。</span>}</div>}</div>
   {remotePayments&&state.orders.some(o=>o.status==='pending')&&<p className="payment-note">已有待支付订单，可在下方订单记录中继续支付。创建新订单前请确认没有重复付款。</p>}
   <div className="payment-section"><h3>支付方式</h3><div className="payment-channels">{(['alipay','wechat'] as Channel[]).map(c=><button type="button" key={c} aria-pressed={!!state.channels?.[c]&&channel===c} disabled={busy||uncertain||!state.channels?.[c]} onClick={()=>setChannel(c)}><span className={'payment-channel-icon '+c} aria-hidden="true">{c==='alipay'?'支':'微'}</span>{labels[c]}<span className="payment-channel-radio" aria-hidden="true"/></button>)}</div></div>
   {!Object.values(state.channels||{}).some(Boolean)&&<p role="status">暂无可用支付渠道，请联系管理员。</p>}
   <div className="payment-actions payment-checkout-actions"><span aria-live="polite">{selectedFen>0?<><small>应付金额</small><b>{money(selectedFen)}</b><small>预计到账 {selectedPoints.toLocaleString('zh-CN')} 积分</small></>:'请选择有效充值金额'}</span><button type="button" disabled={busy} onClick={close}>取消</button><button type="button" className="primary" disabled={busy||uncertain||!selectedFen||!selectedPoints||!state.channels?.[channel]} onClick={()=>void create()}>确认充值</button></div></>}
  {order&&<div className="payment-result"><h3>{statusLabel(order.status)}</h3><p>{labels[order.channel]} · {money(order.fen)} · {order.points} 积分</p><small>订单 {order.id}</small>
   {order.status==='pending'&&<>{remotePayments&&order.expiresAt!==undefined&&now>=order.expiresAt&&<p className="payment-note">支付入口已过期，请刷新到账状态，必要时联系管理员核对。</p>}{(!order.expiresAt||now<order.expiresAt)&&order.checkout?.qr&&<><img src={order.checkout.qr} alt="微信支付二维码"/><p>请使用微信扫一扫支付。</p></>}
    {(!order.expiresAt||now<order.expiresAt)&&order.checkout?.url&&<a href={order.checkout.url} target="_blank" rel="noopener noreferrer">前往支付宝收银台 ↗</a>}
    {!remotePayments&&<button type="button" className="primary" onClick={()=>void simulate()}>模拟支付成功</button>}
    {remotePayments&&!order.checkout&&(!order.expiresAt||now<order.expiresAt)&&<button type="button" disabled={busy} onClick={()=>void resume()}>恢复支付</button>}
    {remotePayments&&<button type="button" disabled={busy} onClick={()=>void refresh()}>刷新到账状态</button>}</>}
   {remotePayments&&order.status==='credited'&&(order.refund?<p>退款申请 · {refundStatus(order.refund.status)}{order.refund.note?' · '+order.refund.note:''}</p>:refundOpen?<div><label>退款原因<textarea value={refundReason} maxLength={500} onChange={e=>setRefundReason(e.target.value)}/></label><button disabled={busy||!refundReason.trim()} onClick={()=>void requestRefund()}>提交申请</button><button onClick={()=>{setRefundOpen(false);setRefundReason('')}}>取消</button></div>:<button onClick={()=>setRefundOpen(true)}>申请退款</button>)}
   {order.status==='pending'&&order.providerState&&<p role="status">支付机构状态：{({NOTPAY:'未支付',USERPAYING:'支付中',WAIT_BUYER_PAY:'等待付款'} as Record<string,string>)[order.providerState]||order.providerState}</p>}
   {remotePayments&&order.status==='paid_pending_credit'&&<button disabled={busy} onClick={()=>void refresh()}>查询到账状态</button>}
   <button type="button" disabled={busy} onClick={()=>{if(refundOpen&&refundReason.trim()&&!window.confirm('放弃尚未提交的退款原因？'))return;setOrder(null);setError('');setRefundOpen(false);setRefundReason('')}}>{order.status==='credited'?'再次充值':'返回充值'}</button></div>}
  {!!state?.orders.length&&<details className="payment-history"><summary>充值订单记录（{state.total??state.orders.length}）</summary>{state.orders.map(o=><div key={o.id}><span>{new Date(o.created).toLocaleString('zh-CN')} · {labels[o.channel]} · {money(o.fen)}</span><b>{statusLabel(o.status)}</b><button type="button" disabled={busy} onClick={()=>void selectOrder(o)}>查看</button></div>)}{remotePayments&&state.total!==undefined&&state.orders.length<state.total&&<button disabled={busy} onClick={()=>void moreOrders()}>加载更多订单</button>}</details>}
 </div></div>,document.body)}</>;
}
export function PaymentLedgerPanel({visitorId,revision}:{visitorId:string;revision:PaymentLedger[]}){
 const [page,setPage]=useState(1),[total,setTotal]=useState(0),[rows,setRows]=useState<PaymentLedger[]>([]),[busy,setBusy]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 const [pageSize,setPageSize]=useState(20);
 useEffect(()=>{
  let live=true;setBusy(true);setError('');
  call('ledger',{page,expectedOwner:paymentOwner(visitorId)}).then(s=>{
   if(!live)return;if(s.owner!==paymentOwner(visitorId))throw Error('服务端登录身份与当前访客不一致。');
   setRows(s.ledger||[]);setTotal(s.total||0);setPageSize(s.pageSize&&s.pageSize>0?s.pageSize:20);if(s.page&&s.page!==page)setPage(s.page);
  }).catch(e=>{if(live){setError(e.message);setRows([])}}).finally(()=>{if(live)setBusy(false)});
  return()=>{live=false};
 },[visitorId,page,revision,refresh]);
 const pages=Math.max(1,Math.ceil(total/pageSize));
 return <div className="visitor-account-ledger"><div className="payment-head"><h2>{t('充值流水')}</h2><button disabled={busy} onClick={()=>setRefresh(n=>n+1)}>{t('刷新流水')}</button></div>
  {error&&<p role="alert" className="payment-error">{error}</p>}{busy&&<p role="status">{t('正在加载流水…')}</p>}
  {!busy&&!error&&(rows.length?<div className="visitor-table-wrap"><table className="visitor-ledger"><thead><tr><th>{t('时间')}</th><th>{t('渠道')}</th><th>{t('变动积分')}</th><th>{t('订单号')}</th></tr></thead><tbody>{rows.map(l=><tr key={l.id||l.orderId}><td>{new Date(l.time).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB',{hour12:false})}</td><td>{t(labels[l.channel as Channel]||l.channel)}{l.amount<0&&<small> · {t('退款冲正')}</small>}</td><td>{l.amount>0?'+':''}{l.amount.toFixed(4)}</td><td>{l.orderId}</td></tr>)}</tbody></table></div>:<p>{t('暂无充值流水。')}</p>)}
  {!error&&pages>1&&<div className="payment-pagination"><span>{getLanguage()==='zh'?`共 ${total} 条 · 第 ${page}/${pages} 页`:`${total} records · Page ${page}/${pages}`}</span><button disabled={busy||page<=1} onClick={()=>setPage(p=>p-1)}>{t('上一页')}</button><button disabled={busy||page>=pages} onClick={()=>setPage(p=>p+1)}>{t('下一页')}</button></div>}
 </div>;
}
const merchantFields:Record<Channel,[string,string,boolean][]>={
 alipay:[['PAY_ALIPAY_APP_ID','应用 App ID',false],['PAY_ALIPAY_SELLER_ID','商户账号 ID',false],['PAY_ALIPAY_PRIVATE_KEY','应用私钥（PEM）',true],['PAY_ALIPAY_PUBLIC_KEY','支付宝公钥（PEM）',true]],
 wechat:[['PAY_WECHAT_APP_ID','应用 App ID',false],['PAY_WECHAT_MCH_ID','商户号',false],['PAY_WECHAT_SERIAL','商户证书序列号',false],['PAY_WECHAT_PRIVATE_KEY','商户私钥（PEM）',true],['PAY_WECHAT_PLATFORM_SERIAL','平台证书序列号或公钥 ID',false],['PAY_WECHAT_PLATFORM_KEY','平台公钥（PEM）',true],['PAY_WECHAT_API_V3_KEY','API v3 密钥',false]]
};
function MerchantEditor({channel,configured,onClose,onSaved}:{channel:Channel;configured?:Record<string,boolean>;onClose:()=>void;onSaved:()=>Promise<void>}){
 const [fields,setFields]=useState<Record<string,string>>({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const close=()=>{if(!busy&&(!Object.values(fields).some(v=>v.trim())||window.confirm('放弃尚未保存的商户配置？')))onClose()};
 const dialog=useDialogKeyboard(true,close);
 async function save(){setBusy(true);setError('');try{await call('save-merchant',{channel,fields});setFields({});await onSaved();onClose()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return createPortal(<div className="overlay payment-overlay"><div ref={dialog} className="modal payment-dialog merchant-dialog" role="dialog" aria-modal="true" aria-label={'配置'+labels[channel]}>
  <div className="payment-head"><div><h2>配置{labels[channel]}</h2><p>仅填写需要新增或替换的字段。已保存的密钥不会回显。</p></div><button className="payment-close" aria-label="关闭配置" disabled={busy} onClick={close}><X size={18}/></button></div>
  <div className="merchant-fields">
  {merchantFields[channel].map(([key,label,pem])=><label className="payment-merchant-field" key={key}>{label} <small>{configured?.[key]?'已配置':'未配置'}</small>
   {pem?<textarea spellCheck={false} autoComplete="off" value={fields[key]||''} onChange={e=>setFields(f=>({...f,[key]:e.target.value}))} placeholder="粘贴 PEM 内容"/>:
   <input type={key.endsWith('_KEY')?'password':'text'} autoComplete="off" value={fields[key]||''} onChange={e=>setFields(f=>({...f,[key]:e.target.value}))}/>}</label>)}</div>
  {error&&<p role="alert" className="payment-error">{error}</p>}
  <div className="payment-actions"><button disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy||!Object.values(fields).some(v=>v.trim())} onClick={()=>void save()}>保存商户配置</button></div></div></div>,document.body);
}
function MerchantSetupGuide({channel,onClose}:{channel:Channel;onClose:()=>void}){
 const dialog=useDialogKeyboard(true,onClose);
 return createPortal(<div className="overlay payment-overlay"><div ref={dialog} className="modal payment-dialog merchant-dialog" role="dialog" aria-modal="true" aria-label={'配置'+labels[channel]}>
  <div className="payment-head"><div><h2>配置{labels[channel]}</h2><p>当前环境未开放在线商户配置。</p></div><button className="payment-close" aria-label="关闭配置" onClick={onClose}><X size={18}/></button></div>
  <div className="merchant-guide"><h3>服务端配置</h3><p>请由部署管理员在支付服务环境中设置以下参数。密钥仅保存在服务端。</p>
   <dl>{merchantFields[channel].map(([key,label])=><div key={key}><dt>{label}</dt><dd><code>{key}</code></dd></div>)}</dl>
   <p>如需在管理端编辑商户参数，请先部署支付服务，配置 HTTPS 的 PLATFORM_ORIGIN 和 32 字节 Base64 编码的 PAYMENT_CONFIG_KEY。支付回调也需可从公网访问。</p>
   {!remotePayments&&<p className="payment-note">当前为演示模式，配置和启用渠道不会发起真实收款。</p>}
  </div><div className="payment-actions"><button className="primary" onClick={onClose}>完成</button></div>
 </div></div>,document.body);
}
type OrderFilter={query:string;status:string};
const emptyFilter:OrderFilter={query:'',status:''};
export function PaymentAdmin({store,user}:{store:Store;user:User}){
 const allowed=canManageAdminPage(store,user,'支付与充值');
 const [tab,setTab]=useState<'channels'|'rules'|'orders'>('channels');
 const [merchant,setMerchant]=useState<Channel|null>(null),[review,setReview]=useState<Order|null>(null),[reviewNote,setReviewNote]=useState('');
 const [refundAmount,setRefundAmount]=useState('');
 const [finance,setFinance]=useState<Order|null>(null),[reference,setReference]=useState(''),[financeNote,setFinanceNote]=useState(''),[confirmed,setConfirmed]=useState(false);
 const [state,setState]=useState<State|null>(null),[draft,setDraft]=useState<Config>(initial),[error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [filter,setFilter]=useState<OrderFilter>(emptyFilter),[applied,setApplied]=useState<OrderFilter>(emptyFilter),[draftVersion,setDraftVersion]=useState<string>();
 const dirty=!!state?.config&&JSON.stringify(draft)!==JSON.stringify(state.config);
 async function load(reset=false,page=1,criteria=applied){
  setBusy(true);setError('');try{
   let s:State;
   if(remotePayments)s=await call('admin-state',{page,...criteria});
   else{
    const all=read<Order[]>(ordersKey,[]).filter(o=>(!criteria.status||o.status===criteria.status)&&(!criteria.query||[o.id,o.owner||''].join(' ').toLowerCase().includes(criteria.query.toLowerCase())));
    const current=Math.min(page,Math.max(1,Math.ceil(all.length/20)));
    s={...demoState(''),orders:all.slice((current-1)*20,current*20),page:current,pageSize:20,total:all.length};
   }
   if(!s.config)throw Error('配置不可用');setState(s);if(reset){setDraft(structuredClone({...s.config,custom:s.config.custom||defaultCustom}));setDraftVersion(s.configVersion)}return true;
  }catch(e){setError((e as Error).message);return false}finally{setBusy(false)}
 }
 useEffect(()=>{if(allowed)void load(true,1,emptyFilter)},[allowed]);
 async function save(){
  if(!dirty||busy)return;
  if(!draft.packages.length||draft.packages.some(p=>!p.name.trim()||p.name.length>40||!Number.isSafeInteger(p.fen)||p.fen<1||p.fen>10000000||!Number.isSafeInteger(p.points)||p.points<1||p.points>10000000)){setError('套餐名称不能为空，金额须为 0.01 至 100000 元，积分须为 1 至 10000000 的整数。');return}
  const c=draft.custom;
  if(!Number.isSafeInteger(c.minFen)||c.minFen<1||!Number.isSafeInteger(c.maxFen)||c.maxFen<c.minFen||c.maxFen>10000000||!Number.isSafeInteger(c.pointsPerYuan)||c.pointsPerYuan<1||c.pointsPerYuan>100000||Math.floor(c.minFen*c.pointsPerYuan/100)<1||Math.floor(c.maxFen*c.pointsPerYuan/100)>10000000){setError('请检查自定义金额范围和兑换比例，确保到账积分为 1 至 10000000。');return}
  setBusy(true);setError('');setMessage('');try{
   if(remotePayments)await call('save',{config:draft,version:draftVersion});else write(configKey,draft);
   if(await load(true,state?.page||1))setMessage('配置已保存。');
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function refreshMerchant(){
  const s=await call('admin-state',{page:state?.page||1,...applied});setState(s);
 }
 async function reconcile(id:string){
  setBusy(true);setError('');setMessage('');try{
   const r=await call('reconcile',{id});if(await load(false,state?.page||1))setMessage('核对结果：'+statusLabel(r.order?.status||'pending'));
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function retryCredit(id:string){
  setBusy(true);setError('');setMessage('');try{await call('retry-credit',{id});if(await load(false,state?.page||1))setMessage('已重试入账。')}catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function reviewRefund(decision:'forwarded'|'rejected'){
  if(!review||!reviewNote.trim())return;setBusy(true);setError('');setMessage('');try{
   await call('review-refund',{id:review.id,decision,note:reviewNote});setReview(null);setReviewNote('');
   if(await load(false,state?.page||1))setMessage('退款申请处理记录已保存。');
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 const receive=finance?.refund?.status==='forwarded';
 const reverse=finance?.refund?.status==='received'||finance?.refund?.status==='reversing';
 const canSaveFinance=confirmed&&(reverse||(/^[-A-Za-z0-9_]{3,100}$/.test(reference.trim())&&
  (receive?parseFen(refundAmount)===finance?.fen:!!financeNote.trim())));
 async function recordFinance(){
  if(!finance||!canSaveFinance)return;
  setBusy(true);setError('');setMessage('');
  try{
   const params={id:finance.id,confirmed};
   if(receive)await call('refund-receipt',{...params,reference:reference.trim(),channel:finance.channel,fen:parseFen(refundAmount)});
   else if(reverse)await call('reverse-refund',{...params,points:finance.points});
   else await call('record-refund',{...params,reference:reference.trim(),note:financeNote.trim()});
   setFinance(null);setReference('');setFinanceNote('');setConfirmed(false);setRefundAmount('');
   if(await load(false,state?.page||1))setMessage(receive?'已记录外部退款回单。':reverse?'积分冲正已确认。':'财务处理记录已登记。');
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 function applyFilter(next:OrderFilter){setApplied(next);setReview(null);setReviewNote('');setFinance(null);setReference('');setFinanceNote('');setConfirmed(false);void load(false,1,next)}
 async function restore(){if(!state?.config)return;if(dirty&&!window.confirm('放弃尚未保存的渠道和套餐修改？'))return;setMessage('');if(await load(true,state.page||1))setMessage('已重新加载保存的配置。')}
 if(!allowed)return <p role="alert">没有支付管理权限。</p>;
 const page=state?.page||1,total=state?.total??state?.orders.length??0,pages=Math.max(1,Math.ceil(total/(state?.pageSize||20)));
 return <section className="payment-admin"><header className="payment-admin-header"><div><div className="payment-eyebrow">财务管理</div><h1>支付与充值</h1><p>管理收款方式、积分兑换和充值订单。</p></div><div className="payment-environment"><ShieldCheck size={16}/>{remotePayments?'支付服务':'演示环境'}</div></header>
  {!remotePayments&&<p className="payment-demo-note">演示配置保存在当前浏览器，不会发起真实收款。</p>}
  <nav className="payment-admin-nav" aria-label="支付管理分区">{([['channels','收款方式',Wallet],['rules','充值设置',Settings2],['orders','充值订单',ReceiptText]] as const).map(([key,label,Icon])=><button type="button" key={key} aria-current={tab===key?'page':undefined} onClick={()=>{setTab(key);setError('');setMessage('')}}><Icon size={17}/>{label}</button>)}</nav>
  {error&&<div role="alert" className="payment-error">{error}{!state&&<button disabled={busy} onClick={()=>void load(true,1,emptyFilter)}>重新加载</button>}</div>}
  {message&&<p role="status">{message}</p>}
  {!state&&busy&&<p role="status">正在加载支付配置…</p>}
  {state&&<>
   {tab==='channels'&&<article className="payment-channel-panel"><div className="payment-section-heading"><div><h2>收款方式</h2><p>配置商户信息，并控制访客可用的支付方式。</p></div></div>
    <div className="payment-provider-grid">{(['alipay','wechat'] as Channel[]).map(c=><div className="payment-provider" key={c}>
     <div className="payment-provider-top"><span className={'payment-provider-icon '+c}>{c==='alipay'?<CreditCard size={23}/>:<Wallet size={23}/>}</span><span className={'payment-provider-status '+(remotePayments&&state.configured?.[c]?'configured':'')}>{!remotePayments?'演示渠道':state.configured?.[c]?'已配置':'待配置'}</span></div>
     <h3>{labels[c]}</h3><p>{c==='alipay'?'支付宝商户收款':'微信商户收款'}</p>
     <div className="payment-provider-actions"><button type="button" disabled={busy} onClick={()=>setMerchant(c)}>配置收款方式</button><label><input type="checkbox" aria-label={labels[c]+'启用'} disabled={busy} checked={draft.channels[c]} onChange={e=>setDraft(d=>({...d,channels:{...d.channels,[c]:e.target.checked}}))}/> 启用</label></div>
    </div>)}</div>
    {remotePayments&&!state.ready&&<p role="status" className="payment-note">支付基础设施尚未就绪，真实充值不可用。请联系部署管理员。</p>}
   </article>}
   {merchant&&(remotePayments&&state.credentialEditing?<MerchantEditor key={merchant} channel={merchant} configured={state.credentialStatus} onClose={()=>setMerchant(null)} onSaved={refreshMerchant}/>:<MerchantSetupGuide channel={merchant} onClose={()=>setMerchant(null)}/>)}
   {tab==='rules'&&<><article><h2>自定义充值</h2><p>设置访客输入的金额范围和积分兑换比例。</p>
    <label className="payment-custom-toggle"><input type="checkbox" checked={draft.custom.enabled} disabled={busy} onChange={e=>setDraft(d=>({...d,custom:{...d.custom,enabled:e.target.checked}}))}/> 允许自定义金额</label>
    <div className="payment-custom-settings">
     {(['minFen','maxFen'] as const).map((key,i)=><label key={key}>{i?'最高金额（元）':'最低金额（元）'}<MoneyField disabled={busy||!draft.custom.enabled} value={draft.custom[key]} onChange={value=>setDraft(d=>({...d,custom:{...d.custom,[key]:value}}))}/></label>)}
     <label>每元兑换积分<input type="number" min="1" max="100000" step="1" disabled={busy||!draft.custom.enabled} value={draft.custom.pointsPerYuan||''} onChange={e=>setDraft(d=>({...d,custom:{...d.custom,pointsPerYuan:Number(e.target.value)}}))}/></label>
    </div>
   </article>
   <article><h2>快捷充值套餐</h2><p>金额以人民币元输入，积分为整数。已创建订单保留下单时的价格。</p>
    {draft.packages.map((p,i)=><div className="payment-package-edit" key={p.id}>
     <label>套餐名称<input value={p.name} maxLength={40} disabled={busy} onChange={e=>setDraft(d=>({...d,packages:d.packages.map((v,j)=>j===i?{...v,name:e.target.value}:v)}))}/></label>
     <label>金额（元）<MoneyField disabled={busy} value={p.fen} onChange={value=>setDraft(d=>({...d,packages:d.packages.map((v,j)=>j===i?{...v,fen:value}:v)}))}/></label>
     <label>积分<input type="number" min="1" max="10000000" step="1" disabled={busy} value={p.points||''} onChange={e=>setDraft(d=>({...d,packages:d.packages.map((v,j)=>j===i?{...v,points:Number(e.target.value)}:v)}))}/></label>
     <button disabled={busy||draft.packages.length<=1} aria-label={'移除套餐 '+p.name} onClick={()=>setDraft(d=>({...d,packages:d.packages.filter((_,j)=>j!==i)}))}>移除</button></div>)}
    <button disabled={busy||draft.packages.length>=20} onClick={()=>setDraft(d=>({...d,packages:[...d.packages,{id:uid(),name:'新套餐',fen:1000,points:1000}]}))}>添加套餐</button>
   </article></>}
   {dirty&&<div className="payment-actions payment-config-actions"><span role="status">有未保存的配置</span><button disabled={busy} onClick={()=>void restore()}>放弃修改</button><button className="primary" disabled={busy} onClick={()=>void save()}>保存配置</button></div>}
   {tab==='orders'&&<><article className="payment-orders-panel">
    <div className="payment-orders-heading">
     <div className="payment-orders-title"><span className="payment-orders-icon"><ReceiptText size={21}/></span><div><h2>{t('充值订单')}</h2><p>{t('查询充值支付状态，处理入账与退款申请。')}</p></div></div>
     <button type="button" className="payment-orders-refresh" disabled={busy} onClick={()=>{setMessage('');void load(false,page)}}><RefreshCw size={15} className={busy?'payment-orders-spinning':''}/>{t('刷新订单')}</button>
    </div>
    <form className="payment-orders-filter" onSubmit={e=>{e.preventDefault();applyFilter({...filter,query:filter.query.trim()})}}>
     <label>{t('订单号或账户')}<span className="payment-orders-search"><Search size={16}/><input placeholder={t('输入订单号或账户')} maxLength={100} value={filter.query} onChange={e=>setFilter(f=>({...f,query:e.target.value}))}/></span></label>
     <label>{t('订单状态')}<select value={filter.status} onChange={e=>setFilter(f=>({...f,status:e.target.value}))}><option value="">{t('全部状态')}</option>{['pending','credited','paid_pending_credit','creation_failed','closed','review_required'].map(v=><option key={v} value={v}>{t(statusLabel(v))}</option>)}</select></label>
     <div className="payment-orders-filter-actions"><button disabled={busy} className="primary">{t('查询')}</button>{(filter.query||filter.status||applied.query||applied.status)&&<button type="button" disabled={busy} onClick={()=>{setFilter(emptyFilter);applyFilter(emptyFilter)}}>{t('重置')}</button>}</div>
    </form>
    <div className="payment-orders-results" aria-busy={busy}>
     <div className="payment-orders-results-head"><h3>{t('订单列表')}</h3><span>{getLanguage()==='zh'? `共 ${total} 笔` : `${total} orders`}</span></div>
     {state.orders.length?<div className="payment-table payment-orders-table"><table><thead><tr>{['订单 / 时间','账户','渠道','金额','积分','状态','退款申请'].map(v=><th key={v}>{t(v)}</th>)}</tr></thead><tbody>{state.orders.map(o=><tr key={o.id}>
      <td><strong>{o.id}</strong><small>{new Date(o.created).toLocaleString(getLanguage()==='zh'?'zh-CN':'en-GB',{hour12:false})}</small></td><td>{o.owner||'—'}</td><td>{t(labels[o.channel])}</td><td>{getLanguage()==='zh'?money(o.fen):'¥'+(o.fen/100).toFixed(2)}</td><td>{o.points.toLocaleString()}</td>
      <td><span className={'payment-order-status status-'+o.status}>{t(statusLabel(o.status))}</span>{remotePayments&&['pending','creation_failed'].includes(o.status)&&<button disabled={busy} onClick={()=>void reconcile(o.id)}>{t('核对支付')}</button>}{remotePayments&&o.status==='paid_pending_credit'&&<button disabled={busy} onClick={()=>void retryCredit(o.id)}>{t('重试入账')}</button>}</td>
      <td>{o.refund?t(refundStatus(o.refund.status)):'—'}{remotePayments&&o.refund?.status==='requested'&&<button disabled={busy} onClick={()=>{setReview(o);setReviewNote('');setFinance(null)}}>{t('审核')}</button>}{remotePayments&&state.canRecordFinance&&financeAction(o.refund?.status)&&<button disabled={busy} onClick={()=>{setFinance(o);setReview(null);setReference('');setFinanceNote('');setRefundAmount('');setConfirmed(false)}}>{t(financeAction(o.refund?.status))}</button>}{o.external&&<small>{t('外部退款回单')} {o.external.reference}</small>}{o.refund?.status==='recorded'&&!o.external&&state.canRecordFinance&&<small>{t('历史登记，需另核对回单与积分')}</small>}{o.finance&&<small>{t('凭证')} {o.finance.reference}</small>}</td>
     </tr>)}</tbody></table></div>:<div className="payment-orders-empty" role="status"><span><Inbox size={23}/></span><strong>{t(applied.query||applied.status?'没有匹配的订单':'暂无充值订单')}</strong><p>{t(applied.query||applied.status?'请调整筛选条件后重试。':'用户发起充值后，订单会显示在这里。')}</p></div>}
     {total>0&&<div className="payment-pagination"><span>{getLanguage()==='zh'? `第 ${page}/${pages} 页` : `Page ${page}/${pages}`}</span>{pages>1&&<><button disabled={busy||page<=1} onClick={()=>void load(false,page-1)}>{t('上一页')}</button><button disabled={busy||page>=pages} onClick={()=>void load(false,page+1)}>{t('下一页')}</button></>}</div>}
    </div>
    {review&&<div className="payment-result"><h3>审核退款申请</h3><p>订单 {review.id} · {review.refund?.reason}</p><p>处理说明仅供管理人员查看。转交后由财务在线下核对支付和钱包账本。</p><label>处理说明<textarea value={reviewNote} maxLength={500} onChange={e=>setReviewNote(e.target.value)}/></label><div className="payment-actions"><button disabled={busy} onClick={()=>{setReview(null);setReviewNote('')}}>取消</button><button disabled={busy||!reviewNote.trim()} onClick={()=>void reviewRefund('rejected')}>拒绝</button><button className="primary" disabled={busy||!reviewNote.trim()} onClick={()=>void reviewRefund('forwarded')}>转交财务</button></div></div>}
    {finance&&<div className="payment-result">
     <h3>{t(financeAction(finance.refund?.status))}</h3>
     <p>{finance.id} · {t(labels[finance.channel])} · {money(finance.fen)} · {finance.points} {t('积分')}</p>
     <p>{finance.owner} · {t('渠道支付交易号')} {finance.paymentReference}</p>
     {finance.external&&<p>{t('外部退款回单')} {finance.external.reference}</p>}
     {receive?<><p>{t('请先在支付渠道核验全额退款。登记回单不会发起渠道退款或扣减积分。')}</p>
      <label className="payment-merchant-field">{t('渠道退款回单编号')}<input value={reference} maxLength={100} onChange={e=>setReference(e.target.value)}/></label>
      <label className="payment-merchant-field">{t('退款金额（元）')}<input type="text" inputMode="decimal" value={refundAmount} onChange={e=>setRefundAmount(e.target.value)}/></label>
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {t('已核实原渠道全额退款回单')}</label></>:
     reverse?<><p>{t('本操作从原账户扣回本单全部积分。重复确认同一笔冲正不会再次扣款。')}</p>
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {t('已核对原账户和待冲正积分')}</label></>:
     <><label className="payment-merchant-field">财务凭证编号<input value={reference} maxLength={100} onChange={e=>setReference(e.target.value)}/></label>
      <label className="payment-merchant-field">处理说明<textarea value={financeNote} maxLength={500} onChange={e=>setFinanceNote(e.target.value)}/></label>
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> 已核对外部退款结果和钱包账本</label></>}
     <div className="payment-actions"><button disabled={busy} onClick={()=>setFinance(null)}>取消</button>
      <button className="primary" disabled={busy||!canSaveFinance} onClick={()=>void recordFinance()}>{t(receive?'保存退款回单':reverse?'确认积分冲正':'保存财务记录')}</button></div></div>}
   </article>
   {!!state.audit?.length&&<article><details className="payment-audit"><summary>最近操作记录</summary><div className="payment-table"><table><thead><tr><th>时间</th><th>操作人</th><th>操作</th></tr></thead><tbody>{state.audit.map((a,i)=><tr key={i}><td>{new Date(a.time).toLocaleString('zh-CN')}</td><td>{a.actor}</td><td>{a.event}</td></tr>)}</tbody></table></div></details></article>}</>}
  </>}
 </section>;
}
