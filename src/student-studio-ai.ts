import type {Store,User,Model} from './identity';
import type {GrsaiResult} from './grsai-client';
import {courseIds} from './identity';
import {courseAIGateway} from './course-ai-gateway';
import {loadStudentAIConfig,selectedStudentModel} from './student-ai-client';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {resolveModelRoute} from './model-routing';
import {modelPointRates} from './model-point-pricing';
import {spendablePoints} from './wallet-allocation';
import {parseStudioCards,studioSystem,studioTextKinds,studioOutputTokens,studioCardsIssue} from '../shared/studio-format.mjs';
import {quizSources} from './student-quiz-ai';
import type {StudioKind,StudioOutput} from './studio-tasks';

export async function generateCourseCards(store:Store,user:User,courseId:number,mode:string,kind:StudioKind|'教案提纲',
 files:{name:string;assetId:string;sections:{label:string;text:string}[]}[],requestId:string,cardCount=6,avoidHeadings:string[]=[]){
 if(!studioTextKinds.includes(kind))throw Error('不支持的学习资源类型。');
 const course=store.courses.find(c=>c.id===courseId),personal=store.personal[user.id];
 if(!course||!personal||!courseIds(store,user).includes(courseId)||files.some(f=>course.materialAssets?.[f.name]?.id!==f.assetId))throw Error('课程资料授权已变更。');
 const allSources=quizSources(files);if(!allSources.length)throw Error('所选资料没有可用文本。');
 // Flashcards need less context than a full study guide; keep the prompt focused
 // while preserving evidence-linked source ids for validation.
 const sources=kind==='记忆闪卡'?allSources.slice(0,6):allSources;
 const route=resolveModelRoute(store,user,mode as '课后复习',courseId,true);
 const routed=store.models.find(m=>m.id===route.modelId);if(route.error||!routed)throw Error('暂无可用课程模型，请联系管理员。');
 const local=!!import.meta.env?.DEV&&isLocalConnection(modelConnection(routed));
 const shared=local?null:await loadStudentAIConfig(store,user,mode as '课后复习',courseId,new AbortController().signal);
 const model=local?routed:selectedStudentModel(store,user,mode as '课后复习',courseId,shared);
 if(!model||(!local&&!shared))throw Error('课程模型服务未启用。');
 const connection=modelConnection(model),rates=modelPointRates(store,model.id);if(!connection||!rates)throw Error('模型接口或积分费率未配置。');
 const count=kind==='记忆闪卡'?cardCount:undefined;
 const input=JSON.stringify({question:'生成'+kind,kind,...(count?{cardCount:count}:{}),sources});
 const outputLimit=studioOutputTokens(kind,count||6);
 const system=studioSystem(kind,count,avoidHeadings);
 const estimate=((new TextEncoder().encode(input+system).length+256)*Number(rates.inputRate)+outputLimit*Number(rates.outputRate))/1000;
 if(Math.min(personal.points,spendablePoints(personal.ledger,courseId))<estimate)throw Error('积分不足以预留本次生成费用。');
 const result=local?await requestModelConnection(connection,model.name,'',[{role:'system',content:system},{role:'user',content:input}],undefined,true,undefined,outputLimit):
  await courseAIGateway<GrsaiResult>('course-ai-studio',{modelId:model.id,revision:shared!.revision,courseId,id:requestId,input,
   ...(import.meta.env.DEV?{localDemoCourseIds:courseIds(store,user)}:{})});
 const cards=parseStudioCards(result.text,sources,kind,count);if(!cards){
  const issue=studioCardsIssue(result.text,sources,kind,count),reason:Record<string,string>={format:'模型返回格式未识别', 'card-count':`模型返回闪卡数量与所选的 ${count} 张不一致`,heading:'有闪卡缺少问题标题', 'card-text':'有闪卡缺少答案内容',evidence:'无法从所选资料中关联原文依据','evidence-source-mismatch':'闪卡资料编号与所选资料不匹配','duplicate-heading':'模型返回了重复问题'};
  throw Error((reason[issue||'']||'模型返回内容校验未通过')+'，请重试。');
 }
 return {model,result,cards:cards.map(c=>{const s=sources.find(x=>x.id===c.source)!;return {heading:c.heading,text:c.text,source:s.material,label:s.section,evidence:c.evidence,parent:c.parent}})};
}
export async function generateStudentStudio(store:Store,user:User,courseId:number,mode:string,kind:StudioKind,
 files:{name:string;assetId:string;sections:{label:string;text:string}[]}[],requestId:string,cardCount=6,avoidHeadings:string[]=[]):Promise<{output:StudioOutput;model:Model;result:GrsaiResult}>{
 if(kind==='自测题'||kind==='音频播客')throw Error('不支持的学习资源类型。');
 const {model,result,cards}=await generateCourseCards(store,user,courseId,mode,kind,files,requestId,cardCount,avoidHeadings);
 return {model,result,output:{kind,cards}};
}
