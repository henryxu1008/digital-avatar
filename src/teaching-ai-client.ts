import type {Model,Store,User} from './identity';
import {teachingQuestionTooLong} from '../shared/teaching-limits.mjs';
import type {GrsaiMessage,GrsaiResult} from './grsai-client';
import type {TeachingMode} from './teaching-intelligence';
import type {DocumentHit} from './course-file-meta';
import {courseIds} from './identity';
import {currentExperimentQuestion} from './experiment-review';
import {courseAIConfig,courseAIGateway} from './course-ai-gateway';
import {studentModelReady} from './student-ai-client';
import {isLocalConnection,modelConnection,requestModelConnection} from './model-connection';
import type {TeachingRequest,PendingTeachingRequest} from './teaching-turn-recovery';
import {schoolTeacherTurn} from './school-teacher-tasks';
import {qaDraftId,verifyQAQueue} from './school-qa-requests';
import {reserveTeachingRequest,teachingInput,teachingReceiptQuery,withTeachingLock} from './teaching-turn-recovery';
import {lessonRepair,normalizeTeachingOutput,teachingOutputIssue} from '../shared/teaching-format.mjs';
async function repairLessonIntegrity(result:GrsaiResult,connection:NonNullable<ReturnType<typeof modelConnection>>,model:Model,mode:TeachingMode,question:string,hits:DocumentHit[],signal:AbortSignal):Promise<GrsaiResult>{
 const normalized=normalizeTeachingOutput(result.text,hits.length,mode,question);
 if(!normalized||teachingOutputIssue(normalized,hits.length,mode,question)!=='lesson-dangling-amount')return result;
 const sources=hits.map((hit,index)=>({id:'D'+(index+1),material:hit.material,section:hit.label,text:hit.excerpt}));
 const {repairSystem,repairInput,repairTokens,applyRepair}=lessonRepair(normalized,sources,mode,question);
 const repaired=await requestModelConnection(connection,model.name,'',[{role:'system',content:repairSystem},{role:'user',content:repairInput}],signal,true,undefined,repairTokens);
 let corrected;
 try{corrected=applyRepair(repaired.text)}catch{throw Error('学生资料中的数值或计算说明不完整，自动校对未能完成。请重新生成或编辑后再保存。')}
 return {...repaired,text:corrected,inputTokens:result.inputTokens+repaired.inputTokens,outputTokens:result.outputTokens+repaired.outputTokens};
}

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
 if(!store.school&&!retry&&import.meta.env.DEV&&isLocalConnection(connection)){
  const result=await requestModelConnection(connection,model.name,'',messages,signal,true,undefined,4096);
  return repairLessonIntegrity(result,connection,model,request.mode,request.prompt,request.hits,signal);
 }
 const config=await courseAIConfig(model.id,signal);
 if(!studentModelReady(model,config)||!config)throw Error('平台模型未发布或配置已变更，请联系管理员。');
 if(store.school&&request.qaRequest){
  const me=store.school,{requestIds,question}=request.qaRequest;
  if(request.mode!=='答疑'||request.question!==question||id!==await qaDraftId(requestIds))throw Error('学生疑问与本次拟答不匹配。');
  const pending={...request,revision:config.revision,startedAt:Date.now(),attempt:1};
  const {digest}=await teachingReceiptQuery(pending);
  const verify=async()=>{
   await verifyQAQueue(me,courseId,requestIds,question,signal);
   assertCurrent();
  };
  await verify();
  const prior=await lookupTeachingReceipt(pending,signal);
  if(prior.state==='complete')return prior.result;
  if(prior.state==='pending')throw Error('相同疑问正在生成答案，请稍后核对。');
  const result=await courseAIGateway<GrsaiResult&{digest:string}>('course-ai-teaching',
   {modelId:model.id,revision:config.revision,courseId,id,input:teachingInput(pending)},signal,{beforeSend:verify});
  if(result.digest!==digest||!result.text?.trim())throw Error('教学回执与原请求不匹配，请核对用量。');
  return result;
 }
 // Persist exactly the recent context approved for this turn. A receipt lookup
 // must reproduce the original digest even if course history has changed.
 const last=messages.at(-1);
 let recentContext;
 if(last?.role==='user'&&last.content.trimStart().startsWith('{')){
  try{recentContext=JSON.parse(last.content)?.recentContext}catch{/* Legacy plain-text turns have no structured history. */}
 }
 const pending=Array.isArray(recentContext)?{...request,recentContext:recentContext.slice(-3)}:request;
 if(store.school&&['备课','出题','批阅','答疑'].includes(request.mode)){
  // A continuation may depend on withdrawn sources not present in this turn.
  // Do not silently bind historical material to a different source revision.
  if(pending.recentContext?.length||pending.prepDraft)throw Error('校园教学任务请使用当前课程原件重新提问，暂不带入旧回复或资料草稿。');
  return schoolTeacherTurn(store,pending,config.revision,signal,assertCurrent).then(result=>{request.id=pending.id;return result});
 }
 const input=teachingInput(pending);
 await withTeachingLock(user.id,courseId,()=>{
  signal.throwIfAborted();
  assertCurrent();
  reserveTeachingRequest(localStorage,pending,config.revision,retry);
 });
 return courseAIGateway<GrsaiResult>('course-ai-teaching',{modelId:model.id,revision:config.revision,courseId,id,input,
  ...(import.meta.env.DEV?{localDemoCourseIds:courseIds(store,user)}:{})},signal,{beforeSend:async()=>assertCurrent()});
}
