import type {Model,Store,User} from './identity';
import type {DocumentHit} from './course-file-meta';
import type {GrsaiMessage,GrsaiResult} from './grsai-client';
import type {PrepDraftContext,TeachingContinuationContext,TeachingCoverageScope,TeachingMode} from './teaching-intelligence';
import {courseIds} from './identity';
import {courseAIConfig,courseAIGateway} from './course-ai-gateway';
import {studentModelReady} from './student-ai-client';
import {isLocalConnection,modelConnection,requestModelConnection} from './model-connection';
import {normalizeTeachingOutput,teachingOutputIssue} from '../shared/teaching-format.mjs';

function teachingRequestIdentity(userId:string,courseId:number,mode:TeachingMode,model:Model,question:string,hits:DocumentHit[],revision?:number,prepDraft?:PrepDraftContext,studyInsightData?:Record<string,unknown>,continuation?:TeachingContinuationContext,requestId?:string){
 const scope=`digital-avatar:course-teaching-request:${userId}:${courseId}:${mode}`;
 const fingerprint=JSON.stringify([model.id,model.name,revision,mode,question,hits.map(hit=>[hit.material,hit.assetId,hit.label,hit.excerpt]),prepDraft?.lessonDraft,prepDraft?.review,studyInsightData,continuation]);
 try{
  const previous=JSON.parse(sessionStorage.getItem(scope)||'null') as {fingerprint?:string;id?:string}|null;
  if(previous?.fingerprint===fingerprint&&typeof previous.id==='string')return {id:previous.id,scope,fingerprint};
  if(typeof previous?.id==='string')sessionStorage.removeItem(`digital-avatar:course-teaching-progress:${previous.id}`);
  const id=requestId||crypto.randomUUID();sessionStorage.setItem(scope,JSON.stringify({fingerprint,id}));return {id,scope,fingerprint};
 }catch{return {id:crypto.randomUUID(),scope:'',fingerprint}}
}
function waitForAutoContinuation(signal:AbortSignal,ms:number){
 return new Promise<void>((resolve,reject)=>{
  if(signal.aborted){reject(signal.reason);return}
  let timer=0;
  const abort=()=>{clearTimeout(timer);reject(signal.reason)};
  timer=window.setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms);
  signal.addEventListener('abort',abort,{once:true});
 });
}
async function repairLessonIntegrity(result:GrsaiResult,connection:NonNullable<ReturnType<typeof modelConnection>>,model:Model,mode:TeachingMode,question:string,hits:DocumentHit[],signal:AbortSignal):Promise<GrsaiResult>{
 const normalized=normalizeTeachingOutput(result.text,hits.length,mode,question);
 if(!normalized||teachingOutputIssue(normalized,hits.length,mode,question)!=='lesson-dangling-amount')return result;
 const original=JSON.parse(normalized),repairSystem='你是学生学习资料校对助手。检查输入正文中明显未写完整的结论、悬空数值/单位和断开的计算过程。先用课程资料核实；能核实才补完整，不能核实就把该处改为“该数值或计算过程待教师核对”，不得猜测。不要改动其他正文。只输出 JSON：{"replacements":[{"original":"正文中逐字且只出现一次的待修片段","replacement":"修正后的完整片段"}]}；没有问题时 replacements 为空数组。最多8条。',repairInput=JSON.stringify({lesson:original.lesson,sources:hits.map((hit,index)=>({id:'D'+(index+1),material:hit.material,section:hit.label,text:hit.excerpt}))});
 const repaired=await requestModelConnection(connection,model.name,'',[{role:'system',content:repairSystem},{role:'user',content:repairInput}],signal,true,undefined,1024);
 const repairText=repaired.text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');let parsed;try{parsed=JSON.parse(repairText)}catch{}
 if(!parsed||!Array.isArray(parsed.replacements)||parsed.replacements.length>8)throw Error('学生资料中的数值或计算说明不完整，自动校对未能完成。请重新生成或编辑后再保存。');
 let lesson=original.lesson;
 for(const replacement of parsed.replacements){
  if(!replacement||typeof replacement.original!=='string'||!replacement.original.trim()||replacement.original.length>240||typeof replacement.replacement!=='string'||!replacement.replacement.trim()||replacement.replacement.length>500)throw Error('学生资料中的数值或计算说明不完整，自动校对未能完成。请重新生成或编辑后再保存。');
  const first=lesson.indexOf(replacement.original);if(first<0||lesson.indexOf(replacement.original,first+replacement.original.length)>=0)throw Error('学生资料中的数值或计算说明不完整，自动校对未能完成。请重新生成或编辑后再保存。');
  lesson=lesson.slice(0,first)+replacement.replacement+lesson.slice(first+replacement.original.length);
 }
 const corrected=JSON.stringify({...original,lesson});
 if(teachingOutputIssue(corrected,hits.length,mode,question))throw Error('学生资料中的数值或计算说明不完整，自动校对未能完成。请重新生成或编辑后再保存。');
 return {...repaired,text:corrected,inputTokens:result.inputTokens+repaired.inputTokens,outputTokens:result.outputTokens+repaired.outputTokens};
}

