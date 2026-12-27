import type {Model,Store,User} from './identity';
import {teachingQuestionTooLong} from '../shared/teaching-limits.mjs';
import type {GrsaiMessage,GrsaiResult} from './grsai-client';
import {courseIds} from './identity';
import {currentExperimentQuestion} from './experiment-review';
import {courseAIConfig,courseAIGateway} from './course-ai-gateway';
import {studentModelReady} from './student-ai-client';
import {isLocalConnection,modelConnection,requestModelConnection} from './model-connection';
import type {TeachingRequest,PendingTeachingRequest} from './teaching-turn-recovery';
import {reserveTeachingRequest,teachingInput,teachingReceiptQuery,withTeachingLock} from './teaching-turn-recovery';

export async function lookupTeachingReceipt(request:PendingTeachingRequest,signal:AbortSignal){
 const query=await teachingReceiptQuery(request);
 const receipt=await courseAIGateway<{state:'pending'|'unknown'}|{state:'complete';result:GrsaiResult&{digest:string}}>(
  'course-ai-teaching-receipt',query,signal);
 if(receipt.state==='pending'||receipt.state==='unknown')return receipt;
 if(receipt.state!=='complete'||receipt.result?.digest!==query.digest||typeof receipt.result.text!=='string')
  throw Error('教学回执与原请求不匹配，请核对用量。');
 return receipt;
}

export async function requestTeachingAI(store:Store,user:User,model:Model,request:TeachingRequest,
 messages:GrsaiMessage[],signal:AbortSignal,retry:PendingTeachingRequest|null,assertCurrent:()=>void):Promise<GrsaiResult>{
 const {courseId,id}=request;
 if(teachingQuestionTooLong(request.mode,request.prompt)||teachingQuestionTooLong(request.mode,request.question))
  throw Error('教学问题过长，请缩短后发送。');
 const connection=modelConnection(model);
 if(!connection||request.userId!==user.id||request.modelId!==model.id||!courseIds(store,user).includes(courseId))throw Error('课程模型或授权不可用。');
 if(request.mode==='实验验收'&&(request.hits.length||request.question!==request.prompt||
  !currentExperimentQuestion(store,user,courseId,request.experiment,request.prompt)))throw Error('实验提交或课程权限已变化，请重新核对。');
 assertCurrent();
 if(!retry&&import.meta.env.DEV&&isLocalConnection(connection))
  return requestModelConnection(connection,model.name,'',messages,signal,true);
 const config=await courseAIConfig(model.id,signal);
 if(!studentModelReady(model,config)||!config)throw Error('平台模型未发布或配置已变更，请联系管理员。');
 const input=teachingInput(request);
 await withTeachingLock(user.id,courseId,()=>{
  signal.throwIfAborted();
  assertCurrent();
  reserveTeachingRequest(localStorage,request,config.revision,retry);
 });
 return courseAIGateway<GrsaiResult>('course-ai-teaching',{modelId:model.id,revision:config.revision,courseId,id,input,
  ...(import.meta.env.DEV?{localDemoCourseIds:courseIds(store,user)}:{})},signal);
}
