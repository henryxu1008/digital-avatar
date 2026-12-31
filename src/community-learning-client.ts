import {schoolFetch,schoolSession} from './school-session.ts';
import {requestBody} from '../shared/request-limits.mjs';

import type {CommunityWork} from './community';
export type SchoolSource={id:string;type:'学习笔记'|'学习产物';kind:string;title:string;content:string;courseId?:number;courseName?:string};
export type LearningView={sources?:SchoolSource[];works?:CommunityWork[];ids?:string[];actorId:string};
async function request(user:string,token:string,path:string,body?:unknown):Promise<any>{
 const response=await schoolFetch('/api/community-learning'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
  headers:{'X-Community-Actor':user,...(token&&!schoolSession?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},
  ...(body!==undefined?{body:requestBody('/api/community-learning',body)}:{}),signal:AbortSignal.timeout(20000)});
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'教学共享服务暂不可用。');
 if(data.actorId!==user)throw Error('服务端会话与当前账号不一致。');
 return data;
}
export async function learningView(user:string,token:string,view:string,course?:number):Promise<LearningView>{
 return request(user,token,'?view='+encodeURIComponent(view)+(course?'&course='+course:''));
}
export async function learningAction(user:string,token:string,body:unknown):Promise<any>{return (await request(user,token,'',body)).result}
export async function saveLearningSnapshot(user:string,token:string,w:{sourceId:string;sourceType?:'学习产物'|'学习笔记'|'附件';sourceFileNames?:string[];content:string;kind?:string;courseId?:number}):Promise<string>{
 const result=await learningAction(user,token,{action:'snapshot',sourceId:w.sourceId,sourceType:w.sourceType,sourceFileNames:w.sourceFileNames,content:w.content,kind:w.kind,courseId:w.courseId});
 return result.id;
}
