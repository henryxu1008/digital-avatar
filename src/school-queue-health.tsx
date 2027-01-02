import {translate} from './i18n';
import {useEffect,useState} from 'react';
import {z} from 'zod';
import type {Store,User} from './identity';
import {marketRequest} from './service-market-client';
import {actorKey} from './remote-teaching/client';
import {useDeskRead,deskStatus} from './school-ticket-desk';
import {bar,date,info,Grid} from './operations-ui';
const count=z.int().nonnegative(),response=z.object({samples:z.array(z.object({sampledAt:z.iso.datetime({offset:true}),
 blocked:count,uncertain:count,delivery:count,overdue:count,acknowledgement:z.string().nullable()}))});
type Sample=z.infer<typeof response>['samples'][number];
const logResponse=z.object({events:z.array(z.object({targetId:z.uuid(),revision:z.int().positive(),createdAt:z.iso.datetime({offset:true}),
 action:z.string(),state:z.string()}))});
const readLog=(id:string,s:AbortSignal)=>marketRequest({actorId:id,action:'ops-ticket-events'},undefined,s).then(v=>logResponse.parse(v).events);
const labels:Record<string,string>={ticket:'提交工单',follow:'处理',close:'关闭',withdraw:'撤回',reply:'补充说明',reopen:'重新打开'};
export function SchoolTicketLog({store}:{store:Store}){
 const [epoch,bump]=useState(0),v=useDeskRead(store,true,readLog,epoch);
 return <section>{bar(translate('学校工单审计'),<button onClick={()=>bump(n=>n+1)}>刷新审计</button>)}
 <p>最近 100 次已提交的处理记录，来自本校共享数据库。仅列工单编号、版本和状态，不包含师生姓名或正文。</p>
 {v?.data?<Grid headers="时间 工单编号 版本 操作 状态" localizedHeaders rows={v.data.map(e=>[date(e.createdAt),e.targetId,e.revision,translate(labels[e.action]??e.action),translate(deskStatus(e.state))])}/>:
 <p role="status">{v?.error||'正在读取学校审计…'}</p>}</section>;
}
export function SchoolQueueHealth({store,user,revision=0}:{store:Store;user:User;revision?:number}){
 const key=actorKey(store.school!),[result,set]=useState<{key:string;sample?:Sample;error?:string}>(),[epoch,bump]=useState(0);
 useEffect(()=>{
  const c=new AbortController();let sequence=0;
  const read=async()=>{
   const n=++sequence;
   try{
    const {samples}=response.parse(await marketRequest({action:'ops-health',actorId:user.id,offset:0},undefined,c.signal));
    if(!c.signal.aborted&&n===sequence)set({key,sample:samples[0]});
   }catch(e){if(!c.signal.aborted&&n===sequence)set({key,error:e instanceof Error?e.message:'未能读取学校队列'})}
  };void read();const timer=setInterval(read,30000);
  return ()=>{c.abort();clearInterval(timer)};
 },[key,user.id,epoch,revision]);
 const v=result?.key===key?result:undefined,s=v?.sample;
 return <section>{bar(translate('学校服务队列'),<button onClick={()=>bump(n=>n+1)}>刷新队列</button>)}
 <p>当前学校各实例共享的数据库计数，不是全站 API 请求数。后台每分钟采样一次。</p>
 {s?<><small>{Date.now()-Date.parse(s.sampledAt)>180000?'历史样本，当前状态未知':'最近采样'} · {date(s.sampledAt)}</small>
 {info([[translate('等待超过 5 分钟的调用'),s.blocked],[translate('结果待核对'),s.uncertain],[translate('超期或多次重试仍未送达的服务发布'),s.delivery],[translate('超过 24 小时未完结且无更新的运营记录'),s.overdue]])}</>:
 <p role="status">{!v?'正在读取学校队列…':v.error?'学校队列不可用：'+v.error:'尚无后台采样，不能判断队列状态。'}</p>}</section>;
}
