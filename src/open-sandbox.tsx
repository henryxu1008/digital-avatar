import React,{useState,useEffect} from 'react'
import {Boxes,Activity,Clock3,CheckCircle2,Plus,ArrowRight,ChevronRight,ChevronLeft,BookOpen,GraduationCap,MessageCircle,FileText,Library,BrainCircuit,Search,Play,Copy,KeyRound,X,Download,RefreshCw,ShieldCheck,Globe,Code2,Layers,Send,Radio,Webhook,School,Users,Check,Lock,Database,FlaskConical} from 'lucide-react'
import './open-console.css'
export const pages=['开放平台概览','应用管理','API 中心','智能体与通道','校园系统集成','调用与审计']
type App={id:string;name:string;owner:string;dept:string;rpm:number;daily:number;enabled:boolean;grants:number[];skills:number[];keys:{id:string;enabled:boolean;name:string;end:number}[]}
type Row={id:string;at:number;app:string;what:string;status:number;ms?:number;aid?:string;e?:number;target?:number;request?:string;path?:string;info:unknown}
type Link={name:string;id:string;kind:string;enabled:boolean;url:string}
type System={id:number;name:string;protocol:string;url:string;enabled:boolean;sync:string[]}
type Data={apps:App[];logs:Row[];links:Link[];systems:System[];courses:string[];extra:number}
const endpoints:[string,string,string,string,typeof Boxes,string[]][]=[
 ['技能执行','/v1/skills/{id}/execute','skills:execute','调用已发布技能，按技能指令处理输入材料。',BrainCircuit,['经济学案例分析','课程教案生成','作业批改与反馈']],
 ['数字分身对话','/v1/avatars/{id}/chat','avatars:chat','向已授权的数字分身发送问题。',MessageCircle,['经济学助教','新生引导员']],
 ['知识库检索','/v1/knowledge/{id}/search','knowledge:read','检索授权知识库中的课程资料。',Library,['经济学课程库','校园办事指南']],
 ['课程查询','/v1/courses','courses:read','按应用的数据范围获取课程目录。',BookOpen,[]],
 ['智能体调用','/v1/agents/{id}/chat','agents:invoke','调用已启用的教学智能体。',Boxes,['备课助手','学习规划助手']],
 ['用量查询','/v1/usage','usage:read','查询当前应用的调用统计。',Activity,[]]]
const depts=['经济学院','管理学院','全校'],names=['智慧教学助手','教务管理系统','校园服务门户','课程资源中心','学习分析平台']

