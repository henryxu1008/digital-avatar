import {requestBody} from '../shared/request-limits.mjs';
export type SharedSnapshot={providerKind?:'教师分身'|'学生分身'|'官方智能体';name:string;intro:string;providerName:string;category:string;organization?:string;title?:string;image?:string;inputRate?:number;outputRate?:number;consultationEnabled?:boolean};
export type SharedRow={key:string;revision:number;status:string;reviewReason?:string;published:SharedSnapshot|null;pending:SharedSnapshot|null;visits?:number;leads?:{id:string;status:string;time:string;name:string;contactType:string;contact:string;need:string}[]};
async function request(path:string,body?:unknown,token=''){
 const r=await fetch('/api/service-sharing'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
  headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:requestBody('/api/service-sharing',body)}),signal:AbortSignal.timeout(15000)});
 const data=await r.json();if(!r.ok)throw Error(data.error||'服务暂不可用。');return data;
}
export const sharingStatus=()=>request('?view=status') as Promise<{configured:boolean}>;
export const sharedPublic=(key:string)=>request('?view=public&key='+encodeURIComponent(key)) as Promise<{item:SharedSnapshot}>;
export const sharedRows=(review:boolean,token='')=>request('?view='+(review?'review':'owner'),undefined,token) as Promise<{actorId:string;rows:SharedRow[]}>;
export const sharedAction=(body:unknown,token='')=>request('',body,token);
export const sharedPublicAction=(body:unknown)=>request('',body);

export async function revokeSharedService(key:string){
 let status;try{status=await sharingStatus()}catch(e){if(import.meta.env.DEV)return;throw e}if(!status.configured)return;
 await sharedAction({action:'revoke',key});
}
export function revokeProductShare(ownerId:string,productId:string,notify:(message:string)=>void){
 void revokeSharedService('service:'+ownerId+':'+productId).catch(()=>notify('本地服务已下架，服务端分享撤回失败。请检查服务端登录状态并重试下架同步。'));
}
