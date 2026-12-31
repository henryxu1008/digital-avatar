import {useCallback,useEffect,useState} from 'react';
import {translate as tr} from './i18n';
import {useTaskStream} from './task-stream';
import {MarketError,type MarketCall,type MarketProduct,type MarketTask} from './service-market-client';
import type {SendMarketCommand} from './market-publication';

export type MarketRead=(body:Record<string,unknown>,signal?:AbortSignal)=>Promise<any>;
export const taskLabels={
 queued:'等待生成',running:'正在生成',completed:'已完成',failed:'生成失败',
 uncertain:'正在核对费用与结果，请勿重复提交',revoked:'任务授权已撤销',
};

function terminalIssue(error:unknown){
 if(error instanceof MarketError&&error.status<500&&error.status!==429&&error.status!==408)return error.message;
}

type Props={item:MarketProduct;send:SendMarketCommand;busy:boolean};
export function Ask({item,send,busy,previous}:{previous?:MarketTask}&Props){
 const [question,change]=useState('');
 const [consent,confirm]=useState(false);
 return <form className="sm-stack sm-box" onSubmit={async e=>{
  e.preventDefault();
  if(!question.trim()||busy||!consent)return;
  const ok=await send({action:'invoke',id:item.id,version:item.version,text:question.trim(),
   ...(previous?{conversationId:previous.conversationId,expectedRevision:previous.revision}:{})});
  if(ok){confirm(false);change('')}
 }}>
  <label>{previous?'继续对话':'发起服务会话'}
   <textarea required maxLength={4000} value={question} disabled={busy} onChange={e=>change(e.target.value)} placeholder="输入你的问题"/>
  </label>
  <label className="sm-check"><input type="checkbox" checked={consent} onChange={e=>confirm(e.target.checked)}/>
   同意按本版本输入与输出单价结算，实际积分以服务回执为准。
  </label>
  <div><button disabled={busy||!question.trim()||!consent} className="sm-primary">发送并计费</button></div>
 </form>;
}

export function ServiceCall({item,taskId,request,calls,send,busy,reload}:
 Props&{taskId:string;request:MarketRead;calls:MarketCall[];reload:()=>void}){
 const read=useCallback(async(after:number,signal:AbortSignal):Promise<MarketTask>=>
  request({action:'task',taskId,after},signal),[request,taskId]);
 const {task,error,paused,retry}=useTaskStream(taskId,read,terminalIssue);
 const ended=task&&['completed','failed','revoked'].includes(task.status);
 const latest=task&&calls.find(c=>c.conversationId===task.conversationId);
 const newer=task&&latest&&(latest.taskId!==taskId||latest.revision>task.revision);
 useEffect(()=>{if(ended||error)reload()},[ended,error,reload]);
 if(error||task?.status==='revoked')return <p role="alert">{error||tr(taskLabels.revoked)}</p>;
 if(!task)return <p role="status">{paused?'连接中断，正在续读':'正在核对任务'}</p>;
 const partial=task.events.filter(event=>event.kind==='delta').map(event=>event.text).join('');
 return <>
  <article className="sm-stack sm-box">
   <strong>{task.question}</strong>
   <div className="sm-reply">{task.answer||partial}</div>
   <div className="sm-row">
    <strong role="status">{paused?'连接中断，正在续读':tr(taskLabels[task.status])}</strong>
    {task.points!==undefined&&<strong>{task.points} 积分</strong>}
    {(paused||ended||task.status==='uncertain')&&<button onClick={retry}>重新查询任务</button>}
   </div>
   <small>任务 {task.taskId} · 已接收 {task.lastSeq} 条事件</small>
   <small>会话 {task.conversationId} · v{task.revision}</small>
  </article>
  {newer?<p>其他设备已继续此会话，请从服务记录打开最新一轮。</p>:
   task.status==='completed'&&<Ask previous={task} item={item} send={send} busy={busy}/>}
 </>;
}
