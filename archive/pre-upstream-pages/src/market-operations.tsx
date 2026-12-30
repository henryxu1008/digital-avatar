import {useEffect,useState} from 'react';
import {translate as tr} from './i18n';
import {marketRequest,type MarketActor,type MarketProduct} from './service-market-client';
import {taskLabels,type MarketRead} from './market-conversation';
import type {SendMarketCommand} from './market-publication';
import type {CommerceLab} from './commerce-lab';
import './market-operations.css';

const names:Record<string,string>={
 lead:'咨询留资',review:'服务评价',work:'买家作品',training:'实训订单',announcement:'公告',ticket:'工单',appeal:'申诉',
 pending:'待审核',published:'已发布',rejected:'已驳回',withdrawn:'已撤回',open:'待受理',following:'跟进中',closed:'已关闭',
 quoted:'待确认',running:'履约中',delivered:'已交付',refunded:'已退款',publish:'审核通过',reject:'驳回',
 withdraw:'撤回',reply:'补充说明',follow:'跟进',close:'办结',confirm:'确认模拟扣款',settle:'实训结算',
 browse:'浏览',leadScope:'留资',invoke:'调用'
};
const label=(key:string)=>tr(names[key]||key);
const date=(time:string)=>new Date(time).toLocaleString();
const failure=(e:unknown)=>e instanceof Error?e.message:tr('无法加载运营记录。');
type Props={actor?:MarketActor;visitor:boolean;service?:MarketProduct;send:SendMarketCommand;request:MarketRead;busy:boolean};
type Write={send:SendMarketCommand;busy:boolean};
type Call={taskId:string;status:keyof typeof taskLabels;createdAt:string};
type Item={id:string;revision:number;kind:string;body:string;status:string;updatedAt:string;stars?:number;
 actions:string[];productId?:string;version?:number;mine?:boolean;public?:boolean;taskId?:string;lab?:CommerceLab};
type Entry={action:string;revision:number;note:string;createdAt:string;state:string;mine:boolean};
type Visitor={id:string;revision:number;permissions:string[];reason?:string};
type Sample={sampledAt:string;blocked:number;uncertain:number;delivery:number;overdue:number;acknowledgement?:string};
type Data={items?:Item[];visitors?:Visitor[];samples?:Sample[];calls?:Call[];more:boolean;
 report?:{leads:number;closed:number;calls:number;completed:number;authorUnits:string|null}};

export function MarketVisitorLogin({onSuccess}:{onSuccess:(actor:MarketActor)=>void}){
 const [contact,setContact]=useState(''),[code,setCode]=useState(''),[notice,say]=useState(''),[busy,lock]=useState(false);
 async function verify(check:boolean){
  if(busy)return;
  lock(true);
  try{
   const data=await marketRequest(check?{action:'check',contact,code}:{action:'send',contact},'/api/market/visitor');
   if(check)onSuccess(data.actor);
   else say(tr('验证码已发送。'));
  }catch(e){say(failure(e))}finally{lock(false)}
 }
 return <details className="market-ops">
  <summary>访客登录</summary>
  <form className="sm-row" onSubmit={e=>{e.preventDefault();void verify(true)}}>
   <label>手机号或邮箱<input required autoComplete="username" value={contact} onChange={e=>{setContact(e.target.value);setCode('')}}/></label>
   <button type="button" disabled={busy||!contact.trim()} onClick={()=>void verify(false)}>发送验证码</button>
   <label>验证码<input required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label>
   <button disabled={busy}>验证并登录</button>
  </form>
  <small role="status">{notice}</small>
 </details>;
}

function Calls({items,value,change}:{items:Call[];value:string;change:(id:string)=>void}){
 return <label>服务记录<select required value={value} onChange={e=>change(e.target.value)}>
  <option value="">请选择服务记录</option>
  {items.map(c=><option key={c.taskId} value={c.taskId}>{date(c.createdAt)} · {tr(taskLabels[c.status])} · {c.taskId.slice(0,8)}</option>)}
 </select></label>;
}