const now=Date.now(),uid=()=>crypto.randomUUID().slice(0,8)
function fresh(empty=false):Data{
 const apps=empty?[]:names.map((name,i)=>({id:'app_0'+(i+1),name,owner:['教学创新中心','教务处','信息中心','图书馆','教育研究室'][i],dept:depts[i%3],rpm:120,daily:10000,enabled:i!==4,grants:[[0,1,2,5],[3,5],[1,4],[2,3],[0,3]][i],skills:[0,1],keys:[{id:'demo_'+uid(),name:'默认密钥',enabled:true,end:now+86400000*90}]}))
 const logs=empty?[]:Array.from({length:72},(_,i)=>{const a=apps[i%4],e=a.grants[Math.floor(i/4)%a.grants.length];return {id:uid(),at:now-1000*(30+i*156),app:a.name,aid:a.id,what:endpoints[e][0],status:i%19===3?429:200,ms:150+i*53%411,e,info:i%19===3?'每分钟请求超出上限':'本地校验请求已完成'}})
 return {apps,logs,links:empty?[]:['备课助手','学习规划助手','飞书教学通知','课程变更推送'].map((name,i)=>({name,id:uid(),kind:['OpenAI 兼容','OpenAI 兼容','飞书 Bot','Webhook'][i],url:'https://demo.invalid/service/'+i,enabled:i!==3})),systems:['统一认证','教务系统','课程平台','数据中台'].map((name,i)=>({name,id:i,enabled:!empty&&i===1,url:!empty&&i===1?'https://demo.invalid/edu':'',sync:[],protocol:i===0?'CAS':'REST API'})),courses:['微观经济学','宏观经济学'],extra:0}
}
const fmt=(n:number)=>n.toLocaleString('en-US'),date=(t:number)=>new Date(t).toLocaleDateString('zh-CN'),time=(t:number)=>new Date(t).toTimeString().slice(0,8)
function Badge({ok=true,children}:{ok?:boolean;children:React.ReactNode}){return <span className={'otag '+(ok?'':'off')}>{children}</span>}
function Icon({i=0,icon:I=Boxes}){return <span className={'oicon i'+i%4}><I/></span>}
function saveFile(data:unknown,name:string){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.download=name+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500)}
function Plot({values,labels}:{values:number[];labels:string[]}){
 const [hover,H]=useState(-1),x=(i:number)=>i*620/(values.length-1),max=Math.ceil(Math.max(...values,10)/4/100)*400,y=(v:number)=>172-160*v/max
 const path=values.map((v,i)=>(i?'L':'M')+x(i)+','+y(v)).join(' ')
 return <div className="oplot"><svg viewBox="-52 0 696 210" onMouseLeave={()=>H(-1)} onMouseMove={e=>{const r=e.currentTarget.getBoundingClientRect();H(Math.min(values.length-1,Math.max(0,Math.round(((e.clientX-r.left)/r.width*696-52)/620*(values.length-1)))))}}>
 <defs><linearGradient id="fillO" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#6656ef" stopOpacity=".24"/><stop offset="1" stopColor="#6656ef" stopOpacity=".01"/></linearGradient></defs>
 {[0,1,2,3,4].map(i=><g key={i}><path stroke="#e6e7f3" strokeDasharray="4 4" d={'M0 '+y(i*max/4)+'h620'}/><text x="-10" y={y(i*max/4)+4} textAnchor="end">{fmt(i*max/4)}</text></g>)}
 <path d={path+' L620 172 H0Z'} fill="url(#fillO)"/><path d={path} stroke="#594eda" strokeWidth="3" strokeLinejoin="round" fill="none"/>
 {values.map((v,i)=><g key={i}>{(i%Math.ceil(values.length/8)===0||i===values.length-1)&&<text x={x(i)} y="201" textAnchor="middle">{labels[i]}</text>}{(values.length<=8||i===hover||i===values.length-1)&&<circle cx={x(i)} cy={y(v)} r="4" fill="white" stroke="#594eda" strokeWidth="2.5"/>}</g>)}
 {hover>=0&&<g pointerEvents="none"><path d={'M'+x(hover)+' 10V172'} stroke="#6656ef" strokeDasharray="4 4"/><g transform={'translate('+Math.min(515,x(hover)+6)+',10)'}><rect width="112" height="30" rx="6" fill="#312c58"/><text x="56" y="20" textAnchor="middle" style={{fill:'white'}}>{labels[hover]} · {fmt(values[hover])}</text></g></g>}</svg></div>
}
const defaultReq='某校咖啡价格从 10 元上调到 12 元，日销量从 200 杯降至 170 杯，请分析需求变化。'
export function Sandbox({page,go,owner,controls}:{page:string;go:(s:string)=>void;owner:string;controls:React.ReactNode}){
 const storeKey='digital-avatar-open-config-v1:'+owner
 const [db,D]=useState<Data>(()=>{try{return JSON.parse(localStorage.getItem(storeKey)||'null')||fresh(import.meta.env.PROD)}catch{return fresh(import.meta.env.PROD)}}),[modal,M]=useState(''),[notice,N]=useState(''),[range,R]=useState('今日'),[q,Q]=useState(''),[filter,F]=useState('全部'),[step,S]=useState(0),[draft,A]=useState<App>(null!),[current,C]=useState(''),[key,K]=useState(''),[ep,P]=useState(0),[target,T]=useState(0),[input,U]=useState(defaultReq),[result,V]=useState<Row|null>(null),[tab,B]=useState('在线调试'),[item,I]=useState<any>(null),[secret,H]=useState(''),[days,Y]=useState(90),[label,L]=useState('默认密钥'),[mapping,W]=useState('course_name'),[offset,O]=useState(0),[confirm,G]=useState<{title:string;body:string;act:()=>void}|null>(null)
 const {apps,logs,links,systems}=db,app=apps.find(a=>a.id===current),api=endpoints[ep],get=[3,5].includes(ep),idx=pages.indexOf(page)
 const reset=()=>{M('');Q('');F('全部');V(null);O(0);H('');G(null)}
 useEffect(()=>{reset();B('在线调试')},[page])
 useEffect(()=>{if(!notice)return;let t=setTimeout(()=>N(''),2600);return()=>clearTimeout(t)},[notice])
 useEffect(()=>{const f=(e:KeyboardEvent)=>{if(e.key==='Escape')confirm?G(null):M('')};window.addEventListener('keydown',f);return()=>window.removeEventListener('keydown',f)})
 function persist(next:Data){try{localStorage.setItem(storeKey,JSON.stringify(next));D(next)}catch{N('存储空间不足，未保存')}}
 const ask=(title:string,body:string,act:()=>void)=>G({title,body,act})
 function log(what:string,name:string,info:unknown,changes:Partial<Data>={},meta:Partial<Row>={}){
 const row={id:uid(),at:Date.now(),what,app:name,info,status:200,...meta}
 persist({...db,...changes,logs:[row,...logs].slice(0,500)});return row}
 const copy=async (s:string)=>{try{await navigator.clipboard.writeText(s);N('已复制')}catch{N('请选中内容手动复制')}}
 const valid=(k:App['keys'][number])=>k.enabled&&k.end>Date.now()
 function choose(a?:App){C(a?.id||'');K(a?.keys.find(valid)?.id||'');V(null)}
 function inspect(a:App){choose(a);M('应用详情')}
 function edit(a:App|null){A(a?structuredClone(a):{id:'',name:'',owner:'',dept:depts[0],rpm:60,daily:5000,enabled:true,grants:[0],skills:[0],keys:[]});S(0);M(a?'编辑应用':'创建应用')}
 const write=(a:App)=>({apps:apps.map(b=>b.id===a.id?a:b)})
 function issue(a:App,newApp=false){
 const token='demo_'+uid()+uid()+uid(),k={name:label.trim()||'默认密钥',id:token.slice(-8),enabled:true,end:Date.now()+days*86400000}
 const next={...a,keys:[k,...a.keys]}
 log(newApp?'创建应用':'生成密钥',a.name,k.name,newApp?{apps:[next,...apps]}:write(next),{aid:a.id})
 choose(next);K(k.id);H(token);M('密钥已生成');L('默认密钥');Y(90)
 }
 function submit(){
 if(!draft.name.trim()||!draft.owner.trim())return N('请填入应用名称和负责人')
 if(apps.some(a=>a.name===draft.name.trim()&&a.id!==draft.id))return N('应用名称重复')
 if(!draft.grants.length||draft.grants.includes(0)&&!draft.skills.length)return N('请至少授权一项能力并选择对应资源')
 if(![draft.daily,draft.rpm].every(n=>Number.isInteger(n)&&n>0))return N('调用上限应为正整数')
 if(!draft.id)return issue({...draft,id:'app_'+uid(),name:draft.name.trim()},true)
 log('更新应用',draft.name,'已更新能力、数据范围及额度',write(draft),{aid:draft.id});inspect(draft);N('修改已保存')
 }
 const cmd=(a:App|undefined,e:number)=>{H('');choose(a);P(e);T(e===0?a?.skills[0]||0:0);U(e===0?defaultReq:'如何理解机会成本？');M('');B('在线调试');V(null);go(pages[2])}
 const resources=ep===4?links.filter(l=>l.kind==='OpenAI 兼容'&&l.enabled).map(l=>l.name):api[5]
 const path=api[1].replace('{id}',String(101+target)),method=get?'GET':'POST'
 function run(){
 const t=Date.now(),k=app?.keys.find(x=>x.id===key),used=logs.filter(l=>l.aid===app?.id&&l.e!==undefined&&l.status===200)
 const fail:[number,string]|[] = !app||!k||!valid(k)?[401,'请选择有效密钥']:!app.enabled?[403,'应用已停用']:!app.grants.includes(ep)||ep===0&&!app.skills.includes(target)?[403,'应用未获该能力或资源授权']:!get&&(!input.trim()||!resources[target])?[400,'请检查请求内容及目标资源']:used.filter(x=>date(x.at)===date(t)).length>=app.daily||used.filter(x=>x.at>t-60000).length>=app.rpm?[429,'已达到应用调用上限']:[]
 const ms=Math.round(115+Math.random()*250)
 const payload=fail.length?{error:fail[1]}:{data:[target===0&&input===defaultReq?'价格上涨 20%，销量下降 15%。日销售额由 2,000 元增至 2,040 元。仅凭这组数据无法排除其他因素。':'本地校验结果：'+resources[target]+' · 已处理 '+input.length+' 个字符。','本地校验回复：机会成本是做出选择时放弃的最优替代方案的价值。',[{source:resources[target],score:0.96}],{scope:app?.dept,courses:visibleCourses},'本地校验回复：已收到问题，建议结合课堂案例展开讨论。',{calls:used.length,daily_limit:app?.daily}][ep]}
 const row=log(api[0],app?.name||'未选择应用',payload,{extra:db.extra+1},{status:fail[0]||200,aid:app?.id,e:ep,ms,path,request:get?'':input,target})
 V(row)
 }
 const list=logs.filter(l=>(l.app+l.what+l.id).toLowerCase().includes(q.toLowerCase())&&(filter==='全部'||(filter==='管理操作'?l.e===undefined:filter==='调用成功'?l.e!==undefined&&l.status===200:l.status!==200)))
 const table=(rows:Row[])=><div className="owrap"><table><thead><tr>{['时间','应用 / 对象','操作','状态','耗时','追踪 ID',''].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{rows.map(l=><tr key={l.id} onClick={()=>{I(l);M('记录详情')}}><td>{date(l.at)===date(Date.now())?'':date(l.at)+' '}{time(l.at)}</td><td>{l.app}</td><td>{l.what}</td><td><Badge ok={l.status===200}>{l.status===200?'成功':l.status+' 失败'}</Badge></td><td>{l.ms?l.ms+' ms':'—'}</td><td><code>{l.id}</code></td><td><button className="ol">详情</button></td></tr>)}</tbody></table>{!rows.length&&<p className="oempty">暂无匹配的记录</p>}</div>
 const today=range==='今日',points=import.meta.env.DEV?(today?[87,62,55,98,163,434,321,505,404,619,875,678,741,932,805]:[5800,7200,5030,8600,6730,9670,6779]):Array(15).fill(0),values=points.map((v,i)=>v+(i===points.length-1?db.extra:0)),count=values.reduce((a,b)=>a+b,0)
 const labels=values.map((_,i)=>today?String(i).padStart(2,'0')+':00':new Date(now-(6-i)*86400000).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'}))
 const calls=logs.filter(l=>l.e!==undefined),failures=calls.filter(l=>l.status!==200).length
 const metrics:[string,string|number,typeof Boxes,string][]=[['已启用应用',apps.filter(a=>a.enabled).length,Boxes,'共 '+apps.length+' 个应用'],['API 调用量',fmt(count),Activity,today?'今日累计':'近 7 天累计'],['调用成功率',count?((1-failures/count)*100).toFixed(2)+'%':'—',CheckCircle2,failures+' 次失败'],['平均响应耗时',calls.length?Math.round(calls.reduce((s,l)=>s+(l.ms||0),0)/calls.length)+' ms':'—',Clock3,'近期调用均值']]
 const primary=<button className="opr" onClick={()=>edit(null)}><Plus/>创建应用</button>
 const toolbar=<><label className="osearch"><Search/><input placeholder={idx===5?'搜索应用、操作或追踪 ID':'搜索应用名称、负责人'} value={q} onChange={e=>{Q(e.target.value);O(0)}}/></label><select value={filter} onChange={e=>{F(e.target.value);O(0)}}>{(idx===5?['全部','调用成功','调用失败','管理操作']:['全部','已启用','已停用']).map(x=><option key={x} value={x}>{x==='全部'?'全部状态':x}</option>)}</select></>
 const appList=apps.filter(a=>(a.name+a.owner).includes(q)&&(filter==='全部'||(filter==='已启用')===a.enabled))
 const visibleCourses=db.courses.filter(name=>app?.dept==='全校'||(app?.dept==='管理学院')===(name==='管理学基础'))
 const pathUrl='https://api.example.invalid'+path
 const snippet="curl -X "+method+" '"+pathUrl+"' \\\n  -H \"Authorization: Bearer $API_KEY\""+(get?'':" \\\n  -H 'Content-Type: application/json' \\\n  -d '"+JSON.stringify({input})+"'")
 const imported=mapping==='course_name'?['微观经济学','数字经济导论','管理学基础']:['微观经济学','数字经济学专题','企业管理案例']
 const sub=['查看应用运行情况、接口用量和近期活动。','为接入方分配调用权限，管理密钥和用量。','查阅接口文档，使用应用授权进行模拟调用。','接入外部智能体，管理消息与事件通知。','配置校园系统，预览数据变更并核对同步回执。','追踪请求、查看异常和管理操作。']
 function linkForm(l:Link|null){I(l||{name:'',url:'',id:uid(),kind:'Webhook',enabled:true});M('通道配置')}
 function updateList(x:Link){return {links:links.some(l=>l.id===x.id)?links.map(l=>l.id===x.id?x:l):[x,...links]}}
 const sys=(x:System)=>({systems:systems.map(y=>y.id===x.id?x:y)})
 const field=(name:string,prop:string,num=false,obj:any=draft,set=A)=><label>{name}<input type={num?'number':'text'} value={obj[prop]} onChange={e=>set({...obj,[prop]:num?+e.target.value:e.target.value})}/></label>
 const select=(name:string,prop:string,values:string[],obj:any=draft,set=A)=><label>{name}<select value={obj[prop]} onChange={e=>set({...obj,[prop]:e.target.value})}>{values.map(x=><option key={x}>{x}</option>)}</select></label>
 const toggle=(prop:'skills'|'grants',n:number)=>A({...draft,[prop]:draft[prop].includes(n)?draft[prop].filter(x=>x!==n):[...draft[prop],n]})
 const keyFields=<div className="orow"><label>密钥名称<input value={label} onChange={e=>L(e.target.value)}/></label><label>有效期<select value={days} onChange={e=>Y(+e.target.value)}>{[30,90,180,365].map(n=><option key={n} value={n}>{n} 天</option>)}</select></label></div>
 const action=(title:string,fn:()=>void)=><button className="opr" onClick={fn}>{title}</button>
 const options:[string,typeof Boxes][]=[['应用管理',Boxes],['API 中心',Code2],['智能体与通道',Radio],['校园系统集成',School]]
 return <div className="odev">
 <div className="obar"><div><h1>{page}</h1><p>{sub[idx]}</p></div><div className="oactions">{controls}
 {idx<2?primary:idx===2?<button onClick={()=>saveFile({openapi:'3.0.3',info:{title:'教学开放平台 · 模拟',version:'1.0'},paths:Object.fromEntries(endpoints.map(([name,path],i)=>[path,{[[3,5].includes(i)?'get':'post']:{summary:name,...(path.includes('{id}')?{parameters:[{name:'id',in:'path',required:true,schema:{type:'string'}}]}:{}),responses:{200:{description:'成功'}}}}]))},'openapi')}><Download/>导出 OpenAPI</button>:idx===3?action('新增接入',()=>linkForm(null)):idx===5?<button onClick={()=>saveFile(list,'audit')}><Download/>导出记录</button>:null}</div></div>
 {idx===0&&<>
 <div className="ometrics">{metrics.map(([name,val,I,hint],i)=><section key={name}><div className="obar"><span>{name}</span><Icon i={i} icon={I}/></div><strong>{val}</strong><small>{hint}</small></section>)}</div>
 <div className="otwo"><section><div className="obar"><h2>调用趋势</h2><div className="oseg">{['今日','近 7 天'].map(x=><button className={range===x?'active':''} key={x} onClick={()=>R(x)}>{x}</button>)}</div></div><div className="olegend"><i/>API 请求次数</div><Plot values={values} labels={labels}/></section>
 <section><div className="obar"><h2>快捷入口</h2></div><div className="oshort">{options.map(([x,I],i)=><button key={x} onClick={()=>go(x)}><Icon icon={I} i={i}/><span><b>{x}</b><small>{['管理授权与密钥','查看文档与在线调试','配置外部接入','管理认证与数据同步'][i]}</small></span><ChevronRight/></button>)}</div></section></div>
 <section><div className="obar"><h2>近期活动</h2><button className="ol" onClick={()=>go(pages[5])}>查看全部<ArrowRight/></button></div>{table(logs.slice(0,5))}</section></>}
 {idx===1&&<section><div className="obar"><div className="oactions">{toolbar}</div><small>共 {appList.length} 个应用</small></div>
 <div className="owrap"><table><thead><tr>{['应用名称','负责人','授权能力','有效密钥','每日上限','状态','操作'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{appList.map((a,i)=><tr key={a.id}><td><div className="oactions"><Icon i={i} icon={[GraduationCap,School,Globe,Library,Activity][i%5]}/><div><b>{a.name}</b><small>{a.id}</small></div></div></td><td>{a.owner}</td><td>{a.grants.length} 项</td><td>{a.keys.filter(valid).length} 个</td><td>{fmt(a.daily)} 次</td><td><Badge ok={a.enabled}>{a.enabled?'已启用':'已停用'}</Badge></td><td><button className="ol" onClick={()=>inspect(a)}>管理</button><button className="ol" onClick={()=>cmd(a,a.grants[0])}>调试</button></td></tr>)}</tbody></table></div>{!appList.length&&<p className="oempty">暂无应用，请创建应用或调整筛选条件。</p>}</section>}
 {idx===2&&<div className="oapi"><section><h2>接口目录</h2>{endpoints.map(([name,path,scope,desc,I],i)=><button key={name} className={ep===i?'chosen':''} onClick={()=>{P(i);T(i===0?app?.skills[0]||0:0);V(null);U(i===0?defaultReq:'如何理解机会成本？')}}><I/>{name}<small>{[3,5].includes(i)?'GET':'POST'}</small></button>)}</section>
 <section><h2>{api[0]}</h2><p>{api[3]}</p><div className="opath"><b>{method}</b><code>{path}</code><button className="ol" onClick={()=>copy(path)}><Copy/></button></div>
 <div className="otabs">{['在线调试','接口文档','调用模板'].map(x=><button className={tab===x?'chosen':''} key={x} onClick={()=>B(x)}>{x}</button>)}</div>
 {tab==='在线调试'?<div className="oform"><div className="orow"><label>调用应用<select value={current} onChange={e=>choose(apps.find(a=>a.id===e.target.value))}><option value="">请选择应用</option>{apps.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>API Key<select value={key} onChange={e=>{K(e.target.value);V(null)}}><option value="">请选择密钥</option>{app?.keys.map(k=><option key={k.id} value={k.id}>{k.name} · ••••{k.id.slice(-4)}{valid(k)?'':'（已失效）'}</option>)}</select></label></div>
 {!apps.length&&<button onClick={()=>go(pages[1])}>前往应用管理</button>}
 {!get&&<><label>目标资源<select value={target} onChange={e=>{T(+e.target.value);V(null)}}>{resources.map((r,i)=><option key={i} value={i}>{r} · {101+i}</option>)}</select></label>
 <label>请求内容<textarea rows={3} value={input} onChange={e=>{U(e.target.value);V(null)}}/></label></>}
 <div className="obar"><small>本地模拟请求 · 不产生费用</small><button disabled={!app} className="opr" onClick={run}><Play/>发送请求</button></div>
 {result&&<><div className="obar"><h3>响应结果</h3><Badge ok={result.status===200}>HTTP {result.status} · {result.ms} ms</Badge></div><pre>{JSON.stringify(result.info,null,2)}</pre><button className="ol" onClick={()=>{I(result);M('记录详情')}}>追踪 ID · {result.id}<ChevronRight/></button></>}</div>:tab==='接口文档'?<div className="oform"><h3>调用权限</h3><code>{api[2]}</code><p>在应用管理中授权该能力，使用有效的 Bearer 令牌。{get?'查询范围由应用授权决定。':'路径 id 指定目标资源，正文 input 为必填字符串。'}</p><h3>响应状态</h3><p>200 成功　400 输入有误　401 密钥无效　403 未授权　429 达到调用上限</p></div>:<div className="oform"><div className="obar"><h3>cURL · 调用模板</h3><button onClick={()=>copy(snippet)}><Copy/>复制代码</button></div><pre>{snippet}</pre></div>}
 </section></div>}
 {idx===3&&<div className="ocards">{links.map((l,i)=><section key={l.id}><div className="obar"><Icon icon={l.kind==='Webhook'?Webhook:Radio} i={i}/><Badge ok={l.enabled}>{l.enabled?'已启用':'已停用'}</Badge></div><h2>{l.name}</h2><p>{l.kind} · {l.url}</p><div className="oactions"><button onClick={()=>linkForm(l)}>编辑</button><button disabled={!l.enabled} onClick={()=>{I(l);U('新课程已发布');M('发送测试')}}>测试</button><button className="ol" onClick={()=>{log(l.enabled?'停用接入':'启用接入',l.name,l.kind,updateList({...l,enabled:!l.enabled}));N('接入状态已更新')}}>{l.enabled?'停用':'启用'}</button></div></section>)}{!links.length&&<section>暂无接入，点击右上角新增。</section>}</div>}
 {idx===4&&<div className="ocards">{systems.map((s,i)=><section key={s.id}><div className="obar"><Icon icon={[ShieldCheck,School,BookOpen,Database][i]} i={i}/><Badge ok={s.enabled}>{s.enabled?'已配置':'未配置'}</Badge></div><h2>{s.name}</h2><p>{s.protocol} · {['身份映射与登录验证','班级、课程与授课关系','课程和教学资料','教学数据汇总'][i]}</p><small>{s.sync.length?'最近一次 · '+s.sync[0]:'暂无操作记录'}</small><div className="oactions"><button onClick={()=>{I(s);M('系统配置')}}>配置</button><button disabled={!s.enabled} onClick={()=>{I(s);W('course_name');M(i?'同步预览':'认证测试')}}>{i?'预览同步':'验证登录'}</button><button className="ol" onClick={()=>{go(pages[5]);setTimeout(()=>Q(s.name),150)}}>查看回执</button></div></section>)}</div>}
 {idx===5&&<section><div className="obar"><div className="oactions">{toolbar}</div><small>共 {list.length} 条记录</small></div>{table(list.slice(offset,offset+10))}<div className="oactions opager"><button disabled={!offset} onClick={()=>O(offset-10)}><ChevronLeft/></button>{offset/10+1} / {Math.max(1,Math.ceil(list.length/10))}<button disabled={offset+10>=list.length} onClick={()=>O(offset+10)}><ChevronRight/></button></div></section>}
 <small className="oend">本地验证 · 仅保存在本浏览器，请勿输入真实凭据</small>
 {modal&&<div className="omask" onClick={()=>M('')}><div className="odrawer" role="dialog" aria-label={modal} onClick={e=>e.stopPropagation()}>
 <div className="obar ohead"><h2>{modal}</h2><button className="ol" aria-label="关闭" onClick={()=>M('')}><X/></button></div>
 {['创建应用','编辑应用'].includes(modal)&&<><div className="osteps">{['基本信息','能力授权','额度与确认'].map((x,i)=><span className={step>=i?'current':''} key={x}><b>{i+1}</b>{x}</span>)}</div><div className="oform">
 {step===0?<>{field('应用名称','name')}{field('负责人','owner')}{select('数据范围','dept',depts)}<div className="oinfo">应用只能访问所选范围内的数据。授权后可为不同接入端分别创建密钥。</div></>:step===1?<><p>勾选允许调用的接口，技能支持单独授权。</p>{endpoints.map(([name,path,scope,desc,I],i)=><div key={name} className={'ogrant '+(draft.grants.includes(i)?'granted':'')}><label><input type="checkbox" checked={draft.grants.includes(i)} onChange={()=>toggle('grants',i)}/><I/>{name}<small>{scope}</small></label>{!i&&draft.grants.includes(0)&&<div className="oskills">{endpoints[0][5].map((x,j)=><label key={x}><input type="checkbox" checked={draft.skills.includes(j)} onChange={()=>toggle('skills',j)}/>{x}</label>)}</div>}</div>)}</>:<>
 <div className="oinfo"><b>{draft.name} · {draft.dept}</b><p>{draft.grants.map(i=>endpoints[i][0]).join('、')}</p></div><div className="orow">{field('每分钟请求上限','rpm',true)}{field('每日调用上限','daily',true)}</div>{!draft.id&&<><h3>初始 API Key</h3>{keyFields}</>}</>}
 </div><footer><button onClick={()=>step?S(step-1):M('')}>{step?'上一步':'取消'}</button>{step===2?action(draft.id?'保存修改':'创建并生成密钥',submit):action('下一步',()=>{if(!step&&(!draft.name.trim()||!draft.owner.trim()))return N('请填写名称和负责人');if(step===1&&(!draft.grants.length||draft.grants.includes(0)&&!draft.skills.length))return N('请选择授权能力和资源');S(step+1)})}</footer></>}
 {modal==='密钥已生成'&&app&&<div className="oform"><Icon icon={CheckCircle2} i={2}/><h2>{app.name}</h2><p>此密钥仅用于本地接口校验，关闭后只能查看尾号。</p><pre>{secret}</pre><button onClick={()=>copy(secret)}><Copy/>复制密钥</button><div className="oactions"><button onClick={()=>inspect(app)}>查看应用</button>{action('前往在线调试',()=>cmd(app,app.grants[0]))}</div></div>}
 {modal==='应用详情'&&app&&<div className="oform"><div className="obar"><h2>{app.name}</h2><Badge ok={app.enabled}>{app.enabled?'已启用':'已停用'}</Badge></div><code>{app.id}</code><p>{app.owner} · {app.dept} · 每分钟 {app.rpm} 次 · 每日 {app.daily} 次</p>
 <div className="oactions"><button onClick={()=>edit(app)}>编辑授权</button><button onClick={()=>ask('变更应用状态',app.enabled?'停用后将拒绝该应用的调用。':'恢复后未过期密钥可继续调用。',()=>log(app.enabled?'停用应用':'启用应用',app.name,app.id,write({...app,enabled:!app.enabled})))}>{app.enabled?'停用应用':'启用应用'}</button>{action('在线调试',()=>cmd(app,app.grants[0]))}</div>
 <h3>已授权能力</h3><div className="oinfo">{app.grants.map(i=><p key={i}>{endpoints[i][0]} {!i&&' · '+app.skills.map(j=>endpoints[0][5][j]).join('、')}</p>)}</div><div className="obar"><h3>API Key</h3><button onClick={()=>M('新建密钥')}><Plus/>新建密钥</button></div>{app.keys.map(k=><div className="obar okey" key={k.id}><div><b>{k.name} · ••••{k.id.slice(-4)}</b><small>{date(k.end)} 到期</small></div>{valid(k)?<button className="ol" onClick={()=>ask('撤销密钥','撤销后该密钥将立即失效，其他密钥不受影响。',()=>log('撤销密钥',app.name,k.name,write({...app,keys:app.keys.map(x=>x.id===k.id?{...x,enabled:false}:x)})))}>撤销</button>:<Badge ok={false}>{k.enabled?'已过期':'已撤销'}</Badge>}</div>)}</div>}
 {modal==='新建密钥'&&app&&<div className="oform">{keyFields}{action('生成密钥',()=>issue(app))}</div>}
 {modal==='记录详情'&&<div className="oform"><div className="obar"><h2>{item.what}</h2><Badge ok={item.status===200}>{item.status}</Badge></div><p>{item.app} · {date(item.at)} {time(item.at)}</p><code>追踪 ID　{item.id}</code>{item.path&&<pre>{item.path+'\n'+item.request}</pre>}<h3>处理结果</h3><pre>{JSON.stringify(item.info,null,2)}</pre>{item.e!==undefined&&item.aid&&action('在 API 中心重试',()=>{cmd(apps.find(a=>a.id===item.aid),item.e);if(item.request)U(item.request);T(item.target||0)})}</div>}
 {modal==='通道配置'&&<div className="oform">{field('接入名称','name',false,item,I)}{select('接入类型','kind',['Webhook','飞书 Bot','OpenAI 兼容','H5 链接'],item,I)}{field('HTTPS 地址','url',false,item,I)}{action('保存接入',()=>{if(!item.name.trim()||!/^https:\/\/[^/ ]+/.test(item.url))return N('请填写名称和 HTTPS 地址');log('保存接入',item.name,item.kind,updateList(item));M('')})}</div>}
 {modal==='发送测试'&&<div className="oform"><h3>{item.name}</h3><label>测试消息<textarea rows={5} value={input} onChange={e=>U(e.target.value)}/></label>{action('模拟发送',()=>{if(!input.trim())return N('请填写内容');I(log('通道测试',item.name,{message:input,receipt:'模拟接收成功'}));M('记录详情')})}</div>}
 {modal==='系统配置'&&<div className="oform"><h3>{item.name}</h3>{select('接入协议','protocol',item.id?['REST API','文件导入']:['CAS','OAuth2','SSO'],item,I)}{field('服务地址','url',false,item,I)}{action('保存配置',()=>{if(!item.url.startsWith('https://'))return N('请填写 HTTPS 地址');log('系统配置',item.name,item.protocol,sys({...item,enabled:true}));M('')})}</div>}
 {modal==='认证测试'&&<div className="oform"><p>使用虚拟学生账号 S001 验证 {item.protocol} 身份映射。</p>{action('模拟验证',()=>{I(log('身份验证',item.name,'S001 已匹配学生端，未创建实际登录会话',sys({...item,sync:[time(Date.now())]})));M('记录详情')})}</div>}
 {modal==='同步预览'&&<div className="oform"><h2>{item.name}</h2><label>课程名称字段<select value={mapping} onChange={e=>W(e.target.value)}><option>course_name</option><option>course_title</option></select></label><div className="oinfo">原始记录　{mapping} → 课程名称</div>{imported.map(x=><div className="obar okey" key={x}>{x}<Badge>{db.courses.includes(x)?'无变化':'新增'}</Badge></div>)}<small>确认后更新本地课程目录，可在 API 中心查询。</small>{action('确认同步',()=>{const courses=[...new Set([...db.courses,...imported])];I(log('课程同步',item.name,{新增:courses.length-db.courses.length,课程总数:courses.length,字段:mapping}, {...sys({...item,sync:[time(Date.now())]}),courses}));M('记录详情')})}</div>}
 </div></div>}
 {confirm&&<div className="omask center"><div className="oconfirm"><h2>{confirm.title}</h2><p>{confirm.body}</p><div className="oactions"><button onClick={()=>G(null)}>取消</button>{action('确认',()=>{confirm.act();G(null)})}</div></div></div>}
 {notice&&<div role="status" className="onote">{notice}</div>}
 </div>
}
