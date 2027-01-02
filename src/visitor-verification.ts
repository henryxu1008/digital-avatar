import {requestBody} from '../shared/request-limits.mjs';
export const normalizeContact=(value:string)=>value.trim().toLowerCase();
export function contactKind(value:string):'sms'|'email'|undefined{
 const v=normalizeContact(value);
 if(/^1[3-9]\d{9}$/.test(v))return 'sms';
 if(v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))return 'email';
}
const development=import.meta.env?.DEV??true;
const endpoint=(import.meta.env?.VITE_VERIFICATION_API_URL as string|undefined)||(!development?'/api/verification':undefined);
export const verificationIsDemo=development&&!endpoint;
export async function smsVerificationAvailable(){
 if(!endpoint)return false;
 try{const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'status'})});if(!response.ok)return false;const data=await response.json().catch(()=>({}));return data.smsEnabled===true}catch{return false}
}
export type VerificationChallenge={contact:string;expiresAt:number;resendAt:number;demoCode?:string};
export async function sendVisitorCode(value:string):Promise<VerificationChallenge>{
 const contact=normalizeContact(value);
 if(!contactKind(contact))throw Error('请输入有效手机号或邮箱');
 if(!endpoint&&!import.meta.env.DEV)throw Error('验证码服务暂未配置，请联系管理员。');
 if(endpoint){
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:requestBody('/api/verification',{action:'send',contact})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(data.error||'验证码发送失败，请稍后重试');
 }
 const now=Date.now();
 let demoCode:string|undefined;
 if(!endpoint){
  const n=new Uint32Array(1);
  do{crypto.getRandomValues(n)}while(n[0]>=4294000000);
  demoCode=String(n[0]%1000000).padStart(6,'0');
 }
 return {contact,expiresAt:now+300000,resendAt:now+60000,demoCode};
}
export async function checkVisitorCode(challenge:VerificationChallenge|undefined,value:string,code:string){
 const contact=normalizeContact(value);
 if(!challenge||challenge.contact!==contact)throw Error('请先向当前手机号或邮箱发送验证码');
 if(Date.now()>=challenge.expiresAt)throw Error('验证码已过期，请重新发送');
 if(!/^\d{6}$/.test(code))throw Error('请输入六位验证码');
 if(endpoint){
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:requestBody('/api/verification',{action:'check',contact,code})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.verified)throw Error(data.error||'验证码错误或已过期');
 }else if(import.meta.env.DEV){if(code!==challenge.demoCode)throw Error('验证码错误')}
 else throw Error('验证码服务暂未配置，请联系管理员。');
}
