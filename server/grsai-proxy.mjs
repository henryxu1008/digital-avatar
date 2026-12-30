import {requestBytes} from '../shared/request-limits.mjs';
import {restrictedDelivery} from './deployment-config.mjs';
const maxBodyBytes=requestBytes('/api/grsai');
import {enforceServerSafety} from './content-safety.mjs';
const hosts={domestic:'https://grsai.dakka.com.cn',global:'https://grsaiapi.com'};
const limits=new Map();
const json=(status,data,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
export async function handleGrsai(request,{fetchImpl=fetch,rateLimit=true,env=process.env,allowedOrigins=(process.env.GRSAI_ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean)}={}){
 const origin=request.headers.get('origin'),own=new URL(request.url).origin;
 const allowed=!!origin&&(origin===own||allowedOrigins.includes(origin));
 const cors=allowed?{'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'}:{};
 const reply=(status,data)=>json(status,data,cors);
 if(origin&&!allowed)return reply(403,{error:'请求来源未授权'});
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(request.method!=='POST')return reply(405,{error:'仅支持 POST'});
 if(restrictedDelivery(env))return reply(403,{error:'受限试点未开放模型调用。'});
 const auth=request.headers.get('authorization')||'',key=auth.startsWith('Bearer ')?auth.slice(7):'';
 if(!/^[\x21-\x7e]{8,256}$/.test(key))return reply(401,{error:'请填写有效的 Grsai API Key'});
 if(Number(request.headers.get('content-length')||0)>maxBodyBytes)return reply(413,{error:'请求过大'});
 try{
  const reader=request.body?.getReader();if(!reader)return reply(400,{error:'缺少请求内容'});
  const chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBodyBytes){await reader.cancel();return reply(413,{error:'请求过大'})}chunks.push(value)}
  let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return reply(400,{error:'请求格式错误'})}
  if(!data||!Object.hasOwn(hosts,data.region)||typeof data.model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(data.model)||
   data.maxOutputTokens!==undefined&&(!Number.isSafeInteger(data.maxOutputTokens)||data.maxOutputTokens<256||data.maxOutputTokens>16384)||
   !Array.isArray(data.messages)||!data.messages.length||data.messages.length>40||data.messages.some(m=>!m||!['system','user','assistant'].includes(m.role)||typeof m.content!=='string'||!m.content.trim()||m.content.length>16000))return reply(400,{error:'模型或消息格式无效'});
  try{for(const m of data.messages)if(m.role==='user')await enforceServerSafety(env,m.content,'对话输入')}catch(e){return reply(e.status||503,{error:e.status===422?'内容未通过安全规则。':'内容安全服务不可用。'})}
  // Best-effort process-local protection. Production requires a shared rate limiter.
  if(rateLimit){const bucket=Math.floor(Date.now()/60000),ip=request.headers.get('x-vercel-forwarded-for')?.split(',')[0]||'local';
   const id=bucket+':'+ip;if(limits.size>10000)limits.clear();const count=(limits.get(id)||0)+1;limits.set(id,count);if(count>60)return reply(429,{error:'请求过于频繁，请稍后重试'});}
  let response;try{response=await fetchImpl(hosts[data.region]+'/v1/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:data.model,messages:data.messages,stream:false,...(data.maxOutputTokens?{max_tokens:data.maxOutputTokens}:{})})})}catch{return reply(502,{error:'无法连接 Grsai，请检查节点或稍后重试'})}
  if(!response.ok)return reply(response.status===401||response.status===403?401:response.status===429?429:502,{error:'Grsai 请求失败 · HTTP '+response.status});
  let result;try{result=await response.json()}catch{return reply(502,{error:'Grsai 返回格式无效'})}
  const text=result?.choices?.[0]?.message?.content,input=result?.usage?.prompt_tokens,output=result?.usage?.completion_tokens;
  if(typeof text!=='string'||!text.trim()||text.length>100000||!Number.isSafeInteger(input)||input<0||!Number.isSafeInteger(output)||output<0)return reply(502,{error:'Grsai 未返回有效文本和 Token 用量，本轮不结算'});
  try{await enforceServerSafety(env,text,'对话输出')}catch(e){return reply(e.status||503,{error:e.status===422?'内容未通过安全规则。':'内容安全服务不可用。'})}
  return reply(200,{text,inputTokens:input,outputTokens:output,model:typeof result.model==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(result.model)?result.model:data.model,finishReason:result?.choices?.[0]?.finish_reason});
 }catch{return reply(400,{error:'无法读取请求'})}
}
