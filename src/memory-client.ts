import {schoolFetch,schoolSession} from './school-session.ts';
import type {User} from './identity';
import {memoryClientTimeoutMs} from '../shared/gateway-limits.mjs';
import {gatewayBody} from '../shared/request-limits.mjs';
export const remoteMemory=!!schoolSession||!!import.meta.env?.VITE_SKILL_GATEWAY_URL||import.meta.env?.VITE_MEMORY_SERVICE==='true'||
 (import.meta.env?.PROD===true&&import.meta.env?.VITE_STATIC_PREVIEW!=='true');
export const labels={personal:'个人记忆',avatar:'分身记忆',course:'学习记忆',session:'会话记忆',relation:'关系记忆'};
export type Scope=keyof typeof labels;
export type Binding={provider:string;model:string};
export type Routes=Record<'chat'|'extract'|'vector',Binding>&{rank?:Binding};
export type Row={id:string;owner:string;scope:Scope;space?:string;content?:string;changed:number;version:number;uses:number;source:string;enabled:number;expires:number|null};
export type Grant={id:string;mid:string;owner:string;actor:string;reason:string;time:number;state:'pending'|'approved'|'revoked'|'denied'};
export type Suggestion={content:string;scope:Scope};
export type Answer={answer:string;warning:string;suggestion:Suggestion|null;model:Binding;refs:Pick<Row,'id'|'version'>[]};
export type Snapshot={uid:string;rows:Row[];grants:Grant[];events:{time:number;target:string;actor:string;event:string}[];
 stats:{total:number;uses:number;users:number;bytes:number};policy:{version:number;auto:boolean;read:boolean;limit:number;days:number;threshold:number;daily:number};
 prefs:{version:number;read:boolean;auto:boolean;disabled:string[]};stale:number;revision:number;routes:Routes|null};
export async function memoryCall<T>(user:User,op:string,data:object={},signal?:AbortSignal):Promise<T>{
 const url=new URL(!schoolSession&&import.meta.env?.VITE_SKILL_GATEWAY_URL||'/api/skill-gateway',location.href);
 if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('记忆服务需要 HTTPS');
 const timeout=AbortSignal.timeout(memoryClientTimeoutMs);
 const res=await schoolFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',redirect:'error',cache:'no-store',
  signal:signal?AbortSignal.any([timeout,signal]):timeout,body:gatewayBody({...data,owner:user.id,role:user.role,action:'memory',op})});
 const result=await res.json().catch(()=>null);
 if(!res.ok||!result||op==='state'&&result.uid!==user.id)throw Error(result?.error||'记忆服务不可用，请检查登录与部署配置');
 return result;
}
