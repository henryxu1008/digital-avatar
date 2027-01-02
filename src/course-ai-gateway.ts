import {schoolFetch,schoolSession} from './school-session.ts';
import type {StudioBatchView,StudioProgress} from '../shared/studio-batch.mjs';
import {gatewayClientTimeoutMs,maxChatStreamOffset} from '../shared/gateway-limits.mjs';
import {gatewayBody} from '../shared/request-limits.mjs';
import {EventSourceParserStream} from 'eventsource-parser/stream';
import {beginModelOperation} from './model-operation-journal.ts';

export type CourseAIConfig={modelId:number;model:string;revision:number;enabled:boolean;inputRate:string;outputRate:string;kind?:string;endpoint?:string;hasKey?:boolean;studioBatch?:boolean;studioLibrary?:boolean;studioOutlineBatch?:boolean};

// A 423 is returned before model execution when another account task owns the wallet.

const resumableAction=(action:string)=>['course-ai-quiz','course-ai-studio','course-ai-teaching','course-ai-knowledge-graph','course-ai-chat','general-ai-chat','avatar-test-chat','review-ai-chat','market-ai-chat'].includes(action);
const retryableBusy=(action:string,status:number,message:unknown)=>
 (resumableAction(action)||action==='knowledge-ocr')&&status===423&&typeof message==='string'&&
 /当前账户已有(?:对话|模型)任务/.test(message);
