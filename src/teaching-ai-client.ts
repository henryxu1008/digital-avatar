import type {Model,Store,User} from './identity';
import type {DocumentHit} from './course-file-meta';
import type {GrsaiMessage,GrsaiResult} from './grsai-client';
import type {TeachingMode} from './teaching-intelligence';
import {courseIds} from './identity';
import {courseAIConfig,courseAIGateway} from './course-ai-gateway';
import {studentModelReady} from './student-ai-client';
import {isLocalConnection,modelConnection,requestModelConnection} from './model-connection';

export async function requestTeachingAI(store:Store,user:User,courseId:number,model:Model,mode:TeachingMode,
 question:string,hits:DocumentHit[],messages:GrsaiMessage[],signal:AbortSignal,assertCurrent?:()=>void):Promise<GrsaiResult>{
 const connection=modelConnection(model);
 if(!connection||!courseIds(store,user).includes(courseId))throw Error('课程模型或授权不可用。');
 assertCurrent?.();
 if(import.meta.env.DEV&&isLocalConnection(connection))
  return requestModelConnection(connection,model.name,'',messages,signal,true);
 const config=await courseAIConfig(model.id,signal);
 if(!studentModelReady(model,config)||!config)throw Error('平台模型未发布或配置已变更，请联系管理员。');
 assertCurrent?.();
 const input=JSON.stringify({question,mode,sources:hits.map((h,i)=>({id:'D'+(i+1),material:h.material,section:h.label,text:h.excerpt}))});
 return courseAIGateway<GrsaiResult>('course-ai-teaching',{modelId:model.id,revision:config.revision,courseId,id:crypto.randomUUID(),input,
  ...(import.meta.env.DEV?{localDemoCourseIds:courseIds(store,user)}:{})},signal);
}
