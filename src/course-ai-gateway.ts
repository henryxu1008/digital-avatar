export type CourseAIConfig={modelId:number;model:string;revision:number;enabled:boolean;inputRate:string;outputRate:string;kind?:string;endpoint?:string;hasKey?:boolean};
export async function courseAIGateway<T>(action:string,params:object,signal?:AbortSignal):Promise<T>{
 if(import.meta.env?.VITE_STATIC_PREVIEW==='true'&&!import.meta.env?.VITE_SKILL_GATEWAY_URL)throw Error('当前站点尚未接入平台 AI 网关，请联系管理员配置服务端。');
 const url=new URL(import.meta.env?.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway',location.href);
 if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('课程 AI 网关需要 HTTPS');
 const timeout=AbortSignal.timeout(110000);
 let res:Response;
 try{
  res=await fetch(url,{method:'POST',credentials:'include',redirect:'error',cache:'no-store',
   headers:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([timeout,signal]):timeout,body:JSON.stringify({action,...params})});
 }catch(e){
  if(signal?.aborted)throw e;
  throw Error(action==='course-ai-chat'||action==='general-ai-chat'?'连接中断或超时，问题已保留。请核对积分用量后重试。':'无法连接平台 AI 服务，请检查登录状态和网关后重试。');
 }
 const data=await res.json().catch(()=>null);
 if(res.status===401)throw Error('课程 AI 登录会话已失效，请重新登录或联系管理员。');
 if(!res.ok||!data)throw Error(data?.error||'课程 AI 网关不可用，请联系管理员');
 return data as T;
}
export async function courseAIConfig(modelId:number,signal?:AbortSignal){
 return (await courseAIGateway<{config:CourseAIConfig|null}>('course-ai-status',{modelId},signal)).config;
}
export async function courseAIAvailable(signal?:AbortSignal){
 return courseAIGateway<{managed:boolean;configs:CourseAIConfig[]}>('course-ai-available',{},signal);
}