export function waitForAccount(ms:number,signal?:AbortSignal):Promise<void>{
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return}
  const abort=()=>{clearTimeout(timer);reject(signal?.reason)};
  const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve()},ms);
  signal?.addEventListener('abort',abort,{once:true});
 });
}
export class CourseConnectionError extends Error{}
export class CourseGatewayError extends Error{
 readonly status:number;
 constructor(status:number,message:string){super(message);this.status=status}
}
type GatewayOptions={sameOrigin?:boolean;beforeSend?:()=>Promise<void>};
const courseBody=(body:object)=>gatewayBody(body,()=>new CourseGatewayError(413,'请求过大，请减少本次发送的内容。'));
function gatewayURL(options?:GatewayOptions){
 if(!options?.sameOrigin&&import.meta.env?.VITE_STATIC_PREVIEW==='true'&&!import.meta.env?.VITE_SKILL_GATEWAY_URL)throw Error('当前站点尚未接入平台 AI 网关，请联系管理员配置服务端。');
 const url=new URL(!schoolSession&&!options?.sameOrigin&&import.meta.env?.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway',location.href);
 if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('课程 AI 网关需要 HTTPS');
 return url;
}
function gatewayResult<T>(action:string,res:Response,data:{error?:string}|null){
  if(res.status===401){
   const authError=typeof data?.error==='string'?data.error:'';
   if(authError.includes('需要平台服务端登录会话'))throw new CourseGatewayError(401,'课程 AI 网关没有收到有效的登录会话。请重新登录；如果仍出现，请联系管理员检查平台登录接入。');
   if(authError.includes('登录会话无效或已过期'))throw new CourseGatewayError(401,'课程 AI 登录会话无效或已过期，请重新登录；如果仍出现，请联系管理员检查会话签名配置。');
   throw new CourseGatewayError(401,authError||'课程 AI 登录验证失败，请重新登录或联系管理员。');
  }
  if(res.status===403&&action==='review-ai-chat')throw new CourseGatewayError(403,'服务审核测试权限不足，请检查管理员的服务管理权限及网关版本。');
  if(retryableBusy(action,res.status,data?.error))throw Error('账户其他模型任务仍在运行，等待已结束。请稍后重试。');
  if(!res.ok||!data)throw new CourseGatewayError(res.status,data?.error||'课程 AI 网关不可用，请联系管理员');
  return data as T;
}
async function requestCourseAIGateway<T>(action:string,params:object,signal?:AbortSignal,options?:GatewayOptions):Promise<T>{
 const url=gatewayURL(options);
 const body=courseBody({action,...params});
 const slowGeneration=resumableAction(action);
 // Callers with a checkpoint or a targeted review reconcile the original
 // receipt before retrying an unknown outcome. Only an explicit progress
 // response authorizes automatic continuation for a journaled request.
 const retryTransport=slowGeneration&&!options?.sameOrigin&&!options?.beforeSend;
 const deadline=Date.now()+(slowGeneration?600000:120000);
 for(let attempt=0;;attempt++){
  // A wallet lock can delay a retry past a session or checkpoint change.
  if(options?.beforeSend)await options.beforeSend();
  const timeout=AbortSignal.timeout(slowGeneration?gatewayClientTimeoutMs:110000);
  let res:Response;
  try{
   res=await schoolFetch(url,{method:'POST',credentials:'include',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([timeout,signal]):timeout,body});
  }catch(e){
   if(signal?.aborted)throw e;
   if(retryTransport&&attempt<3&&Date.now()<deadline){await waitForAccount(Math.min(700+Math.random()*500,deadline-Date.now()),signal);continue}
   throw new CourseConnectionError(action==='course-ai-chat'||action==='general-ai-chat'?'连接中断或超时，问题已保留。请核对积分用量后重试。':'连接中断或超时，请先检查生成记录和积分用量后重试。');
  }
  const data=await res.json().catch(()=>null);
  if(action==='course-ai-studio-batch'&&res.ok&&!data)throw new CourseConnectionError('未收到完整的后台任务回执，请从生成记录核对原任务。');
  if(retryableBusy(action,res.status,data?.error)&&Date.now()<deadline){
   const delay=Math.min(1000*2**Math.min(attempt,3)+Math.random()*500,deadline-Date.now());
   if(delay>0){await waitForAccount(delay,signal);continue}
  }
  if(slowGeneration&&!options?.sameOrigin&&(res.status>=500&&typeof data?.error==='string'&&data.error.includes('已自动保存续写进度')||retryTransport&&(res.status===409&&typeof data?.error==='string'&&/请求正在处理中/.test(data.error)||res.status===504))&&Date.now()<deadline){
   await waitForAccount(Math.min(600+Math.random()*500,deadline-Date.now()),signal);continue;
  }
  return gatewayResult<T>(action,res,data);
 }
}
export async function courseAIGateway<T>(action:string,params:object,signal?:AbortSignal,options?:GatewayOptions):Promise<T>{
 const tracked=resumableAction(action)||['managed-bailian-media','managed-qwen-speech'].includes(action);
 const finish=tracked?beginModelOperation(action):()=>{};
 try{return await requestCourseAIGateway<T>(action,params,signal,options)}finally{finish()}
}
// Persist only the opaque request ID and a digest, never questions or replies.
// Keep the ID across refresh until local storage of the final receipt succeeds.
const pendingKey='managed-chat-pending-v1';
type Pending=Record<string,{id:string;created:number}>;
function readPending():Pending{
 const all=JSON.parse(sessionStorage.getItem(pendingKey)||'{}');
 return Object.fromEntries(Object.entries(all as Pending).filter(([,v])=>
  typeof v?.id==='string'&&Date.now()-v.created<23*3600000).slice(-100));
}
export async function pendingChatRequest(owner:string,action:string,body:object,proposedId:string,requireStorage=false){
 try{
  const bytes=new TextEncoder().encode(JSON.stringify([owner,action,body]));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  const key=btoa(String.fromCharCode(...new Uint8Array(hash)));
  const all=readPending();
  const {id}=all[key]??={id:proposedId,created:Date.now()};
  sessionStorage.setItem(pendingKey,JSON.stringify(all));
  return {id,complete:()=>{
   try{
    const current=readPending();
    if(current[key]?.id===id){delete current[key];sessionStorage.setItem(pendingKey,JSON.stringify(current))}
   }catch{/* Storage can be disabled after sending. */}
  }};
 }catch{
  if(requireStorage)throw new CourseConnectionError('无法保留原请求编号，请检查浏览器存储设置后重试。');
  return {id:proposedId,complete:()=>{}};
 }
}

const interrupted='连接中断或超时，问题已保留。请核对积分用量后重试。';
// Text chat and Studio share the SSE decoder and terminal error contract.
// The consumer controls the read rate, including while persisting a receipt.
async function* gatewayEvents(response:Response,signal:AbortSignal){
 if(!response.body)throw Error(interrupted);
 const reader=response.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true}))
  .pipeThrough(new EventSourceParserStream({onError:'terminate',maxBufferSize:1024*1024})).getReader();
 const close=()=>{void reader.cancel().catch(()=>{})};
 signal.addEventListener('abort',close,{once:true});
 try{
  for(;;){
   signal.throwIfAborted();
   const {value,done}=await reader.read();
   signal.throwIfAborted();
   if(done)throw Error(interrupted);
   const data=JSON.parse(value.data);
   if(value.event==='error')throw new CourseGatewayError(data.status||502,data.error||interrupted);
   yield {event:value.event,data};
   if(value.event==='done')return;
  }
 }finally{signal.removeEventListener('abort',close);close()}
}

