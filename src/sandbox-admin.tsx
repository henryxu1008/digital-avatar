import type {Me} from '../shared/teaching-api.ts'
import {reserveOperation,fingerprintOf} from './operation-receipt.ts';
import {schoolSandboxTransport} from './school-sandbox-transport.ts'
import {requestBody} from '../shared/request-limits.mjs'
import {useEffect,useState,useMemo,useRef,type ReactNode} from 'react'
import {Activity,Boxes,CheckCircle2,HardDrive,Play,RefreshCw,X,FileText} from 'lucide-react'
import {executionTransport,submitExecution,type ExecutionBackend,type ExecutionFile,type ExecutionReceipt} from './execution-service'
import {ExecutionFileView} from './execution-panel'
import './open-console.css'
import './sandbox-admin.css'

type Env={name:ExecutionBackend;choices:string[];image:string;cpu:number;memory:number;parallel:number;timeout:number;enabled:boolean}
type Policy={quota:number;parallel:number;days:number;max:number;space:number;extensions:string[]}
type Task=Pick<ExecutionReceipt,'backend'|'createdAt'|'finishedAt'|'id'|'error'|'status'|'logs'>&{owner:string}
type Asset=ExecutionFile&{owner:string;expires:number;trashed:number|null;approved:number|null}
type State={principalId:string;time:number;envs:Env[];running:number;storage:number;liveCount:number;policy:Policy;types:string[];tasks:Task[];files:Asset[];
 history:{time:number;actor:string;action:string;target:string}[];trend:{hour:string;backend:string;n:number;done:number}[]}
