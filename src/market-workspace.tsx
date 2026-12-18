import {makeVisitorCredential,verifyVisitorCredential} from './visitor-auth';
import {useState,useEffect,useRef} from 'react';
import {createLead,publicProfile,recordVisit} from './consultation';
import type {ConsultationInput} from './consultation';
import type {Dispatch,SetStateAction} from 'react';
import type {Store} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {marketEntries,resolveMarketEntry,marketSessions,appendMarketMessage,confirmMarketOffer,cancelMarketOffer,visitorAccounts,openVisitorAccount,visitorKey} from './market-conversations';
import type {MarketPrincipal,MarketEntry} from './market-conversations';
import './market-workspace.css';
type SetStore=Dispatch<SetStateAction<Store>>;
type Shared={store:Store;setStore:SetStore;platform:DiscoverAgent[]};
export function MarketConversation({store,setStore,platform,principal,entryKey}:{principal:MarketPrincipal;entryKey:string}&Shared){
 const entry=resolveMarketEntry(store,platform,entryKey,principal);
 const conversation=marketSessions(store,principal).find(c=>c.agentKey===entryKey);
 const [text,setText]=useState(''),[product,setProduct]=useState(''),[notice,setNotice]=useState('');
 const visit=useRef(crypto.randomUUID());
 const [consult,setConsult]=useState(false),[receipt,setReceipt]=useState('');
 const [lead,setLead]=useState<ConsultationInput>(()=>({requestId:crypto.randomUUID(),name:'',contactType:'电子邮箱',contact:'',need:'',consent:false}));
 const route=entry?.ownerId&&entry.avatarId!==undefined?{ownerId:entry.ownerId,avatarId:entry.avatarId}:undefined;
 const canConsult=!entryKey.startsWith('ticket:')&&!!route&&publicProfile(store,route)?.consultation===true&&(!('userId' in principal)||principal.userId!==route.ownerId);
 useEffect(()=>{if(route&&(!('userId' in principal)||principal.userId!==route.ownerId))setStore(s=>recordVisit(s,route,visit.current))},[entryKey,setStore]);
 const submitLead=()=>{if(!route)return;const result=createLead(store,route,lead,'对话引导');if(result.error){setNotice(result.error);return}if(result.id){setStore(result.store);setReceipt(result.id);setConsult(false);setNotice('')}};
 const commit=(next:Store)=>{if(next===store){setNotice('操作未完成，请检查资源授权、服务状态及积分余额。');return false}setStore(next);setNotice('');return true};
 if(!entry)return <p className="notice">该资源已下架或授权已失效。</p>;
 const send=()=>{if(commit(appendMarketMessage(store,principal,platform,entryKey,text,product||undefined))){setText('');setProduct('')}};
 return <div className="market-chat"><div className="market-chat-head"><div><h2>{entry.name}</h2><p>{entry.kind} · {entry.intro||'公开资源'}</p></div></div>
 <div className="market-chat-log" role="log" aria-label="资源会话"><div className="market-bubble">你好，我是{entry.name}。你希望我协助什么？</div>
 {(conversation?.messages||[]).map(m=><div key={m.id} className={'market-message '+(m.role==='用户'?'from-user':'')}><div className="market-bubble">{m.text}</div>
 {m.offer&&conversation&&(()=>{const p=entry.products.find(x=>x.id===m.offer!.productId&&x.updatedAt===m.offer!.version),cancelled=conversation.messages.some(x=>x.id===m.id+'-cancel');return <div className="market-offer"><b>服务确认 · {p?.name||'服务已变更'}</b><p>{p?'费用 '+p.price+' 模拟积分':'请重新选择服务'}</p>{m.orderId?<small>已确认 · 订单 {m.orderId}</small>:cancelled?<small>已取消</small>:<div className="actions"><button className="primary" disabled={!p} onClick={()=>commit(confirmMarketOffer(store,principal,platform,conversation.id,m.id))}>确认使用</button><button onClick={()=>commit(cancelMarketOffer(store,principal,conversation.id,m.id))}>取消</button></div>}</div>})()}
 </div>)}
 </div>
 <div className="market-compose">{entry.ownerId!==('userId' in principal?principal.userId:undefined)&&entry.products.length>0&&<div className="market-services"><span>可用服务</span>{entry.products.map(p=><button key={p.id} className={product===p.id?'selected':''} onClick={()=>{setProduct(product===p.id?'':p.id);setNotice('')}}>{p.name} · {p.price} 积分</button>)}</div>}
 {product&&<p className="muted">请在消息中描述需要该服务完成的内容。</p>}
 <form onSubmit={e=>{e.preventDefault();send()}}><textarea aria-label="会话消息" maxLength={2000} value={text} onChange={e=>setText(e.target.value)} placeholder="输入消息，描述你的需求…"/><button className="primary" disabled={!text.trim()}>发送</button></form>
 {canConsult&&(receipt?<p role="status">咨询已登记 · {receipt}</p>:consult?<form className="market-consult" onSubmit={e=>{e.preventDefault();submitLead()}}>
 <p>自愿留资，联系方式仅提供给分身所有者用于本次咨询。请使用测试信息。</p>
 <label className="field">称呼<input maxLength={40} value={lead.name} onChange={e=>setLead({...lead,name:e.target.value})}/></label>
 <label className="field">联系方式类型<select value={lead.contactType} onChange={e=>setLead({...lead,contactType:e.target.value as ConsultationInput['contactType'],contact:''})}><option>电子邮箱</option><option>手机号</option><option>微信</option></select></label>
 <label className="field">联系方式<input required value={lead.contact} onChange={e=>setLead({...lead,contact:e.target.value})}/></label>
 <label className="field">咨询需求<textarea required maxLength={1000} value={lead.need} onChange={e=>setLead({...lead,need:e.target.value})}/></label>
 <label><input type="checkbox" checked={lead.consent} onChange={e=>setLead({...lead,consent:e.target.checked})}/> 同意向分身所有者提供上述信息用于咨询联系</label>
 <div className="actions"><button type="button" onClick={()=>{setConsult(false);setNotice('');setLead({requestId:crypto.randomUUID(),name:'',contactType:'电子邮箱',contact:'',need:'',consent:false})}}>取消</button><button className="primary" disabled={!lead.consent}>提交咨询</button></div>
 </form>:<button onClick={()=>setConsult(true)}>自愿留下联系方式</button>)}
 {notice&&<p role="alert">{notice}</p>}<small className="muted">本地演示会话及模拟积分结算，正式模型服务尚未接入。</small></div></div>
}
export function VisitorWorkspace({store,setStore,platform}:Shared){
 const [id,setId]=useState(()=>sessionStorage.getItem('digital-avatar-visitor')), [account,setAccount]=useState('V001'),[password,setPassword]=useState(''),[error,setError]=useState(''),[authMode,setAuthMode]=useState<'browse'|'login'|'register'>(()=>sessionStorage.getItem('visitor-market-return')?'login':'browse'),[name,setName]=useState(''),[email,setEmail]=useState(''),[repeat,setRepeat]=useState(''),[busy,setBusy]=useState(false);
 const [entryKey,setEntryKey]=useState(()=>sessionStorage.getItem('visitor-market-return')||''),[page,setPage]=useState(()=>sessionStorage.getItem('visitor-market-return')?'我的会话':'资源广场'),[kind,setKind]=useState('全部'),[query,setQuery]=useState(''),[sessionQuery,setSessionQuery]=useState('');
 const visitor=store.visitorAccounts?.find(v=>v.id===id),principal:MarketPrincipal={visitorId:id||''};
 const entries=marketEntries(store,platform),sessions=marketSessions(store,principal),entry=entries.find(e=>e.key===entryKey);
 async function login(){
  if(busy)return;setBusy(true);setError('');
  try{
   const identifier=account.trim().toLowerCase(),demo=visitorAccounts.find(v=>v.id.toLowerCase()===identifier);
   let visitorId:string;
   if(demo&&password==='Visitor@2026'){visitorId=demo.id;setStore(s=>openVisitorAccount(s,visitorId))}
   else{
    const existing=store.visitorAccounts?.find(v=>v.credential?.email===identifier);
    if(!existing?.credential||!await verifyVisitorCredential(existing.credential,password))throw Error('账号或密码错误');
    visitorId=existing.id;
   }
   finishLogin(visitorId);
  }catch(e){setError(e instanceof Error?e.message:'登录失败')}finally{setBusy(false)}
 }
 function finishLogin(visitorId:string){sessionStorage.setItem('digital-avatar-visitor',visitorId);setId(visitorId);sessionStorage.removeItem('visitor-market-return');setAuthMode('browse');setPassword('');setRepeat('');setError('')}
 async function register(){
  if(busy)return;
  if(!name.trim()||name.trim().length>40){setError('请输入不超过40字的称呼');return}
  if(password!==repeat){setError('两次密码不一致');return}
  setBusy(true);setError('');
  try{
   const credential=await makeVisitorCredential(email,password);
   if(store.visitorAccounts?.some(v=>v.credential?.email===credential.email))throw Error('该邮箱已注册');
   const visitorId='V-'+crypto.randomUUID();
   setStore(s=>({...s,visitorAccounts:[...(s.visitorAccounts||[]),{id:visitorId,name:name.trim(),credential,points:100,ledger:[]}]}));
   finishLogin(visitorId);
  }catch(e){setError(e instanceof Error?e.message:'注册失败')}finally{setBusy(false)}
 }
 function showAuth(mode:'browse'|'login'|'register'){setAuthMode(mode);setError('');setPassword('');setRepeat('')}
 function chat(e:MarketEntry){setEntryKey(e.key);setPage('我的会话')}
 function navigate(p:string){setPage(p);if(p!=='我的会话')setEntryKey('')}
 if(!visitor){
  const visible=entries.filter(e=>(kind==='全部'||e.kind===kind)&&[e.name,e.intro,...e.products.map(p=>p.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const open=(e:MarketEntry)=>{setEntryKey(e.key);setPage('我的会话');sessionStorage.setItem('visitor-market-return',e.key);showAuth('login')};
  return <div className="visitor-market"><header><div className="market-brand">◈ 数字分身 <small>访客资源广场</small></div><div className="actions"><button onClick={()=>{sessionStorage.removeItem('visitor-market-return');setEntryKey('');setPage('资源广场');showAuth('browse')}}>资源广场</button><button onClick={()=>showAuth('login')}>登录</button><button className="primary" onClick={()=>showAuth('register')}>注册</button></div></header>
  <main>{authMode==='browse'?<><h1>资源广场</h1><p className="muted">浏览公开的教师分身、学生分身和智能体。登录或注册后即可开始对话。</p>
   <div className="market-filters"><input aria-label="搜索公开资源" placeholder="搜索名称或能力" value={query} onChange={e=>setQuery(e.target.value)}/>{['全部','教师分身','学生分身','智能体'].map(k=><button key={k} className={kind===k?'selected':''} onClick={()=>setKind(k)}>{k}</button>)}</div>
   <div className="market-entry-grid">{visible.map(e=><article key={e.key}><small>{e.kind}</small><h2>{e.name}</h2><p>{e.intro||'公开资源'}</p>{e.products.map(p=><span key={p.id}>{p.name} · {p.price} 积分</span>)}<button className="primary" onClick={()=>open(e)}>开始对话</button></article>)}</div>
   {!visible.length&&<p className="muted">暂无匹配的公开资源。</p>}</>:<section className="visitor-auth-panel"><h1>{authMode==='login'?'访客登录':'注册访客账号'}</h1><p className="muted">{entryKey?'登录或注册后继续与所选资源对话。':'使用访客账号管理会话和订单。'}</p>
   <form onSubmit={e=>{e.preventDefault();void (authMode==='login'?login():register())}}>
    {authMode==='login'?<label className="field">邮箱或演示账号<input required value={account} onChange={e=>setAccount(e.target.value)} placeholder="输入邮箱或 V001"/></label>:<>
    <label className="field">称呼<input required maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="field">邮箱<input required type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label></>}
    <label className="field">密码<input required type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="输入演示密码"/></label>
    {authMode==='register'&&<label className="field">确认密码<input required type="password" value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}
    {error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy}>{busy?'处理中…':authMode==='login'?'登录访客端':'注册并继续'}</button>
   </form>
   <div className="actions"><button onClick={()=>showAuth(authMode==='login'?'register':'login')}>{authMode==='login'?'没有账号？注册':'已有账号？登录'}</button><button onClick={()=>{sessionStorage.removeItem('visitor-market-return');setEntryKey('');setPage('资源广场');showAuth('browse')}}>返回浏览</button></div>
   {authMode==='login'&&<p className="muted">演示账号 V001 / V002，密码 Visitor@2026</p>}
   <p className="muted">账号和记录仅保存在当前浏览器，供本地演示使用。</p></section>}</main></div>;
 }
 const orders=(store.trainingTransactions||[]).filter(o=>o.buyerId===visitorKey(visitor.id));
 return <div className="visitor-market"><header><div className="market-brand">◈ 数字分身 <small>访客工作空间</small></div><nav>{['资源广场','我的会话','我的订单','我的账户'].map(p=><button key={p} className={page===p?'selected':''} onClick={()=>navigate(p)}>{p}</button>)}</nav><button onClick={()=>{sessionStorage.removeItem('digital-avatar-visitor');setId(null);setPage('资源广场');setEntryKey('');setAuthMode('browse')}}>{visitor.name} · 退出</button></header>
 <main>{page==='资源广场'&&<><h1>资源广场</h1><p className="muted">浏览已授权公开的分身和智能体，进入会话使用服务。</p><div className="market-filters"><input aria-label="搜索公开资源" placeholder="搜索名称或能力" value={query} onChange={e=>setQuery(e.target.value)}/>{['全部','教师分身','学生分身','智能体'].map(k=><button key={k} className={kind===k?'selected':''} onClick={()=>setKind(k)}>{k}</button>)}</div>
 <div className="market-entry-grid">{entries.filter(e=>(kind==='全部'||e.kind===kind)&&[e.name,e.intro,...e.products.map(p=>p.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase())).map(e=><article key={e.key}><small>{e.kind}</small><h2>{e.name}</h2><p>{e.intro||'公开资源'}</p>{e.products.map(p=><span key={p.id}>{p.name} · {p.price} 积分</span>)}<button className="primary" onClick={()=>chat(e)}>开始对话</button></article>)}</div>
 {!entries.filter(e=>(kind==='全部'||e.kind===kind)&&[e.name,e.intro,...e.products.map(p=>p.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase())).length&&<p className="muted">暂无匹配的公开资源。</p>}</>}
 {page==='我的会话'&&<div className="market-session-layout"><aside><h2>我的会话</h2><input aria-label="搜索会话" placeholder="搜索会话" value={sessionQuery} onChange={e=>setSessionQuery(e.target.value)}/>{sessions.filter(c=>(entries.find(e=>e.key===c.agentKey)?.name||'资源已下架').includes(sessionQuery.trim())).map(c=><button key={c.id} disabled={!entries.some(e=>e.key===c.agentKey)} onClick={()=>setEntryKey(c.agentKey)}>{entries.find(e=>e.key===c.agentKey)?.name||'资源已下架'}</button>)}<button onClick={()=>navigate('资源广场')}>浏览资源广场</button></aside>{entry?<MarketConversation key={entry.key} store={store} setStore={setStore} platform={platform} principal={principal} entryKey={entry.key}/>:<section><p className="muted">从资源广场选择分身，或打开已有会话。</p></section>}</div>}
 {page==='我的订单'&&<section><h1>我的订单</h1>{orders.length?orders.map(o=><article className="market-order" key={o.id}><b>{o.productName} · {o.status}</b><p>{o.price} 模拟积分 · 来源资源广场会话</p><small>订单 {o.id}</small><p>{o.result}</p>{o.sourceSessionId&&<button onClick={()=>{const c=sessions.find(c=>c.id===o.sourceSessionId);if(c){setEntryKey(c.agentKey);setPage('我的会话')}}}>查看来源会话</button>}</article>):<p className="muted">暂无订单。会话中确认服务后将在此显示。</p>}</section>}
 {page==='我的账户'&&<section><h1>我的账户</h1><p>{visitor.name} · 模拟余额 {visitor.points.toFixed(4)} 积分</p><h2>消费流水</h2>{visitor.ledger.length?visitor.ledger.map(l=><p key={l.orderId+':'+l.amount}>{l.amount.toFixed(4)} 积分 · {l.orderId}</p>):<p className="muted">暂无消费流水。</p>}</section>}
 </main></div>
}

export function MarketSessionList({store,platform,principal,onOpen}:{store:Store;platform:DiscoverAgent[];principal:MarketPrincipal;onOpen:(key:string)=>void}){
 const [query,setQuery]=useState('');
 const rows=marketSessions(store,principal).filter(c=>(resolveMarketEntry(store,platform,c.agentKey,principal)?.name||'资源已下架').includes(query.trim()));
 return <section className="market-session-list"><h2>我的资源会话</h2><input aria-label="搜索资源会话" placeholder="搜索分身或智能体" value={query} onChange={e=>setQuery(e.target.value)}/>
 {rows.length?rows.map(c=>{const entry=resolveMarketEntry(store,platform,c.agentKey,principal);return <div className="business-record" key={c.id}><span>{entry?.name||'资源已下架'} · {new Date(c.updatedAt).toLocaleString('zh-CN',{hour12:false})}</span><button disabled={!entry} onClick={()=>onOpen(c.agentKey)}>打开会话</button></div>}):<p className="muted">暂无匹配的会话。进入资源广场开始对话。</p>}</section>
}