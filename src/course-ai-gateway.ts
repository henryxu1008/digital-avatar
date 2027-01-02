export type CourseAIConfig={modelId:number;model:string;revision:number;enabled:boolean;inputRate:string;outputRate:string;kind?:string;endpoint?:string;hasKey?:boolean};
import {beginModelOperation} from './model-operation-journal.ts';

// A 423 is returned before model execution when another account task owns the wallet.
const retryableBusy=(action:string,status:number,message:unknown)=>
 ['course-ai-quiz','course-ai-studio','course-ai-teaching','course-ai-knowledge-graph','knowledge-ocr','course-ai-chat','general-ai-chat','avatar-test-chat','review-ai-chat','market-ai-chat'].includes(action)&&status===423&&typeof message==='string'&&
 /当前账户已有(?:对话|模型)任务/.test(message);
const resumableAction=(action:string)=>['course-ai-quiz','course-ai-studio','course-ai-teaching','course-ai-knowledge-graph','course-ai-chat','general-ai-chat','avatar-test-chat','review-ai-chat','market-ai-chat'].includes(action);
function waitForAccount(ms:number,signal?:AbortSignal):Promise<void>{
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return}
  const abort=()=>{clearTimeout(timer);reject(signal?.reason)};
  const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve()},ms);
  signal?.addEventListener('abort',abort,{once:true});
 });
}
async function requestCourseAIGateway<T>(action:string,params:object,signal?:AbortSignal):Promise<T>{
 if(import.meta.env?.VITE_STATIC_PREVIEW==='true'&&!import.meta.env?.VITE_SKILL_GATEWAY_URL)throw Error('当前站点尚未接入平台 AI 网关，请联系管理员配置服务端。');
 const url=new URL(import.meta.env?.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway',location.href);
 if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('课程 AI 网关需要 HTTPS');
 const slowGeneration=resumableAction(action);
 const deadline=Date.now()+(slowGeneration?600000:120000);
 let formatRepairRetryUsed=false;
 for(let attempt=0;;attempt++){
  const timeout=AbortSignal.timeout(slowGeneration?300000:110000);
  let res:Response;
  try{
   res=await fetch(url,{method:'POST',credentials:'include',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([timeout,signal]):timeout,body:JSON.stringify({action,...params})});
  }catch(e){
   if(signal?.aborted)throw e;
   if(slowGeneration&&attempt<3&&Date.now()<deadline){await waitForAccount(Math.min(700+Math.random()*500,deadline-Date.now()),signal);continue}
   throw Error(action==='course-ai-chat'||action==='general-ai-chat'?'连接中断或超时，问题已保留。请核对积分用量后重试。':'连接中断或超时，请先检查生成记录和积分用量后重试。');
  }
  const data=await res.json().catch(()=>null);
  if(retryableBusy(action,res.status,data?.error)&&Date.now()<deadline){
   const delay=Math.min(1000*2**Math.min(attempt,3)+Math.random()*500,deadline-Date.now());
   if(delay>0){await waitForAccount(delay,signal);continue}
  }
  const retrySavedFormat=res.status===502&&!formatRepairRetryUsed&&typeof data?.error==='string'&&data.error.includes('原回复已保存');
  if(slowGeneration&&(res.status>=500&&typeof data?.error==='string'&&data.error.includes('已自动保存续写进度')||res.status===409&&typeof data?.error==='string'&&/请求正在处理中/.test(data.error)||res.status===504||retrySavedFormat)&&Date.now()<deadline){
   if(retrySavedFormat)formatRepairRetryUsed=true;
   await waitForAccount(Math.min(600+Math.random()*500,deadline-Date.now()),signal);continue;
  }
  if(res.status===401){
   const authError=typeof data?.error==='string'?data.error:'';
   if(authError.includes('需要平台服务端登录会话'))throw Error('课程 AI 网关没有收到有效的登录会话。请重新登录；如果仍出现，请联系管理员检查平台登录接入。');
   if(authError.includes('登录会话无效或已过期'))throw Error('课程 AI 登录会话无效或已过期，请重新登录；如果仍出现，请联系管理员检查会话签名配置。');
   throw Error(authError||'课程 AI 登录验证失败，请重新登录或联系管理员。');
  }
  if(res.status===403&&action==='review-ai-chat')throw Error('服务审核测试权限不足，请检查管理员的服务管理权限及网关版本。');
  if(retryableBusy(action,res.status,data?.error))throw Error('账户其他模型任务仍在运行，等待已结束。请稍后重试。');
  if(!res.ok||!data)throw Error(data?.error||'课程 AI 网关不可用，请联系管理员');
  return data as T;
 }
}
export async function courseAIGateway<T>(action:string,params:object,signal?:AbortSignal):Promise<T>{
 const tracked=['course-ai-quiz','course-ai-studio','course-ai-teaching','course-ai-knowledge-graph','course-ai-chat','general-ai-chat','avatar-test-chat','review-ai-chat','market-ai-chat','managed-bailian-media','managed-qwen-speech'].includes(action);
 const finish=tracked?beginModelOperation(action):()=>{};
 try{return await requestCourseAIGateway<T>(action,params,signal)}finally{finish()}
}
export async function courseAIConfig(modelId:number,signal?:AbortSignal){
 return (await courseAIGateway<{config:CourseAIConfig|null}>('course-ai-status',{modelId},signal)).config;
}
export async function courseAIAvailable(signal?:AbortSignal){
 return courseAIGateway<{managed:boolean;configs:CourseAIConfig[]}>('course-ai-available',{},signal);
}

