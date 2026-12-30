import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,RefreshCw,Share2,Store,X} from 'lucide-react';
import {translate as tr,useLanguage} from './i18n';
import {VisitorLanguageSelect} from './language-switch';
import {schoolLoginPath,schoolSession} from './school-session';
import {MarketOperations,MarketVisitorLogin} from './market-operations';
import {MarketOpenGrants} from './market-open-grants';
import {Ask,ServiceCall,taskLabels,type MarketRead} from './market-conversation';
import {Earnings,Publications,ServiceSummary,versionKey} from './market-publication';
import {finishMarketAttempt,marketRequest,MarketError,pendingMarketAttempt,reserveMarketAttempt,
 type Attempt,type MarketActor,type MarketCommand,type MarketProduct,type MarketState} from './service-market-client';
import type {Share} from './service-market-route';
import './service-market.css';

const tabs={catalog:'服务市场',calls:'服务记录',mine:'我的服务',earnings:'服务收益',
 reviews:'商品审核',open:'应用授权',ops:'服务运营'};
type Tab=keyof typeof tabs;
type Props={admin?:boolean;standalone?:boolean;share?:Share;actorId?:string;initial?:Tab;close?:()=>void};
type Selection=Share&{taskId?:string};
type Page={state:MarketState;item?:MarketProduct;visitor:boolean};
const access=[401,403,404,410];
const api=(visitor:boolean)=>visitor?'/api/market/public':'/api/market';
const canReview=(a?:MarketActor)=>a?.permissions.includes('products:manage');
const canManage=(a?:MarketActor)=>a?.permissions.some(p=>['products:manage','products:operate','ops:read','credits:manage'].includes(p));
const scopeFor=(a?:MarketActor)=>JSON.stringify(['market',a?.role,a?.sub]);

async function readPage(props:Props,target:Selection|undefined,signal:AbortSignal):Promise<Page>{
 let visitor=false;
 if(props.standalone&&schoolSession){
  const status=await schoolSession.check(signal);
  if(status==='changed')throw new MarketError(401,tr('登录身份已更改，请刷新页面。'));
  visitor=status==='anonymous';
 }
 if(visitor&&props.admin)throw new MarketError(401,tr('请先登录校园账号。'));
 const load=()=>marketRequest({action:'state'},api(visitor),signal);
 let state:MarketState;
 try{state=await load()}
 catch(e){
  if(!props.standalone||props.admin||schoolSession||!(e instanceof MarketError&&e.status===401))throw e;
  visitor=true;state=await load();
 }
 if(visitor){
  const {actor}=await marketRequest({action:'me'},'/api/market/visitor',signal);
  if(state.actor?.sub!==(actor?.sub??undefined))throw new MarketError(401,tr('登录身份已更改，请刷新页面。'));
  state.actor=actor??undefined;
 }
 if(props.actorId&&props.actorId!==state.actor?.sub)throw new MarketError(403,tr('市场账号与工作台不一致，请重新登录。'));
 if(props.admin&&!canManage(state.actor))throw new MarketError(403,tr('当前账号没有市场管理权限。'));
 if(![state.items,state.mine,state.reviews,state.calls,state.models,state.avatars,state.earnings].every(Array.isArray))
  throw new MarketError(502,tr('服务响应无效'));
 let item:MarketProduct|undefined;
 if(target){
  try{
   const data=await marketRequest({action:'detail',id:target.id,version:target.version,actorId:state.actor?.sub},api(visitor),signal);
   if(data.item?.state==='live'&&versionKey(data.item)===versionKey(target))item=data.item;
  }catch(e){
   if(!(e instanceof MarketError&&access.includes(e.status)&&e.status!==401))throw e;
  }
 }
 return {visitor,state,item};
}

