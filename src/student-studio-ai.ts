import type {Store,User,Model} from './identity';
import {tokenUsageUnits} from '../shared/token-points.mjs';
import type {GrsaiResult} from './grsai-client';
import {courseIds} from './identity';
import {courseAIGateway} from './course-ai-gateway';
import {remoteAccountCredits} from './account-credits-client';
import {loadStudentAIConfig,selectedStudentModel} from './student-ai-client';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {resolveModelRoute} from './model-routing';
import {modelPointRates} from './model-point-pricing';
import {spendablePoints} from './wallet-allocation';
import {parseStudioCards,studioSystem,studioTextKinds,studioOutputTokens,studioCardsIssue} from '../shared/studio-format.mjs';
import type {prepareOutline} from './studio-outline-input';
import {outlinePrompt,readOutlineResult} from '../shared/studio-outline.mjs';
import {quizSources} from './student-quiz-ai';
import type {StudioKind,StudioOutput} from './studio-tasks';

import {generalRoute} from './general-conversation';
import {authorizeToken} from './token-accounting';
import {contentBlocked} from './content-safety';
import {isPersonalStudioRole,personalSpec,type PersonalSpec} from '../shared/personal-studio.ts';
import {personalPrompt,personalInput,personalOutputLimit,readPersonalOutput} from '../shared/personal-studio-format.mjs';

// Browser demo is deliberately limited to the development loopback connector.
// Campus paid work always uses the authenticated, recoverable school ledger.
export async function generateLocalPersonalStudio(store:Store,user:User,spec:PersonalSpec,signal:AbortSignal){
 personalSpec.parse(spec);
 if(store.school||!isPersonalStudioRole(user.role)||!import.meta.env?.DEV||contentBlocked(store,spec.content,'对话输入'))throw Error('请登录学校账号后生成个人学习资源。');
 const route=generalRoute(store,user,spec.content,false);
 if(!route?.local)throw Error('本地演示仅使用本机模型；请登录学校账号使用平台模型。');
 const auth=authorizeToken(store,user,route.model.id,'个人创作','个人');
 if(!auth)throw Error('模型或积分暂不可用。');
 const result=await requestModelConnection(route.connection,route.model.name,'',[
  {role:'system',content:personalPrompt(spec)},{role:'user',content:JSON.stringify(personalInput(spec))}],signal,true,undefined,personalOutputLimit(spec));
 const output=readPersonalOutput(spec,result.text);
 if(!output)throw Error('模型返回的学习资源未通过内容校验。');
 return {auth,result,output};
}
export async function studioModel(store:Store,user:User,courseId:number,mode:string,signal:AbortSignal){
 const scene=mode as '课后复习';
 const route=resolveModelRoute(store,user,scene,courseId,true);
 const routed=store.models.find(m=>m.id===route.modelId);
 if(route.error||!routed)throw Error('暂无可用课程模型，请联系管理员。');
 const local=!!import.meta.env?.DEV&&!store.school&&isLocalConnection(modelConnection(routed));
 const shared=local?null:await loadStudentAIConfig(store,user,scene,courseId,signal);
 const model=local?routed:selectedStudentModel(store,user,scene,courseId,shared);
 if(!model||(!local&&!shared))throw Error('课程模型服务未启用或配置已更新，请联系管理员。');
 const connection=modelConnection(model),rates=modelPointRates(store,model.id);
 if(!connection||!rates)throw Error('模型接口或积分费率未配置。');
 return {model,connection,rates,local,shared};
}

// Batch resources always go through the checkpointed runner.
export async function generateStudentStudio(store:Store,user:User,courseId:number,mode:string,kind:StudioKind,
 files:Parameters<typeof quizSources>[0],requestId:string,signal:AbortSignal,beforeSend:()=>Promise<void>,
 plan?:Awaited<ReturnType<typeof prepareOutline>>,configuration?:Awaited<ReturnType<typeof studioModel>>):Promise<{output:StudioOutput;model:Model;result:GrsaiResult}>{
 if(kind==='自测题'||kind==='记忆闪卡'||!studioTextKinds.includes(kind))throw Error('不支持的学习资源类型。');
 const course=store.courses.find(c=>c.id===courseId),personal=store.personal[user.id];
 if(!course||!personal||!courseIds(store,user).includes(courseId)||files.some(f=>course.materialAssets?.[f.name]?.id!==f.assetId))
  throw Error('课程资料授权已变更。');
 if(plan&&plan.input.kind!==kind)throw Error('知识大纲与学习资源类型不一致。');
 const sources=plan?.input.sources??quizSources(files);
 if(!sources.length)throw Error('所选资料没有可用文本。');
 const {model,connection,rates,local,shared}=configuration??await studioModel(store,user,courseId,mode,signal);
 const input=JSON.stringify(plan?.input??{question:'生成'+kind,kind,sources});
 const outputLimit=studioOutputTokens(kind);
 const system=plan?outlinePrompt(plan.input):studioSystem(kind);
 const estimate=tokenUsageUnits(rates,new TextEncoder().encode(input+system).length+256,outputLimit)/10000;
 if(!remoteAccountCredits&&Math.min(personal.points,spendablePoints(personal.ledger,courseId))<estimate)throw Error('积分不足以预留本次生成费用。');
 if(local)await beforeSend();
 const result=local?await requestModelConnection(connection,model.name,'',[{role:'system',content:system},{role:'user',content:input}],signal,true,undefined,outputLimit):
  await courseAIGateway<GrsaiResult>('course-ai-studio',{modelId:model.id,revision:shared!.revision,courseId,id:requestId,input,
   ...(import.meta.env.DEV?{localDemoCourseIds:courseIds(store,user)}:{})},signal,{beforeSend});
 if(plan){
  const parsed=readOutlineResult(plan.input,result.text);
  if(!parsed.output)throw Error(parsed.issue+'，请重试。');
  return {model,result,output:{...parsed.output,sourceDigest:plan.sourceDigest,coverage:plan.courseIndex?{...plan.coverage,courseIndex:plan.courseIndex}:plan.coverage}};
 }
 const cards=parseStudioCards(result.text,sources,kind);
 if(!cards){
  const issue=studioCardsIssue(result.text,sources,kind);
  const reasons:Record<string,string>={format:'模型返回格式未识别','card-count':'模型返回的卡片数量有误',heading:'有卡片缺少标题',
   'card-text':'有卡片缺少正文',evidence:'无法从所选资料中关联原文依据','evidence-source-mismatch':'资料编号与所选资料不匹配','duplicate-heading':'模型返回了重复标题'};
  throw Error((reasons[issue||'']||'模型返回内容校验未通过')+'，请重试。');
 }
 return {model,result,output:{kind,cards:cards.map(c=>{
  const source=sources.find(x=>x.id===c.source)!;
  return {...c,source:source.material,label:source.section};
 })}};
}