function Create({actor,visitor,service,calls,send,busy}:Props&{actor:MarketActor;calls:Call[]}){
 const [kind,choose]=useState(''),[body,write]=useState(''),[taskId,task]=useState(''),[stars,rate]=useState(5),[price,setPrice]=useState(1);
 const lead=!visitor||actor.permissions.includes('lead'),invoke=!visitor||actor.permissions.includes('invoke');
 const completed=calls.filter(c=>c.status==='completed');
 const kinds=service?[
  ...(lead?['lead']:[]),
  ...(invoke&&completed.length&&service.ownerId!==actor.sub?['review','work']:[]),
  ...(invoke?['training']:[])
 ]:[...(lead?['ticket','appeal']:[]),...(actor.permissions.includes('products:operate')?['announcement']:[])];
 const reference=kind==='review'||kind==='work';
 if(!kinds.length)return null;
 async function submit(){
  const ok=await send({action:'ops-open',kind,...(service?{productId:service.id,version:service.version}:{}),
   ...(reference?{taskId}:{}),...(kind==='review'?{stars}:{}),...(kind==='training'?{priceUnits:Math.round(price*10000)}:{body})});
  if(ok){choose('');write('');task('')}
 }
 return <div className="sm-stack">
  <div className="sm-row">{kinds.map(k=><button key={k} aria-pressed={kind===k} onClick={()=>{choose(kind===k?'':k);task('');write('')}}>{label(k)}</button>)}</div>
  {kinds.includes(kind)&&<form className="sm-stack sm-box" onSubmit={e=>{e.preventDefault();void submit()}}>
   {reference&&<Calls items={completed} value={taskId} change={task}/>}
   {kind==='review'&&<label>评分<select value={stars} onChange={e=>rate(Number(e.target.value))}>
    {[5,4,3,2,1].map(v=><option key={v} value={v}>{'★'.repeat(v)}</option>)}
   </select></label>}
   {kind==='lead'&&<small>请留下需求，服务方将通过此记录回复。请勿填写个人联系方式。</small>}
   {kind==='work'&&<small>从服务交付原文中摘录可公开的片段，审核通过后展示。</small>}
   {kind==='announcement'&&<small>公告由另一位运营人员审核后发布。</small>}
   {kind==='training'?<>
    <small>用本版本练习报价，确认时关联已有服务记录。实训不发起新调用，不动用真实积分。</small>
    <label>模拟报价<input type="number" required step="0.0001" min="0.0001" max="100" value={price} onChange={e=>setPrice(Number(e.target.value))}/></label>
   </>:<label>{label(kind)}<textarea required rows={3} value={body} maxLength={2000} onChange={e=>write(e.target.value)}/></label>}
   <div><button disabled={busy}>{kind==='training'?'生成模拟订单':'提交'}</button></div>
  </form>}
 </div>;
}

