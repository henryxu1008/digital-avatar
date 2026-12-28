import type {GrsaiMessage,GrsaiResult,GrsaiRegion} from './grsai-client';
import {validGrsaiEndpoint,validGrsaiModel,requestGrsai} from './grsai-client.ts';
import type {Model} from './identity';
import {supportsText,validCapabilities} from './model-capabilities.ts';
import {ModelRequestError,retryableStatus,requestInterruption} from './model-errors.ts';
import {liveRuntimeValues} from './runtime-settings.ts';
import {beginModelOperation} from './model-operation-journal.ts';

export const connectionKinds=['grsai','cloud-compatible','anthropic','gemini','local-compatible','ollama'] as const;
export type ConnectionKind=typeof connectionKinds[number];
export type ModelConnection={kind:ConnectionKind;endpoint?:string;region?:GrsaiRegion;transport?:'direct'|'proxy'};
export const connectionLabels:Record<ConnectionKind,string>={
 grsai:'专用接口（已有配置）','cloud-compatible':'OpenAI 兼容协议',
 anthropic:'Anthropic Messages 协议',gemini:'Gemini generateContent 协议',
 'local-compatible':'OpenAI 兼容协议',ollama:'Ollama 协议'
};
export const connectionScope=(c:ModelConnection):'external'|'local'=>isLocalConnection(c)?'local':'external';
export const isLocalConnection=(c?:ModelConnection)=>c?.kind==='local-compatible'||c?.kind==='ollama';
export function modelConnection(m:Pick<Model,'provider'|'connection'>):ModelConnection|undefined{
 return m.connection||(m.provider.trim().toLowerCase()==='grsai'?{kind:'grsai',region:'domestic'}:undefined);
}
function privateHost(host:string){
 const h=host.toLowerCase().replace(/^\[|\]$/g,'');
 if(h==='localhost'||h==='::1'||h.endsWith('.localhost')||h.endsWith('.local')||!h.includes('.')&&!h.includes(':'))return true;
 const parts=h.split('.').map(Number);
 return parts.length===4&&parts.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&
  (parts[0]===127||parts[0]===10||parts[0]===192&&parts[1]===168||parts[0]===172&&parts[1]>=16&&parts[1]<=31);
}
export function validConnection(c:ModelConnection):boolean{
 if(!connectionKinds.includes(c.kind))return false;
 if(c.kind==='grsai')return (c.region==='domestic'||c.region==='global')&&
  (c.transport===undefined||c.transport==='direct'||c.transport==='proxy'&&validGrsaiEndpoint(c.endpoint||''));
 try{
  const u=new URL(c.endpoint||'');
  if(u.username||u.password||u.search||u.hash||!u.hostname)return false;
  if(/\/(?:chat\/completions|api\/chat|messages|models\/[^/]+:generateContent)\/?$/i.test(u.pathname))return false;
  return isLocalConnection(c)?['http:','https:'].includes(u.protocol)&&privateHost(u.hostname):u.protocol==='https:'&&!privateHost(u.hostname);
 }catch{return false}
}
export function validModelName(name:string){return !!name.trim()&&name.length<=150&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(name)}
export function configuredModel(m:Model){
 const c=modelConnection(m);
 return validCapabilities(m)&&supportsText(m)&&!!c&&validConnection(c)&&validModelName(m.name)&&(c.kind!=='grsai'||validGrsaiModel(m.name))&&(c.kind!=='gemini'||!m.name.includes('/'));
}
export function connectionIdentity(c:ModelConnection){
 if(c.kind==='grsai')return JSON.stringify([c.kind,c.region||'domestic',c.transport||'direct',c.transport==='proxy'?(c.endpoint||'').trim().replace(/\/+$/,''):'']);
 let endpoint=(c.endpoint||'').trim().replace(/\/+$/,'');
 try{endpoint=new URL(endpoint).href.replace(/\/+$/,'')}catch{/* Invalid drafts are validated separately. */}
 return JSON.stringify([c.kind,endpoint]);
}
export function modelDestination(c:ModelConnection,model:string){
 if(c.kind==='grsai'&&c.transport==='proxy')return c.endpoint||'/api/grsai';
 try{return connectionUrl(c,model)}catch{return '尚未配置有效地址'}
}
export function connectionUrl(c:ModelConnection,model?:string){
 if(!validConnection(c))throw Error('接入地址或方式无效。');
 if(c.kind==='grsai')return (c.region==='global'?'https://grsaiapi.com':'https://grsai.dakka.com.cn')+'/v1/chat/completions';
 const base=c.endpoint!.replace(/\/+$/,'');
 if(c.kind==='anthropic')return base+'/messages';
 if(c.kind==='gemini'){
  if(!model||!validModelName(model)||model.includes('/'))throw Error('Gemini 模型标识无效。');
  return base+'/models/'+encodeURIComponent(model)+':generateContent';
 }
 return base+(c.kind==='ollama'?'/api/chat':'/chat/completions');
}
// Browser tests send data only to the explicitly configured endpoint. Keys are never persisted.
export async function testModelConnection(c:ModelConnection,model:string,key:string,question:string,signal?:AbortSignal):Promise<GrsaiResult>{
 if(!validConnection(c)||!validModelName(model)||!question.trim())throw Error('请检查模型名称、接入地址和测试问题。');
 return requestModelConnection(c,model,key,[{role:'user',content:question}],signal,true);
}
export type ModelImage={mime:'image/png'|'image/jpeg'|'image/webp';base64:string};
async function requestModelConnectionOnce(c:ModelConnection,model:string,key:string,messages:GrsaiMessage[],signal?:AbortSignal,requireUsage=true,image?:ModelImage,maxOutputTokens=1024):Promise<GrsaiResult>{
 if(!validConnection(c)||!validModelName(model)||!messages.length)throw Error('模型接入配置无效。');
 if(!isLocalConnection(c)&&!key.trim())throw Error('云端测试需要 API Key。');
 if(image&&(c.kind==='grsai'||!messages.some(m=>m.role==='user')))throw Error('此接口无法处理图片输入。');
 if(c.kind==='grsai')return requestGrsai({key,region:c.region||'domestic',model},messages,signal,{transport:c.transport||'direct',endpoint:c.endpoint},maxOutputTokens);
 const headers:Record<string,string>={'Content-Type':'application/json'};
 let payload:unknown={model,messages,stream:false};
 const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
 const turns=messages.filter(m=>m.role!=='system');
 if(c.kind==='anthropic'){
  headers['x-api-key']=key.trim();headers['anthropic-version']='2023-06-01';headers['anthropic-dangerous-direct-browser-access']='true';
  headers['anthropic-dangerous-direct-browser-access']='true';
  payload={model,max_tokens:maxOutputTokens,...(system?{system}:{}),messages:turns.map(m=>({role:m.role,content:m.content}))};
 }else if(c.kind==='gemini'){
  headers['x-goog-api-key']=key.trim();
  payload={...(system?{systemInstruction:{parts:[{text:system}]}}:{}),
   contents:turns.map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content}]})),...(maxOutputTokens!==1024?{generationConfig:{maxOutputTokens}}:{})};
 }else if(key.trim())headers.Authorization='Bearer '+key.trim();
 if(!image&&maxOutputTokens!==1024&&c.kind!=='anthropic'&&c.kind!=='gemini')payload=c.kind==='ollama'?{model,messages,stream:false,options:{num_predict:maxOutputTokens}}:{model,messages,stream:false,max_tokens:maxOutputTokens};
 if(image){
  const last=messages.map(m=>m.role).lastIndexOf('user');
  const turns=messages.filter(m=>m.role!=='system');
  const userIndex=messages.slice(0,last+1).filter(m=>m.role!=='system').length-1;
  const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
  const dataUrl='data:'+image.mime+';base64,'+image.base64;
  if(c.kind==='anthropic')payload={model,max_tokens:1024,...(system?{system}:{}),messages:turns.map((m,i)=>({role:m.role,content:i===userIndex?[{type:'image',source:{type:'base64',media_type:image.mime,data:image.base64}},{type:'text',text:m.content}]:m.content}))};
  else if(c.kind==='gemini')payload={...(system?{systemInstruction:{parts:[{text:system}]}}:{}),contents:turns.map((m,i)=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content},...(i===userIndex?[{inlineData:{mimeType:image.mime,data:image.base64}}]:[])]}))};
  else if(c.kind==='ollama')payload={model,stream:false,messages:messages.map((m,i)=>({...m,...(i===last?{images:[image.base64]}:{})}))};
  else payload={model,stream:false,messages:messages.map((m,i)=>({...m,content:i===last?[{type:'text',text:m.content},{type:'image_url',image_url:{url:dataUrl}}]:m.content}))};
 }
 const timeout=AbortSignal.timeout(liveRuntimeValues().modelTimeoutSeconds*1000);
 let res:Response;
 try{res=await fetch(connectionUrl(c,model),{method:'POST',headers,body:JSON.stringify(payload),credentials:'omit',redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout})}
 catch(e){
  const interrupted=requestInterruption(signal,timeout);if(interrupted)throw interrupted;
  if(e instanceof Error&&e.name==='TimeoutError')throw new ModelRequestError('请求超时。服务可能已处理请求。',true,'请求超时');
  if(signal?.aborted)throw Error('已停止等待。服务可能已处理请求。');
  throw new ModelRequestError('连接失败。请检查网络、跨域及 HTTPS 限制。',true,'连接失败');
 }
 if(!res.ok){
  const hint=res.status===401||res.status===403?'请检查密钥及权限。':res.status===404?'请检查模型 ID 和基础地址。':res.status===429?'请求频率或额度受限，请检查供应商配额。':res.status>=500?'服务暂时异常，请检查服务状态。':'请检查接口协议和参数。';
  throw new ModelRequestError('服务返回 HTTP '+res.status+'。'+hint,retryableStatus(res.status),'HTTP '+res.status);
 }
 let body;try{body=await res.json()}catch{throw requestInterruption(signal,timeout)||Error('服务未返回有效 JSON。')}
 const text=c.kind==='anthropic'?body?.content?.filter((p:{type:string})=>p.type==='text').map((p:{text:string})=>p.text).join(''):
  c.kind==='gemini'?body?.candidates?.[0]?.content?.parts?.filter((p:{thought?:boolean;text?:string})=>!p.thought&&typeof p.text==='string').map((p:{text:string})=>p.text).join(''):
  c.kind==='ollama'?body?.message?.content:body?.choices?.[0]?.message?.content;
 if(typeof text!=='string'||!text.trim()||text.length>100000)throw Error('服务未返回有效文本。');
 const input=c.kind==='anthropic'?body?.usage?.input_tokens:c.kind==='gemini'?body?.usageMetadata?.promptTokenCount:c.kind==='ollama'?body.prompt_eval_count:body?.usage?.prompt_tokens;
 const output=c.kind==='anthropic'?body?.usage?.output_tokens:c.kind==='gemini'?
  (Number.isSafeInteger(body?.usageMetadata?.candidatesTokenCount)?body.usageMetadata.candidatesTokenCount+(body.usageMetadata.thoughtsTokenCount||0):undefined):
  c.kind==='ollama'?body.eval_count:body?.usage?.completion_tokens;
 if(requireUsage&&(!Number.isSafeInteger(input)||input<0||!Number.isSafeInteger(output)||output<0||input+output<=0))throw Error('服务未返回有效 Token 用量，本轮不结算。');
 const finishReason=c.kind==='anthropic'?body?.stop_reason:c.kind==='gemini'?body?.candidates?.[0]?.finishReason:c.kind==='ollama'?body?.done_reason:body?.choices?.[0]?.finish_reason;
 const outputTokens=Number.isSafeInteger(output)&&output>=0?output:0;
 return {text,inputTokens:Number.isSafeInteger(input)&&input>=0?input:0,outputTokens,model:typeof body.model==='string'?body.model:model,finishReason:finishReason||(outputTokens>=Math.floor(maxOutputTokens*.98)?'length':undefined)};
}

