
import type {CommunityWork,PeerReview} from './community';
export type LearningRoster={courseId:number;studentIds:string[];teacherIds:string[];revision:number};
export type SharedPeer=PeerReview&{work:CommunityWork};
export type LearningView={works?:CommunityWork[];tasks?:SharedPeer[];rosters?:LearningRoster[];ids?:string[];roster?:LearningRoster|null;actorId:string};
async function request(user:string,token:string,path:string,body?:unknown):Promise<any>{
 const response=await fetch('/api/community-learning'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
  headers:{'X-Community-Actor':user,...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},
  ...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'教学共享服务暂不可用。');
 if(data.actorId!==user)throw Error('服务端会话与当前账号不一致。');
 return data;
}
export async function learningView(user:string,token:string,view:string,course?:number):Promise<LearningView>{
 return request(user,token,'?view='+encodeURIComponent(view)+(course?'&course='+course:''));
}
export async function learningAction(user:string,token:string,body:unknown):Promise<any>{return (await request(user,token,'',body)).result}
export async function saveLearningSnapshot(user:string,token:string,w:{sourceId:string;content:string;kind?:string;courseId?:number}):Promise<string>{
 const result=await learningAction(user,token,{action:'snapshot',sourceId:w.sourceId,content:w.content,kind:w.kind,courseId:w.courseId});
 return result.id;
}
