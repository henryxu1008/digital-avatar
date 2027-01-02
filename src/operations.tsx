import {useState,useEffect,useRef,useMemo} from 'react';
import {Activity,Layers,Radio,Headphones,RefreshCw,Download} from 'lucide-react';
import {audit,isFull} from './identity';
import {canManageAdminPage} from './admin-roles';
import {schoolFetch} from './school-session';
import {SchoolQueueHealth,SchoolTicketLog} from './school-queue-health';
import {deskCount,useDeskRead} from './school-ticket-desk';
import {ticketsFor} from './service-linkage';
import {auditRecords} from './audit-records';
import {jobs,requestTrend,type Metrics,type RecordRow} from './operations-data';
import {bar,tag,date,duration,Drawer,Grid,Chart,info} from './operations-ui';
import {Backups,Tickets,TicketEditor,type Props} from './operations-tools';
import {jobOverview,readLog,logMatch} from './operations-log';
import {activityPartial} from './activity-records';
import {useHistoryRead,HistoryReadStatus} from './history-list';
import './operations.css';

const pages=['运维概览','服务监控','任务与事件','日志与审计','备份与恢复','人工受理台'];
const resources=['cpu','memory','disk'] as const;
const names=['CPU','内存','磁盘'],colors=['#6658df','#32bda1','#609bea'];
const percent=(n:number,d:number)=>d?(100*n/d).toFixed(2)+'%':'—';
const statusOf=(r:RecordRow,limit:number)=>r.http&&r.http>=500?'异常':limit&&r.ms!==undefined&&r.ms>limit?'响应超时':r.status;
const reason=(r:RecordRow)=>r.http===499?'连接提前关闭。':r.http&&r.http>=500?'服务端返回错误。请使用请求编号核查服务端记录。':r.http&&r.http>=400?'请求被拒绝或参数有误，请检查权限与请求内容。':r.detail;
function logExport(){
 const chunks:BlobPart[]=['['];
 let total=0,fragment='';
 function append({time,type,status,ms,http}:RecordRow){
  fragment+=(total++?',':'')+JSON.stringify({time:date(time),type,status,ms,http});
  if(fragment.length>65536){chunks.push(fragment);fragment=''}
 }
 function download(){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([...chunks,fragment,']'],{type:'application/json'}));
  link.download='operations-'+Date.now()+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  return total;
 }
 return {append,download};
}
async function query(owner:string,signal:AbortSignal,probe?:string){
 const response=await schoolFetch('/api/operations',{headers:{'X-Ops-Owner':owner,...(probe?{'X-Ops-Check':probe}:{})},redirect:'error',credentials:'same-origin',cache:'no-store',signal});
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('生产监测接口未接入');
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'监测不可用');
 return data;
}
function useMetrics(owner:string,enabled:boolean){
 const [metrics,set]=useState<Metrics>(),[message,M]=useState('连接监测服务中'),[refresh,R]=useState(0);
 useEffect(()=>{
  if(!enabled)return;
  if(import.meta.env.VITE_STATIC_PREVIEW==='true'){M('静态页面未接入生产监测接口');return}
  const controller=new AbortController();
  async function load(){
   try{
    const data=await query(owner,AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]));
    if(!data.rows||!Array.isArray(data.buckets)||!Array.isArray(data.events)||!data.samples||!data.configured)throw Error('监测数据格式异常');
    if(!controller.signal.aborted){set(data);M('')}
   }catch(e){
    if(!controller.signal.aborted){set(undefined);M(e instanceof Error?e.message:'服务不可用')}
   }
  }
  void load();const timer=setInterval(load,30000);
  return()=>{clearInterval(timer);controller.abort()};
 },[owner,enabled,refresh]);
 return {metrics:enabled?metrics:undefined,message:enabled?message:'当前账号无完整管理权限',reload:()=>R(n=>n+1)};
}
export function Operations(ctx:Props&{page:string}){
 const {store,user,page,go,setStore,notify}=ctx,p=pages.indexOf(page),full=isFull(user);
 const allowed=(n:number)=>canManageAdminPage(store,user,pages[n]);
 const {metrics:d,message,reload}=useMetrics(user.id,(store.school?allowed(1):full)&&p<4);
 const [detail,D]=useState<RecordRow>(),[ticket,T]=useState<RecordRow>(),[drawer,W]=useState(''),[q,Q]=useState(''),[type,F]=useState('全部'),[span,H]=useState(1),[status,Z]=useState('全部');
 const config='digital-avatar-ops-latency:'+user.id;
 const [limit,L]=useState(()=>Number(localStorage.getItem(config))||0),[threshold,V]=useState(String(limit||''));
 const [waiting,B]=useState('');
 const [day,Y]=useState(''),[resolution,A]=useState('');
 const closed=new Set(store.audits.filter(a=>a.action.startsWith('关闭运维告警 ')).map(a=>a.action.split(' ')[1]));
 const probes=['redis','gateway','database','storage'] as const;
 const indexed=full&&activityPartial(store,'creditDistributionJobs');
 const [pageIndex,changePage]=useState(1),[exporting,setExporting]=useState(false);
 useEffect(()=>changePage(1),[type,status,day,q,p]);
 const mounted=useRef(true);
 useEffect(()=>{const k='ops-search:'+user.id;if(p===3){Q(sessionStorage.getItem(k)||'');sessionStorage.removeItem(k)}},[p,user.id]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const events=d?.events||[],tasks=jobs(store,user,events);
 useEffect(()=>{if(!d&&detail?.http)D(undefined)},[d,detail]);
 const records:RecordRow[]=p===3?[...tasks,...auditRecords(store,user).map(a=>({id:a.id,name:a.action,type:'业务审计',status:'已记录',time:Date.parse(a.time),detail:'操作人 · '+a.actorId}))].sort((a,b)=>b.time-a.time):tasks;
 const filters={day,type,status,q};
 const visible=records.filter(r=>logMatch(r,filters));
 const source=useMemo(()=>indexed&&(p===2||p===3)?(signal:AbortSignal)=>
  readLog(store,user.id,visible,filters,pageIndex,signal):undefined,[store,user.id,d,p,indexed,day,type,status,q,pageIndex]);
 const logs=useHistoryRead(source),list=logs.data?.list;
 const summaryRequest=useMemo(()=>indexed&&p===0?(signal:AbortSignal)=>
  jobOverview(store,user.id,d?.time||Date.now(),closed,signal):undefined,[store,user.id,d,p,indexed]);
 const overview=useHistoryRead(summaryRequest),stats=overview.data;
 const types=new Set(records.map(r=>r.type)),statuses=new Set(records.map(r=>r.status));
 if(indexed){types.add('积分发放');for(const s of logs.data?.statuses??[])statuses.add(s)}
 async function exportLogs(){
  const file=logExport();
  setExporting(true);
  try{
   if(indexed)await readLog(store,user.id,visible,filters,pageIndex,new AbortController().signal,file.append);
   else visible.forEach(file.append);
   if(mounted.current)setStore(audit(store,user,'导出脱敏运维日志 '+file.download()+' 条'));
  }catch{if(mounted.current)notify('记录导出失败。')}
  finally{if(mounted.current)setExporting(false)}
 }
 const now=d?.time||Date.now(),cutoff=new Date(now).setHours(0,0,0,0);
 const local=tasks.filter(r=>!r.http&&r.time>=cutoff),completed=local.filter(r=>['成功','失败'].includes(r.status));
 const buckets=d?.buckets.filter(b=>b.time>=cutoff)||[],count=buckets.reduce((n,b)=>n+b.count,0),errors=buckets.reduce((n,b)=>n+b.errors,0);
 const samples=d?.samples.slice(-60)||[],last=samples.at(-1);
 const trend=d?requestTrend(d,span):[];
 const [schoolRefresh,refreshSchool]=useState(0);
 const refreshAll=()=>{reload();refreshSchool(n=>n+1)};
 const pendingCount=useDeskRead(store,p===0&&allowed(5),deskCount,schoolRefresh);
 const tickets=!store.school&&allowed(5)?ticketsFor(store,user).filter(t=>['待受理','处理中'].includes(t.status)):[];
 const services=(d?.rows||[]).map(s=>{
  const last=s.last;
  const state=!last?'无样本':last.code>=500?'异常':limit&&last.ms>limit?'响应超时':last.code>=400?'请求失败':'正常';
  return {...s,state};
 });
 const checks=probes.map(key=>events.find(e=>e.probe===key&&now-e.time<900000)).filter(e=>!!e);
 const monitored=services.filter(s=>s.last);
 const total=monitored.length+checks.length,ok=monitored.filter(s=>s.state==='正常').length+checks.filter(e=>e.code===200).length;
 const completedTotal=completed.length+(stats?.completed??0);
 const latest=[...tasks,...(stats?.latest??[])].sort((a,b)=>b.time-a.time).slice(0,5);
 const alerts=[...tasks,...(stats?.alerts??[])].sort((a,b)=>b.time-a.time).filter(t=>!closed.has(t.id)&&t.time>=now-86400000&&(t.status==='失败'||statusOf(t,limit)==='响应超时')).slice(0,10);
 const rule='告警规则',usage='资源趋势';
 const titles=['服务正常','今日业务任务','今日 API 请求','待处理工单'];
 const values=[total?ok+' / '+total:'—',full?local.length+(stats?.total??0):'—',d?count:'—',allowed(5)?(store.school?pendingCount?.data??'—':tickets.length):'—'];
 const notes=[d?'近 15 分钟有请求的服务':'监测未接入或未授权',completedTotal?'已结束任务成功率 '+percent(completed.filter(r=>r.status==='成功').length+(stats?.success??0),completedTotal):'本机业务记录',count?'错误率 '+percent(errors,count)+' · 平均 '+duration(Math.round(buckets.reduce((n,b)=>n+b.duration,0)/count)):'当前进程已采集请求',allowed(5)?(store.school?pendingCount?.error||'本校待受理及处理中工单':'含处理中工单'):'无工单权限'];
 const table=(rows:RecordRow[],empty?:string)=><Grid key={q+type+status+day} headers="名称 类型 状态 耗时 时间 追踪编号 操作" empty={empty} rows={rows.map(r=>[<b>{r.name}</b>,r.type,tag(statusOf(r,limit)),duration(r.ms),date(r.time),<code title={r.id}>{r.id.slice(0,10)}</code>,<button className="ol" onClick={()=>D(r)}>查看详情</button>])}/>;
 async function check(key:string){
  if(waiting||!d)return;
  B(key);
  try{
   const data=await query(user.id,AbortSignal.timeout(12000),key);
   if(mounted.current)notify('连接成功 · '+duration(data.ms));
  }catch(e){if(mounted.current)notify(e instanceof Error?e.message:'检查失败')}
  finally{if(mounted.current){B('');D(undefined);reload()}}
 }
 return <div className="opsdesk">
 <HistoryReadStatus {...overview}/><HistoryReadStatus {...logs}/>
 <div className="obar"><h1>{p===5?'工单中心':page}</h1><div className="oactions">
 {p<4&&(store.school?allowed(1):full)&&<><small>{d?'采集于 '+date(d.time):'服务端未连接'}</small><button onClick={refreshAll}><RefreshCw/>刷新</button></>}
 {p===1&&full&&<button onClick={()=>W(rule)}>告警规则</button>}
 {p===3&&<button disabled={exporting||!(indexed?list?.total:visible.length)} onClick={exportLogs}><Download/>脱敏导出</button>}</div></div>
 {p<4&&!d&&<p role="status" className="noticebox">{message} · 仅展示有权限的本机记录，服务端指标不可用。</p>}
 {store.school&&allowed(3)&&p===3&&<SchoolTicketLog store={store}/>}
 {store.school&&allowed(1)&&(p===0||p===1)&&<SchoolQueueHealth user={user} store={store} revision={schoolRefresh}/>}
 {p===0&&<>
 <div className="ometrics">{[Activity,Layers,Radio,Headphones].map((Icon,i)=>{
  const target=[1,2,3,5][i];
  return <section key={i}><div className="obar">{allowed(target)?<button className="ol" onClick={()=>go(pages[target])}>{titles[i]}</button>:titles[i]}<span className={'oicon i'+i}><Icon/></span></div><strong>{values[i]}</strong><small>{notes[i]}</small></section>;
 })}</div>
 <div className="otwo"><section>{bar('请求趋势',<div className="oseg">{[1,24,168].map((n,i)=><button key={n} className={span===n?'active':''} onClick={()=>H(n)}>{['近 1 小时','近 24 小时','近 7 天'][i]}</button>)}</div>)}
 {d?<><Chart times={trend.map(x=>x.time)} series={[{name:'平台 API',data:trend.map(x=>x.api)},{name:'其中模型请求',data:trend.map(x=>x.models)}]} unit="次 / 区间"/><small>仅当前 Web 进程，不含其他实例。自 {date(d.started)} 起采集，空白区间未采集。</small></>:<p className="oempty">等待生产服务上报请求数据</p>}</section>
 <section>{bar('资源使用率',<small>服务主机</small>)}<div style={{marginTop:23}}>{resources.map((k,i)=>{
  const v=last?.[k];return <div key={k}><div className="obar">{names[i]}<b>{v==null?'未采集':v+'%'}</b></div><div className="res"><div style={{width:(v||0)+'%',background:colors[i]}}/></div></div>
 })}</div><button className="ol" disabled={!samples.length} onClick={()=>W(usage)}>查看资源趋势 →</button></section></div>
 <section>{bar('告警与事件',allowed(1)&&<button className="ol" onClick={()=>go(pages[1])}>查看服务监控 →</button>)}<p>近 24 小时内可见的最近 10 条失败或超时记录</p>{table(alerts,'暂无已记录的异常')}</section>
 <section>{bar('最近任务',allowed(2)&&<button className="ol" onClick={()=>go(pages[2])}>全部任务 →</button>)}{table(latest)}</section></>}
 {p===1&&<section>{bar('服务列表',<input type="search" placeholder="搜索服务名称" value={q} onChange={e=>Q(e.target.value)}/>)}
 <p>按最近 15 分钟内每项服务最多 100 次请求统计。状态取最近一次结果，5xx 比例仅统计服务端错误。未主动调用付费模型。</p>
 <Grid headers="服务 状态 最近耗时 5xx比例 最后检查 操作" rows={[
 ...services.map(s=>[s.name,tag(s.state),duration(s.last?.ms),percent(s.failures,s.total),s.last?date(s.last.time):'—',s.last&&<button className="ol" onClick={()=>D(tasks.find(r=>r.id===s.last!.id)||{id:s.last!.id,name:s.name,status:s.state,time:s.last!.time,ms:s.last!.ms,http:s.last!.code,type:'API'})}>查看详情</button>]),
 ...probes.map((key,i)=>{
  const result=d?.configured[key]?events.find(e=>e.probe===key):undefined;
  return [['Redis','独立开放平台网关','数据库','文件存储'][i],tag(!d?.configured[key]?'未接入':result?result.code>=400?'异常':'正常':'未检测'),duration(result?.ms),'—',result?date(result.time):'—',
   <button disabled={!d?.configured[key]||!!waiting} onClick={()=>check(key)}>{waiting===key?'检查中…':result?'重新检测':'检查连接'}</button>]
 }),

 ].filter(r=>String(r[0]).includes(q.trim()))}/>
 <small>主动检查项显示最近一次手动检测结果。失败的检测可在任务与事件中重试。</small></section>}
 {(p===2||p===3)&&<section>{bar(p===2?'任务记录':'日志记录')}
 <p>本机业务记录{d?'与当前服务进程最近 500 条请求':''}。仅展示元数据，模型请求按接口调用统计，不代表结算次数。</p>
 <div className="oactions" style={{marginTop:16}}><input type="search" placeholder="搜索名称、操作人或追踪编号" value={q} onChange={e=>Q(e.target.value)}/>
 <input aria-label="记录日期" type="date" value={day} onChange={e=>Y(e.target.value)}/>
 <select aria-label="类型" value={type} onChange={e=>F(e.target.value)}>{['全部',...types].map(t=><option key={t}>{t}</option>)}</select>
 <select aria-label="状态" value={status} onChange={e=>Z(e.target.value)}>{['全部',...statuses].map(t=><option key={t}>{t}</option>)}</select></div>
 {indexed?list&&table(list.rows):table(visible)}
 {list&&list.pages>1&&<div className="oactions opager"><small>共 {list.total} 条 · {list.current}/{list.pages}</small>
 <button disabled={list.current===1} onClick={()=>changePage(list.current-1)}>上一页</button>
 <button disabled={list.current===list.pages} onClick={()=>changePage(list.current+1)}>下一页</button></div>}</section>}
 {p===4&&<Backups {...ctx}/>}{p===5&&<Tickets {...ctx}/>}
 {drawer===usage&&<Drawer title={usage} close={()=>W('')}><Chart times={samples.map(s=>s.time)} series={resources.map((k,i)=>({name:names[i],data:samples.map(s=>s[k])}))} unit="%"/><p>最近 {samples.length} 个主机采样点，磁盘为服务工作目录所在分区。</p></Drawer>}
 {drawer===rule&&<Drawer title={rule} close={()=>W('')}><label>本机响应耗时阈值（毫秒）<input type="number" value={threshold} onChange={e=>V(e.target.value)}/></label><p>超过阈值的记录会显示在本机概览。留空关闭耗时告警，失败事件仍会显示。</p>
 <button className="opr" disabled={!!threshold&&(!Number.isSafeInteger(+threshold)||+threshold<=0)} onClick={()=>{localStorage.setItem(config,threshold);L(+threshold);W('');setStore(audit(store,user,'更新本机告警阈值 '+(threshold||'关闭')));notify('已保存告警规则')}}>保存规则</button></Drawer>}
 {detail&&<Drawer title={p===3?'日志详情':'任务详情'} close={()=>{D(undefined);A('')}}>
 <h3>{detail.name}</h3>{info([['追踪编号',detail.id],['来源',detail.http?'生产服务':'当前浏览器'],['时间',date(detail.time)],['执行结果',tag(detail.status)],['耗时',duration(detail.ms)],['HTTP',detail.http||'—']])}
 {reason(detail)&&<p className="noticebox">{reason(detail)}</p>}
 {detail.probe&&detail.status==='失败'&&<button disabled={!!waiting} onClick={()=>check(detail.probe!)}>{waiting?'正在检测…':'重试连接检测'}</button>}
 {detail.http&&!detail.probe&&<p>请求未保存输入和密钥。为避免重复扣费或写入，请在原业务入口核对执行结果。</p>}
 {p!==3&&allowed(3)&&<button onClick={()=>{sessionStorage.setItem('ops-search:'+user.id,detail.id);go(pages[3])}}>查看关联日志</button>}
 {allowed(5)&&<button className="opr" onClick={()=>{T(detail);D(undefined);A('')}}>转为工单</button>}
 {closed.has(detail.id)?<p>此告警已人工关闭，原始执行结果保留。</p>:full&&(detail.status==='失败'||statusOf(detail,limit)==='响应超时')&&<>
 <label>人工核验与处理结果<textarea value={resolution} maxLength={500} onChange={e=>A(e.target.value)}/></label>
 <button disabled={!resolution.trim()} onClick={()=>{setStore(audit(store,user,'关闭运维告警 '+detail.id+' '+resolution.trim()));A('');D(undefined);notify('告警已人工关闭，原始执行结果保留')}}>关闭告警</button></>}
 {detail.type==='模型请求'&&canManageAdminPage(store,user,'模型管理')&&<button onClick={()=>go('模型管理')}>前往模型管理</button>}
 </Drawer>}
 {ticket&&<TicketEditor ctx={ctx} trace={ticket.id} subject={ticket.name.slice(0,100)} close={()=>T(undefined)} onSaved={()=>refreshSchool(n=>n+1)}/>}
 </div>;
}