async function readChat<T>(response:Response,signal:AbortSignal,onDelta:(text:string)=>void):Promise<T>{
 for await(const {event,data} of gatewayEvents(response,signal)){
  if(event==='done'&&data&&typeof data.text==='string')return data as T;
  if(event!=='delta'||typeof data?.text!=='string')throw Error(interrupted);
  onDelta(data.text);
 }
 throw Error(interrupted);
}

// Subscription requests cannot submit, resume, or carry course material.
export async function* studioProgress(params:{id:string;digest:string;ownerId:string;courseId:number;from:number},signal:AbortSignal,options?:GatewayOptions):AsyncGenerator<StudioProgress>{
 const action='course-ai-studio-batch',url=gatewayURL(options);
 const waiting=AbortSignal.any([signal,AbortSignal.timeout(110000)]);
 try{
  const res=await schoolFetch(url,{method:'POST',credentials:'include',redirect:'error',cache:'no-store',signal:waiting,
   headers:{'Content-Type':'application/json',Accept:'text/event-stream'},body:courseBody({...params,action,op:'read'})});
  if(!res.ok||!res.headers.get('content-type')?.startsWith('text/event-stream')){
   const data=await res.json().catch(()=>null);
   if(!data&&res.ok)throw Error(interrupted);
   // Older gateways reply with one JSON snapshot, without a cursor.
   yield {from:params.from,...gatewayResult<StudioBatchView>(action,res,data)};
   return;
  }
  for await(const {event,data} of gatewayEvents(res,waiting)){
   if(event!=='progress'&&event!=='done')throw Error(interrupted);
   yield data;
  }
 }catch(error){
  signal.throwIfAborted();
  if(error instanceof CourseGatewayError)throw error;
  throw new CourseConnectionError('进度连接中断，请从生成记录核对原任务。');
 }
}

