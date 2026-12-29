import type {Model,Store,User} from './identity';
import type {GrsaiMessage} from './grsai-client';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {courseAIAvailable,courseAIConfig} from './course-ai-gateway';
import {managedChatTurn} from './managed-chat-turn';
import type {CourseAIConfig} from './course-ai-gateway';
import {resolveModelRoute,routingFor} from './model-routing';
import {automaticTextModels} from './smart-model-routing';
import {validModelPointRates} from './model-point-pricing';

export async function loadStudentAIConfig(store:Store,user:User,scene:Parameters<typeof resolveModelRoute>[2],courseId:number,signal:AbortSignal){
 const route=resolveModelRoute(store,user,scene,courseId,true);
 if(route.error||route.modelId===undefined)throw Error(route.error||"尚未配置模型路由");
 const available=await courseAIAvailable(signal);
 const withStudio=(config:CourseAIConfig)=>({...config,studioBatch:available.studioBatch===true,
  studioLibrary:available.studioLibrary===true,studioOutlineBatch:available.studioOutlineBatch===true});
 if(!available.managed){
  const config=await courseAIConfig(route.modelId,signal);
  if(config)return withStudio(config);
  if(route.local&&import.meta.env?.DEV)return null;
  throw Error("平台尚未发布该课程模型，请联系管理员检查模型配置。");
 }
 const policy=routingFor(store);
 const candidates=policy.automaticRouting&&!policy.courseModels?.[courseId]&&!route.local
  ?automaticTextModels(store,'general',false,true,policy.smartRouting?.preferLowCost??true)
  :store.models.filter(m=>m.id===route.modelId);
 for(const m of candidates){
  const config=available.configs.find(c=>studentModelReady(m,c));
  if(config)return withStudio(config);
 }
 if(route.local&&import.meta.env?.DEV)return null;
 if(!available.configs.some(c=>c.enabled))throw Error("平台尚未发布可用模型，请联系管理员检查模型配置。");
 throw Error("本机模型目录与平台已发布配置不一致，请联系管理员同步模型目录后重试。");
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
  validModelPointRates(model.pointRates)&&validModelPointRates(shared)&&
  Number(shared.inputRate)===Number(model.pointRates?.inputRate)&&Number(shared.outputRate)===Number(model.pointRates?.outputRate)||
  !!import.meta.env?.DEV&&isLocalConnection(c)&&!shared);
}
export async function requestStudentAI(model:Model,messages:GrsaiMessage[],signal:AbortSignal,
 context:{courseId:number;authorizedCourseIds:number[];userId:string;shared?:CourseAIConfig|null;beforeDispatch?:()=>Promise<void>},onDelta?:(delta:string)=>void){
 const c=modelConnection(model);if(!c)throw Error('模型接口尚未配置');
 if(isLocalConnection(c)&&import.meta.env?.DEV&&!context.shared){
  if(context.beforeDispatch)await context.beforeDispatch();
  signal.throwIfAborted();
  const result=await requestModelConnection(c,model.name,'',messages,signal,true);
  return {id:crypto.randomUUID(),result,complete:()=>{}};
 }
 if(!studentModelReady(model,context.shared))throw Error('暂无可用的平台模型，请联系管理员检查模型目录');
 const body={modelId:model.id,revision:context.shared!.revision,courseId:context.courseId,
  input:messages.filter(m=>m.role==='user').map(m=>m.content).join('\n'),
  ...(import.meta.env.DEV?{localDemoCourseIds:context.authorizedCourseIds}:{})};
 return managedChatTurn(context.userId,'course-ai-chat',body,signal,onDelta,undefined,context.beforeDispatch);
}
