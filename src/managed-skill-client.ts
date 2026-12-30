import {schoolFetch,schoolSession} from './school-session.ts';
import {gatewayClientTimeoutMs} from '../shared/gateway-limits.mjs';
import {gatewayBody} from '../shared/request-limits.mjs';
export type ManagedSkillPolicy={enabled:boolean;roles:('教师端'|'学生端')[];instructions:string;examples:string[]};
export type ManagedSkillConfig={kind:'cloud-compatible'|'local-compatible'|'anthropic'|'gemini'|'ollama'|'grsai';
 endpoint:string;model:string;inputRate:string;outputRate:string;policy:ManagedSkillPolicy;hasKey:boolean;revision:number};
export type ManagedSkillStatus={config:ManagedSkillConfig|null;canManage:boolean;balance:number|null};
export type ManagedSkillResult={text:string;inputTokens:number;outputTokens:number;model:string;points:number;inputRate:string;outputRate:string};
// In a separate deployment set VITE_SKILL_GATEWAY_URL to the HTTPS endpoint.
const endpoint=import.meta.env.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway';
export const staticSkillPreview=import.meta.env.VITE_STATIC_PREVIEW==='true'&&!import.meta.env.VITE_SKILL_GATEWAY_URL;
export class ManagedSkillError extends Error{
 constructor(message:string,public status:number){super(message)}
}
async function call<T>(body?:unknown,signal?:AbortSignal):Promise<T>{
 if(staticSkillPreview)throw new ManagedSkillError('当前站点为静态版本，AI 生成服务尚未接入。请管理员部署技能网关并配置模型、身份和积分服务。',503);
 const action=body&&typeof body==='object'&&'action' in body?body.action:'';
 const payload=body?gatewayBody(body,()=>new ManagedSkillError('请求过大，请减少本次发送的内容。',413)):undefined;
 const timeout=AbortSignal.timeout(action==='generate'?gatewayClientTimeoutMs:action==='test'?105000:15000);
 const requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
 let response:Response;
 try{response=await schoolFetch(schoolSession?'/api/skill-gateway':endpoint,{method:body?'POST':'GET',credentials:'include',cache:'no-store',
  headers:body?{'Content-Type':'application/json'}:undefined,body:payload,signal:requestSignal})}
 catch(e){if(signal?.aborted)throw e;if(timeout.aborted)throw Error('平台服务响应超时，请查询本次结果或稍后重试。');throw Error('无法连接平台技能服务，请联系管理员。')}
 let data;try{data=await response.json()}catch{
  if(signal?.aborted)throw Error('请求已停止。');
  if(timeout.aborted)throw Error('平台服务响应超时，请查询本次结果或稍后重试。');
  throw new ManagedSkillError('技能服务接口返回异常，请管理员检查网关地址和服务状态。',502);
 }
 if(!response.ok)throw new ManagedSkillError(typeof data.error==='string'?data.error:'平台技能服务暂时不可用。',response.status);
 return data as T;
}
export const managedSkillStatus=(signal?:AbortSignal)=>call<ManagedSkillStatus>(undefined,signal);
export async function generateManagedSkill(request:string,id:string,revision:number,signal?:AbortSignal){
 for(let attempt=0;;attempt++){
  try{return await call<ManagedSkillResult>({action:'generate',request,id,revision},signal)}
  catch(error){
   const message=error instanceof Error?error.message:'';
   const resumable=!signal?.aborted&&(message.includes('已自动保存续写进度')||message.includes('平台服务响应超时'))&&attempt<5;
   if(!resumable)throw error;
   await new Promise<void>((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return}
    const timer=window.setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve()},600+Math.random()*400);
    const abort=()=>{window.clearTimeout(timer);reject(signal?.reason)};
    signal?.addEventListener('abort',abort,{once:true});
   });
  }
 }
}
export const managedSkillReceipt=(id:string,signal?:AbortSignal)=>
 call<{state:'complete'|'pending'|'unknown';result?:ManagedSkillResult}>({action:'receipt',id},signal);
export const configureManagedSkill=(config:Omit<ManagedSkillConfig,'hasKey'|'revision'>,apiKey:string,revision:number,clearKey=false)=>
 call<{config:ManagedSkillConfig}>({action:'configure',config,apiKey,revision,clearKey});
export type ManagedSkillUsage={id:string;userId:string;model:string;kind?:'generation'|'connection-test';revision?:number;
 inputRate?:string;outputRate?:string;inputTokens:number;outputTokens:number;units:number;time:string};
export const managedSkillUsage=(page:number,signal?:AbortSignal)=>
 call<{usage:ManagedSkillUsage[];total:number;page:number;pages:number}>({action:'usage',page},signal);
export const testManagedSkill=()=>call<{model:string;inputTokens:number;outputTokens:number}>({action:'test'});
export type ManagedSkillConfigChange={revision:number;actor:string;model:string;kind:string;inputRate:string;outputRate:string;enabled:boolean;time:string};
export const managedSkillConfigHistory=(signal?:AbortSignal)=>
 call<{history:ManagedSkillConfigChange[]}>({action:'config-history'},signal);
export const quoteManagedSkill=(request:string,signal?:AbortSignal)=>
 call<{estimate:number;balance:number|null;revision:number}>({action:'quote',request},signal);
