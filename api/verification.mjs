import {requestBytes} from '../shared/request-limits.mjs';
import {createHmac} from 'node:crypto';

const maxBytes=requestBytes('/api/verification');
const contactType=value=>/^1[3-9]\d{9}$/.test(value)?'sms':value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)?'email':null;
const digest=value=>createHmac('sha256',process.env.OTP_RATE_SECRET).update(value).digest('hex');
async function redis(command){
 const response=await fetch(process.env.UPSTASH_REDIS_REST_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.UPSTASH_REDIS_REST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('rate service');
 const data=await response.json();if(data.error)throw Error('rate service');return data.result;
}
const limitScript=`local n=redis.call('INCR',KEYS[1])
if n==1 then redis.call('EXPIRE',KEYS[1],600) end
return n`;
async function twilio(path,params){
 const auth=Buffer.from(process.env.TWILIO_ACCOUNT_SID+':'+process.env.TWILIO_AUTH_TOKEN).toString('base64');
 return fetch('https://verify.twilio.com/v2/Services/'+encodeURIComponent(process.env.TWILIO_VERIFY_SERVICE_SID)+'/'+path,{
  method:'POST',headers:{Authorization:'Basic '+auth,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params),signal:AbortSignal.timeout(10000)
 });
}

export default {async fetch(request){
 const origin=request.headers.get('origin')||'';
 const allowed=(process.env.OTP_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
 const permitted=!!origin&&(allowed.includes(origin)||origin===new URL(request.url).origin);
 const headers={'Cache-Control':'no-store','Vary':'Origin',...(permitted?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}:{})};
 const reply=(status,data)=>Response.json(data,{status,headers});
 if(!permitted)return reply(403,{error:'请求来源不受支持'});
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.method!=='POST')return reply(405,{error:'请求方式错误'});
 if(Number(request.headers.get('content-length')||0)>maxBytes)return reply(413,{error:'请求过大'});
 try{
  const raw=await request.text();if(Buffer.byteLength(raw)>maxBytes)return reply(413,{error:'请求过大'});
  let body;try{body=JSON.parse(raw)}catch{return reply(400,{error:'请求格式错误'})}
  const smsEnabled=['TWILIO_ACCOUNT_SID','TWILIO_AUTH_TOKEN','TWILIO_VERIFY_SERVICE_SID','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','OTP_RATE_SECRET'].every(k=>process.env[k]);
  if(body.action==='status')return reply(200,{smsEnabled});
  if(!smsEnabled)return reply(503,{error:'验证码服务尚未配置'});
  const contact=typeof body.contact==='string'?body.contact.trim().toLowerCase():'',kind=contactType(contact);
  if(!kind||!['send','check'].includes(body.action)||(body.action==='check'&&!/^\d{6}$/.test(String(body.code||''))))return reply(400,{error:'请输入有效联系方式和验证码'});
  const ip=request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()||request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if(!ip)return reply(503,{error:'验证码服务暂不可用'});
  const count=await redis(['EVAL',limitScript,'1','otp:'+body.action+':ip:'+digest(ip)]);
  if(Number(count)>(body.action==='send'?10:30))return reply(429,{error:'请求过于频繁，请稍后重试'});
  const to=kind==='sms'?'+86'+contact:contact;
  if(body.action==='send'){
   const locked=await redis(['SET','otp:cooldown:'+digest(contact),'1','NX','EX','60']);
   if(locked!=='OK')return reply(429,{error:'请等待 60 秒后重试'});
   const response=await twilio('Verifications',{To:to,Channel:kind});
   if(!response.ok)return reply(502,{error:'验证码发送失败，请稍后重试'});
   return reply(200,{sent:true});
  }
  const response=await twilio('VerificationCheck',{To:to,Code:String(body.code)});
  if(!response.ok)return reply(400,{error:'验证码错误或已过期'});
  const result=await response.json();
  return result.status==='approved'?reply(200,{verified:true}):reply(400,{error:'验证码错误或已过期'});
 }catch{return reply(503,{error:'验证码服务暂不可用，请稍后重试'})}
}};
