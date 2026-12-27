import {EventSourceParserStream} from 'eventsource-parser/stream';

export type CourseAIConfig={modelId:number;model:string;revision:number;enabled:boolean;inputRate:string;outputRate:string;kind?:string;endpoint?:string;hasKey?:boolean;studioBatch?:boolean};

// A 423 is returned before model execution when another account task owns the wallet.
const retryableBusy=(action:string,status:number,message:unknown)=>
 ['course-ai-quiz','course-ai-studio'].includes(action)&&status===423&&typeof message==='string'&&
 /当前账户已有(?:对话|模型)任务/.test(message);
export function waitForAccount(ms:number,signal?:AbortSignal):Promise<void>{
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return}
  const abort=()=>{clearTimeout(timer);reject(signal?.reason)};
  const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve()},ms);
  signal?.addEventListener('abort',abort,{once:true});
 });
}
export class CourseGatewayError extends Error{
 readonly status:number;
 constructor(status:number,message:string){super(message);this.status=status}
}
type GatewayOptions={sameOrigin?:boolean;beforeSend?:()=>Promise<void>};
function gatewayURL(options?:GatewayOptions){
 if(!options?.sameOrigin&&import.meta.env?.VITE_STATIC_PREVIEW==='true'&&!import.meta.env?.VITE_SKILL_GATEWAY_URL)throw Error('当前站点尚未接入平台 AI 网关，请联系管理员配置服务端。');
 const url=new URL(!options?.sameOrigin&&import.meta.env?.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway',location.href);
 if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('课程 AI 网关需要 HTTPS');
 return url;
}
function gatewayResult<T>(action:string,res:Response,data:{error?:string}|null){
  if(res.status===401) throw new CourseGatewayError(401,'课程 AI 登录会话已失效，请重新登录或联系管理员。');
  if(res.status===403&&action==='review-ai-chat')throw new CourseGatewayError(403,'服务审核测试权限不足，请检查管理员的服务管理权限及网关版本。');
  if(retryableBusy(action,res.status,data?.error))throw Error('账户其他模型任务仍在运行，等待已结束。请稍后重试。');
  if(!res.ok||!data)throw new CourseGatewayError(res.status,data?.error||'课程 AI 网关不可用，请联系管理员');
  return data as T;
}
export async function courseAIGateway<T>(action:string,params:object,signal?:AbortSignal,options?:GatewayOptions):Promise<T>{
 const url=gatewayURL(options);
 const slowGeneration=action==='course-ai-quiz'||action==='course-ai-teaching'||action==='course-ai-studio';
 const deadline=Date.now()+(slowGeneration?180000:120000);
 for(let attempt=0;;attempt++){
  // A wallet lock can delay a retry past a session or checkpoint change.
  if(options?.beforeSend)await options.beforeSend();
  const timeout=AbortSignal.timeout(slowGeneration?170000:110000);
  let res:Response;
  try{
   res=await fetch(url,{method:'POST',credentials:'include',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([timeout,signal]):timeout,body:JSON.stringify({action,...params})});
  }catch(e){
   if(signal?.aborted)throw e;
   throw Error(action==='course-ai-chat'||action==='general-ai-chat'?'连接中断或超时，问题已保留。请核对积分用量后重试。':'连接中断或超时，请先检查生成记录和积分用量后重试。');
  }
  const data=await res.json().catch(()=>null);
  if(retryableBusy(action,res.status,data?.error)&&Date.now()<deadline){
   const delay=Math.min(1000*2**Math.min(attempt,3)+Math.random()*500,deadline-Date.now());
   if(delay>0){await waitForAccount(delay,signal);continue}
  }
  return gatewayResult<T>(action,res,data);
 }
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
export async function pendingChatRequest(owner:string,action:string,body:object,proposedId:string){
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
 }catch{return {id:proposedId,complete:()=>{}}}
}

const interrupted='连接中断或超时，问题已保留。请核对积分用量后重试。';
async function readChat<T>(response:Response,signal:AbortSignal,onDelta:(text:string)=>void):Promise<T>{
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
   if(value.event==='done'&&data&&typeof data.text==='string')return data as T;
   if(value.event!=='delta'||typeof data?.text!=='string')throw Error(interrupted);
   onDelta(data.text);
  }
 }finally{signal.removeEventListener('abort',close);close()}
}

export async function courseAIChat<T>(action:string,body:object,signal?:AbortSignal,onDelta?:(delta:string)=>void):Promise<T>{
 const url=gatewayURL();
 const timeout=AbortSignal.timeout(110000);
 const waiting=signal?AbortSignal.any([timeout,signal]):timeout;
 let offset=0;
 const post=(control?:'resume'|'cancel')=>fetch(url,{
  method:'POST',credentials:'include',redirect:'error',cache:'no-store',
  headers:{'Content-Type':'application/json',Accept:'text/event-stream'},
  signal:control==='cancel'?AbortSignal.timeout(5000):waiting,
  // A distinct action also prevents older JSON-only servers from executing
  // a second generation when the original response is lost.
  body:JSON.stringify(control?{...body,action:'chat-stream-control',chatAction:action,streamControl:control,streamOffset:offset}:{...body,action})
 });
 const cancel=async()=>{
  for(let i=0;i<3;i++){
   const res=await post('cancel');
   await res.body?.cancel();
   if(res.status!==404)return;
   await waitForAccount(150*(i+1));
  }
 };
 const stop=()=>{void cancel().catch(()=>{})};
 signal?.throwIfAborted();
 signal?.addEventListener('abort',stop,{once:true});
 try{
  let failures=0;
  for(let attempt=0;;attempt++){
   try{
    const res=await post(attempt?'resume':undefined);
    if(res.ok&&res.headers.get('content-type')?.startsWith('text/event-stream')){
     return await readChat<T>(res,waiting,text=>{
      if(offset+text.length>100000)throw new CourseGatewayError(502,interrupted);
      offset+=text.length;onDelta?.(text);
     });
    }
    const data=await res.json().catch(()=>null);
    if((res.status===202&&data?.pending)||(res.status===409&&data?.error==='请求正在处理中。')){
     await waitForAccount(Math.min(2000,250*(attempt+1)),waiting);continue;
    }
    if(!data&&(res.status>=500||res.ok))throw Error(interrupted);
    if(attempt&&res.status===404&&attempt<=2)throw Error(interrupted);
    return gatewayResult<T>(action,res,data);
   }catch(e){
    if(signal?.aborted)throw signal.reason;
    if(e instanceof CourseGatewayError)throw e;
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
 return courseAIGateway<{managed:boolean;configs:CourseAIConfig[];studioBatch?:boolean}>('course-ai-available',{},signal,options);
}

