import type {Model,Store,User} from './identity';
import type {GrsaiMessage,GrsaiResult} from './grsai-client';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {courseAIGateway,courseAIAvailable,courseAIConfig} from './course-ai-gateway';
import type {CourseAIConfig} from './course-ai-gateway';
import {resolveModelRoute,routingFor} from './model-routing';
import {automaticTextModels} from './smart-model-routing';

export async function loadStudentAIConfig(store:Store,user:User,scene:Parameters<typeof resolveModelRoute>[2],courseId:number,signal:AbortSignal){
 const route=resolveModelRoute(store,user,scene,courseId,true);
 if(route.error||route.modelId===undefined)return null;
 const available=await courseAIAvailable(signal);
 if(!available.managed)return courseAIConfig(route.modelId,signal);
 const policy=routingFor(store);
 const candidates=policy.automaticRouting&&!policy.courseModels?.[courseId]&&!route.local
  ?automaticTextModels(store,'general',false,true,policy.smartRouting?.preferLowCost??true)
  :store.models.filter(m=>m.id===route.modelId);
 for(const m of candidates){
  const config=available.configs.find(c=>studentModelReady(m,c));
  if(config)return config;
 }
 return null;
}
export function selectedStudentModel(store:Store,user:User,scene:Parameters<typeof resolveModelRoute>[2],courseId:number,shared?:CourseAIConfig|null){
 const route=resolveModelRoute(store,user,scene,courseId,true);
 if(route.error)return undefined;
 const policy=routingFor(store),canAuto=policy.automaticRouting&&!policy.courseModels?.[courseId]&&!route.local;
 const model=store.models.find(m=>m.id===(canAuto&&shared?shared.modelId:route.modelId)&&m.enabled);
 return model&&(!shared||studentModelReady(model,shared))?model:undefined;
}

export function studentModelReady(model:Model,shared?:CourseAIConfig|null){
 const c=modelConnection(model);
 return !!c&&(!!shared?.enabled&&shared.modelId===model.id&&shared.model===model.name&&
  shared.inputRate===model.pointRates?.inputRate&&shared.outputRate===model.pointRates?.outputRate||
  !!import.meta.env?.DEV&&isLocalConnection(c)&&!shared);
}
export async function requestStudentAI(model:Model,messages:GrsaiMessage[],signal:AbortSignal,context:{courseId:number;id:string;shared?:CourseAIConfig|null}):Promise<GrsaiResult>{
 const c=modelConnection(model);if(!c)throw Error('模型接口尚未配置');
 if(isLocalConnection(c)&&import.meta.env?.DEV&&!context.shared)return requestModelConnection(c,model.name,'',messages,signal,true);
 if(!studentModelReady(model,context.shared))throw Error('暂无可用的平台模型，请联系管理员检查模型目录');
 return courseAIGateway<GrsaiResult>('course-ai-chat',{modelId:model.id,revision:context.shared!.revision,courseId:context.courseId,id:context.id,input:messages.filter(m=>m.role==='user').map(m=>m.content).join('\n')},signal);
}
