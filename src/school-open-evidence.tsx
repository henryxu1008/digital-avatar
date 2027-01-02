import {translate} from './i18n';
import {useEffect,useState} from 'react';
import {z} from 'zod';
import type {Me} from '../shared/teaching-api';
import {actorKey} from './remote-teaching/client';
import {marketRequest,MarketError} from './service-market-client';
import {pages} from './open-sandbox';
import {Activity,Boxes,KeyRound,ShieldCheck} from 'lucide-react';

const count=z.int().nonnegative();
const audit=z.object({finance:z.boolean(),summary:z.object({sampledAt:z.iso.datetime({offset:true}),active:count,
 grants:count,today:count,total:count}),events:z.array(z.object({ref:z.uuid(),name:z.string(),product:z.string(),version:z.int().positive(),
 trace:z.string(),at:z.number(),deliveryState:z.string(),acknowledged:count,lastSeq:count,task:z.uuid().nullable(),
 taskState:z.string().nullable(),points:z.number().nonnegative().nullable().optional()})).max(100)});
type View=z.infer<typeof audit>;
const states:Record<string,string>={pending:'待处理',queued:'已接收',running:'执行中',completed:'已完成',failed:'失败',revoked:'已撤回',unknown:'待核对',cancelled:'已取消'};
const label=(v:string|null)=>translate(v?(states[v]??v):'尚无任务回执');

export function SchoolOpenEvidence({me,page,go}:{me:Me;page:string;go:(p:string)=>void}){
 const id=actorKey(me),[epoch,refresh]=useState(0),[query,filter]=useState('');
 const [view,setView]=useState<{key:string;data?:View;error?:string}>();
 useEffect(()=>{
  const c=new AbortController();let n=0;
  const read=async()=>{const k=++n;
   try{
    const v=audit.parse(await marketRequest({actorId:me.userId,action:'open-admin-evidence'},undefined,c.signal));
    if(!c.signal.aborted&&k===n)setView({key:id,data:v});
   }catch(e){if(!c.signal.aborted&&k===n){setView({key:id,error:e instanceof Error?e.message:'无法读取学校调用记录'});
    if(e instanceof MarketError&&e.status===403)window.dispatchEvent(new Event('school-refresh'));}}
  };
  void read();window.addEventListener('focus',read);
  const timer=setInterval(()=>{if(!document.hidden)void read()},30000);
  return ()=>{c.abort();window.removeEventListener('focus',read);clearInterval(timer)};
 },[id,me.userId,epoch,me.permissions?.includes('credits:manage')]);
 const v=view?.key===id?view:undefined,data=v?.data,overview=page===pages[0];
 const refreshBtn=<button type="button" onClick={()=>refresh(x=>x+1)}>刷新记录</button>;
 if(!data)return <section role={v?.error?'alert':'status'}>{v?.error||'正在读取本校开放调用记录…'} {refreshBtn}</section>;
 const finance=data.finance&&!!me.permissions?.includes('credits:manage'),{summary}=data;
 const rows=data.events.filter(r=>[r.ref,r.name,r.product,r.trace,r.task,label(r.taskState),label(r.deliveryState)].some(x=>x?.toLowerCase().includes(query.toLowerCase())));
 return <>{overview&&<><div className="ometrics">{([
  ['启用授权',summary.active,Boxes],['今日已接收 · UTC',summary.today,Activity],['全部授权',summary.grants,KeyRound],['累计已接收',summary.total,ShieldCheck]
 ] as const).map(([name,value,Icon],i)=><section key={name}><div className="obar">{translate(name)}<span className={'oicon i'+i}><Icon/></span></div><strong>{value}</strong></section>)}</div>
 <div className="oactions">{[pages[1],pages[2],pages[5]].map(p=><button key={p} onClick={()=>go(p)}>{translate(p)}</button>)}</div></>}
 <section><div className="obar"><h2>本校开放调用回执</h2>{refreshBtn}</div>
 <p>来自共享数据库，仅含本校已受理的商品 API 与入站 Webhook 调用。同一请求重放不重复计数；不包含独立网关、鉴权失败或校方同步记录。</p>
 <small>读取时间：{new Date(summary.sampledAt).toLocaleString()} · 最近 100 条</small>
 {!overview&&<input aria-label="搜索开放调用回执" placeholder="授权名称、任务或追踪 ID" value={query} onChange={e=>filter(e.target.value)}/>}
 <div className="owrap"><table><thead><tr><th>接收时间</th><th>应用授权 / 服务版本</th><th>状态 / 回执</th><th>追踪 ID</th>{finance&&<th>已确认扣分</th>}</tr></thead>
 <tbody>{rows.slice(0,overview?5:100).map(r=><tr key={r.ref+':'+r.trace}><td>{new Date(r.at).toLocaleString()}</td><td>{r.name}<small>{r.product} v{r.version} · {r.ref}</small></td>
 <td>{label(r.taskState)}<small>回执：{label(r.deliveryState)} · {r.acknowledged}/{r.lastSeq}</small></td><td><code>{r.trace}</code>{r.task&&<small>{r.task}</small>}</td>
 {finance&&<td>{r.points==null?'暂无已核对扣分':r.points}</td>}</tr>)}</tbody></table></div>{!rows.length&&<p>{data.events.length?'没有匹配记录。':'尚无本校开放调用回执。'}</p>}</section></>;
}