function History({id,request}:{id:string;request:MarketRead}){
 const [events,set]=useState<Entry[]>(),[offset,page]=useState(0),[more,next]=useState(false),[issue,report]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  request({action:'ops-history',id,offset},controller.signal).then(data=>{
   if(!controller.signal.aborted){set(data.events);next(data.more);report('')}
  }).catch(e=>{if(!controller.signal.aborted){set(undefined);report(failure(e))}});
  return ()=>controller.abort();
 },[id,offset,request]);
 return <div className="sm-stack">
  {issue&&<p role="alert">{issue}</p>}
  {events?.map(e=><div key={e.revision}>
   <small>{date(e.createdAt)} · {e.mine?'我':'对方'} · {label(e.action)} · {label(e.state)}</small>
   {e.note&&<p>{e.note}</p>}
  </div>)}
  <Pager {...{offset,more,page}}/>
 </div>;
}
function Case({item,send,busy,request,calls,detail}:Write&{item:Item;request:MarketRead;calls:Call[];detail:boolean}){
 const [note,write]=useState(''),[expanded,toggle]=useState(false),[taskId,task]=useState('');
 const {kind,actions,lab}=item;
 const notes=actions.some(k=>['reject','follow','close','reply'].includes(k)),confirm=actions.includes('confirm');
 return <article className="sm-box sm-stack">
  <div className="sm-row">
   <strong>{label(kind)}</strong>
   <span className="sm-badge">{label(item.status)}</span>
   {item.stars&&<span className="market-stars">{'★'.repeat(item.stars)}</span>}
   {item.mine&&<small>我的</small>}
   <small>{date(item.updatedAt)}</small>
  </div>
  {!detail&&item.productId&&<small>{item.productId} · v{item.version}</small>}
  <p>{item.body}</p>
  {lab&&<>
   <small>模拟报价 {lab.orders[0].amount/10000} · 模拟余额 {lab.balance/10000} · 已结算 {lab.income/10000}</small>
   {item.taskId&&<small>服务记录 {item.taskId}</small>}
   {confirm&&(detail?<Calls items={calls} value={taskId} change={task}/>:<small>请在对应商品详情页确认实训订单。</small>)}
  </>}
  {notes&&<label>处理说明<textarea rows={2} maxLength={2000} value={note} onChange={e=>write(e.target.value)}/></label>}
  {!item.public&&<div className="sm-row">
   {actions.filter(k=>k!=='confirm'||detail).map(decision=><button key={decision}
    disabled={busy||(decision==='confirm'&&!taskId)||(['reject','follow','close','reply'].includes(decision)&&!note.trim())}
    onClick={()=>void send({action:'ops-update',id:item.id,expectedRevision:item.revision,decision,
     ...(decision==='confirm'?{taskId}:{}),...(note.trim()?{note}:{})})}>{label(decision)}</button>)}
   <button aria-expanded={expanded} onClick={()=>toggle(!expanded)}>处理历史</button>
  </div>}
  {expanded&&<History id={item.id} request={request}/>}
 </article>;
}

