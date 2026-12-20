import {ModelRequestError,retryableStatus,requestInterruption} from './model-errors.ts';
import {liveRuntimeValues} from './runtime-settings.ts';
export type GrsaiRegion='domestic'|'global';
export type GrsaiMessage={role:'system'|'user'|'assistant';content:string};
export type GrsaiResult={text:string;inputTokens:number;outputTokens:number;model:string;provider?:string;fallbackFrom?:string;fallbackReason?:string;requestMs?:number;pricingModelId?:number;pointRates?:import('./model-point-pricing').ModelPointRates};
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
export async function requestGrsai(config:GrsaiConfig,messages:GrsaiMessage[],signal?:AbortSignal,connection?:{transport:GrsaiTransport;endpoint?:string}):Promise<GrsaiResult>{
 if(!/^[\x21-\x7e]{8,256}$/.test(config.key.trim())||!validGrsaiModel(config.model))throw Error('请填写有效的 API Key 和模型名称。');
 const timeout=AbortSignal.timeout(liveRuntimeValues().modelTimeoutSeconds*1000),requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
 if((connection?.transport||grsaiTransport())==='direct'){
  const host=config.region==='domestic'?'https://grsai.dakka.com.cn':'https://grsaiapi.com';
  let response:Response;try{response=await fetch(host+'/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+config.key.trim(),'Content-Type':'application/json'},body:JSON.stringify({model:config.model,messages,stream:false}),signal:requestSignal,redirect:'error',credentials:'omit'})}
  catch{throw requestInterruption(signal,timeout)||new ModelRequestError('Grsai 浏览器直连失败，请检查网络或切换服务端代理。',true,'连接失败')}
  if(!response.ok)throw new ModelRequestError('Grsai 请求失败 · HTTP '+response.status,retryableStatus(response.status));
  let data;try{data=await response.json()}catch{throw requestInterruption(signal,timeout)||Error('Grsai 返回格式无效。')}
  const text=data?.choices?.[0]?.message?.content,inputTokens=data?.usage?.prompt_tokens,outputTokens=data?.usage?.completion_tokens;
  if(typeof text!=='string'||!text.trim()||text.length>100000||!Number.isSafeInteger(inputTokens)||inputTokens<0||!Number.isSafeInteger(outputTokens)||outputTokens<0)throw Error('Grsai 未返回有效文本和 Token 用量，本轮不结算。');
  return {text,inputTokens,outputTokens,model:typeof data.model==='string'&&validGrsaiModel(data.model)?data.model:config.model};
 }
 const endpoint=connection?.endpoint||grsaiEndpoint();
 if(!validGrsaiEndpoint(endpoint))throw Error('服务端代理地址无效。');
 let response:Response;
 try{response=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+config.key.trim(),'Content-Type':'application/json'},body:JSON.stringify({region:config.region,model:config.model,messages}),signal:requestSignal,redirect:'error',credentials:'omit'})}
 catch{throw requestInterruption(signal,timeout)||new ModelRequestError('无法连接服务端代理。请检查部署地址、跨域配置和网络。',true,'连接失败')}
 let body;try{body=await response.json()}catch{throw requestInterruption(signal,timeout)||Error('当前站点没有 Grsai 服务端代理，请部署至支持服务端函数的环境。')}
 if(!response.ok)throw new ModelRequestError(body.error||'请求失败 · HTTP '+response.status,retryableStatus(response.status));
 if(typeof body.text!=='string'||!body.text.trim()||!Number.isSafeInteger(body.inputTokens)||body.inputTokens<0||!Number.isSafeInteger(body.outputTokens)||body.outputTokens<0)throw Error('代理未返回有效回复和用量。');
 return body as GrsaiResult;
}