const modelLengthStop=(reason?:string)=>['length','max_tokens','max_output_tokens','max_tokens_reached'].includes(String(reason||'').toLowerCase());
const modelContinuePrompt='请从上一条助手回复的最后一个字符之后继续输出，不要重复已经生成的内容，不要添加新的开头或总结。保持原来的语言、格式和输出结构；如果上一条是结构化内容，继续到结构完整并闭合为止。';
function mergeModelContinuation(previous:string,next:string){
 if(!next)return previous;
 if(next.startsWith(previous))return next;
 const prefixLength=Math.min(120,previous.length,next.length);
 if(prefixLength>=40&&next.slice(0,prefixLength)===previous.slice(0,prefixLength))return next;
 const limit=Math.min(16000,previous.length,next.length);
 for(let size=limit;size>=24;size--)if(previous.endsWith(next.slice(0,size)))return previous+next.slice(size);
 return previous+next;
}
function modelRequestFingerprint(c:ModelConnection,model:string,key:string,messages:GrsaiMessage[],image:ModelImage|undefined,maxOutputTokens:number){
 const value=JSON.stringify([c.kind,c.endpoint,model,key,maxOutputTokens,messages,image?.mime,image?.base64]);let hash=2166136261;
 for(let i=0;i<value.length;i++){hash^=value.charCodeAt(i);hash=Math.imul(hash,16777619)}
 return (hash>>>0).toString(36);
}
async function requestModelConnectionUntracked(c:ModelConnection,model:string,key:string,messages:GrsaiMessage[],signal?:AbortSignal,requireUsage=true,image?:ModelImage,maxOutputTokens=1024):Promise<GrsaiResult>{
 const fingerprint=modelRequestFingerprint(c,model,key,messages,image,maxOutputTokens),checkpointKey='digital-avatar:model-continuation:'+fingerprint;
 let result:GrsaiResult|undefined;
 try{const saved=JSON.parse(sessionStorage.getItem(checkpointKey)||'null');if(saved?.fingerprint===fingerprint&&typeof saved.text==='string'&&modelLengthStop(saved.finishReason)&&Number.isSafeInteger(saved.inputTokens)&&Number.isSafeInteger(saved.outputTokens))result=saved}catch{}
 if(!result)result=await requestModelConnectionOnce(c,model,key,messages,signal,requireUsage,image,maxOutputTokens);
 for(let part=0;modelLengthStop(result.finishReason)&&part<15;part++){
  try{sessionStorage.setItem(checkpointKey,JSON.stringify({fingerprint,text:result.text,inputTokens:result.inputTokens,outputTokens:result.outputTokens,model:result.model,finishReason:'length'}))}catch{}
  const continuationMessages:GrsaiMessage[]=[...messages,{role:'assistant',content:result.text},{role:'user',content:modelContinuePrompt}];
  const next=await requestModelConnectionOnce(c,model,key,continuationMessages,signal,requireUsage,undefined,maxOutputTokens);
  result={...next,text:mergeModelContinuation(result.text,next.text),inputTokens:result.inputTokens+next.inputTokens,outputTokens:result.outputTokens+next.outputTokens};
  if(modelLengthStop(result.finishReason))try{sessionStorage.setItem(checkpointKey,JSON.stringify({fingerprint,text:result.text,inputTokens:result.inputTokens,outputTokens:result.outputTokens,model:result.model,finishReason:'length'}))}catch{}
 }
 if(modelLengthStop(result.finishReason))throw Error('回复较长，续写进度已自动保存；再次发送相同内容时会接着补齐。');
 try{sessionStorage.removeItem(checkpointKey)}catch{}
 return result;
}
export async function requestModelConnection(c:ModelConnection,model:string,key:string,messages:GrsaiMessage[],signal?:AbortSignal,requireUsage=true,image?:ModelImage,maxOutputTokens=1024):Promise<GrsaiResult>{
 const finish=beginModelOperation('模型生成');
 try{return await requestModelConnectionUntracked(c,model,key,messages,signal,requireUsage,image,maxOutputTokens)}finally{finish()}
}