export default function ServiceMarket(props:Props){
 useLanguage();
 const {standalone,admin,share,close,actorId}=props;
 const [target,select]=useState<Selection|undefined>(share);
 const [snapshot,set]=useState<Page>();
 const [issue,report]=useState('');
 const [refresh,tick]=useState(0);
 const reload=useCallback(()=>tick(v=>v+1),[]);
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  const node=dialog.current;
  if(node&&!node.open)node.showModal();
  return ()=>node?.close();
 },[]);
 useEffect(()=>{
  const controller=new AbortController();
  let read:AbortController|undefined;
  let timer:number|undefined;
  function stop(){
   read?.abort();window.clearTimeout(timer);set(undefined);
  }
  async function update(){
   read?.abort();window.clearTimeout(timer);
   if(document.hidden||!navigator.onLine){
    stop();report(tr('连接中断，恢复后将重新核对授权。'));return;
   }
   read=new AbortController();
   const signal=AbortSignal.any([read.signal,controller.signal]);
   try{
    const page=await readPage({standalone,admin,actorId},target,signal);
    signal.throwIfAborted();
    set(page);report('');
   }catch(e){
    if(signal.aborted)return;
    set(undefined);report(e instanceof MarketError?e.message:tr('无法读取服务市场，请检查网络后重试。'));
   }
   timer=window.setTimeout(update,15000);
  }
  for(const event of ['online','offline','focus','pageshow'])window.addEventListener(event,update,{signal:controller.signal});
  window.addEventListener('pagehide',stop,{signal:controller.signal});
  document.addEventListener('visibilitychange',update,{signal:controller.signal});
  void update();
  return ()=>{controller.abort();read?.abort();window.clearTimeout(timer)};
 },[standalone,admin,actorId,target,refresh]);
 const navigate=(selection?:Selection)=>{
  // Keep public bookmarks pinned to the exact approved version.
  if(standalone&&!admin)window.history.replaceState(null,'',selection?linkTo(selection):'/?market');
  select(selection);
 };
 const content=<section className="sm">
  <div className="sm-row sm-head">
   <Store aria-hidden="true"/><h2>{admin?'服务市场管理':'服务市场'}</h2>
   {standalone&&<><a href="/">返回工作台</a><VisitorLanguageSelect/></>}
   {snapshot?.state.actor&&<small>{snapshot.state.actor.role} · {snapshot.state.actor.sub}</small>}
   <button onClick={reload} aria-label="刷新服务市场"><RefreshCw size={16}/>刷新</button>
   {close&&<button onClick={close} aria-label="关闭服务市场"><X size={16}/></button>}
  </div>
  {snapshot?<ActiveMarket key={JSON.stringify([scopeFor(snapshot.state.actor),snapshot.state.actor?.permissions])} page={snapshot} target={target} select={navigate}
   reset={()=>set(undefined)} reload={reload} initial={props.initial} admin={admin}/>:
   issue?<div className="sm-stack"><p role="alert">{issue}</p>
    {schoolSession&&!schoolSession.active&&<a href={schoolLoginPath(location)}>使用学校账号登录</a>}
   </div>:<p role="status">正在核对市场授权…</p>}
 </section>;
 if(close)return <dialog ref={dialog} className="sm-dialog" aria-label="服务市场" onCancel={close}>{content}</dialog>;
 return standalone?<main className="sm-page">{content}</main>:content;
}

const linkTo=(item:Share)=>'/?'+new URLSearchParams({service:item.id,version:String(item.version)});
function ShareLink({item}:{item:MarketProduct}){
 const value=new URL(linkTo(item),location.origin).href;
 const [copied,set]=useState(false);
 return <div className="sm-row">
  <input aria-label="版本分享链接" readOnly value={value} onFocus={e=>e.currentTarget.select()}/>
  <button onClick={async()=>{try{await navigator.clipboard.writeText(value);set(true)}
   catch{window.alert('请选中链接并手动复制。')}}}><Share2 size={16}/>{copied?'已复制':'复制链接'}</button>
 </div>;
}

function VisitorBalance({request}:{request:MarketRead}){
 const [wallet,set]=useState<{points:number;held:boolean}>();
 const [busy,lock]=useState(false),[error,report]=useState('');
 async function check(){
  lock(true);report('');set(undefined);
  try{set(await request({action:'balance'}))}
  catch{report(tr('无法读取访客余额，请稍后重试。'))}
  finally{lock(false)}
 }
 return <>
  <button disabled={busy} onClick={check}>查询访客余额</button>
  {wallet&&<strong role="status">{wallet.points} 积分 {wallet.held?'部分积分正由任务占用。':''}</strong>}
  {error&&<small role="alert">{error}</small>}
  <small>访客积分由学校管理员授权发放，独立于原访客账户。</small>
 </>;
}

