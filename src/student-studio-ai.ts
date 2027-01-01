import type {Store,User,Model} from './identity';
import type {GrsaiResult} from './grsai-client';
import {courseIds} from './identity';
import {courseAIGateway,courseAIAvailable} from './course-ai-gateway';
import {loadStudentAIConfig,selectedStudentModel,studentModelReady} from './student-ai-client';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {resolveModelRoute} from './model-routing';
import {modelPointRates} from './model-point-pricing';
import {spendablePoints} from './wallet-allocation';
import {generalRoute} from './general-conversation';
import {authorizeToken} from './token-accounting';
import {parseStudioCards,studioSystem,studioTextKinds,studioOutputTokens,studioCardsIssue} from '../shared/studio-format.mjs';
import {quizSources,parseAIQuiz} from './student-quiz-ai';
import type {StudentQuizType} from './student-quiz-ai';
import type {StudioKind,StudioOutput} from './studio-tasks';

export async function generateCourseCards(store:Store,user:User,courseId:number,mode:string,kind:StudioKind|'教案提纲',
 files:{name:string;assetId:string;sections:{label:string;text:string}[]}[],requestId:string,cardCount=6,avoidHeadings:string[]=[],extraInstructions=''){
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
 const system=studioSystem(kind,count,avoidHeadings)+(extraInstructions.trim()?`\n\n教师补充要求（需遵守，限 500 字）：\n${extraInstructions.trim().slice(0,500)}`:'');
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
 files:{name:string;assetId:string;sections:{label:string;text:string}[]}[],requestId:string,cardCount=6,avoidHeadings:string[]=[],extraInstructions=''):Promise<{output:StudioOutput;model:Model;result:GrsaiResult}>{
 if(kind==='自测题'||kind==='音频播客')throw Error('不支持的学习资源类型。');
 const {model,result,cards}=await generateCourseCards(store,user,courseId,mode,kind,files,requestId,cardCount,avoidHeadings,extraInstructions);
 return {model,result,output:{kind,cards}};
}

/** Generate a personal Studio resource from student-provided text without a course scope. */
export async function generateIndependentStudio(store:Store,user:User,kind:StudioKind,content:string,requestId:string,count=6,quizType:StudentQuizType='单选题'){
 const text=content.trim();if(text.length<4||text.length>12000)throw Error('请输入 4–12000 个字符的主题或学习内容。');
 if(!studioTextKinds.includes(kind)&&kind!=='自测题')throw Error('当前资源类型暂不支持个人生成。');
 const route=generalRoute(store,user,'生成个人学习资源：'+kind+'。'+text.slice(0,300),false);
 if(!route)throw Error('暂无可用于个人创作的通用模型，请联系管理员检查模型路由。');
 const authorization=authorizeToken(store,user,route.model.id,'个人学习资源创作','个人');
 if(!authorization)throw Error('当前模型或可用积分无法授权本次创作。');
 const files=[{name:'个人输入',assetId:'personal',sections:[{label:'个人提供内容',text}]}],sources=quizSources(files);
 if(!sources.length)throw Error('未能读取个人输入内容。');
 const targetCount=kind==='自测题'?Math.min(20,Math.max(1,count)):count;
 const system=kind==='自测题'
  ?'你是学习资源设计助手。根据学生提供的个人主题或学习内容生成恰好 '+targetCount+' 道'+quizType+'，适合自主学习。没有课程资料时可运用通用知识，但不要声称内容来自教材或课程。每题提供简明正确答案、解释和明确的资料依据；source 必须使用给定编号，evidence 必须摘录学生输入中的原文。'+(quizType==='多选题'?'每题提供四个选项和至少两个正确索引，只输出 correctAnswers 数组。':'每题提供四个选项，correct 为从 0 开始的索引。')+'只输出 JSON：{"questions":[{"question":"题干","options":["A","B","C","D"],'+(quizType==='多选题'?'"correctAnswers":[0,2]':'"correct":0')+',"explanation":"解释","source":"D1","evidence":"原文摘录"}]}。'
  :studioSystem(kind,targetCount);
 const input=JSON.stringify({question:'生成个人使用的'+kind,kind,...(kind==='自测题'?{count:targetCount,type:quizType}:kind==='记忆闪卡'?{cardCount:targetCount}:{}),sources});
 const messages=[{role:'user' as const,content:system+'\n\n请依据以下 JSON 输入生成结果：\n'+input}];
 const result=route.local&&import.meta.env?.DEV
  ?await requestModelConnection(route.connection,route.model.name,'',messages,new AbortController().signal,true)
  :await (async()=>{const available=await courseAIAvailable(new AbortController().signal),shared=available.configs.find(c=>studentModelReady(route.model,c));if(!shared)throw Error('平台尚未发布当前通用模型，请联系管理员检查模型配置。');return courseAIGateway<GrsaiResult>('general-ai-chat',{modelId:route.model.id,revision:shared.revision,id:requestId,messages})})();
 if(kind==='自测题'){
  const parsed=parseAIQuiz(result.text,targetCount,sources,undefined,quizType);
  if(!parsed)throw Error('个人自测题未通过格式或原文依据校验，请调整输入后重试。');
  const quiz=parsed.map(q=>({type:q.type,question:q.question,answer:q.type==='多选题'?q.correctAnswers.map(i=>q.options[i]).join('、'):q.options[q.correct],correctAnswers:q.correctAnswers.map(i=>q.options[i]),options:q.options,source:q.source,label:sources.find(s=>s.id===q.source)?.section||'个人提供内容',explanation:q.explanation,evidence:q.evidence}));
  return {authorization,model:route.model,result,output:{kind,focus:text.slice(0,120),cards:sources.map(s=>({heading:s.section,text:s.text,source:s.material,label:s.section})),quiz} satisfies StudioOutput};
 }
 const cards=parseStudioCards(result.text,sources,kind,targetCount);if(!cards){const issue=studioCardsIssue(result.text,sources,kind,targetCount);throw Error((issue==='format'?'个人学习资源未通过结构校验':'个人学习资源的内容或原文引用未通过校验')+'，请调整输入后重试。');}
 return {authorization,model:route.model,result,output:{kind,focus:text.slice(0,120),cards:cards.map(c=>({heading:c.heading,text:c.text,source:sources.find(s=>s.id===c.source)!.material,label:sources.find(s=>s.id===c.source)!.section,evidence:c.evidence,...(c.parent!==undefined?{parent:c.parent}:{})}))} satisfies StudioOutput};
}
