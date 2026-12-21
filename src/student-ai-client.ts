import type {Model} from './identity';
import type {GrsaiMessage,GrsaiResult} from './grsai-client';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {courseAIGateway} from './course-ai-gateway';
import type {CourseAIConfig} from './course-ai-gateway';

export function studentModelReady(model:Model,shared?:CourseAIConfig|null){
 const c=modelConnection(model);
 return !!c&&(!!shared?.enabled&&shared.modelId===model.id&&shared.model===model.name&&
  shared.inputRate===model.pointRates?.inputRate&&shared.outputRate===model.pointRates?.outputRate||
  !!import.meta.env?.DEV&&isLocalConnection(c)&&!shared);
}
export async function requestStudentAI(model:Model,messages:GrsaiMessage[],signal:AbortSignal,context:{courseId:number;id:string;shared?:CourseAIConfig|null}):Promise<GrsaiResult>{
 const c=modelConnection(model);if(!c)throw Error('模型接口尚未配置');
 if(isLocalConnection(c)&&import.meta.env?.DEV&&!context.shared)return requestModelConnection(c,model.name,'',messages,signal,true);
 if(!studentModelReady(model,context.shared))throw Error('请联系管理员启用课程 AI 服务');
 return courseAIGateway<GrsaiResult>('course-ai-chat',{modelId:model.id,revision:context.shared!.revision,courseId:context.courseId,id:context.id,input:messages.filter(m=>m.role==='user').map(m=>m.content).join('\n')},signal);
}
