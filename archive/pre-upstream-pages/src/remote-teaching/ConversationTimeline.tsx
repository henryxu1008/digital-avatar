import {useEffect,useRef,useState} from 'react';
import type {Conversation,ConversationTask} from '../../shared/conversation-api.ts';
import {resourcePath,resourceSchema,type ResourcePin} from '../../shared/resource-api.ts';
import {schoolSession} from '../school-session.ts';
import type {Session} from './ResourceChoices';
import {downloadResource} from './resource-transfers.ts';
import {displayTime} from './Forms';
import {request,errorMessage,TeachingError} from './client.ts';
import {useConversationStream} from './conversation-stream';
import ConversationMedia from './ConversationMedia';

const labels:Record<ConversationTask['status'],string>={
 queued:'等待生成',running:'正在生成',completed:'已完成',failed:'生成失败',
 uncertain:'正在核对费用与结果，请勿重复提交',revoked:'任务授权已撤销',
};
function Generation({session,taskId,answered,complete}:{session:Session;taskId:string;answered:boolean;complete:()=>void}){
 const {task,error,paused,retry}=useConversationStream(session.me,taskId);
 const final=task?.status==='completed';
 useEffect(()=>{if(final&&!answered)complete()},[final,answered,complete]);
 const events=task?.events??[];
 const partial=events.filter(e=>e.kind==='delta').map(e=>e.text).join('');
 const tools=events.filter(e=>e.kind!=='delta'&&e.text);
 return <section className="cv-stream" aria-label="任务进度">
  <div className="rt-row rt-end">
   <strong role="status">{error?'无法读取任务':paused?'连接中断，正在续读':task?labels[task.status]:'正在核对任务'}</strong>
   {(error||paused||task?.status==='uncertain'||final)&&<button onClick={retry}>重新查询任务</button>}
  </div>
  {error&&<p role="alert">{error}</p>}
  {!answered&&!final&&partial&&<p className="rt-copy">{partial}</p>}
  <small>任务 {taskId} · 已接收 {task?.lastSeq??0} 条事件{task?.points!==undefined?' · '+task.points+' 积分':''}</small>
  {!!tools.length&&<details><summary>任务记录</summary>
   {tools.map(e=><small key={e.seq}>{e.text}</small>)}
  </details>}
 </section>;
}

function Attachments({session,items}:{session:Session;items:ResourcePin[]}){
 const [busy,lock]=useState(false),[error,report]=useState('');
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>active.current?.abort(),[]);
 async function download(pin:ResourcePin){
  if(active.current)return;
  active.current=new AbortController();
  const signal=schoolSession?.guardRead(active.current.signal)??active.current.signal;
  lock(true);report('');
  try{
   const item=await request(resourcePath+'/'+pin.resourceId,resourceSchema,session.me,signal);
   if(!item.available||!item.file||item.revision!==pin.revision||item.resourceId!==pin.resourceId)
    throw new TeachingError(409,'附件已换版或不可用。');
   await downloadResource(session.me,item,item.file,signal);
  }catch(e){if(!signal.aborted)report(errorMessage(e))}
  finally{active.current=null;lock(false)}
 }
 return <>
  <div className="rt-row">{items.map((pin,i)=><button key={pin.resourceId} disabled={busy}
   onClick={()=>void download(pin)}>下载附件 {i+1} · 版本 {pin.revision}</button>)}</div>
  {error&&<p role="alert">{error}</p>}
 </>;
}

export function ConversationTimeline({session,data,complete,before}:{session:Session;data:Conversation;complete:()=>void;before?:number}){
 const {messages,discussion}=data;
 const [inspect,select]=useState('');
 const answered=new Set(messages.filter(m=>m.role==='assistant').map(m=>m.taskId));
 const latest=messages.slice().reverse().find(m=>m.taskId&&m.role==='user'&&!m.redacted);
 const pending=!before&&latest?.taskId&&!answered.has(latest.taskId)?latest.taskId:undefined;
 const taskId=inspect&&messages.some(m=>m.taskId===inspect&&!m.redacted)?inspect:pending;
 const list=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(list.current)list.current.scrollTop=list.current.scrollHeight},[messages.length]);
 return <>
  {discussion&&<details className="cv-source">
   <summary>已关联的课程答疑</summary>
   <p className="rt-copy">{discussion.question}</p>
   {discussion.answer&&<p className="rt-copy">{discussion.answer}</p>}
  </details>}
  <div ref={list} className="cv-history" aria-label="消息记录" role="log" tabIndex={0}>
   {!messages.length&&<p>还没有消息。</p>}
   {messages.map(m=><article key={m.seq} data-author={m.role==='assistant'?'assistant':m.authorId===session.me.userId?'self':'peer'}>
    <small>{m.role==='assistant'?'智能体':m.authorId===session.me.userId?'我':m.authorId} · {displayTime(m.createdAt)}</small>
    {m.redacted?<small>关联资料已失效，这条消息当前不可见。</small>:<>
     <p className="rt-copy">{m.text}</p>
     {!!m.attachments.length&&<Attachments session={session} items={m.attachments}/>}
     <ConversationMedia session={session} message={m} conversationId={data.room.conversationId} before={before}/>
     {!!m.citations.length&&<details><summary>查看引用（{m.citations.length}）</summary>
      {m.citations.map((c,i)=><p key={i} className="rt-copy">{c}</p>)}
     </details>}
     {m.voice&&<small>音色 · {m.voice.alias}</small>}
     {m.taskId&&m.role==='user'&&m.taskId!==pending&&<button onClick={()=>select(taskId===m.taskId?'':m.taskId!)}>
      {taskId===m.taskId?(pending?'返回当前任务':'收起任务记录'):'查看任务记录'}
     </button>}
    </>}
   </article>)}
  </div>
  {taskId&&<Generation key={taskId} session={session} taskId={taskId} answered={!!before||answered.has(taskId)} complete={complete}/>}
 </>;
}
