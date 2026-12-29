import {requestBody} from '../shared/request-limits.mjs';
import {ModelRequestError,retryableStatus,requestInterruption} from './model-errors.ts';
import {liveRuntimeValues} from './runtime-settings.ts';
export type GrsaiRegion='domestic'|'global';
export type GrsaiMessage={role:'system'|'user'|'assistant';content:string};
export type GrsaiResult={text:string;inputTokens:number;outputTokens:number;model:string;finishReason?:string;provider?:string;fallbackFrom?:string;fallbackReason?:string;requestMs?:number;pricingModelId?:number;pointRates?:import('./model-point-pricing').ModelPointRates};
export type GrsaiConfig={key:string;region:GrsaiRegion;model:string};
export const isGrsaiProvider=(provider:string)=>provider.trim().toLowerCase()==='grsai';
export const validGrsaiModel=(model:string)=>/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(model);
const endpointKey='digital-avatar-grsai-proxy-url';
const transportKey='digital-avatar-grsai-transport';
export type GrsaiTransport='proxy'|'direct';
export function grsaiTransport():GrsaiTransport{
 try{const saved=localStorage.getItem(transportKey);if(saved==='proxy'||saved==='direct')return saved}catch{}
 return typeof location!=='undefined'&&location.hostname.endsWith('.github.io')?'direct':'proxy';
}
export function saveGrsaiTransport(value:GrsaiTransport){try{localStorage.setItem(transportKey,value);return true}catch{return false}}
export function validGrsaiEndpoint(value:string){
 if(value==='/api/grsai')return true;
 try{const url=new URL(value);return !url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/api/grsai'&&(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname))}catch{return false}
}
export function grsaiEndpoint(){
 let saved='';try{saved=localStorage.getItem(endpointKey)||''}catch{}
 const value=saved||import.meta.env.VITE_GRSAI_PROXY_URL||'/api/grsai';return validGrsaiEndpoint(value)?value:'/api/grsai';
}
export function saveGrsaiEndpoint(value:string){if(!validGrsaiEndpoint(value))return false;try{localStorage.setItem(endpointKey,value);return true}catch{return false}}
async function requestGrsaiOnce(config:GrsaiConfig,messages:GrsaiMessage[],signal?:AbortSignal,connection?:{transport:GrsaiTransport;endpoint?:string},maxOutputTokens=1024):Promise<GrsaiResult>{
 if(!/^[\x21-\x7e]{8,256}$/.test(config.key.trim())||!validGrsaiModel(config.model))throw Error('请填写有效的 API Key 和模型名称。');
 const timeout=AbortSignal.timeout(liveRuntimeValues().modelTimeoutSeconds*1000),requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
 if((connection?.transport||grsaiTransport())==='direct'){
  const host=config.region==='domestic'?'https://grsai.dakka.com.cn':'https://grsaiapi.com';
  let response:Response;try{response=await fetch(host+'/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+config.key.trim(),'Content-Type':'application/json'},body:JSON.stringify({model:config.model,messages,stream:false,max_tokens:maxOutputTokens}),signal:requestSignal,redirect:'error',credentials:'omit'})}
  catch{throw requestInterruption(signal,timeout)||new ModelRequestError('Grsai 浏览器直连失败，请检查网络或切换服务端代理。',true,'连接失败')}
  if(!response.ok)throw new ModelRequestError('Grsai 请求失败 · HTTP '+response.status,retryableStatus(response.status));
  let data;try{data=await response.json()}catch{throw requestInterruption(signal,timeout)||Error('Grsai 返回格式无效。')}
  const text=data?.choices?.[0]?.message?.content,inputTokens=data?.usage?.prompt_tokens,outputTokens=data?.usage?.completion_tokens;
  if(typeof text!=='string'||!text.trim()||text.length>100000||!Number.isSafeInteger(inputTokens)||inputTokens<0||!Number.isSafeInteger(outputTokens)||outputTokens<0)throw Error('Grsai 未返回有效文本和 Token 用量，本轮不结算。');
  let finishReason=data?.choices?.[0]?.finish_reason;
  if(!finishReason&&outputTokens>=Math.floor(maxOutputTokens*.98))finishReason='length';
  return {text,inputTokens,outputTokens,model:typeof data.model==='string'&&validGrsaiModel(data.model)?data.model:config.model,finishReason};
 }
 const endpoint=connection?.endpoint||grsaiEndpoint();
 if(!validGrsaiEndpoint(endpoint))throw Error('服务端代理地址无效。');
 const payload=requestBody('/api/grsai',{region:config.region,model:config.model,messages,maxOutputTokens});
 let response:Response;
 try{response=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+config.key.trim(),'Content-Type':'application/json'},body:payload,signal:requestSignal,redirect:'error',credentials:'omit'})}
 catch{throw requestInterruption(signal,timeout)||new ModelRequestError('无法连接服务端代理。请检查部署地址、跨域配置和网络。',true,'连接失败')}
 let body;try{body=await response.json()}catch{throw requestInterruption(signal,timeout)||Error('当前站点没有 Grsai 服务端代理，请部署至支持服务端函数的环境。')}
 if(!response.ok)throw new ModelRequestError(body.error||'请求失败 · HTTP '+response.status,retryableStatus(response.status));
 if(typeof body.text!=='string'||!body.text.trim()||!Number.isSafeInteger(body.inputTokens)||body.inputTokens<0||!Number.isSafeInteger(body.outputTokens)||body.outputTokens<0)throw Error('代理未返回有效回复和用量。');
 let finishReason=body.finishReason;
 if(!finishReason&&body.outputTokens>=Math.floor(maxOutputTokens*.98))finishReason='length';
 return {...body,finishReason} as GrsaiResult;
}
const lengthStop=(reason?:string)=>['length','max_tokens','max_output_tokens','max_tokens_reached'].includes(String(reason||'').toLowerCase());
const continueInstruction='请从上一条助手回复的最后一个字符之后继续输出，不要重复已经生成的内容，不要添加新的开头或总结。保持原来的语言、格式和输出结构，直到完整回复结束。';
function mergeContinuation(previous:string,next:string){
 if(!next)return previous;
 if(next.startsWith(previous))return next;
 const limit=Math.min(16000,previous.length,next.length);
 for(let size=limit;size>=24;size--)if(previous.endsWith(next.slice(0,size)))return previous+next.slice(size);
 return previous+next;
}
export async function requestGrsai(config:GrsaiConfig,messages:GrsaiMessage[],signal?:AbortSignal,connection?:{transport:GrsaiTransport;endpoint?:string},maxOutputTokens=1024):Promise<GrsaiResult>{
 const serialized=JSON.stringify([config.key,config.region,config.model,connection?.transport,connection?.endpoint,messages,maxOutputTokens]);let hash=2166136261;
 for(let i=0;i<serialized.length;i++){hash^=serialized.charCodeAt(i);hash=Math.imul(hash,16777619)}
 const fingerprint=(hash>>>0).toString(36),key='digital-avatar:grsai-continuation:'+fingerprint;
 let result:GrsaiResult|undefined;
 try{const saved=JSON.parse(sessionStorage.getItem(key)||'null');if(saved?.fingerprint===fingerprint&&typeof saved.text==='string'&&lengthStop(saved.finishReason)&&Number.isSafeInteger(saved.inputTokens)&&Number.isSafeInteger(saved.outputTokens))result=saved}catch{}
 if(!result)result=await requestGrsaiOnce(config,messages,signal,connection,maxOutputTokens);
 for(let part=0;lengthStop(result.finishReason)&&part<15;part++){
  try{sessionStorage.setItem(key,JSON.stringify({fingerprint,text:result.text,inputTokens:result.inputTokens,outputTokens:result.outputTokens,model:result.model,finishReason:'length'}))}catch{}
  const next=await requestGrsaiOnce(config,[...messages,{role:'assistant',content:result.text},{role:'user',content:continueInstruction}],signal,connection,maxOutputTokens);
  result={...next,text:mergeContinuation(result.text,next.text),inputTokens:result.inputTokens+next.inputTokens,outputTokens:result.outputTokens+next.outputTokens};
 }
 if(lengthStop(result.finishReason))throw Error('回复较长，续写进度已自动保存；再次发送相同内容时会接着补齐。');
 try{sessionStorage.removeItem(key)}catch{}
 return result;
}
