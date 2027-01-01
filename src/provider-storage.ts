import {schoolFetch} from './school-session.ts'
import type {Provider} from './provider-catalog'
import {gatewayClientTimeoutMs} from '../shared/gateway-limits.mjs'
import {gatewayBody} from '../shared/request-limits.mjs'
const endpoint=import.meta.env?.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway'
const staticOnly=import.meta.env?.VITE_STATIC_PREVIEW==='true'&&!import.meta.env?.VITE_SKILL_GATEWAY_URL
export async function providerCall<T>(owner:string,action:string,params:object={},signal?:AbortSignal):Promise<T>{
 if(staticOnly)throw Error('静态预览未接入网关')
 const url=new URL(endpoint,location.href)
 if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('网关需要 HTTPS')
 const body=gatewayBody({owner,action:'provider-'+action,...params})
 for(let attempt=0;;attempt++){
  const timeout=AbortSignal.timeout(action==='chat'||action==='trial'?gatewayClientTimeoutMs:30000)
  let res:Response
  try{res=await schoolFetch(url,{method:'POST',credentials:'include',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},
   signal:signal?AbortSignal.any([timeout,signal]):timeout,body})}
  catch(e){if(signal?.aborted)throw e;if(action==='chat'&&attempt<3)continue;throw Error(timeout.aborted?'平台模型响应超时，生成进度已保留。':'无法连接供应商网关')}
  const data=await res.json().catch(()=>null)
  if(action==='chat'&&attempt<8&&(!res.ok&&typeof data?.error==='string'&&(/已自动保存续写进度/.test(data.error)||/请求正在处理中/.test(data.error)))){
   await new Promise(resolve=>window.setTimeout(resolve,500+Math.random()*400));continue
  }
  if(!res.ok||!data)throw Object.assign(Error(data?.error||'供应商网关不可用'),{trialState:data?.trialState})
  return data as T
 }
}

const encode=(s:string)=>new TextEncoder().encode(s)
const id=(owner:string,p:Provider)=>'avatar:provider:v1:'+JSON.stringify([owner,p.name,p.kind,p.endpoint])
export function lockedCopy(owner:string,p:Provider){
 try{return !!localStorage.getItem(id(owner,p))}catch{return false}
}
export function removeCopy(owner:string,p:Provider){localStorage.removeItem(id(owner,p))}
async function derive(password:string,salt:Uint8Array<ArrayBuffer>){
 if(!crypto.subtle)throw Error('本机加密需要 HTTPS 或 localhost')
 const seed=await crypto.subtle.importKey('raw',encode(password),'PBKDF2',false,['deriveKey'])
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
export async function seal(owner:string,p:Provider,password:string,key:string,workspace:string){
 if(password.trim().length<12||password===key)throw Error('请设置至少 12 个字符的独立解锁口令')
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12))
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(id(owner,p))},await derive(password,salt),encode(JSON.stringify({key,workspace})))
 localStorage.setItem(id(owner,p),JSON.stringify({salt:[...salt],iv:[...iv],data:[...new Uint8Array(data)]}))
}
export async function unseal(owner:string,p:Provider,password:string){
 try{
  const raw=JSON.parse(localStorage.getItem(id(owner,p))||'null')
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(raw.iv),additionalData:encode(id(owner,p))},await derive(password,new Uint8Array(raw.salt)),new Uint8Array(raw.data))
  return JSON.parse(new TextDecoder().decode(bytes)) as {key:string;workspace:string}
 }catch{throw Error('解锁失败，请检查口令或重新配置密钥')}
}