function VisitorAccess({account,send,busy}:Write&{account:Visitor}){
 const [permissions,set]=useState(account.permissions),[note,write]=useState('');
 return <article className="sm-box sm-stack">
  <strong>{account.id}</strong>
  {account.reason&&<small>{account.reason}</small>}
  <div className="sm-row">{['browse','lead','invoke'].map(k=><label className="sm-row" key={k}>
   <input type="checkbox" checked={permissions.includes(k)} disabled={k!=='browse'&&!permissions.includes('browse')}
    onChange={e=>set(e.target.checked?[...permissions,k]:k==='browse'?[]:permissions.filter(p=>p!==k))}/>
   {label(k==='lead'?'leadScope':k)}
  </label>)}</div>
  <small>减少权限将使该访客的所有设备退出登录。</small>
  <label>变更原因<input maxLength={2000} value={note} onChange={e=>write(e.target.value)}/></label>
  <div><button disabled={busy||!note.trim()||permissions.slice().sort().join()===account.permissions.slice().sort().join()}
   onClick={()=>void send({action:'ops-access',visitorId:account.id,expectedRevision:account.revision,note,permissions})}>保存授权</button></div>
 </article>;
}
function Health({sample:s,send,busy,operator}:Write&{sample:Sample;operator:boolean}){
 const [note,write]=useState('');
 const alerts=s.blocked+s.uncertain+s.delivery+s.overdue;
 return <article className="sm-row">
  <small>{date(s.sampledAt)}</small>
  {alerts===0?<small>运行正常</small>:<>
   <strong>任务积压 {s.blocked} · 结果待核对 {s.uncertain} · 发布投递异常 {s.delivery} · 运营超时 {s.overdue}</strong>
   {s.acknowledgement?<small>{s.acknowledgement}</small>:operator&&<>
    <input value={note} maxLength={2000} onChange={e=>write(e.target.value)} aria-label="处理说明" placeholder="处理说明"/>
    <button disabled={busy||!note.trim()} onClick={()=>void send({action:'ops-ack',sampledAt:s.sampledAt,note})}>确认告警</button>
   </>}
  </>}
 </article>;
}
function Pager({offset,more,page}:{offset:number;more:boolean;page:(n:number)=>void}){
 return !offset&&!more?null:<div className="sm-row">
  <button disabled={!offset} onClick={()=>page(Math.max(0,offset-30))}>上一页</button>
  <button disabled={!more} onClick={()=>page(offset+30)}>下一页</button>
 </div>;
}
function Console(props:Props&{actor:MarketActor}){
 const {actor,visitor,service,request,busy}=props;
 const [action,select]=useState('ops-list'),[offset,page]=useState(0),[data,set]=useState<Data>(),[issue,report]=useState(''),[revision,reload]=useState(0);
 const productId=service?.id,version=service?.version;
 useEffect(()=>{
  const controller=new AbortController(),signal=controller.signal;
  let read:AbortController;
  const load=async()=>{
   if(document.hidden)return;
   read?.abort();
   read=new AbortController();
   const current=AbortSignal.any([read.signal,signal]);
   try{
    const result=await request({action,offset,...(productId?{productId,version}:{})},current);
    if(!current.aborted){set(result);report('')}
   }catch(e){if(!current.aborted){set(undefined);report(failure(e))}}
  };
  void load();
  const timer=window.setInterval(load,30000);
  window.addEventListener('online',load,{signal});
  document.addEventListener('visibilitychange',load,{signal});
  return ()=>{controller.abort();window.clearInterval(timer)};
 },[request,productId,version,action,offset,revision,busy]);
 const refresh=()=>reload(v=>v+1);
 const send:SendMarketCommand=async command=>{
  const ok=await props.send(command);
  refresh();
  return ok;
 };
 function move(n:number,target=action){set(undefined);page(n);select(target)}
 const stats=data?.report;
 return <section className="market-ops sm-stack">
  <div className="sm-row">
   {service?<strong>互动与评价</strong>:<>
    <button aria-pressed={action==='ops-list'} onClick={()=>move(0,'ops-list')}>运营记录</button>
    {actor.permissions.includes('products:operate')&&<button aria-pressed={action==='ops-visitors'} onClick={()=>move(0,'ops-visitors')}>访客管理</button>}
    {actor.permissions.includes('ops:read')&&<button aria-pressed={action==='ops-health'} onClick={()=>move(0,'ops-health')}>值班告警</button>}
   </>}
   <button onClick={refresh}>刷新</button>
  </div>
  {visitor&&!service&&<small>{actor.sub} · {actor.permissions.map(p=>label(p==='lead'?'leadScope':p)).join(' / ')}</small>}
  {issue&&<p role="alert">{issue}</p>}
  {stats&&<div className="sm-box sm-row">
   <strong>近七天经营周报</strong>
   <span>线索 {stats.leads}</span><span>已办结 {stats.closed}</span>
   <span>调用 {stats.calls}</span><span>已交付 {stats.completed}</span>
   {stats.authorUnits!==null&&<span>绩效分成 {Number(stats.authorUnits)/10000}</span>}
  </div>}
  {data?.items&&<Create {...props} calls={data.calls||[]} send={send}/>}
  {data?.items?.map(item=><Case key={item.id+':'+item.revision} {...{item,send,busy,request}} detail={!!service} calls={data.calls||[]}/>)}
  {data?.visitors?.map(account=><VisitorAccess key={account.id+':'+account.revision} {...{account,send,busy}}/>)}
  {data?.samples?.map(sample=><Health key={sample.sampledAt} {...{sample,send,busy}} operator={actor.permissions.includes('products:operate')}/>)}
  {data&&!data.items?.length&&!data.visitors?.length&&!data.samples?.length&&<small>暂无记录</small>}
  {data&&<Pager offset={offset} more={data.more} page={move}/>}
 </section>;
}

export function MarketOperations(props:Props){
 const {actor,service}=props;
 if(!actor)return null;
 return <Console key={JSON.stringify([actor.role,actor.sub,actor.permissions,service?.id,service?.version])} {...props} actor={actor}/>;
}