export async function requestTeachingAI(store:Store,user:User,courseId:number,model:Model,mode:TeachingMode,
 question:string,hits:DocumentHit[],messages:GrsaiMessage[],signal:AbortSignal,prepDraft?:PrepDraftContext,coverageScope?:TeachingCoverageScope,studyInsightData?:Record<string,unknown>,continuation?:TeachingContinuationContext,requestId?:string):Promise<GrsaiResult>{
 const connection=modelConnection(model);
 if(!connection||!courseIds(store,user).includes(courseId))throw Error('课程模型或授权不可用。');
 if(import.meta.env.DEV&&isLocalConnection(connection)){
  const result=await requestModelConnection(connection,model.name,'',messages,signal,true,undefined,4096);
  return repairLessonIntegrity(result,connection,model,mode,question,hits,signal);
 }
 const config=await courseAIConfig(model.id,signal);
 if(!studentModelReady(model,config)||!config)throw Error('平台模型未发布或配置已变更，请联系管理员。');
 const request=teachingRequestIdentity(user.id,courseId,mode,model,question,hits,config.revision,prepDraft,studyInsightData,continuation,requestId);
 let recentContext:unknown;
 try{const last=messages.at(-1),payload=last?.role==='user'?JSON.parse(last.content):undefined;if(Array.isArray(payload?.recentContext))recentContext=payload.recentContext.slice(-3)}catch{}
 const coverageMaterials=[...new Set(hits.map(hit=>hit.material))],input=JSON.stringify({question,mode,...(coverageScope?{coverageScope}:{}),...(mode==='学情分析'&&studyInsightData?{studyInsightData}:{}),sources:hits.map((h,i)=>({id:'D'+(i+1),material:coverageScope?'资料'+(coverageMaterials.indexOf(h.material)+1):h.material,section:h.label,text:h.excerpt})),
  ...(recentContext?{recentContext}:{}),
  ...(mode==='备课'&&prepDraft?.lessonDraft?{currentLessonDraft:prepDraft.lessonDraft.slice(0,20000),previousReview:prepDraft.review.slice(0,8000)}:{})});
 let result:GrsaiResult|undefined;
 for(let resume=0;resume<5&&!result;resume++){
  try{
   result=await courseAIGateway<GrsaiResult>('course-ai-teaching',{modelId:model.id,revision:config.revision,courseId,id:request.id,input,
    ...(import.meta.env.DEV?{localDemoCourseIds:courseIds(store,user)}:{})},signal);
  }catch(error){
   const resumable=error instanceof Error&&(error.message.includes('已自动保存续写进度')||error.message.includes('连接中断或超时'))&&!signal.aborted;
   if(!resumable)throw error;
   if(resume===4)throw Error('回复较长，续写进度已自动保存；请稍后再次发送相同问题，系统会接着补齐。');
   await waitForAutoContinuation(signal,500);
  }
 }
 if(!result)throw Error('长回复已自动保存，暂时未能完成续写；稍后重试会从保存进度继续。');
 try{if(request.scope)sessionStorage.removeItem(request.scope)}catch{}
 return repairLessonIntegrity(result,connection,model,mode,question,hits,signal);
}