export async function courseAIChat<T>(action:string,body:object,signal?:AbortSignal,onDelta?:(delta:string)=>void,beforeSend?:()=>Promise<void>):Promise<T>{
 const finish=beginModelOperation(action);
 try{return await requestCourseAIChat<T>(action,body,signal,onDelta,beforeSend)}finally{finish()}
}
async function requestCourseAIChat<T>(action:string,body:object,signal?:AbortSignal,onDelta?:(delta:string)=>void,beforeSend?:()=>Promise<void>):Promise<T>{
 const url=gatewayURL();
 const initial=courseBody({...body,action});
 // A paid request must fit both control envelopes at the largest offset.
 // Resume and cancel have equal wire length. Pin the original payload even
 // if a caller changes its messages while the stream is open.
 const original=JSON.parse(initial);
 const controlBody=(streamControl:'resume'|'cancel',streamOffset:number)=>
  courseBody({...original,action:'chat-stream-control',chatAction:action,streamControl,streamOffset});
 controlBody('resume',maxChatStreamOffset);
 const generationWindow=()=>{
  const timeout=AbortSignal.timeout(gatewayClientTimeoutMs);
  return signal?AbortSignal.any([timeout,signal]):timeout;
 };
 const preflight=generationWindow();
 let waiting=preflight;
 let offset=0,resumeOnly=false,mayHaveStarted=false;
 const post=(control?:'resume'|'cancel')=>schoolFetch(url,{
  method:'POST',credentials:'include',redirect:'error',cache:'no-store',
  headers:{'Content-Type':'application/json',Accept:'text/event-stream'},
  signal:control==='cancel'?AbortSignal.timeout(5000):waiting,
  // A distinct action also prevents older JSON-only servers from executing
  // a second generation when the original response is lost.
  body:control?controlBody(control,offset):initial
 });
 const cancel=async()=>{
  for(let i=0;i<3;i++){
   const res=await post('cancel');
   await res.body?.cancel();
   if(res.status!==404)return;
   await waitForAccount(150*(i+1));
  }
 };
 const stop=()=>{if(mayHaveStarted)void cancel().catch(()=>{})};
 signal?.throwIfAborted();
 signal?.addEventListener('abort',stop,{once:true});
 try{
  let failures=0,busyAttempts=0,recoveryMisses=0;
  for(let attempt=0;;attempt++){
   // Explicit pre-execution 423 may retry the generation, but its
   // original authorization can expire while waiting. The guard is
   // outside transport recovery so a local denial is terminal, not an
   // unknown provider outcome. Resume/cancel never generates again.
   if(!resumeOnly&&beforeSend){
    preflight.throwIfAborted();
    await beforeSend();
   }
   try{
    // Pre-dispatch authorization and wallet contention have their own bound.
    // Only a new dispatch gets a fresh budget. Receipt recovery shares it.
    if(!resumeOnly&&(busyAttempts||beforeSend)){
     preflight.throwIfAborted();
     waiting=generationWindow();
    }
    waiting.throwIfAborted();
    const recovering=resumeOnly;
    // A POST might already have reached its provider even if headers are lost.
    // Only the gateway's explicit pre-execution wallet-busy response clears it.
    mayHaveStarted=true;resumeOnly=true;
    const res=await post(recovering?'resume':undefined);
    if(res.ok&&res.headers.get('content-type')?.startsWith('text/event-stream')){
     return await readChat<T>(res,waiting,text=>{
      if(offset+text.length>maxChatStreamOffset)throw new CourseGatewayError(502,interrupted);
      offset+=text.length;onDelta?.(text);
     });
    }
    const data=await res.json().catch(()=>null);
    if(!recovering&&retryableBusy(action,res.status,data?.error)){
     mayHaveStarted=false;resumeOnly=false;
     await waitForAccount(Math.min(2000,250*2**Math.min(busyAttempts++,3)),preflight);continue;
    }
    if((res.status===202&&data?.pending)||(res.status===409&&data?.error==='请求正在处理中。')){
     await waitForAccount(Math.min(2000,250*(attempt+1)),waiting);continue;
    }
    if(!data&&(res.status>=500||res.ok))throw Error(interrupted);
    if(recovering&&res.status===404&&++recoveryMisses<=2)throw Error(interrupted);
    return gatewayResult<T>(action,res,data);
   }catch(e){
    if(signal?.aborted)throw signal.reason;
    if(e instanceof CourseGatewayError)throw e;
    if(preflight.aborted&&!mayHaveStarted&&busyAttempts)throw new CourseGatewayError(423,'账户其他模型任务仍在运行，等待已结束。请稍后重试。');
    if(waiting.aborted||++failures>5)throw Error(interrupted);
    await waitForAccount(250*2**(failures-1),waiting);
   }
  }
 }finally{signal?.removeEventListener('abort',stop)}
}

export async function courseAIConfig(modelId:number,signal?:AbortSignal){
 return (await courseAIGateway<{config:CourseAIConfig|null}>('course-ai-status',{modelId},signal)).config;
}
export async function courseAIAvailable(signal?:AbortSignal,options?:GatewayOptions){
 return courseAIGateway<{managed:boolean;configs:CourseAIConfig[];homeworkTutoring?:boolean;studioBatch?:boolean;studioLibrary?:boolean;studioOutlineBatch?:boolean}>('course-ai-available',{},signal,options);
}

