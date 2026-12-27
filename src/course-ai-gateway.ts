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
export async function courseAIGateway<T>(action:string,params:object,signal?:AbortSignal,options?:GatewayOptions):Promise<T>{
 if(!options?.sameOrigin&&import.meta.env?.VITE_STATIC_PREVIEW==='true'&&!import.meta.env?.VITE_SKILL_GATEWAY_URL)throw Error('当前站点尚未接入平台 AI 网关，请联系管理员配置服务端。');
 const url=new URL(!options?.sameOrigin&&import.meta.env?.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway',location.href);
 if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('课程 AI 网关需要 HTTPS');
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
  if(res.status===401)throw new CourseGatewayError(401,'课程 AI 登录会话已失效，请重新登录或联系管理员。');
  if(res.status===403&&action==='review-ai-chat')throw Error('服务审核测试权限不足，请检查管理员的服务管理权限及网关版本。');
  if(retryableBusy(action,res.status,data?.error))throw Error('账户其他模型任务仍在运行，等待已结束。请稍后重试。');
  if(!res.ok||!data)throw new CourseGatewayError(res.status,data?.error||'课程 AI 网关不可用，请联系管理员');
  return data as T;
 }
}
export async function courseAIConfig(modelId:number,signal?:AbortSignal){
 return (await courseAIGateway<{config:CourseAIConfig|null}>('course-ai-status',{modelId},signal)).config;
}
export async function courseAIAvailable(signal?:AbortSignal,options?:GatewayOptions){
 return courseAIGateway<{managed:boolean;configs:CourseAIConfig[];studioBatch?:boolean}>('course-ai-available',{},signal,options);
}

