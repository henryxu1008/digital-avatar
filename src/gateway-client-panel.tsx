import {GatewayApplications} from './gateway-applications'
import type {PlatformSkill} from './platform-skills'
import {useState} from 'react';
import type {FormEvent} from 'react';
import {apiRoutes,campusKinds,campusFields,openPages} from './open-platform';
import type {CampusKind} from './open-platform';

type Token={appId?:string;suffix?:string;id:string;name:string;scopes:string[];limit:number;expiresAt:number;revoked:boolean};
type Channel={id:string;name:string;kind:string;enabled:boolean};
type Receipt={id:string;eventId:string;status:string;trace:string};
type GatewayState={tokens:Token[];channels:Channel[];events:Receipt[];batches:{id:string;kind:string;batchId:string;count:number;trace:string}[];agents:{id:string;model?:string;enabled?:boolean}[];products?:{id:string;name:string;enabled?:boolean;model?:string}[];productUsage?:unknown[];productAttempts?:{id:string;requestKey:string;productId:string;status:string}[];logs:{id:string;time:number;trace:string;subject:string;action:string;code:number}[]};
const scopes=[...apiRoutes.map(r=>r.scope),'agents:invoke','campus:write','products:invoke'];
const mappingTemplate=(kind:CampusKind)=>JSON.stringify(Object.fromEntries(campusFields[kind].map(f=>[f,f])),null,2);
function validBase(value:string){
 try{const u=new URL(value);if(u.username||u.password||u.search||u.hash||u.pathname!=='/')return '';
  if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))return '';
  return u.origin;
 }catch{return ''}
}
async function signedEvent(secret:string,timestamp:number,eventId:string,payload:string){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret));
 const keyBytes=new TextEncoder().encode(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join(''));
 const key=await crypto.subtle.importKey('raw',keyBytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(timestamp+'.'+eventId+'.'+payload));
 return Array.from(new Uint8Array(sig),b=>b.toString(16).padStart(2,'0')).join('');
}
export function GatewayClientPanel({page,section,published=[],go=()=>{}}:{page:typeof openPages[number];section?:string;published?:PlatformSkill[];go?:(s:string)=>void}){
 const [base,setBase]=useState('http://127.0.0.1:4175'),[admin,setAdmin]=useState(''),[connected,setConnected]=useState(false);
 const [state,setState]=useState<GatewayState>(),[result,setResult]=useState(''),[busy,setBusy]=useState(false),[secret,setSecret]=useState('');
 const [name,setName]=useState(''),[selectedScopes,setSelectedScopes]=useState<string[]>(['courses:read']),[limit,setLimit]=useState(60),[hours,setHours]=useState(24);
 const [agentIds,setAgentIds]=useState<string[]>([]),[allowedCampus,setAllowedCampus]=useState<string[]>([]);
 const [productIds,setProductIds]=useState<string[]>([]),[productId,setProductId]=useState(''),[question,setQuestion]=useState('你好'),[requestId,setRequestId]=useState('');
 const [catalogFile,setCatalogFile]=useState<File|null>(null),[fileVersion,setFileVersion]=useState(0),[syncMode,setSyncMode]=useState<'merge'|'replace'>('merge');
 const [clientToken,setClientToken]=useState(''),[route,setRoute]=useState('/api/v1/courses');
 const [kind,setKind]=useState('Webhook'),[channel,setChannel]=useState(''),[channelKey,setChannelKey]=useState(''),[eventId,setEventId]=useState('event-1'),[payload,setPayload]=useState('{}');
 const [campus,setCampus]=useState<CampusKind>('统一认证'),[batch,setBatch]=useState('batch-1'),[contract,setContract]=useState('v1'),[records,setRecords]=useState('[]'),[mapping,setMapping]=useState(()=>mappingTemplate('统一认证'));
 async function request(path:string,method='GET',data?:unknown,credential=admin,extra:Record<string,string>={}){
  const origin=validBase(base);if(!origin)throw Error('网关地址须为 HTTPS 或本机 HTTP 根地址。');
  // The skill gateway allows 60 seconds for upstream execution, plus transport time here.
  const timeoutMs=method==='POST'&&/^\/api\/v1\/skills\/[^/]+\/execute$/.test(path)?70000:15000;
  const response=await fetch(origin+path,{method,redirect:'error',credentials:'omit',headers:{...(credential?{Authorization:'Bearer '+credential}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),...extra},body:data===undefined?undefined:typeof data==='string'?data:JSON.stringify(data),signal:AbortSignal.timeout(timeoutMs)});
  const body=await response.json();return {code:response.status,body,trace:response.headers.get('X-Trace-ID')||''};
 }
 async function refresh(){const r=await request('/admin/state');if(r.code!==200)throw Error('网关拒绝访问 · '+r.code);setState(r.body as GatewayState)}
 async function perform(action:()=>Promise<void>){if(busy)return;setBusy(true);setResult('');try{await action()}catch(e){setResult(e instanceof Error?e.message:'网关请求失败')}finally{setBusy(false)}}
 async function connect(e:FormEvent){e.preventDefault();await perform(async()=>{await refresh();setConnected(true);setResult('网关已连接。')})}
 async function manage(path:string,data:unknown={}){await perform(async()=>{const r=await request(path,'POST',data);const {value,secret:secretValue,...safe}=r.body;setResult(JSON.stringify({code:r.code,...safe},null,2));if(value){setSecret(value);setClientToken(value)}if(secretValue){setSecret(secretValue);setChannelKey(secretValue);if(r.body.channel)setChannel(r.body.channel.id)}await refresh()})}
 function disconnect(){setConnected(false);setState(undefined);setAdmin('');setSecret('');setClientToken('');setChannelKey('');setResult('')}
 return <details open={!!section} className="op-card gateway-panel"><summary>连接服务端网关</summary><p className="muted">可连接已部署的网关进行真实 HTTP 调用。管理员凭据仅保留在当前页面内存。</p>
 {!connected?<form className="op-form" onSubmit={connect}><label>网关根地址<input required value={base} onChange={e=>setBase(e.target.value)}/></label>
 <label>网关管理员凭据<input type="password" autoComplete="off" required value={admin} onChange={e=>setAdmin(e.target.value)}/></label>
 <button className="primary" disabled={busy||!validBase(base)}>连接网关</button></form>:<>
 <div className="op-actions"><button disabled={busy} onClick={()=>void perform(refresh)}>刷新网关状态</button><a href={validBase(base)+'/openapi.json'} target="_blank" rel="noopener noreferrer">查看网关 OpenAPI</a><button onClick={disconnect}>断开连接</button></div>
 {section&&state&&<GatewayApplications section={section} state={state} published={published} base={validBase(base)} go={go} request={request} refresh={refresh}/>}
 {!section&&page==='API与令牌'&&<>
 <details className="op-card"><summary>管理商用服务目录</summary><p className="muted">导入平台或服务作者导出的配置。默认按服务编号合并，停用服务可立即阻止新调用。</p>
 <form className="op-form" onSubmit={e=>{e.preventDefault();if(!catalogFile||busy||!window.confirm(syncMode==='replace'?'确定替换整个目录？未包含的服务将停止调用。':'确定合并服务配置？同编号服务将更新。'))return;
  void perform(async()=>{if(catalogFile.size>8*1024*1024)throw Error('配置文件超过 8 MB。');let products;try{products=JSON.parse(await catalogFile.text())}catch{throw Error('请选择有效的 JSON 服务配置。')}
   const r=await request('/admin/products/sync','POST',{products,mode:syncMode});if(r.code!==200)throw Error(r.body.error||'同步失败');setResult('目录现有 '+r.body.count+' 个商品。');setCatalogFile(null);setFileVersion(v=>v+1);setProductIds([]);setProductId('');await refresh();
  });
 }}><label>商用服务配置 JSON<input key={fileVersion} type="file" accept=".json,application/json" required onChange={e=>setCatalogFile(e.target.files?.[0]||null)}/></label>
 <label>同步方式<select value={syncMode} onChange={e=>setSyncMode(e.target.value as 'merge'|'replace')}><option value="merge">合并同编号服务</option><option value="replace">替换整个目录</option></select></label><button disabled={busy||!catalogFile}>同步服务目录</button></form>
 {state?.products?.map(p=><div className="op-receipt" key={p.id}><span>{p.name} · {p.model} · {p.enabled?'启用':'停用'}</span><button disabled={busy} onClick={()=>{if(window.confirm('确定变更该服务的网关调用状态？'))void manage('/admin/products/'+p.id+'/'+(p.enabled?'disable':'enable'))}}>{p.enabled?'停用':'启用'}</button></div>)}
 {state?.productAttempts?.map(a=><div className="op-receipt" key={a.id}><span>{a.productId} · {a.status}<small>{a.requestKey}</small></span><button disabled={busy||a.status!=='待核查'&&a.status!=='处理中'} onClick={()=>{const note=window.prompt('核对上游用量后填写处理说明');if(note?.trim())void manage('/admin/product-attempts/'+a.id+'/review',{note})}}>核查记录</button></div>)}
 <details><summary>网关服务计量记录</summary><pre>{JSON.stringify(state?.productUsage||[],null,2)}</pre></details></details>
 <form className="op-form" onSubmit={e=>{e.preventDefault();void manage('/admin/tokens',{name,scopes:selectedScopes,limit,hours,agentIds,productIds,campusKinds:allowedCampus})}}>
 <h3>网关访问令牌</h3><label>客户端名称<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label>
 <fieldset><legend>权限范围</legend>{scopes.map(s=><label key={s} className="op-check"><input type="checkbox" checked={selectedScopes.includes(s)} onChange={e=>setSelectedScopes(old=>e.target.checked?[...old,s]:old.filter(x=>x!==s))}/>{s}</label>)}</fieldset>
 {selectedScopes.includes('agents:invoke')&&<fieldset><legend>允许调用的智能体</legend>{state?.agents.filter(a=>a.enabled!==false).map(a=><label key={a.id} className="op-check"><input type="checkbox" checked={agentIds.includes(a.id)} onChange={e=>setAgentIds(old=>e.target.checked?[...old,a.id]:old.filter(x=>x!==a.id))}/>{a.id}</label>)}{!state?.agents.length&&<p className="muted">请先由运维登记上游。</p>}</fieldset>}
 {selectedScopes.includes('campus:write')&&<fieldset><legend>允许同步的系统</legend>{campusKinds.map(k=><label key={k} className="op-check"><input type="checkbox" checked={allowedCampus.includes(k)} onChange={e=>setAllowedCampus(old=>e.target.checked?[...old,k]:old.filter(x=>x!==k))}/>{k}</label>)}</fieldset>}
 {selectedScopes.includes('products:invoke')&&<fieldset><legend>允许调用的商用服务</legend>{state?.products?.filter(p=>p.enabled).map(p=><label key={p.id} className="op-check"><input type="checkbox" checked={productIds.includes(p.id)} onChange={e=>setProductIds(old=>e.target.checked?[...old,p.id]:old.filter(x=>x!==p.id))}/>{p.name} · {p.id}</label>)}{!state?.products?.some(p=>p.enabled)&&<p className="muted">请先由运维登记启用的商用服务。</p>}</fieldset>}
 <div className="op-fields"><label>每分钟上限<input type="number" min="1" max="1000" required value={limit} onChange={e=>setLimit(+e.target.value)}/></label><label>有效期（小时）<input type="number" min="1" max="8760" required value={hours} onChange={e=>setHours(+e.target.value)}/></label></div>
 <button className="primary" disabled={busy||!selectedScopes.length||selectedScopes.includes('agents:invoke')&&!agentIds.length||selectedScopes.includes('campus:write')&&!allowedCampus.length||selectedScopes.includes('products:invoke')&&!productIds.length}>创建网关令牌</button></form>
 {state?.tokens.filter(t=>!t.appId).map(t=><div className="op-receipt" key={t.id}><span>{t.name} · {t.revoked?'已撤销':'启用'} · {t.scopes.join(', ')}</span><button disabled={busy||t.revoked} onClick={()=>{if(window.confirm('确定撤销网关令牌？'))void manage('/admin/tokens/'+t.id+'/revoke')}}>撤销</button></div>)}
 <form className="op-form" onSubmit={e=>{e.preventDefault();void perform(async()=>{const r=await request(route,'GET',undefined,clientToken);setResult(JSON.stringify({code:r.code,...(Array.isArray(r.body)?{data:r.body}:r.body)},null,2));await refresh()})}}>
 <h3>网关请求测试</h3><label>访问令牌<input type="password" required value={clientToken} onChange={e=>setClientToken(e.target.value)}/></label>
 <label>接口<select value={route} onChange={e=>setRoute(e.target.value)}>{apiRoutes.map(r=><option key={r.path} value={r.path}>GET {r.path}</option>)}</select></label><button disabled={busy}>发送网关请求</button></form>
 <form className="op-form" onSubmit={e=>{e.preventDefault();void perform(async()=>{
  const id=requestId||crypto.randomUUID();setRequestId(id);
  const r=await request('/api/v1/products/'+encodeURIComponent(productId)+'/chat','POST',{requestId:id,messages:[{role:'user',content:question}]},clientToken);
  setResult(JSON.stringify({code:r.code,...r.body},null,2));await refresh();
 })}}><h3>商用服务调用测试</h3><p className="muted">调用会消耗上游余额。相同请求编号和内容重复提交会返回原结果。</p>
 <label>服务<select required value={productId} onChange={e=>{setProductId(e.target.value);setRequestId('')}}><option value="">选择服务</option>{state?.products?.filter(p=>p.enabled).map(p=><option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}</select></label>
 <label>服务问题<input required maxLength={8000} value={question} onChange={e=>{setQuestion(e.target.value);setRequestId('')}}/></label>
 <label>请求编号<input placeholder="首次提交自动生成" value={requestId} onChange={e=>setRequestId(e.target.value)}/></label>
 <button disabled={busy||!clientToken||!productId||!question.trim()}>调用网关服务</button></form>
 </>}
 {page==='外部智能体与通道'&&<>
 <form className="op-form" onSubmit={e=>{e.preventDefault();void manage('/admin/channels',{name,kind})}}>
 <h3>网关入站通道</h3><label>通道名称<input required value={name} onChange={e=>setName(e.target.value)}/></label>
 <label>通道类型<select value={kind} onChange={e=>setKind(e.target.value)}><option>Webhook</option><option>飞书Bot</option></select></label><button className="primary" disabled={busy}>创建网关通道</button></form>
 {state?.channels.map(c=><div className="op-receipt" key={c.id}><span>{c.name} · {c.enabled?'启用':'停用'}<small>{base}/api/v1/inbound/{c.id}</small></span><div className="op-actions">
 <button disabled={busy} onClick={()=>void manage('/admin/channels/'+c.id+'/'+(c.enabled?'disable':'enable'))}>{c.enabled?'停用':'启用'}</button>
 <button disabled={busy} onClick={()=>{if(window.confirm('轮换后旧签名密钥将失效，确定继续？'))void manage('/admin/channels/'+c.id+'/rotate')}}>轮换密钥</button></div></div>)}
 <form className="op-form" onSubmit={e=>{e.preventDefault();void perform(async()=>{
  const timestamp=Date.now(),signature=await signedEvent(channelKey,timestamp,eventId,payload);
  const r=await request('/api/v1/inbound/'+channel,'POST',payload,'',{'X-Event-ID':eventId,'X-Timestamp':String(timestamp),'X-Signature':signature});
  setResult(JSON.stringify({code:r.code,...r.body},null,2));await refresh();
 })}}>
 <h3>发送签名事件</h3><label>通道<select required value={channel} onChange={e=>setChannel(e.target.value)}><option value="">选择通道</option>{state?.channels.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <label>签名密钥<input required type="password" value={channelKey} onChange={e=>setChannelKey(e.target.value)}/></label><label>事件编号<input required value={eventId} onChange={e=>setEventId(e.target.value)}/></label>
 <label>JSON 内容<textarea required value={payload} onChange={e=>setPayload(e.target.value)}/></label><button disabled={busy}>发送网关事件</button></form>
 {state?.events.map(r=><div className="op-receipt" key={r.id}><span>{r.eventId} · {r.status}<small>{r.trace}</small></span>{r.status==='失败'&&<button disabled={busy} onClick={()=>void manage('/admin/events/'+r.id+'/retry')}>重试网关事件</button>}</div>)}
 <h3>服务端智能体</h3>{state?.agents.length?state.agents.map(a=><p key={a.id}>{a.id} · {a.model||'默认模型'} · {a.enabled===false?'停用':'启用'}</p>):<p className="muted">由网关运维通过智能体配置文件登记上游。</p>}</>}
 {page==='校园系统集成'&&<>
 <form className="op-form" onSubmit={e=>{e.preventDefault();try{const rows=JSON.parse(records),fields=JSON.parse(mapping);void manage('/admin/campus/'+encodeURIComponent(campus)+'/sync',{batchId:batch,contract,mapping:fields,records:rows})}catch{setResult('字段映射和记录须为有效 JSON。')}}}>
 <h3>网关镜像同步</h3><label>系统类型<select value={campus} onChange={e=>{const k=e.target.value as CampusKind;setCampus(k);setMapping(mappingTemplate(k))}}>{campusKinds.map(k=><option key={k}>{k}</option>)}</select></label>
 <label>批次编号<input required value={batch} onChange={e=>setBatch(e.target.value)}/></label><label>契约版本<input required value={contract} onChange={e=>setContract(e.target.value)}/></label>
 <label>字段映射 JSON<textarea required value={mapping} onChange={e=>setMapping(e.target.value)}/></label>
 <label>记录 JSON 数组<textarea required value={records} onChange={e=>setRecords(e.target.value)}/></label><button className="primary" disabled={busy}>提交网关同步</button></form>
 {state?.batches.map(r=><div className="op-receipt" key={r.id}><span>{r.kind} · {r.batchId} · {r.count} 条<small>{r.trace}</small></span></div>)}</>}
 </>}
 {secret&&<div className="op-secret"><b>新生成的网关凭据，请立即安全保存。</b><input readOnly value={secret} onFocus={e=>e.target.select()}/><button onClick={()=>setSecret('')}>关闭显示</button></div>}
 {result&&<pre role="status">{result}</pre>}
 {connected&&state&&<details><summary>网关调用记录</summary><pre>{JSON.stringify(state.logs,null,2)}</pre></details>}</details>;
}
