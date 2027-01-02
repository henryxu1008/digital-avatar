import {useState} from 'react'
import type {PlatformSkill} from './platform-skills'
import {Activity,Boxes,KeyRound,ShieldCheck} from 'lucide-react'
import {pages} from './open-sandbox'

type Skill={id:string;name:string;instruction:string;agentId:string}
type App={id?:string;name:string;owner:string;orgId:string;limit:number;daily:number;enabled:boolean;scopes:string[];agentIds:string[];skills:Skill[];used?:number;usage?:{day:string;count:number}}
type Log={id:string;subject:string;trace:string;time:number;action:string;code:number}
export type Snapshot={school?:boolean;notice?:string;applications?:App[];organizations?:{id:string;name:string}[];tokens:{id:string;appId?:string;name:string;revoked:boolean;expiresAt:number;suffix?:string}[];logs:Log[];agents:{id:string;enabled?:boolean}[]}
type Props={section:string;state:Snapshot;published:PlatformSkill[];base:string;go:(s:string)=>void;refresh:()=>Promise<void>;request:(path:string,method?:string,data?:unknown,credential?:string)=>Promise<{code:number;body:any;trace:string}>}
const operations=[
 ['技能执行','skills:execute','POST','/api/v1/skills/{id}/execute'],
 ['课程查询','courses:read','GET','/api/v1/courses'],
 ['智能体调用','agents:invoke','POST','/api/v1/agents/{id}/chat/completions'],
 ['用量查询','usage:read','GET','/api/v1/usage']
]
const blank=():App=>({name:'',owner:'',orgId:'',limit:60,daily:5000,enabled:true,skills:[],scopes:[],agentIds:[]})
const toggle=(a:string[],x:string)=>a.includes(x)?a.filter(v=>v!==x):[...a,x]
const today=()=>new Date().toISOString().slice(0,10)
const usage=(a:App)=>a.used??(a.usage?.day===today()?a.usage.count:0)
export function GatewayApplications({section,state,published,base,go,refresh,request}:Props){
 const [editing,edit]=useState<App|null>(null),[selected,select]=useState(''),[keyName,nameKey]=useState(''),[days,setDays]=useState(90)
 const [busy,wait]=useState(false),[error,report]=useState(''),[issued,reveal]=useState(''),[token,setToken]=useState('')
 const {school}=state
 const [op,pick]=useState(school?3:0),[target,setTarget]=useState(''),[input,setInput]=useState(''),[result,show]=useState(''),[query,search]=useState('')
 const apps=state.applications||[],app=apps.find(a=>a.id===selected),agents=state.agents.filter(a=>a.enabled!==false)
 const [title,scope,method,pattern]=school?['用量查询','open:manage','POST','/api/market']:operations[op]
 const path=target?pattern.replace('{id}',encodeURIComponent(target)):pattern
 const payload=school?{ref:app?.id}:op===0?{input}:op===2?{messages:[{role:'user',content:input}]}:undefined
 const resources=op===0?app?.skills:app?.agentIds.map(id=>({id,name:id}))
 const change=(id:string)=>{select(id);setTarget('');show('');setToken('');reveal('');report('')}
 async function submit(route:string,data:unknown){
  if(busy)return
  wait(true);report('')
  try{
   const res=await request(route,'POST',data)
   if(res.code>=300)throw Error(res.body.error||'提交失败')
   if(res.body.value){reveal(res.body.value);setToken(res.body.value);nameKey('')}
   if(route==='/admin/applications'){change(res.body.id);edit(null)}
   if(route.endsWith('/revoke')){reveal('');setToken('')}
   try{await refresh()}catch{report('操作已提交，刷新状态失败，请手动刷新。')}
  }catch(e){report(e instanceof Error?e.message:'提交失败')}finally{wait(false)}
 }
 async function run(){
  if(busy||!app||!school&&!token.trim())return
  if(!school&&method==='POST'&&!window.confirm('将向服务端智能体发送输入内容，可能产生费用。确认调用？'))return
  wait(true);report('');show('')
  try{
   const start=performance.now(),r=await request(path,method,payload,token.trim())
   show(JSON.stringify({status:r.code,trace:r.trace,ms:Math.round(performance.now()-start),data:r.body},null,2))
   await refresh()
  }catch{report('请求或刷新失败，请先核对网关记录。')}finally{wait(false)}
 }
 const selector=<label>选择应用<select disabled={busy} value={selected} onChange={e=>change(e.target.value)}><option value="">请选择应用</option>{apps.map(a=><option key={a.id} value={a.id}>{a.name}{!a.enabled?'（停用）':''}</option>)}</select></label>
 const logs=state.logs.filter(l=>(l.action+l.trace+l.subject).toLowerCase().includes(query.toLowerCase()))
 const activity=<section><div className="obar"><h2>网关审计 · 最近 100 条</h2><input placeholder="操作、对象 ID 或追踪 ID" value={query} onChange={e=>search(e.target.value)}/></div>
 <div className="owrap"><table><thead><tr>{['时间','操作','对象','状态','追踪 ID'].map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{logs.slice(0,section===pages[0]?5:100).map(l=><tr key={l.id}><td>{new Date(l.time).toLocaleString()}</td><td>{l.action}</td><td>{apps.find(a=>a.id===l.subject)?.name||l.subject}</td><td>{l.code}</td><td><code>{l.trace}</code></td></tr>)}</tbody></table></div>{!logs.length&&<p>暂无记录</p>}</section>
 if(!state.applications)return <p>当前网关尚未支持应用管理，请更新网关服务。原接口仍可通过原有工具使用。</p>
 if(section===pages[5])return activity
 if(section===pages[0])return <><div className="ometrics">{([
  ['启用应用',apps.filter(a=>a.enabled).length,Boxes],['今日用量 · UTC',apps.reduce((s,a)=>s+usage(a),0),Activity],
  ['有效应用密钥',state.tokens.filter(k=>k.appId&&!k.revoked&&k.expiresAt>Date.now()&&apps.some(a=>a.enabled&&a.id===k.appId)).length,KeyRound],
  ['可用智能体',agents.length,ShieldCheck]
 ] as const).map(([label,value,I],i)=><section key={label}><div className="obar">{label}<span className={'oicon i'+i}><I/></span></div><strong>{value}</strong></section>)}</div>
 <div className="oactions">{pages.slice(1).map(p=><button key={p} onClick={()=>go(p)}>{p}</button>)}</div>{activity}</>
 const patch=(v:Partial<App>)=>editing&&edit({...editing,...v})
 return <>
 {(state.notice||error)&&<p role="alert">{state.notice||error}</p>}
 {section===pages[1]&&<>
 <section><div className="obar"><h2>网关应用</h2>{!school&&<button className="opr" disabled={busy} onClick={()=>{change('');edit(blank())}}>创建应用</button>}</div>
 <div className="owrap"><table><thead><tr>{['名称','负责人','能力',school?'累计用量 / 上限':'今日用量 / 上限','状态','操作'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
 {apps.map(a=><tr key={a.id}><td>{a.name}</td><td>{a.owner}</td><td>{a.scopes.length} 项</td><td>{usage(a)} / {a.daily}</td><td>{a.enabled?'已启用':'已停用'}</td>
 <td><button disabled={busy} className="ol" onClick={()=>{change(a.id!);edit(null)}}>管理密钥</button>{!school&&<><button className="ol" disabled={busy} onClick={()=>{change('');edit(a)}}>编辑授权</button>
 <button className="ol" disabled={busy} onClick={()=>window.confirm('确认变更应用状态？所有关联密钥立即生效。')&&submit('/admin/applications/status',{id:a.id,enabled:!a.enabled})}>{a.enabled?'停用':'启用'}</button></>}</td></tr>)}</tbody></table></div>
 {!apps.length&&<p>{school?'暂无已确认的授权。':'创建应用并授权后，再生成调用密钥。'}</p>}</section>
 {!school&&editing&&<section className="oform"><h2>{editing.id?'编辑应用':'创建网关应用'}</h2>
 <div className="orow"><label>应用名称<input value={editing.name} maxLength={60} onChange={e=>patch({name:e.target.value})}/></label><label>负责人<input value={editing.owner} onChange={e=>patch({owner:e.target.value})}/></label></div>
 <h3>能力授权</h3>
 {operations.map(([n,s])=><div key={s} className="ogrant"><label><input type="checkbox" checked={editing.scopes.includes(s)} onChange={()=>patch({scopes:toggle(editing.scopes,s)})}/>{n}<small>{s}</small></label></div>)}
 {editing.scopes.includes('courses:read')&&<label>课程所属组织<select value={editing.orgId||''} onChange={e=>patch({orgId:e.target.value})}><option value="">请选择网关快照中的组织</option>{state.organizations?.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
 {editing.scopes.includes('agents:invoke')&&<div className="ogrant">{agents.map(a=><label key={a.id}><input type="checkbox" checked={editing.agentIds.includes(a.id)} onChange={()=>patch({agentIds:toggle(editing.agentIds,a.id)})}/>{a.id}</label>)}</div>}
 {editing.scopes.includes('skills:execute')&&<>
 <label>选择已发布技能<select value="" onChange={e=>{const k=published.find(s=>s.id===e.target.value);if(k)patch({skills:[...editing.skills.filter(x=>x.id!==k.id),{id:k.id,name:k.name,instruction:k.instruction,agentId:''}]})}}>
 <option value="">添加或更新技能快照</option>{published.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <p>授权将把所选技能的指令快照发送至网关，不包含附件和脚本。源技能后续调整或停用不会自动撤回快照，需在此更新或移除授权。</p>
 {editing.skills.map(k=><div className="obar" key={k.id}><b>{k.name}</b><select aria-label={k.name+'执行智能体'} value={k.agentId} onChange={e=>patch({skills:editing.skills.map(x=>x.id===k.id?{...x,agentId:e.target.value}:x)})}><option value="">选择执行智能体</option>{agents.map(a=><option key={a.id}>{a.id}</option>)}</select><button onClick={()=>patch({skills:editing.skills.filter(x=>x.id!==k.id)})}>移除</button></div>)}</>}
 {!agents.length&&editing.scopes.some(s=>s.endsWith(':invoke')||s.endsWith(':execute'))&&<p>需先在网关登记可用智能体。</p>}
 <div className="orow"><label>每分钟上限<input type="number" value={editing.limit} onChange={e=>patch({limit:+e.target.value})}/></label><label>每日上限（UTC）<input type="number" value={editing.daily} onChange={e=>patch({daily:+e.target.value})}/></label></div>
 <div className="oactions"><button disabled={busy} onClick={()=>edit(null)}>取消</button><button className="opr" disabled={busy} onClick={()=>submit('/admin/applications',editing)}>保存应用</button></div></section>}
 {app&&<section className="oform"><h2>{app.name} · 应用密钥</h2>
 {state.tokens.filter(k=>k.appId===app.id).map(k=><div key={k.id} className="obar"><span>{k.name} · ••••{k.suffix} · {new Date(k.expiresAt).toLocaleDateString()} 到期</span>{k.revoked?'已撤销':k.expiresAt<=Date.now()?'已过期':<button disabled={busy} onClick={()=>window.confirm('确认撤销此密钥？')&&submit('/admin/tokens/'+k.id+'/revoke',{})}>撤销</button>}</div>)}
 {!school&&<><div className="orow"><label>密钥名称<input value={keyName} onChange={e=>nameKey(e.target.value)}/></label><label>有效天数<input type="number" value={days} onChange={e=>setDays(+e.target.value)}/></label></div>
 <button disabled={!app.enabled||busy||!keyName.trim()} onClick={()=>submit('/admin/applications/keys',{id:app.id,name:keyName,days})}>生成应用密钥</button></>}
 {issued&&<><label>仅展示一次，离开前请妥善保存<input readOnly value={issued} onFocus={e=>e.target.select()}/></label><button onClick={()=>reveal('')}>关闭显示</button></>}
 <button className="opr" disabled={busy} onClick={()=>{pick(school?3:0);setTarget('');show('');reveal('');go(pages[2])}}>前往在线调试</button></section>}
 </>}
 {section===pages[2]&&<section className="oform"><h2>API 中心 · 真实请求</h2>
 <div className="oactions">{operations.map(([label],i)=>(!school||i===3)&&<button className={i===op?'chosen':''} key={label} onClick={()=>{pick(i);setTarget('');show('')}}>{label}</button>)}</div>
 <div className="opath"><b>{method}</b><code>{path}</code>{scope}</div>
 <div className="orow">{selector}{!school&&<label>应用密钥<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></label>}</div>
 {!school&&method==='POST'&&<><label>目标资源<select value={target} onChange={e=>{setTarget(e.target.value);show('')}}><option value="">请选择</option>{resources?.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
 <label>输入内容<textarea rows={4} value={input} onChange={e=>setInput(e.target.value)}/></label></>}
 {!school&&<details><summary>cURL 调用方式</summary><pre>{'curl -X '+method+' '+JSON.stringify(base+path)+' -H "Authorization: Bearer $API_KEY"'+(payload?' -H "Content-Type: application/json" -d '+JSON.stringify(payload).replaceAll("'","'\\''").replace(/^|$/g,"'"):'')}</pre></details>}
 <button className="opr" disabled={busy||!app||!school&&(!app.enabled||!token.trim()||method==='POST'&&(!target||!input.trim()))} onClick={run}>发送{title}请求</button>{result&&(!school||app)&&<pre role="status">{result}</pre>}</section>}
 </>
}