function ActiveMarket({page,target,select,reload,reset,initial,admin}:{
 page:Page;target?:Selection;select:(s?:Selection)=>void;reload:()=>void;reset:()=>void;initial?:Tab;admin?:boolean;
}){
 const {state,visitor}=page;
 const actor=state.actor,sub=actor?.sub;
 const review=canReview(actor);
 const author=actor&&['教师端','学生端'].includes(actor.role);
 const allowed:Tab[]=[];
 if(!admin)allowed.push('catalog');
 if(!admin&&(author||visitor&&actor))allowed.push('calls');
 if(!admin&&author)allowed.push('mine');
 if(review)allowed.push('reviews');
 if(author||actor?.permissions.includes('credits:manage'))allowed.push('earnings');
 if(!admin&&author)allowed.push('open');
 if(actor)allowed.push('ops');
 const [chosen,switchTab]=useState<Tab>(initial??allowed[0]);
 const tab=allowed.includes(chosen)?chosen:allowed[0];
 const [query,search]=useState('');
 const [notice,say]=useState('');
 const [pending,remember]=useState<Attempt>();
 const [ready,prepared]=useState(false);
 const [sending,lock]=useState(false);
 const flight=useRef(false);
 const scope=scopeFor(actor);
 const request=useCallback((body:Record<string,unknown>,signal?:AbortSignal)=>
  marketRequest({...body,actorId:sub},api(visitor),signal),[sub,visitor]);
 useEffect(()=>{
  if(!sub)return;
  let current=true;
  void pendingMarketAttempt(scope).then(row=>{if(current){remember(row);prepared(true)}})
   .catch(()=>say(tr('无法保存请求编号，已暂停提交。')));
  return ()=>{current=false};
 },[scope,sub]);
 const busy=!ready||sending||!!pending;
 async function send(command:MarketCommand,retry=false){
  if(!sub||flight.current||!ready||(!retry&&pending))return false;
  flight.current=true;lock(true);say('');
  const attempt=retry?pending!:{...command,requestId:crypto.randomUUID(),actorId:sub};
  try{
   if(!await reserveMarketAttempt(scope,attempt)){
    remember(await pendingMarketAttempt(scope));say(tr('其他页面已有待核对请求，请刷新。'));return false;
   }
   remember(attempt);
   let receipt;
   try{
    receipt=await request(attempt);
    if(attempt.action==='invoke'&&(!receipt.taskId||receipt.requestId!==attempt.requestId))throw new Error();
   }catch(error){
    if(error instanceof MarketError&&error.status<500&&![408,429].includes(error.status)){
     await finishMarketAttempt(scope,attempt.requestId);
     remember(undefined);say(error.message);
     if(access.includes(error.status))reset();
    }else say(tr('提交结果待确认，请用原编号重试。'));
    reload();return false;
   }
   await finishMarketAttempt(scope,attempt.requestId);
   remember(undefined);say(tr('已收到服务端回执。'));
   if(attempt.action==='invoke')select({id:receipt.id,version:receipt.version,taskId:receipt.taskId});
   reload();return true;
  }catch{
   say(tr('无法保存请求编号，已暂停提交。'));prepared(false);return false;
  }finally{flight.current=false;lock(false)}
 }
 const item=target&&page.item&&versionKey(target)===versionKey(page.item)?page.item:undefined;
 const mayInvoke=author||visitor&&actor?.permissions.includes('invoke');
 const recorded=pending?.action==='invoke'?state.calls.find(c=>c.requestId===pending.requestId):undefined;
 async function resumeRecorded(){
  if(!recorded||!pending||flight.current)return;
  try{
   await finishMarketAttempt(scope,pending.requestId);
   remember(undefined);say('');
   select({id:recorded.id,version:recorded.version,taskId:recorded.taskId});
  }catch{say(tr('无法保存请求编号，已暂停提交。'))}
 }
 const results=state.items.filter(p=>[p.name,p.description,p.avatarName,p.model].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const leave=()=>{say('');select()};
 return <div className="sm-stack">
  {visitor&&<div className="sm-row">
   {schoolSession&&<a href={schoolLoginPath(location)}>使用学校账号登录</a>}
   {actor?<><VisitorBalance request={request}/><button onClick={async()=>{
    try{await marketRequest({action:'logout'},'/api/market/visitor');reset();reload()}
    catch{say(tr('未能确认退出，请重试。'))}
   }}>退出访客账号</button></>:<MarketVisitorLogin onSuccess={()=>{reset();reload()}}/>}
  </div>}
  {!target?<div className="sm-row sm-tabs" role="group" aria-label="市场导航">
   {allowed.map(key=><button key={key} onClick={()=>{switchTab(key);say('')}} aria-pressed={key===tab}>{tr(tabs[key])}</button>)}
  </div>:<div><button onClick={leave}><ArrowLeft size={16}/>返回列表</button></div>}
  {notice&&<p role="status">{notice}</p>}
  {state.paused&&<p role="status">市场已暂停发布和调用，仍可下架服务或撤销授权。</p>}
  {pending&&!sending&&<div className="sm-box sm-row">
   <strong>待核对请求</strong><code>{pending.requestId}</code>
   {recorded&&<button className="sm-primary" onClick={resumeRecorded}>查看已有回执</button>}
   <button disabled={!ready} onClick={()=>void send(pending,true)}>按原内容重试</button>
  </div>}
  {target?item?<div className="sm-stack" key={versionKey(item)}>
   <article className="sm-box sm-stack"><ServiceSummary item={item}/><ShareLink item={item}/></article>
   {target.taskId&&mayInvoke?<ServiceCall key={target.taskId} item={item} request={request} send={send} busy={busy}
    taskId={target.taskId} calls={state.calls} reload={reload}/>:mayInvoke?<Ask item={item} send={send} busy={busy}/>:
    <p>{actor?'当前账号没有调用权限。':'登录并获得调用权限后即可使用此服务。'}</p>}
   {author&&item.allowOpen&&<MarketOpenGrants key={sub+versionKey(item)} request={request} id={item.id} version={item.version}/>}
   {actor&&<MarketOperations actor={actor} service={item} visitor={visitor} request={request} send={send} busy={busy}/>}
  </div>:<p role="alert">服务已下架、版本已变更或当前账号无权查看。</p>:<>
   {tab==='catalog'&&<>
    <input type="search" aria-label="搜索服务" placeholder="搜索服务、分身或模型" value={query} onChange={e=>search(e.target.value)}/>
    {!results.length&&<p>暂无匹配的可用服务</p>}
    <div className="sm-grid">{results.map(p=><article className="sm-box sm-stack" key={versionKey(p)}>
     <ServiceSummary item={p}/>
     <div><button className="sm-primary" onClick={()=>select({id:p.id,version:p.version})}>查看服务</button></div>
    </article>)}</div>
   </>}
   {tab==='calls'&&(!state.calls.length?<p>暂无服务记录</p>:state.calls.map(call=>
    <article key={call.taskId} className="sm-box sm-stack">
     <strong>{call.question}</strong><small>请求编号 {call.requestId}</small>
     <div className="sm-row"><span>{tr(taskLabels[call.status])}</span>{call.points!=null&&<span>{call.points} 积分</span>}
      <button onClick={()=>select({id:call.id,version:call.version,taskId:call.taskId})}>查看会话与回执</button>
     </div>
    </article>))}
   {(tab==='mine'||tab==='reviews')&&<Publications key={tab} state={state} review={tab==='reviews'} busy={busy}
    send={send} open={p=>select({id:p.id,version:p.version})}/>}
   {tab==='earnings'&&<Earnings state={state} send={send} busy={busy}/>}
   {tab==='open'&&<MarketOpenGrants key={sub} request={request}/>}
   {tab==='ops'&&actor&&<MarketOperations actor={actor} visitor={visitor} request={request} send={send} busy={busy}/>}
  </>}
 </div>;
}
