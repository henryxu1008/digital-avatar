import {useState} from 'react';
import type {Dispatch,SetStateAction,FormEvent} from 'react';
import type {Store,User} from './identity';
import {audit} from './identity';
import {openPages,apiRoutes,createApiToken,revokeApiToken,simulateApi,openApiDocument,saveConnection,rotateConnectionSecret,simulateEvent,retryEvent,simulateConnection,campusKinds,campusFields,saveCampus,simulateCampus,retryCampus,campusPreview,simulateCampusLogin,visiblePlatform,portalConnections,demoCompletion,inboundPath,signDemoEvent,issueDemoAuthTicket,consumeDemoAuthTicket,exportGatewaySource} from './open-platform';
import type {ApiScope,Connection,ConnectionKind,CampusKind,CampusConfig,PlatformLog,DemoMessage,AuthProtocol} from './open-platform';
import './open-platform.css';
import {GatewayClientPanel} from './gateway-client-panel';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;page:typeof openPages[number]};
const stamp=(v:number)=>new Date(v).toLocaleString('zh-CN',{hour12:false});
function Logs({logs}:{logs:PlatformLog[]}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(0);
 const rows=logs.filter(l=>[l.subject,l.action,l.code,l.trace,l.status].join(' ').toLowerCase().includes(query.toLowerCase()));
 const pages=Math.max(1,Math.ceil(rows.length/10)),current=Math.min(page,pages-1);
 return <section className="op-card"><h2>调用与回执记录</h2><input aria-label="搜索调用记录" placeholder="搜索操作、状态或 TraceID" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
 <div className="op-table"><table><thead><tr><th>时间</th><th>对象 / 操作</th><th>结果</th><th>说明 / TraceID</th></tr></thead><tbody>{rows.slice(current*10,current*10+10).map(l=><tr key={l.id}><td>{stamp(l.time)}</td><td>{l.subject}<small>{l.action}</small></td><td>{l.status} · {l.code}</td><td>{l.detail}<small>{l.trace}</small></td></tr>)}</tbody></table></div>
 {!rows.length&&<p className="muted">暂无匹配记录。</p>}
 {pages>1&&<div className="op-actions"><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><span>{current+1} / {pages}</span><button disabled={current===pages-1} onClick={()=>setPage(current+1)}>下一页</button></div>}</section>;
}
function SecretNotice({value,clear}:{value:string;clear:()=>void}){
 const [copied,setCopied]=useState('');
 return <div className="op-secret" role="status"><b>测试凭据仅在此处显示一次，请妥善保存。</b><input aria-label="新生成的测试凭据" readOnly value={value} onFocus={e=>e.target.select()}/>
 <div className="op-actions"><button onClick={async()=>{try{await navigator.clipboard.writeText(value);setCopied('已复制')}catch{setCopied('请选中凭据手动复制')}}}>复制凭据</button><button onClick={()=>{clear();setCopied('')}}>关闭显示</button><span>{copied}</span></div></div>;
}
function downloadJson(data:unknown,name:string){
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function ApiPanel({store,user,setStore}:Omit<Props,'page'>){
 const p=visiblePlatform(store,user,'API与令牌');
 const [name,setName]=useState(''),[scopes,setScopes]=useState<ApiScope[]>(['courses:read']),[limit,setLimit]=useState(60),[hours,setHours]=useState(24);
 const [secret,setSecret]=useState(''),[token,setToken]=useState(''),[path,setPath]=useState<string>(apiRoutes[0].path),[result,setResult]=useState(''),[busy,setBusy]=useState(false);
 async function create(e:FormEvent){e.preventDefault();if(busy)return;setBusy(true);try{const r=await createApiToken(store,user,{name,scopes,limit,hours});if(r.value){setStore(r.store);setSecret(r.value);setName('')}else setResult('请检查名称、权限和有效期。')}catch{setResult('浏览器不支持安全随机凭据生成。')}finally{setBusy(false)}}
 async function test(e:FormEvent){e.preventDefault();if(busy)return;setBusy(true);try{const r=await simulateApi(store,user,token,path);setStore(r.store);setResult(JSON.stringify({code:r.code,trace:r.trace,data:r.data},null,2))}catch{setResult('模拟调用失败，请重试。')}finally{setBusy(false)}}
 return <><section className="op-card"><h2>接口目录</h2><p className="muted">本地模拟契约，使用下方测试令牌验证权限和限流。</p>
 <div className="op-table"><table><thead><tr><th>接口</th><th>说明</th><th>权限</th></tr></thead><tbody>{apiRoutes.map(r=><tr key={r.path}><td>GET {r.path}</td><td>{r.summary}</td><td>{r.scope}</td></tr>)}</tbody></table></div>
 <button onClick={()=>downloadJson(openApiDocument(),'digital-avatar-demo-openapi.json')}>下载 OpenAPI 契约</button><details><summary>查看 OpenAPI 文档</summary><pre>{JSON.stringify(openApiDocument(),null,2)}</pre></details>
 {exportGatewaySource(store,user)&&<button onClick={()=>{if(!window.confirm('导出包含用户编号及已发布成绩的网关数据快照？请妥善保管。'))return;const data=exportGatewaySource(store,user);if(data){downloadJson(data,'digital-avatar-gateway-source.json');setStore(s=>audit(s,user,'导出开放平台网关数据快照'))}}}>导出网关数据快照</button>}</section>
 <section className="op-card"><h2>访问令牌</h2><form className="op-form" onSubmit={create}><label>令牌名称<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)} placeholder="例如 教务测试客户端"/></label>
 <fieldset><legend>接口权限</legend>{apiRoutes.map(r=><label className="op-check" key={r.scope}><input type="checkbox" checked={scopes.includes(r.scope)} onChange={e=>setScopes(old=>e.target.checked?[...old,r.scope]:old.filter(x=>x!==r.scope))}/>{r.summary} · {r.scope}</label>)}</fieldset>
 <div className="op-fields"><label>每分钟请求上限<input type="number" min="1" max="1000" required value={limit} onChange={e=>setLimit(+e.target.value)}/></label><label>有效期（小时）<input type="number" min="1" max="8760" required value={hours} onChange={e=>setHours(+e.target.value)}/></label></div>
 <button className="primary" disabled={busy||!scopes.length}>创建测试令牌</button></form>
 {secret&&<SecretNotice key={secret} value={secret} clear={()=>setSecret('')}/>}
 <div className="op-table"><table><thead><tr><th>名称</th><th>权限</th><th>限流 / 到期</th><th>状态</th><th>操作</th></tr></thead><tbody>{p.tokens.map(t=><tr key={t.id}><td>{t.name}</td><td>{t.scopes.join(', ')}</td><td>{t.limit}/分钟<small>{stamp(t.expiresAt)}</small></td><td>{t.revoked?'已撤销':t.expiresAt<=Date.now()?'已过期':'启用'}</td><td><button disabled={t.revoked} onClick={()=>{if(window.confirm('撤销后该令牌将无法继续使用，确定撤销？'))setStore(s=>revokeApiToken(s,user,t.id))}}>撤销</button></td></tr>)}</tbody></table></div>
 {!p.tokens.length&&<p className="muted">暂无测试令牌。</p>}</section>
 <section className="op-card"><h2>模拟请求</h2><form className="op-form" onSubmit={test}><label>测试令牌<input type="password" autoComplete="off" required value={token} onChange={e=>setToken(e.target.value)}/></label>
 <button type="button" disabled={!secret} onClick={()=>setToken(secret)}>使用刚创建的令牌</button>
 <label>请求接口<input list="op-api-paths" required value={path} onChange={e=>setPath(e.target.value)}/><datalist id="op-api-paths">{apiRoutes.map(r=><option key={r.path} value={r.path}>GET {r.path}</option>)}</datalist></label><button className="primary" disabled={busy}>发送模拟请求</button></form>
 {result&&<pre role="status">{result}</pre>}</section><Logs logs={p.logs}/></>;
}
const connectionKinds:ConnectionKind[]=['H5链接','OpenAI兼容','Webhook','飞书Bot'];
const blankConnection=():Omit<Connection,'id'|'signingDigest'>=>({name:'',kind:'H5链接',url:'',roles:['学生端','教师端'],capabilities:'',network:'校内',enabled:true});
function ConnectionPanel({store,user,setStore}:Omit<Props,'page'>){
 const p=visiblePlatform(store,user,'外部智能体与通道');
 const [form,setForm]=useState<ReturnType<typeof blankConnection>&{id?:string}>(blankConnection);
 const [selected,setSelected]=useState(''),[secret,setSecret]=useState(''),[key,setKey]=useState(''),[eventId,setEventId]=useState('test-event-1');
 const [payload,setPayload]=useState('{}'),[signed,setSigned]=useState(''),[signedAt,setSignedAt]=useState(0);
 const [role,setRole]=useState<'学生端'|'教师端'>('学生端'),[badSig,setBadSig]=useState(false),[oldTime,setOldTime]=useState(false),[fail,setFail]=useState(false),[result,setResult]=useState(''),[busy,setBusy]=useState(false);
 const update=(v:Partial<typeof form>)=>setForm(f=>({...f,...v}));
 function save(e:FormEvent){e.preventDefault();const next=saveConnection(store,user,form);if(next===store){setResult('请检查 HTTPS 地址、角色和能力配置。');return}setStore(next);setForm(blankConnection());setResult('接入配置已保存。')}
 async function rotate(id:string){if(busy)return;setBusy(true);try{const r=await rotateConnectionSecret(store,user,id);if(r.value){setStore(r.store);setSecret(r.value);setKey('');setSelected(id)}}catch{setResult('生成签名凭据失败。')}finally{setBusy(false)}}
 async function test(e:FormEvent){e.preventDefault();if(busy)return;setBusy(true);try{if(p.connections.find(c=>c.id===selected)?.kind==='H5链接'||p.connections.find(c=>c.id===selected)?.kind==='OpenAI兼容'){const r=simulateConnection(store,user,selected,role,fail);setStore(r.store);setResult('模拟访问 '+r.code)}else{const r=await simulateEvent(store,user,{connectionId:selected,secret:key,eventId,payload,timestamp:signed&&!badSig&&!oldTime?signedAt:Date.now()-(oldTime?600000:0),signature:signed&&!badSig&&!oldTime?signed:undefined,invalidSignature:badSig,fail});setStore(r.store);setResult('事件回执 '+r.code+' · '+(r.trace||''))}}catch{setResult('模拟失败，请重试。')}finally{setBusy(false)}}
 async function sign(){try{const now=Date.now();setSigned(await signDemoEvent(key,now,eventId.trim(),payload));setSignedAt(now)}catch{setResult('生成测试签名失败。')}}
 const clearSignature=()=>{setSigned('');setSignedAt(0)};
 const isChannel=['Webhook','飞书Bot'].includes(p.connections.find(c=>c.id===selected)?.kind||'');
 return <><section className="op-card"><h2>{form.id?'编辑接入':'新增外部接入'}</h2><form className="op-form" onSubmit={save}>
 <div className="op-fields"><label>接入名称<input required maxLength={60} value={form.name} onChange={e=>update({name:e.target.value})}/></label>
 <label>接入类型<select value={form.kind} onChange={e=>update({kind:e.target.value as ConnectionKind})}>{connectionKinds.map(k=><option key={k}>{k}</option>)}</select></label></div>
 <label>HTTPS 地址<input type="url" required placeholder="https://agent.campus.test/" value={form.url} onChange={e=>update({url:e.target.value})}/></label>
 {form.kind==='OpenAI兼容'&&<label>模型名称<input maxLength={80} placeholder="demo-model" value={form.model||''} onChange={e=>update({model:e.target.value})}/></label>}
 <label>能力说明<input required maxLength={500} value={form.capabilities} onChange={e=>update({capabilities:e.target.value})}/></label>
 <fieldset><legend>可访问角色</legend>{(['学生端','教师端'] as const).map(r=><label className="op-check" key={r}><input type="checkbox" checked={form.roles.includes(r)} onChange={e=>update({roles:e.target.checked?[...form.roles,r]:form.roles.filter(x=>x!==r)})}/>{r}</label>)}</fieldset>
 <label>网络策略<select value={form.network} onChange={e=>update({network:e.target.value as Connection['network']})}><option>校内</option><option>允许外网</option></select></label>
 <label className="op-check"><input type="checkbox" checked={form.enabled} onChange={e=>update({enabled:e.target.checked})}/>启用接入</label>
 <p className="muted">校内策略允许 localhost、私有地址和 .internal、.local、.campus.test 测试域名。</p>
 <div className="op-actions"><button className="primary" disabled={!form.roles.length}>保存接入</button>{form.id&&<button type="button" onClick={()=>setForm(blankConnection())}>取消编辑</button>}</div></form>
 <div className="op-table"><table><thead><tr><th>接入</th><th>范围</th><th>状态</th><th>操作</th></tr></thead><tbody>{p.connections.map(c=><tr key={c.id}><td>{c.name}<small>{c.kind}</small></td><td>{c.roles.join('、')} · {c.network}</td><td>{c.enabled?'启用':'停用'}</td><td><div className="op-actions"><button onClick={()=>{setForm(c);setResult('')}}>编辑</button><button onClick={()=>setStore(s=>saveConnection(s,user,{...c,enabled:!c.enabled}))}>{c.enabled?'停用':'启用'}</button>
 {['Webhook','飞书Bot'].includes(c.kind)&&<button disabled={busy} onClick={()=>void rotate(c.id)}>生成或轮换签名密钥</button>}</div></td></tr>)}</tbody></table></div>
 {!p.connections.length&&<p className="muted">暂无外部接入。</p>}{secret&&<SecretNotice key={secret} value={secret} clear={()=>setSecret('')}/>}</section>
 <section className="op-card"><h2>通道与智能体模拟测试</h2><form className="op-form" onSubmit={test}><label>接入对象<select required value={selected} onChange={e=>{setSelected(e.target.value);setKey('');setSecret('');clearSignature()}}><option value="">请选择</option>{p.connections.map(c=><option key={c.id} value={c.id}>{c.name} · {c.kind}</option>)}</select></label>
 {isChannel&&<p className="muted">模拟入站路径 POST {inboundPath(selected)}。此路径仅用于本地测试。</p>}
 {isChannel?<><label>签名密钥<input type="password" required value={key} onChange={e=>{setKey(e.target.value);clearSignature()}}/></label>
 <button type="button" disabled={!secret} onClick={()=>{setKey(secret);clearSignature()}}>使用刚生成的密钥</button>
 <label>外部事件编号<input required maxLength={100} value={eventId} onChange={e=>{setEventId(e.target.value);clearSignature()}}/></label>
 <label>事件 JSON 内容<textarea required maxLength={4000} value={payload} onChange={e=>{setPayload(e.target.value);clearSignature()}}/></label>
 <p className="muted">请使用测试内容，事件内容会保存在本浏览器的回执中。</p>
 <button type="button" disabled={!key} onClick={()=>void sign()}>生成测试签名</button>
 {signed&&<><label>签名时间戳（毫秒）<input type="number" value={signedAt} onChange={e=>setSignedAt(+e.target.value)}/></label><label>HMAC 签名<input value={signed} onChange={e=>setSigned(e.target.value)}/></label><button type="button" onClick={clearSignature}>清除签名</button></>}
 <label className="op-check"><input type="checkbox" checked={badSig} onChange={e=>setBadSig(e.target.checked)}/>模拟签名错误</label>
 <label className="op-check"><input type="checkbox" checked={oldTime} onChange={e=>setOldTime(e.target.checked)}/>模拟时间戳过期</label></>:
 <label>访问角色<select value={role} onChange={e=>setRole(e.target.value as typeof role)}><option>学生端</option><option>教师端</option></select></label>}
 <label className="op-check"><input type="checkbox" checked={fail} onChange={e=>setFail(e.target.checked)}/>模拟连接或处理失败</label>
 <button className="primary" disabled={!selected||busy}>执行模拟测试</button></form>{result&&<p role="status">{result}</p>}
 {p.events.map(r=><div className="op-receipt" key={r.id}><span>{r.eventId} · {r.status} · 尝试 {r.attempts} 次<small>{r.trace}</small>{r.payload&&<details><summary>查看事件内容</summary><pre>{r.payload}</pre></details>}</span>{r.status==='失败'&&<button disabled={!p.connections.some(c=>c.id===r.connectionId&&c.enabled)} onClick={()=>setStore(s=>retryEvent(s,user,r.id))}>重试事件</button>}</div>)}</section><Logs logs={p.logs}/></>;
}
function blankCampus(kind:CampusKind):CampusConfig{return {kind,name:kind,contract:'',mapping:Object.fromEntries(campusFields[kind].map(f=>[f,''])),enabled:true}}
function CampusPanel({store,user,setStore}:Omit<Props,'page'>){
 const p=visiblePlatform(store,user,'校园系统集成');
 const [form,setForm]=useState<CampusConfig>(()=>p.campus.find(c=>c.kind==='统一认证')||blankCampus('统一认证'));
 const [kind,setKind]=useState<CampusKind>('统一认证'),[batch,setBatch]=useState('batch-1'),[fail,setFail]=useState(false),[result,setResult]=useState(''),[preview,setPreview]=useState(false);
 const [externalId,setExternalId]=useState(''),[externalRole,setExternalRole]=useState('学生端');
 const [ticket,setTicket]=useState(''),[protocol,setProtocol]=useState<AuthProtocol>('SSO'),[authResult,setAuthResult]=useState(''),[authBusy,setAuthBusy]=useState(false);
 async function issue(){if(authBusy)return;setAuthBusy(true);try{const r=await issueDemoAuthTicket(store,user,externalId,externalRole);setStore(r.store);setTicket('value' in r?r.value||'':'');setProtocol(p.campus.find(c=>c.kind==='统一认证')?.protocol||'SSO');setAuthResult('签发票据 '+r.code)}catch{setAuthResult('签发失败，请重试。')}finally{setAuthBusy(false)}}
 async function consume(){if(authBusy)return;setAuthBusy(true);try{const r=await consumeDemoAuthTicket(store,user,ticket,protocol);setStore(r.store);setAuthResult('验证票据 '+r.code)}catch{setAuthResult('验证失败，请重试。')}finally{setAuthBusy(false)}}
 function changeKind(k:CampusKind){setForm(p.campus.find(c=>c.kind===k)||blankCampus(k));setKind(k);setPreview(false);setResult('')}
 function save(e:FormEvent){e.preventDefault();const next=saveCampus(store,user,form);if(next===store){setResult('请填写契约版本和互不重复的字段映射。');return}setStore(next);setResult('集成配置已保存。')}
 function run(e:FormEvent){e.preventDefault();const r=simulateCampus(store,user,kind,batch,fail);setStore(r.store);setResult('模拟同步 '+r.code+' · '+(r.trace||''))}
 return <><section className="op-card"><h2>集成契约与字段映射</h2><form className="op-form" onSubmit={save}>
 <label>集成类型<select value={kind} onChange={e=>changeKind(e.target.value as CampusKind)}>{campusKinds.map(k=><option key={k}>{k}</option>)}</select></label>
 <label>系统名称<input required maxLength={60} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
 <label>契约版本<input required maxLength={80} placeholder="例如 v1" value={form.contract} onChange={e=>setForm({...form,contract:e.target.value})}/></label>
 {kind==='统一认证'&&<label>认证协议<select value={form.protocol||'SSO'} onChange={e=>setForm({...form,protocol:e.target.value as AuthProtocol})}><option>SSO</option><option>CAS</option><option>OAuth2</option></select></label>}
 <fieldset><legend>外部字段名称</legend>{campusFields[kind].map(f=><label key={f}>{f}<input required value={form.mapping[f]||''} onChange={e=>setForm({...form,mapping:{...form.mapping,[f]:e.target.value}})}/></label>)}</fieldset>
 <label className="op-check"><input type="checkbox" checked={form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})}/>启用集成</label>
 <button className="primary">保存集成配置</button></form></section>
 <section className="op-card"><h2>同步与回执</h2><form className="op-form" onSubmit={run}>
 <label>批次编号<input required maxLength={100} value={batch} onChange={e=>setBatch(e.target.value)}/></label>
 <label className="op-check"><input type="checkbox" checked={fail} onChange={e=>setFail(e.target.checked)}/>模拟上游超时</label>
 <button className="primary" disabled={!p.campus.some(c=>c.kind===kind&&c.enabled)}>执行模拟同步</button></form>
 <button disabled={!p.campus.some(c=>c.kind===kind&&c.enabled)} onClick={()=>setPreview(!preview)}>{preview?'收起映射预览':'预览映射数据'}</button>
 {preview&&<pre>{JSON.stringify(campusPreview(store,user,kind).slice(0,20),null,2)}</pre>}
 {p.snapshots?.[kind]&&<details><summary>查看最近同步镜像</summary><pre>{JSON.stringify(p.snapshots[kind]!.slice(0,20),null,2)}</pre></details>}
 {result&&<p role="status">{result}</p>}
 {p.syncs.map(r=><div className="op-receipt" key={r.id}><span>{r.kind} · {r.eventId} · {r.status} · {r.count} 条<small>{r.trace}</small></span>{r.status==='失败'&&<button onClick={()=>setStore(s=>retryCampus(s,user,r.id))}>重试同步</button>}</div>)}</section>
 {kind==='统一认证'&&<section className="op-card"><h2>统一认证映射测试</h2><p className="muted">先同步统一认证镜像，再核对外部编号与角色。</p>
 <form className="op-form" onSubmit={e=>{e.preventDefault();const r=simulateCampusLogin(store,user,externalId,externalRole);setStore(r.store);setResult('模拟认证 '+r.code)}}>
 <label>外部用户编号<input required value={externalId} onChange={e=>setExternalId(e.target.value)}/></label>
 <label>外部角色<select value={externalRole} onChange={e=>setExternalRole(e.target.value)}><option>学生端</option><option>教师端</option><option>管理端</option></select></label>
 <button disabled={!p.snapshots?.['统一认证']}>测试认证映射</button></form>
 <div className="op-form"><p className="muted">签发五分钟有效的一次性模拟票据，验证协议匹配及重复使用。此流程不会创建登录会话。</p>
 <button disabled={!externalId.trim()||!p.snapshots?.['统一认证']||authBusy} onClick={()=>void issue()}>签发测试票据</button>
 <label>测试票据<input value={ticket} type="password" autoComplete="off" onChange={e=>setTicket(e.target.value)}/></label>
 <label>验证协议<select value={protocol} onChange={e=>setProtocol(e.target.value as AuthProtocol)}><option>SSO</option><option>CAS</option><option>OAuth2</option></select></label>
 <button disabled={!ticket||authBusy} onClick={()=>void consume()}>验证测试票据</button>{authResult&&<p role="status">{authResult}</p>}</div></section>}<Logs logs={p.logs}/></>;
}
export function OpenPlatformPanel(props:Props){
 return <div className="op-page"><div className="heading"><div><h1>{props.page}</h1><p>管理开放平台配置与调用记录。</p></div></div>
 <p className="op-boundary">当前为浏览器本地模拟环境。配置与回执保存在本浏览器，正式接口、签名网关及校园系统联调需服务端部署与校方授权。请勿输入生产密钥。</p>
 <GatewayClientPanel page={props.page}/>
 {props.page==='API与令牌'?<ApiPanel {...props}/>:props.page==='外部智能体与通道'?<ConnectionPanel {...props}/>:<CampusPanel {...props}/>}</div>;
}
export function ExternalPortal({store,user}:{store:Store;user:User}){
 const connections=portalConnections(store,user);
 const [selected,setSelected]=useState(''),[question,setQuestion]=useState(''),[messages,setMessages]=useState<DemoMessage[]>([]),[error,setError]=useState('');
 if(!connections.length)return null;
 return <section className="op-card op-portal"><h2>外部智能体</h2>
 {connections.map(c=><div className="op-receipt" key={c.id}><span><b>{c.name}</b><small>{c.capabilities}</small></span>
 {c.kind==='H5链接'?<a href={c.url} target="_blank" rel="noopener noreferrer">打开 H5</a>:<button onClick={()=>{setSelected(c.id);setMessages([]);setQuestion('');setError('')}}>打开模拟对话</button>}</div>)}
 {connections.some(c=>c.id===selected)&&<form className="op-form" onSubmit={e=>{
  e.preventDefault();const q=question.trim();if(!q)return;
  const next:DemoMessage[]=[...messages.slice(-38),{role:'user',content:q}],response=demoCompletion(store,user,selected,next);
  if(!response){setError('接入不可用。');return}
  setMessages([...next,response.choices[0].message]);setQuestion('');setError('');
 }}>
 <div className="op-conversation" role="log">{messages.map((m,i)=><p key={i}><b>{m.role==='user'?'我':'助手'} · </b>{m.content}</p>)}</div>
 <label>测试问题<input required maxLength={1000} value={question} onChange={e=>setQuestion(e.target.value)}/></label><button className="primary" disabled={!question.trim()}>发送模拟问题</button>
 {error&&<p role="status">{error}</p>}<button type="button" onClick={()=>setSelected('')}>关闭对话</button></form>}</section>;
}
