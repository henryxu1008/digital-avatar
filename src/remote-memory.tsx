import {useState,useEffect,useRef,type ReactNode} from 'react';
import {Activity,BookOpen,ChevronRight,Layers,MessageCircle,Plus,ShieldCheck,Sparkles,UserRound,Users} from 'lucide-react';
import {courseIds,type Store,type User} from './identity';
import {routingFor} from './model-routing';
import {labels,memoryCall,type Scope,type Snapshot,type Row,type Grant,type Answer} from './memory-client';
import {MemoryConfig,MemoryPolicy} from './memory-config';
import './open-console.css';
import './remote-memory.css';

const types=Object.keys(labels) as Scope[],colors=['#7062e5','#36b69b','#5297ee','#edaa48','#cb78cb'];
const icons=[UserRound,Sparkles,BookOpen,MessageCircle,Users];
const states={pending:'待审批',approved:'已授权',revoked:'已撤销',denied:'已拒绝'};
const date=(n:number)=>new Date(n).toLocaleString('zh-CN',{hour12:false});
type Props={store:Store;user:User;avatarId?:number;courseId?:number;startChat?:boolean};
type Form={id?:string;version?:number;content:string;scope:Scope;space:string;turn?:number};
type Dialog={title:string;row?:Row;form?:Form;reason?:string;body?:string;refs?:Answer['refs']};
type Turn=Answer&{message:string;saved?:string;ignored?:boolean};
export function RemoteMemory({store,user,avatarId,courseId,startChat}:Props){
 const admin=user.role==='管理端',teacher=user.role==='教师端';
 const tabs=admin?['运行概览','记忆引擎','模型配置','记忆治理','安全与策略']:['记忆概览','我的记忆',teacher?'教学画像':'学习画像','记忆设置'];
 const [page,P]=useState(startChat?5:0),[state,S]=useState<Snapshot>(),[error,E]=useState(''),[busy,B]=useState(false);
 const [modal,M]=useState<Dialog>(),[search,Q]=useState(''),[filter,F]=useState(''),[message,T]=useState('');
 const [avatar,A]=useState(avatarId===undefined?'':'avatar:'+avatarId),[course,C]=useState(courseId===undefined?'':'course:'+courseId),[temporary,U]=useState(false);
 const [session,H]=useState(()=>crypto.randomUUID()),[turns,L]=useState<Turn[]>([]);
 const ref=useRef<AbortController|null>(null),bottom=useRef<HTMLDivElement>(null);
 const avatarOptions=(store.personal[user.id]?.avatars||[]).map(a=>({value:'avatar:'+a.id,name:a.name}));
 const routing=routingFor(store),restricted=routing.restrictUsers&&!routing.allowedUserIds.includes(user.id);
 const courseOptions=store.courses.filter(c=>courseIds(store,user).includes(c.id)&&!routing.sensitiveCourseIds.includes(c.id))
  .map(c=>({value:'course:'+c.id,name:c.name}));
 const blocked=restricted||!!course&&!courseOptions.some(o=>o.value===course)||!!avatar&&!avatarOptions.some(o=>o.value===avatar);
 const muted=state?.prefs.disabled.includes(avatar)||state?.prefs.disabled.includes(course);
 const relationOptions=avatarOptions.map(a=>({...a,value:'relation:'+a.value}));
 const spaces={personal:'',avatar,course,session:'session:'+session,relation:avatar?'relation:'+avatar:''};
 const options={personal:[],avatar:avatarOptions,relation:relationOptions,course:courseOptions,session:[{value:spaces.session,name:'当前对话'}]};
 function reset(){L([]);T('');H(crypto.randomUUID())}
 function go(n:number){if(temporary){reset();U(false)}P(n);E('');M(undefined);F('');Q('')}
 async function run(op='state',data:object={},done?:(v:Answer&{id:string;content:string})=>void){
  if(ref.current)return;
  const c=new AbortController();ref.current=c;B(true);E('');
  try{
   if(op!=='state'){
    const res=await memoryCall<Answer&{id:string;content:string}>(user,op,data,c.signal);
    if(c.signal.aborted)return;
    M(undefined);done?.(res);
   }
   const next=await memoryCall<Snapshot>(user,'state',{},c.signal);
   if(!c.signal.aborted)S(next);
  }catch(e){if(!c.signal.aborted){
   if(op==='state'||op==='grant'||op==='policy'||op==='prefs'){S(undefined);M(undefined)}
   E(e instanceof Error?e.message:'记忆操作失败');
  }}finally{if(ref.current===c){ref.current=null;B(false)}}
 }
 useEffect(()=>{
  void run();
  const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!ref.current)M(undefined)};
  window.addEventListener('keydown',esc);
  return()=>{window.removeEventListener('keydown',esc);ref.current?.abort();ref.current=null};
 },[user.id]);
 useEffect(()=>{bottom.current?.scrollIntoView({block:'nearest'})},[turns.length]);
 const btn=(label:ReactNode,fn:()=>void,style='ol',disabled=false)=><button type="button" disabled={busy||disabled} className={style} onClick={fn}>{label}</button>;
 const header=(a:ReactNode,b?:ReactNode)=><div className="obar">{a}{b}</div>;
 const line=(a:ReactNode,b:ReactNode,c?:ReactNode)=><div className="obar mm-line"><div><b>{a}</b><small>{b}</small></div>{c}</div>;
 const title=page===5?'分身对话':page===6?admin?'授权记录':'访问申请':page===7?'访问审计':admin?'记忆治理':'记忆管理';
 if(!state)return <div className="odev mm"><section><h2>{title}</h2><p role="status">{error||'正在连接记忆服务…'}</p>{btn('重新连接',()=>run())}</section></div>;
 const s=state,rows=s.rows,prefs=s.prefs,pending=s.grants.filter(x=>x.state==='pending').length;
 const request=(m:Row)=>s.grants.find(x=>x.mid===m.id);
 const view=(g:Grant)=>run('grant',{id:g.id,state:'view'},v=>M({title:'已授权正文',body:v.content}));
 const detail=(m:Row)=>M({title:'记忆详情',row:m});
 const edit=(row?:Row)=>M({title:row?'编辑记忆':'新增记忆',form:row?{id:row.id,version:row.version,scope:row.scope,space:row.space||'',content:row.content||''}:{scope:'personal',content:'',space:''}});
 function item(m:Row){
  const i=types.indexOf(m.scope),Icon=icons[i],g=request(m);
  if(admin)return <div key={m.id}>{line(m.owner+' · '+labels[m.scope],m.id+' · '+date(m.changed),
   g?.state==='approved'?btn('查看正文',()=>view(g)):g?.state==='pending'?btn('待审批',()=>go(6)):btn('申请查看',()=>M({title:'申请查看',row:m,reason:''})))}</div>;
  return <button className="mm-entry" key={m.id} onClick={()=>detail(m)}>
   <span className="oicon" style={{background:colors[i]+'16',color:colors[i]}}><Icon/></span>
   <span className="mm-copy"><b>{m.content}</b><small>{m.source} · {date(m.changed)} · 引用 {m.uses} 次</small></span>
   <span className="mm-pill">{m.enabled?labels[m.scope]:'已停用'}</span><ChevronRight/></button>
 }
 const grant=(g:Grant,status:string)=>run('grant',{id:g.id,state:status});
 function inbox(){
  return <section><h2>{admin?'授权记录':'访问申请'}</h2>
   {s.grants.map(g=><div key={g.id}>{line((admin?g.owner:g.actor)+' · '+states[g.state],g.reason+' · '+date(g.time),
    <div className="oactions">{g.state==='pending'&&!admin&&<>{btn('同意查看',()=>grant(g,'approved'),'opr')}{btn('拒绝',()=>grant(g,'denied'))}</>}
    {g.state==='approved'&&admin&&btn('查看正文',()=>view(g))}
    {(g.state==='approved'||admin&&g.state==='pending')&&btn(g.state==='pending'?'撤回申请':'撤销授权',()=>grant(g,'revoked'))}</div>)}
    <p>{admin?g.mid:rows.find(m=>m.id===g.mid)?.content}</p></div>)}
   {!s.grants.length&&<p>暂无申请</p>}</section>
 }
 function logs(n:number){return <section>{header(<h2>访问审计</h2>,n<200&&btn('全部记录 →',()=>go(7)))}
  {s.events.slice(0,n).map((e,i)=><div key={i}>{line(e.event+' · '+e.actor,e.target,date(e.time))}</div>)}{!s.events.length&&<p>暂无操作</p>}</section>}
 function overview(){
  let pos=0;const counts=types.map(t=>rows.filter(m=>m.scope===t).length);
  const stops=counts.map((n,i)=>{const a=pos;pos+=100*n/(rows.length||1);return colors[i]+' '+a+'% '+pos+'%'});
  const cards=[
   ['记忆总数',s.stats.total,'已保存的有效期内记录'],['累计引用',s.stats.uses,'当前记录在对话中的引用次数'],
   [admin?'覆盖用户':'对话提取',admin?s.stats.users:rows.filter(x=>x.source==='对话提取').length,admin?'教师与学生账号':'已确认的对话提取'],
   ['待审批',pending,'查看权限申请']];
  return <><div className="ometrics">{cards.map(([label,n,sub],i)=>{
   const Icon=[Layers,Activity,Sparkles,ShieldCheck][i];
   return <section key={i}>{header(label,<span className="oicon" style={{color:colors[i],background:colors[i]+'16'}}><Icon/></span>)}<strong>{n}</strong><small>{sub}</small></section>
  })}</div>
  <div className="otwo"><section>{header(<h2>最近更新</h2>,btn('查看全部 →',()=>go(admin?3:1)))}{rows.slice(0,5).map(item)}
  {!rows.length&&<p>还没有记忆。{admin?'用户保存记忆后将显示元数据。':'从新增记忆或分身对话开始。'}</p>}</section>
  <section>{header(<h2>记忆分布</h2>,<small>{admin?'最近 500 条':'按类型'}</small>)}
  <div className="mm-ring" style={{background:rows.length?'conic-gradient('+stops.join(',')+')':'#eee'}}><div><b>{rows.length}</b><small>条记忆</small></div></div>
  {types.map((t,i)=><div key={t} className="mm-legend"><i style={{background:colors[i]}}/>{labels[t]}<b>{counts[i]}</b><small>{Math.round(counts[i]/(rows.length||1)*100)}%</small></div>)}</section></div>
  {admin?logs(4):settings(true)}</>
 }
 function list(){
  const shown=rows.filter(m=>(!filter||filter===m.scope)&&[m.content,m.id,m.owner,m.source].join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  return <section>{header(<h2>{tabs[page]} ({shown.length})</h2>,<div className="oactions">
   <input type="search" placeholder={admin?'用户、来源或编号':'搜索内容或来源'} value={search} onChange={e=>Q(e.target.value)}/>
   <select aria-label="按类型筛选" value={filter} onChange={e=>F(e.target.value)}><option value="">全部类型</option>{types.map(t=><option key={t} value={t}>{labels[t]}</option>)}</select></div>)}
   {admin&&<p>仅展示最近 500 条元数据。查看正文需要本人逐条授权。</p>}
   {shown.map(item)}{!shown.length&&<p>没有符合条件的记忆</p>}</section>
 }
 function settings(short=false){
  const sw=(label:string,on:boolean,fn:()=>void)=><button className="mm-switch" role="switch" aria-label={label} aria-checked={on} disabled={busy} onClick={fn}/>;
  const change=(v:Partial<Snapshot['prefs']>)=>run('prefs',{...prefs,...v});
  return <section>{header(<h2>{short?'分身记忆权限':'记忆偏好'}</h2>,short&&btn('管理设置 →',()=>go(3)))}
  {!short&&<>
   {line('在对话中使用记忆',s.policy.read?'允许将相关记忆发送给平台配置的模型':'管理员已关闭引用',sw('使用记忆',prefs.read,()=>change({read:!prefs.read})))}
   {line('自动提取',s.policy.auto?'分析对话并提供候选，确认后保存':'管理员已关闭自动提取',sw('自动提取',prefs.auto,()=>change({auto:!prefs.auto})))}
  </>}
  {[...avatarOptions,...(short?[]:courseOptions)].map(o=><div key={o.value}>{line(o.name,o.value.startsWith('course')?'课程记忆':'分身记忆',sw(o.name,!prefs.disabled.includes(o.value),()=>{
   const disabled=prefs.disabled.includes(o.value)?prefs.disabled.filter(x=>x!==o.value):[...prefs.disabled,o.value];
   change({disabled});
  }))}</div>)}
  {short&&!avatarOptions.length&&<p>创建个人分身后可单独设置权限。</p>}
  {!short&&line('删除全部记忆','同时取消所有查看授权。',btn('清空记忆',()=>{if(confirm('永久清空本人记忆？'))run('clear',{},reset)},'mm-danger'))}
  </section>
 }
 function profile(){return <section><h2>{tabs[2]}</h2><p>仅展示本人确认的课程记录，敏感课程不参与云端记忆。</p>
  {courseOptions.map(o=><div key={o.value}>{line(o.name,'课程学习记录',btn('进入对话 →',()=>{reset();C(o.value);A('');go(5)}))}
   {rows.filter(m=>m.scope==='course'&&m.space===o.value).map(item)}</div>)}
  {!courseOptions.length&&<p>暂无可用课程</p>}</section>}
 const select=(label:string,value:string,a:{value:string;name:string}[],fn:(v:string)=>void)=>
  <select aria-label={label} disabled={busy} value={value} onChange={e=>fn(e.target.value)}><option value="">{label}</option>{a.map(x=><option key={x.value} value={x.value}>{x.name}</option>)}</select>;
 function send(){
  const input=message.trim();if(!input||busy||blocked||!s.routes)return;
  const prior=turns.slice(-4).map(t=>t.message);
  const persona=store.personal[user.id]?.avatars.find(x=>'avatar:'+x.id===avatar);
  const topic=courseOptions.find(x=>x.value===course)?.name;
  void run('chat',{...spaces,message:input,temporary,prior,topic,persona:persona?{name:persona.name,style:persona.style}:undefined},v=>{T('');L(prev=>[...prev,{...v,message:input}])});
 }
 function chat(){
  return <section className="mm-chat">
   {header(<div className="oactions">{select('通用对话',avatar,avatarOptions,x=>{reset();A(x);C('')})}
    {select('不关联课程',course,courseOptions,x=>{reset();C(x);A('')})}</div>,
    <div className="oactions"><label><input type="checkbox" checked={temporary} disabled={busy} onChange={()=>{U(!temporary);reset()}}/> 临时会话</label>{btn('新对话',reset,'')}</div>)}
   <p>{temporary?'临时对话不读写记忆，退出清空消息。':s.policy.read&&prefs.read&&!muted?'使用当前范围的已启用记忆。':'记忆引用已关闭，可在记忆设置中开启。'}
    消息将发送至 {s.routes?.chat.provider} · {s.routes?.chat.model}。仅在当前页面保留消息，模型调用可能产生供应商费用。</p>
   <div className="mm-messages" role="log">
    {!turns.length&&<div className="mm-note">试试「请记住，我喜欢用生活中的例子理解公式」。确认保存后，开启新对话查看引用效果。</div>}
    {turns.map((t,i)=><div key={i}><div className="mm-user">{t.message}</div><div className="mm-answer">{t.answer}</div>
     {t.refs.length>0&&btn(<>本次引用了 {t.refs.length} 条记忆</>,()=>M({title:'本次引用',refs:t.refs}))}
     {t.warning&&<p>{t.warning}</p>}
     {t.suggestion&&!t.ignored&&!t.saved&&<div className="mm-note">{t.suggestion.content}
      {btn('确认或修改',()=>{const x=t.suggestion!;const scope=spaces[x.scope]?x.scope:'personal';M({title:'确认保存',form:{content:x.content,scope,space:spaces[scope],turn:i}})})}
      {btn('忽略',()=>L(turns.map((x,j)=>j===i?{...x,ignored:true}:x)))}</div>}
     {t.saved&&rows.some(x=>x.id===t.saved)&&<div className="oactions">{btn('已更新记忆',()=>detail(rows.find(x=>x.id===t.saved)!))}
      {rows.find(x=>x.id===t.saved)?.version===1&&btn('撤销',()=>run('delete',{id:t.saved,version:1}))}</div>}
    </div>)}<div ref={bottom}/></div>
   <textarea rows={3} maxLength={2000} value={message} disabled={busy||blocked} aria-label="记忆对话消息" placeholder="输入消息，Enter 发送，Shift + Enter 换行" onChange={e=>T(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send()}}}/>
   {header(btn('我的记忆',()=>go(1)),btn('发送',send,'opr',blocked||!s.routes||!message.trim()))}
   {blocked&&<p>当前账号或课程不允许使用此模型，请切换到可用范围。</p>}
  </section>
 }
 function drawer(){
  if(!modal)return null;
  const {title,row,form,reason,refs,body}=modal;
  const close=()=>{if(!busy){M(undefined);E('')}};
  const update=(v:Partial<Form>)=>M({...modal,form:{...form!,...v}});
  const save=(target?:Row)=>{
   if(!form)return;
   const {turn,...payload}=form;
   if(target&&!confirm('替换原内容将清除该记忆的查看授权，确认更新？'))return;
   void run('save',{...payload,...target?{id:target.id,version:target.version}:{},source:turn===undefined?'manual':'chat'},v=>{
    if(turn!==undefined)L(turns.map((t,i)=>i===turn?{...t,saved:v.id}:t));
   });
  };
  const writable=form&&!!form.content.trim()&&(form.scope==='personal'||options[form.scope].some(x=>x.value===form.space));
  return <div className="omask" onClick={close}><div className="odrawer" role="dialog" aria-label={title} onClick={e=>e.stopPropagation()}>
   <div className="obar ohead"><h2>{title}</h2>{btn('关闭',close)}</div>
   {error&&<p role="alert">{error}</p>}
   {body&&<><div className="mm-note">{body}</div><p>已获授权，本次访问已记录。关闭后再次查看需要重新校验。</p></>}
   {refs?.map(x=>{const m=rows.find(y=>y.id===x.id&&y.version===x.version);return m?item(m):<p key={x.id}>此记忆已修改或移除</p>})}
   {reason!==undefined&&row&&<><p>{row.owner} · {labels[row.scope]} · {row.id}</p>
    <label>申请用途<textarea maxLength={200} value={reason} onChange={e=>M({...modal,reason:e.target.value})}/></label>
    {btn('提交申请',()=>run('request',{reason,id:row.id},()=>go(6)),'opr',!reason.trim())}</>}
   {row&&!admin&&<><div className="mm-note">{row.content}</div>
    {line('使用范围',labels[row.scope],options[row.scope].find(x=>x.value===row.space)?.name||row.space||'本人')}
    {line('来源',row.source,date(row.changed))}{line('累计引用',row.uses+' 次',row.expires?date(row.expires)+' 到期':'长期')}
    <div className="oactions">{btn('编辑记忆',()=>edit(row),'opr')}{btn(row.enabled?'停用':'启用',()=>run('toggle',{id:row.id,version:row.version}))}
    {btn('删除',()=>{if(confirm('确认永久删除这条记忆并撤销所有授权？'))run('delete',{id:row.id,version:row.version})},'mm-danger')}</div></>}
   {form&&<>
    <label>记忆内容<textarea rows={5} maxLength={1000} value={form.content} onChange={e=>update({content:e.target.value})}/></label>
    <label>使用范围<select value={form.scope} onChange={e=>{const scope=e.target.value as Scope;update({scope,space:spaces[scope]})}}>
     {types.map(t=><option key={t} value={t}>{labels[t]}</option>)}</select></label>
    {form.scope!=='personal'&&select('请选择关联范围',form.space,options[form.scope],x=>update({space:x}))}
    <p>保存会将内容发送到已发布的向量模型。请勿输入证件、密码或其他敏感信息。修改内容后原授权失效。</p>
    {btn('保存记忆',()=>save(),'opr',!writable||!s.routes)}
    {form.turn!==undefined&&<><h3>也可替换已有记忆</h3>{rows.filter(x=>x.scope===form.scope&&x.space===form.space).map(x=><div key={x.id}>{line(x.content,x.source,btn('替换',()=>save(x),'ol',!writable))}</div>)}</>}
   </>}
  </div></div>
 }
 return <div className="odev mm">
 {header(<h1>{title}</h1>,<div className="oactions">
  {btn('刷新',()=>run(),'')}{btn((admin?'授权记录':'访问申请')+' ('+pending+')',()=>go(6),'')}
  {admin?btn('访问审计',()=>go(7),''):<>{btn(<><MessageCircle/>分身对话</>,()=>go(5),'')}{btn(<><Plus/>新增记忆</>,()=>edit(),'opr',!s.routes)}</>}
 </div>)}
 <div className="otabs">{tabs.map((t,i)=><button key={t} className={page===i?'chosen':''} disabled={busy} onClick={()=>go(i)}>{t}</button>)}</div>
 {error&&!modal&&<div role="alert">{error}</div>}
 {busy&&<p role="status">正在处理，请勿重复提交…</p>}
 {!s.routes&&<div className="mm-note">记忆模型未发布。{admin?'请从“模型配置”选择已配置的供应商模型。':'请联系管理员，现有记忆仍可管理。'}</div>}
 {s.stale>0&&<div className="mm-note">{s.stale} 条记忆等待更新索引，暂不召回。{!admin&&btn('更新下一条（调用向量模型）',()=>run('reindex'))}</div>}
 {page===0?overview():page===6?inbox():page===7?logs(200):page===5?chat():!admin?page===1?list():page===2?profile():settings():
  page===1?<section><h2>记忆引擎</h2>{line('SQLite · 余弦相似度检索','当前向量占用 '+(s.stats.bytes/1024).toFixed(1)+' KiB','已连接')}
   {line('向量模型',s.routes?.vector.model||'未配置',s.routes?.vector.provider)}
   {line('重排序',s.routes?.rank?.model||'未启用',s.routes?.rank?.provider)}{btn('配置模型 →',()=>go(2))}</section>:
  page===2?<MemoryConfig key={s.revision} store={store} s={s} busy={busy} save={run}/>:page===3?list():<MemoryPolicy key={JSON.stringify(s.policy)} s={s} busy={busy} save={run}/>}
 {drawer()}</div>
}
export function MemoryChatEntry({store,user,avatarId,courseId}:Props){
 const [show,set]=useState(false);
 if(courseId!==undefined&&routingFor(store).sensitiveCourseIds.includes(courseId))return <small>敏感课程停用云端记忆</small>;
 return <><button type="button" onClick={()=>set(true)}>记忆对话</button>
 {show&&<div className="overlay"><div className="modal mm-window" role="dialog" aria-label="记忆对话">
 <button type="button" onClick={()=>set(false)}>返回原会话</button>
 <p>独立的个人记忆对话，不传入原会话、附件或商品内容。</p>
 <RemoteMemory key={user.id} store={store} user={user} avatarId={avatarId} courseId={courseId} startChat/></div></div>}</>
}