const tabs=['沙盒概览','执行环境','执行任务','产物管理','安全与策略']
const colors=['#5e52d9','#20aa90','#5699e7','#edaa42']
const size=(n:number)=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB'
const date=(n:string|number)=>new Date(n).toLocaleString('zh-CN',{hour12:false})
const duration=(t:Task)=>t.finishedAt?((Date.parse(t.finishedAt)-Date.parse(t.createdAt))/1000).toFixed(2)+' s':'—'
const tag=(t:string)=><span className={'otag '+(/已超时|失败|过期/.test(t)?'bad':/执行中|待|停用|取消|未授权|回收/.test(t)?'off':'')}>{t}</span>
const bar=(title:ReactNode,action?:ReactNode)=><div className="obar"><h2>{title}</h2>{action}</div>
const info=(items:[string,ReactNode][])=> <div>{items.map(([k,v])=><div key={k} className="obar sline"><p>{k}</p><b>{v}</b></div>)}</div>
function Table({heads,rows}:{heads:string;rows:ReactNode[][]}){
 const [page,set]=useState(0),pages=Math.max(1,Math.ceil(rows.length/15)),cur=Math.min(page,pages-1)
 return <><div className="owrap"><table><thead><tr>{heads.split(' ').map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{rows.slice(cur*15,cur*15+15).map((a,i)=><tr key={i}>{a.map((x,j)=><td key={j}>{x}</td>)}</tr>)}</tbody></table>
 {!rows.length&&<div className="oempty">暂无匹配记录</div>}</div>
 {pages>1&&<div className="oactions opager"><button disabled={!cur} onClick={()=>set(cur-1)}>上一页</button>{cur+1} / {pages}<button disabled={cur===pages-1} onClick={()=>set(cur+1)}>下一页</button></div>}</>
}
function Charts({s}:{s:State}){
 const [range,R]=useState(0),count=[24,7,30][range],unit=range?86400000:3600000
 const end=Math.floor(s.time/unit)*unit+unit,start=end-count*unit
 const series=[Array(count).fill(0),Array(count).fill(0)],byEnv=new Map<string,number>()
 for(const row of s.trend){
  const i=Math.floor((Date.parse(row.hour)-start)/unit)
  if(i>=0&&i<count){series[0][i]+=row.n;series[1][i]+=row.done;byEnv.set(row.backend,(byEnv.get(row.backend)||0)+row.n)}
 }
 const max=Math.max(4,Math.ceil(Math.max(...series[0])/4)*4)
 const total=series[0].reduce((a,b)=>a+b,0)
 let prev=0
 const legend=[...byEnv].map(([name,n],i)=>{const a=prev;prev+=100*n/total;return {name,n,color:colors[i%colors.length],stop:colors[i%colors.length]+' '+a+'% '+prev+'%'}})
 const ranges=['近 24 小时','近 7 天','近 30 天']
 return <div className="otwo"><section>{bar('任务趋势',<div className="oseg">{ranges.map((t,i)=><button key={i} className={range===i?'active':''} onClick={()=>R(i)}>{t}</button>)}</div>)}
 <div className="oplot"><div className="olegend oactions"><span><i/>提交任务</span><span><i style={{background:colors[1]}}/>其中已完成</span><small>UTC · 次</small></div>
 <svg viewBox="0 0 610 174" role="img" aria-label="执行趋势"><defs><linearGradient id="sbgrad" x2="0" y2="1"><stop stopColor="#6b5beb" stopOpacity=".21"/><stop offset="1" stopColor="#6b5beb" stopOpacity=".01"/></linearGradient></defs>
 {[0,1,2,3,4].map(i=><g key={i}><text x="0" y={145-i*33}>{max*i/4}</text><path d={'M36 '+(141-i*33)+'H593'} strokeDasharray="4 4" stroke="#e7e9f5"/></g>)}
 {series.map((arr,j)=>{const path=arr.map((v,i)=>(i?'L':'M')+(36+557*i/(count-1))+' '+(141-v*132/max)).join(' ');return <g key={j}>{!j&&<path d={path+'V141H36Z'} fill="url(#sbgrad)"/>}<path d={path} fill="none" strokeWidth="2.6" stroke={colors[j]} strokeLinejoin="round"/></g>})}
 {series[0].map((_,i)=>i%Math.ceil(count/7)===0&&<text key={i} x={36+557*i/(count-1)} y="170" textAnchor="middle">{new Date(start+i*unit).toISOString().slice(range?5:11,range?10:16)}</text>)}</svg></div></section>
 <section>{bar('环境使用分布',<small>{ranges[range]}</small>)}<div className="split"><div className="donut" style={{background:total?'conic-gradient('+legend.map(l=>l.stop).join(',')+')':'#eff0f6'}}><div><strong>{total}</strong><small>次执行</small></div></div><div>{legend.map(l=><div key={l.name} className="legend"><i style={{background:l.color}}/>{l.name}<b>{(100*l.n/total).toFixed(1)}%</b></div>)}{!total&&<p>尚无执行记录</p>}</div></div></section></div>
}
type Config=Env|Policy
function Settings({value,types,save,busy}:{value:Config;types:string[];save:(data:Config)=>void;busy:boolean}){
 const [draft,D]=useState(value)
 function number(k:string,label:string,min:number,max:number,step=1){
  return <label>{label}<input type="number" required min={min} max={max} step={step} value={String(draft[k as keyof Config]??'')} onChange={e=>D({...draft,[k]:e.target.value===''?'':Number(e.target.value)})}/></label>
 }
 return <form className="oform" onSubmit={e=>{e.preventDefault();save(draft)}}>
 {'name'in draft?<><h3>{draft.name}</h3><label>部署允许的镜像<select value={draft.image} onChange={e=>D({...draft,image:e.target.value})}>{!draft.choices.includes(draft.image)&&<option value={draft.image}>原镜像已移除，请重新选择</option>}{draft.choices.map(c=><option key={c}>{c}</option>)}</select></label>
 {number('cpu','CPU 核数',0.1,4,0.1)}{number('memory','内存（MB）',64,2048)}{number('timeout','执行超时（秒）',1,300)}{number('parallel','环境并发上限',1,6)}
 <label>环境状态<select value={String(draft.enabled)} onChange={e=>D({...draft,enabled:e.target.value==='true'})}><option value="true">启用</option><option value="false">停用</option></select></label><p>仅影响后续任务。新增镜像由部署方配置。</p></>:
 <div className="ocards"><section><h2>任务与资源限制</h2>{number('quota','每人每日任务上限（UTC）',1,10000)}{number('parallel','每人最大并发数',1,6)}{number('max','每次任务产物总量上限（MB）',1,16)}{number('space','每人存储配额（MB）',1,4096)}</section>
 <section><h2>产物与网络策略</h2>{number('days','新文件保留天数',1,90)}<p>允许的扩展名</p><div className="oactions">{types.map(t=><button key={t} type="button" aria-pressed={draft.extensions.includes(t)} className={draft.extensions.includes(t)?'chosen':''} onClick={()=>D({...draft,extensions:draft.extensions.includes(t)?draft.extensions.filter(x=>x!==t):[...draft.extensions,t]})}>{t}</button>)}</div>
 <p>临时实例固定禁止联网，结束后立即销毁。过期或回收满 7 天后清理文件。回收期间仍占用配额。</p></section></div>}
 <div className="oactions"><button className="opr" disabled={busy}>{'name'in draft?'保存配置':'保存策略'}</button></div></form>
}
export function SandboxAdmin({userId,notify,school}:{school?:Me;userId:string;notify:(s:string)=>void}){
 const [secret,K]=useState(''),[token,connect]=useState(''),[data,set]=useState<State>(),[error,report]=useState(''),[busy,B]=useState(false)
 const [page,P]=useState(0),[modal,M]=useState(''),[id,I]=useState(''),[q,Q]=useState(''),[filter,F]=useState('全部'),[group,G]=useState(0),[why,Y]=useState('')
 const transport=useMemo(()=>school?schoolSandboxTransport(school):executionTransport(token),[token,school]),seq=useRef(0)
 const base='/api/learning-execution/'
 async function request(path:string,body?:unknown){
  const r=await transport(base+path,{method:body?'POST':'GET',cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000),
   headers:{'X-Execution-Owner':userId,...(body?{'Content-Type':'application/json'}:{})},body:body?requestBody(base+path,body):undefined})
  if(!r.headers.get('content-type')?.includes('application/json'))throw Error('当前站点未接入执行服务')
  const result=await r.json()
  if(!r.ok)throw Error(result.error||'服务不可用')
  return result
 }
 async function refresh(){
  const n=++seq.current
  try{
   const s:State=await request('admin/state')
   if(s.principalId!==userId||!Array.isArray(s.envs))throw Error('执行账号不匹配')
   if(n===seq.current){set(s);report('')}
  }catch(e){if(n===seq.current){set(undefined);connect('');M('');report(e instanceof Error?e.message:'连接失败')}}
 }
 useEffect(()=>{
  if(!token&&!school)return
  void refresh()
  const timer=setInterval(()=>void refresh(),10000)
  return()=>{seq.current++;clearInterval(timer)}
 },[token,school])
 useEffect(()=>{const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)M('')};window.addEventListener('keydown',esc);return()=>window.removeEventListener('keydown',esc)},[busy])
 function go(n:number){P(n);M('');Q('');F('全部');G(0)}
 const show=(m:string,i:string)=>{M(m);I(i);Y('');report('')}
 const title=<div className="obar"><div className="oactions"><h1>沙盒与产物</h1>{tag(data?'已连接':'待连接')}</div>
 {data&&<div className="oactions"><small>更新于 {date(data.time)}</small><button onClick={()=>void refresh()}><RefreshCw/>刷新</button>
 {!school&&<button disabled={busy} onClick={()=>{seq.current++;connect('');set(undefined);go(0)}}>断开连接</button>}
 <button className="opr" disabled={!data.envs.some(e=>e.enabled)} onClick={()=>show('运行测试',data.envs.find(e=>e.enabled)!.name)}><Play/>运行测试</button></div>}</div>
 const nav=<div className="otabs">{tabs.map((t,i)=><button key={i} className={page===i?'chosen':''} onClick={()=>go(i)}>{t}</button>)}</div>
 if(!data)return <div className="odev sand">{title}{nav}<section className="oform"><h2>连接执行服务</h2>
 {school?<p>使用当前校园身份访问沙盒，无需单独令牌。</p>:<><p>{tabs[page]}需要同源执行服务。使用管理员 {userId} 的独立执行令牌，凭据仅保留在当前页面内存。</p>
 {import.meta.env.VITE_STATIC_PREVIEW==='true'?<p>静态预览未部署执行服务，请使用已配置执行代理的站点。</p>:<>
 <label>管理执行令牌<input type="password" autoComplete="off" value={secret} onChange={e=>K(e.target.value)}/></label>
 <div><button className="opr" disabled={!secret.trim()||!!token} onClick={()=>{connect(secret.trim());K('')}}>{token?'连接中…':'连接服务'}</button></div></>}</>}
 {error&&<p role="alert">{error}</p>}</section></div>
 const s=data,env=s.envs.find(e=>e.name===id),task=s.tasks.find(t=>t.id===id),file=s.files.find(f=>f.id===id)
 const live=(f:Asset)=>f.trashed===null&&f.expires>s.time
 const canRead=(f:Asset)=>live(f)&&(f.owner===userId||f.approved===1)
 const usable=s.envs.filter(e=>e.enabled),ended=s.tasks.filter(t=>t.finishedAt&&t.status!=='已取消')
 async function execute(fn:()=>Promise<string>){
  if(busy)return
  B(true);report('')
  try{const note=await fn();M('');notify(note);await refresh()}
  catch(e){report(e instanceof Error?e.message:'操作失败，请先核对执行记录')}
  finally{B(false)}
 }
 const action=(path:string,b:unknown,note:string)=>void execute(async()=>{await request(path,b);return note})
 const config=(c:Config)=>action('admin/config','name'in c?c:{...c,name:'policy'},'配置已保存')
 const button=(t:string,f:()=>void,style='ol')=><button className={style} disabled={busy} onClick={f}>{t}</button>
 const search=(placeholder:string,opts:string[])=><div className="oactions"><input type="search" placeholder={placeholder} value={q} onChange={e=>Q(e.target.value)}/><select aria-label="筛选" value={filter} onChange={e=>F(e.target.value)}>{['全部',...opts].map(x=><option key={x}>{x}</option>)}</select></div>
 const match=(a:string[])=>a.join(' ').toLowerCase().includes(q.trim().toLowerCase())&&(filter==='全部'||a.includes(filter))
 const taskTable=(list:Task[])=><Table key={q+filter} heads="任务编号 运行环境 提交人 状态 耗时 提交时间 操作" rows={list.map(t=>[<code title={t.id}>{t.id.slice(0,10)}</code>,t.backend,t.owner,tag(t.status),duration(t),date(t.createdAt),button('查看详情',()=>show('任务详情',t.id))])}/>
 const values=[usable.length+' / '+s.envs.length,s.running,ended.length?(100*ended.filter(t=>t.status==='已完成').length/ended.length).toFixed(1)+'%':'—',s.liveCount]
 const notes=['已启用 / 已配置','当前服务进程','最近 '+ended.length+' 个已结束任务','含回收站共占用 '+size(s.storage)]
 const run=()=>void execute(async()=>{
  if(!env?.enabled)throw Error('环境未启用')
  const input={backend:env.name,workspace:'临时实例' as const,script:env.name==='Python'?'with open("check.txt","w") as f: f.write("OK")':'require("node:fs").writeFileSync("check.txt","OK")'};
  const intent=school?await reserveOperation('school-admin-sandbox/'+JSON.stringify([school.school,school.role,userId])+'/'+await fingerprintOf(input)):undefined;
  const result=await submitExecution(userId,{...input,idempotencyKey:intent?.id??crypto.randomUUID()},transport);
  if(result.submittedTaskId)await intent?.confirm()
  go(2);Q(result.submittedTaskId||'');return '已提交，请查看任务结果'
 })
 return <div className="odev sand">{title}{nav}
 {error&&!modal&&<p role="alert">{error}</p>}
 {page===0&&<><div className="ometrics">{[Boxes,Activity,CheckCircle2,HardDrive].map((Icon,i)=><section key={i} onClick={()=>go([1,2,2,3][i])}><div className="obar">{['可用环境','运行中实例','任务成功率','可用产物'][i]}<span className={'oicon i'+i}><Icon/></span></div><strong>{values[i]}</strong><small>{notes[i]}</small></section>)}</div>
 <Charts s={s}/><section>{bar('最近执行任务',button('全部任务 →',()=>go(2)))}{taskTable(s.tasks.slice(0,5))}</section></>}
 {page===1&&<section>{bar('执行环境',<small>临时实例 · 仅列出部署清单中的环境</small>)}<Table heads="环境 镜像版本 资源上限 超时 并发 状态 操作" rows={s.envs.map(e=>[<b>{e.name}</b>,<code>{e.image}</code>,e.cpu+' 核 / '+e.memory+' MB',e.timeout+' s',e.parallel,tag(e.enabled?'已启用':'已停用'),<div className="oactions">{button('配置',()=>show('配置环境',e.name))}{e.enabled&&button('测试',()=>show('运行测试',e.name))}</div>])}/></section>}
 {page===2&&<section>{bar('执行任务',search('编号、运行环境或账号',[...new Set(s.tasks.map(t=>t.status))]))}<p>最近 500 条记录 · 每 10 秒刷新</p>{taskTable(s.tasks.filter(t=>match([t.id,t.backend,t.owner,t.status])))}</section>}
 {page===3&&<section>{bar(<div className="oseg">{['全部产物','已过期','回收站','访问记录'].map((x,i)=><button key={i} className={group===i?'active':''} onClick={()=>{G(i);Q('');F('全部')}}>{x}</button>)}</div>,search('文件名、用户或编号',group===3?[...new Set(s.history.map(h=>h.action))]:s.envs.map(e=>e.name)))}
 {group===3?<Table key={q+filter} heads="时间 操作 对象 操作人" rows={s.history.filter(h=>match([h.actor,h.action,h.target])).map(h=>[date(h.time),h.action,h.target,h.actor])}/>:<>
 <p>最近 500 份文件，所有人批准后才能查看内容。</p><Table key={group+q+filter} heads="文件 来源任务 所有人 权限 到期时间 操作" rows={s.files.filter(f=>group===(f.trashed!==null?2:live(f)?0:1)&&match([f.name,f.owner,f.taskId,f.id,s.tasks.find(t=>t.id===f.taskId)?.backend||''])).map(f=>[
 <b>{f.name}<small>{size(f.size)}</small></b>,button(f.taskId.slice(0,10),()=>show('任务详情',f.taskId)),f.owner,tag(!live(f)?group===2?'回收站':'已过期':canRead(f)?'可查看':f.approved===0?'待审批':'未授权'),date(f.expires),button('详情',()=>show('产物详情',f.id))])}/></>}</section>}
 {page===4&&<Settings value={s.policy} types={s.types} busy={busy} save={config}/>}
 {modal&&<div className="omask" onClick={()=>!busy&&M('')}><div className="odrawer" key={modal+id} role="dialog" aria-label={modal} onClick={e=>e.stopPropagation()}>
 <div className="obar ohead"><h2>{modal}</h2>{button('关闭',()=>M(''),'')}</div>{error&&<p role="alert">{error}</p>}
 {modal==='配置环境'&&env&&<Settings value={env} types={s.types} busy={busy} save={config}/>}
 {modal==='运行测试'&&<><label>执行环境<select value={id} onChange={e=>I(e.target.value)}>{usable.map(e=><option key={e.name}>{e.name}</option>)}</select></label><p>提交真实任务写入 check.txt，会使用当前账号的执行额度。若策略禁止 txt 文件，保存会失败。</p>{button('开始测试',run,'opr')}</>}
 {modal==='任务详情'&&(task?<><h3>{task.backend}　{tag(task.status)}</h3>{info([['任务编号',task.id],['提交人',task.owner],['提交时间',date(task.createdAt)],['耗时',duration(task)]])}
 {task.error&&<p role="alert">{task.error}</p>}
 {task.owner===userId?<pre>{task.logs?.join('\n')||'暂无输出日志'}</pre>:<p>执行日志仅对任务所有人开放。</p>}
 {task.status==='执行中'&&button('取消任务',()=>{if(confirm('确认停止正在运行的任务？'))action('tasks/'+id+'/cancel',{},'已请求取消')},'')}
 <h3>输出产物</h3>{s.files.filter(f=>f.taskId===id).map(f=><div className="obar sline" key={f.id}><span><FileText/> {f.name} · {size(f.size)}</span>{button('详情',()=>show('产物详情',f.id))}</div>)}</>:<p>此任务不在最近记录内。</p>)}
 {modal==='产物详情'&&file&&<><h3>{file.name}</h3>{info([['编号',file.id],['来源任务',button(file.taskId.slice(0,10),()=>show('任务详情',file.taskId))],['所有人',file.owner],['到期时间',date(file.expires)],['SHA-256',file.sha256]])}
 {canRead(file)&&<ExecutionFileView managed file={file} principalId={userId} transport={transport} notify={notify}/>}
 {live(file)&&file.owner!==userId&&(file.approved===null?<><label>申请用途<textarea value={why} maxLength={300} onChange={e=>Y(e.target.value)}/></label>
 <button className="opr" disabled={busy||!why.trim()} onClick={()=>action('files/'+id+'/request',{reason:why},'已提交给文件所有人')}>申请查看</button></>:button(file.approved?'撤销查看权限':'撤回申请',()=>action('files/'+id+'/revoke',{actor:userId},'已撤回'),''))}
 {file.trashed!==null?button('恢复产物',()=>action('files/'+id+'/restore',{},'已恢复，原授权不再有效'), 'opr'):button('移入回收站',()=>{if(confirm('将撤销全部授权并在回收满 7 天后清除，确认移入？'))action('files/'+id+'/trash',{},'已移入回收站')},'')}
 {button('查看访问记录',()=>{go(3);G(3);Q(id)})}</>}
 </div></div>}
 </div>
}
