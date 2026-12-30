import {schoolFetch,schoolSession} from './school-session.ts';
import {requestBody} from '../shared/request-limits.mjs';
import type {CommunityWork,CommunityInteraction} from './community';
export const publicationServerMode=!!schoolSession||import.meta.env?.VITE_CONTENT_SAFETY_SERVER==='true';
async function request(path:string,token:string,body?:unknown,actor?:string){
 const publicRead=body===undefined&&!actor&&(path==='?view=public'||path.startsWith('?comments='));
 const response=await (publicRead?fetch:schoolFetch)('/api/community-publications'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
  headers:{...(actor?{'X-Community-Actor':actor}:{}),...(token&&!schoolSession?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},
  ...(body!==undefined?{body:requestBody('/api/community-publications',body)}:{}),signal:AbortSignal.timeout(20000)});
 const data=await response.json();
 if(!response.ok)throw Object.assign(Error(data.error||'服务暂不可用。'),{status:response.status});
 return data;
}
export async function loadPublications(view:'public'|'workspace'|'review',token='',expectedUser?:string){
 const result=await request('?view='+view,token,undefined,expectedUser);
 if(expectedUser&&result.actorId!==expectedUser)throw Error('服务端会话与当前账号不一致。');
 return result.works as CommunityWork[];
}
export async function loadPublicationComments(id:string){
 return (await request('?comments='+encodeURIComponent(id),'')).comments as CommunityInteraction[];
}
export async function publicationAction(token:string,body:unknown,actor?:string){
 return (await request('',token,body,actor)).result as CommunityWork|CommunityInteraction|{deleted:true};
}
