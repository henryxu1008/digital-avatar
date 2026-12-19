import type {GrsaiMessage,GrsaiResult,GrsaiRegion} from './grsai-client';
import {validGrsaiEndpoint,requestGrsai} from './grsai-client.ts';
import type {Model} from './identity';

export const connectionKinds=['grsai','cloud-compatible','local-compatible','ollama'] as const;
export type ConnectionKind=typeof connectionKinds[number];
export type ModelConnection={kind:ConnectionKind;endpoint?:string;region?:GrsaiRegion;transport?:'direct'|'proxy'};
export const connectionLabels:Record<ConnectionKind,string>={
 grsai:'Grsai 云服务','cloud-compatible':'云端 OpenAI 兼容接口',
 'local-compatible':'本地 OpenAI 兼容接口',ollama:'本地 Ollama'
};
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
  return isLocalConnection(c)?['http:','https:'].includes(u.protocol)&&privateHost(u.hostname):u.protocol==='https:'&&!privateHost(u.hostname);
 }catch{return false}
}
export function validModelName(name:string){return !!name.trim()&&name.length<=150&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(name)}
export function connectionUrl(c:ModelConnection){
 if(!validConnection(c))throw Error('接入地址或方式无效。');
 if(c.kind==='grsai')return (c.region==='global'?'https://grsaiapi.com':'https://grsai.dakka.com.cn')+'/v1/chat/completions';
 const base=c.endpoint!.replace(/\/+$/,'');
 return base+(c.kind==='ollama'?'/api/chat':'/chat/completions');
}
// Browser tests send data only to the explicitly configured endpoint. Keys are never persisted.
export async function testModelConnection(c:ModelConnection,model:string,key:string,question:string,signal?:AbortSignal):Promise<GrsaiResult>{
 if(!validConnection(c)||!validModelName(model)||!question.trim())throw Error('请检查模型名称、接入地址和测试问题。');
 return requestModelConnection(c,model,key,[{role:'user',content:question}],signal,false);
}
export async function requestModelConnection(c:ModelConnection,model:string,key:string,messages:GrsaiMessage[],signal?:AbortSignal,requireUsage=true):Promise<GrsaiResult>{
 if(!validConnection(c)||!validModelName(model)||!messages.length)throw Error('模型接入配置无效。');
 if(!isLocalConnection(c)&&!key.trim())throw Error('云端测试需要 API Key。');
 if(c.kind==='grsai')return requestGrsai({key,region:c.region||'domestic',model},messages,signal,{transport:c.transport||'direct',endpoint:c.endpoint});
 const headers:Record<string,string>={'Content-Type':'application/json'};
 if(key.trim())headers.Authorization='Bearer '+key.trim();
 let res:Response;
 try{res=await fetch(connectionUrl(c),{method:'POST',headers,body:JSON.stringify({model,messages,stream:false}),credentials:'omit',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(65000)]):AbortSignal.timeout(65000)})}
 catch{throw Error('连接失败。请检查服务地址、网络、浏览器跨域及 HTTPS 限制。')}
 if(!res.ok)throw Error('服务返回 HTTP '+res.status+'，请检查模型和凭据。');
 let body;try{body=await res.json()}catch{throw Error('服务未返回有效 JSON。')}
 const text=c.kind==='ollama'?body?.message?.content:body?.choices?.[0]?.message?.content;
 if(typeof text!=='string'||!text.trim()||text.length>100000)throw Error('服务未返回有效文本。');
 const input=c.kind==='ollama'?body.prompt_eval_count:body?.usage?.prompt_tokens;
 const output=c.kind==='ollama'?body.eval_count:body?.usage?.completion_tokens;
 if(requireUsage&&(!Number.isSafeInteger(input)||input<0||!Number.isSafeInteger(output)||output<0))throw Error('服务未返回有效 Token 用量，本轮不结算。');
 return {text,inputTokens:Number.isSafeInteger(input)&&input>=0?input:0,outputTokens:Number.isSafeInteger(output)&&output>=0?output:0,model:typeof body.model==='string'?body.model:model};
}
