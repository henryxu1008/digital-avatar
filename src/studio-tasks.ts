import {isPersonalUser} from './personal-access.ts';
import type {Store,User,Course} from './identity.ts';
import {activeUser,courseIds,visibleCourseChats} from './identity.ts';
import type {DocumentSection} from './course-file-meta.ts';
import {debitParts} from './wallet-allocation.ts';
import {modelPointRates} from './model-point-pricing.ts';
import {validQuizCount} from './quiz-counts.ts';
import type {QuizCount} from './quiz-counts.ts';
import {roundPoints,emptyPersonal} from './identity.ts';
import type {GrsaiResult} from './grsai-client';
import type {LearningArtifact} from './learning-artifacts.ts';
export const studioKinds=['自测题','记忆闪卡','思维导图','课件PPT','音频播客','知识信息图','知识卡片与学习笔记'] as const;
export type StudioKind=typeof studioKinds[number];
export type StudioQuizType='单选题'|'多选题'|'判断题';
export type StudioOutput={kind:StudioKind;focus?:string;cards:{heading:string;text:string;source:string;label:string;evidence?:string;parent?:number|null}[];quiz?:{type?:StudioQuizType;question:string;answer:string;correctAnswers?:string[];options:string[];source:string;label:string;explanation?:string;evidence?:string}[]};
export type StudioTask={id:string;batchId:string;courseId?:number;courseName:string;kind:StudioKind;mode:string;materials:string[];versions:Record<string,string>;template:'本地原文学习模板'|'课程资料与模型';templateVersion:1;goal:string;difficulty:'基础'|'进阶'|'综合';createdAt:string;status:'待生成'|'生成中'|'已完成'|'失败';error?:string;artifactId?:string;attempts:number;startedAt?:string;finishedAt?:string;chatTurnIds?:number[];quizCount?:QuizCount;quizType?:StudioQuizType;cardCount?:number;avoidQuestion?:string;partialQuiz?:StudioOutput['quiz'];partialCards?:StudioOutput['cards'];personalContent?:string};
type Source={name:string;assetId:string;sections:DocumentSection[]};
const modes=['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'];
const owner=(s:Store,u:User)=>{const a=activeUser(s,u.id);return isPersonalUser(a)?a:undefined};
function authorized(s:Store,u:User,t:StudioTask){const a=owner(s,u);if(!a)return false;if(t.personalContent)return !t.courseId&&t.personalContent.length>=4&&t.personalContent.length<=12000;const c=s.courses.find(c=>c.id===t.courseId);return !!c&&courseIds(s,a).includes(c.id)&&t.materials.every(m=>c.materials.includes(m)&&c.materialAssets?.[m]?.id===t.versions[m])}
export function studioTasksFor(s:Store,u:User){const a=owner(s,u);return a?(s.personal[a.id]?.studioTasks||[]).filter(t=>authorized(s,a,t)):[]}
export function createStudioTasks(s:Store,u:User,input:{courseId:number;kinds:StudioKind[];materials:string[];mode:string;goal:string;difficulty:StudioTask['difficulty'];batchId:string;quizCount?:QuizCount;quizType?:StudioQuizType;cardCount?:number;avoidQuestion?:string}):Store{
 const a=owner(s,u),c=s.courses.find(c=>c.id===input.courseId),p=a&&s.personal[a.id];if(!a||!p||!c||!courseIds(s,a).includes(c.id)||!input.batchId||!modes.includes(input.mode)||!['基础','进阶','综合'].includes(input.difficulty)||input.goal.length>300||(input.quizCount!==undefined&&!validQuizCount(input.quizCount))||(input.quizType!==undefined&&!['单选题','多选题','判断题'].includes(input.quizType))||(input.cardCount!==undefined&&(!Number.isSafeInteger(input.cardCount)||input.cardCount<1||input.cardCount>20)))return s;
 const kinds=[...new Set(input.kinds)],materials=[...new Set(input.materials)];if(!kinds.length||kinds.some(k=>!studioKinds.includes(k))||!materials.length||materials.some(m=>!c.materials.includes(m)||!c.materialAssets?.[m]))return s;
 const existing=p.studioTasks||[];if(existing.some(t=>t.batchId===input.batchId))return s;
 const versions=Object.fromEntries(materials.map(m=>[m,c.materialAssets![m].id]));
 // Only link actual authorized turns whose selected sources belong to this generation scope.
 const chatTurnIds=visibleCourseChats(s,a,c.id).filter(m=>m.sources.every(name=>materials.includes(name))).map(m=>m.time);
 const tasks:StudioTask[]=kinds.map(kind=>({id:crypto.randomUUID(),batchId:input.batchId,courseId:c.id,courseName:c.name,kind,mode:input.mode,materials,versions,goal:input.goal.trim(),difficulty:input.difficulty,template:'课程资料与模型',templateVersion:1,createdAt:new Date().toISOString(),status:'待生成',attempts:0,chatTurnIds,...(kind==='自测题'?{quizCount:input.quizCount||5,quizType:input.quizType||'单选题',...(input.avoidQuestion?.trim()?{avoidQuestion:input.avoidQuestion.trim().slice(0,500)}:{})}:kind==='记忆闪卡'?{cardCount:input.cardCount||6}: {})}));
 return {...s,personal:{...s.personal,[a.id]:{...p,studioTasks:[...tasks,...existing]}}}
}
export function createPersonalStudioTask(s:Store,u:User,input:{kind:StudioKind;content:string;mode:string;batchId:string;quizCount?:QuizCount;quizType?:StudioQuizType;cardCount?:number}):Store{
 const a=owner(s,u),p=a&&s.personal[a.id],content=input.content.trim();if(!a||!p||content.length<4||content.length>12000||!input.batchId||(!modes.includes(input.mode)&&input.mode!=='自由创作')||!studioKinds.includes(input.kind)||(input.quizCount!==undefined&&!validQuizCount(input.quizCount))||(input.quizType!==undefined&&!['单选题','多选题','判断题'].includes(input.quizType))||(input.cardCount!==undefined&&(!Number.isSafeInteger(input.cardCount)||input.cardCount<1||input.cardCount>20))||(input.kind==='音频播客'))return s;
 const task:StudioTask={id:crypto.randomUUID(),batchId:input.batchId,courseName:'个人使用',kind:input.kind,mode:input.mode,materials:['个人输入'],versions:{},template:'课程资料与模型',templateVersion:1,goal:content.slice(0,300),difficulty:'基础',createdAt:new Date().toISOString(),status:'待生成',attempts:0,personalContent:content,...(input.kind==='自测题'?{quizCount:input.quizCount||5,quizType:input.quizType||'单选题'}:input.kind==='记忆闪卡'?{cardCount:input.cardCount||6}:{})};
 return {...s,personal:{...s.personal,[a.id]:{...p,studioTasks:[task,...(p.studioTasks||[])]}}};
}
export function studioTaskChats(s:Store,u:User,id:string){const t=studioTasksFor(s,u).find(t=>t.id===id);return t?.courseId?visibleCourseChats(s,u,t.courseId).filter(m=>t.chatTurnIds?.includes(m.time)):[]}
export function studioRetryAllowed(t:StudioTask){return t.status==='失败'&&t.kind!=='音频播客'&&!/没有可提取文本|文本不足以构造|原文不可用或已变更|资料已变更/.test(t.error||'')}
export function startStudioTask(s:Store,u:User,id:string):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id);if(!a||!t||!['待生成','失败'].includes(t.status))return s;const p=s.personal[a.id];return {...s,personal:{...s.personal,[a.id]:{...p,studioTasks:(p.studioTasks||[]).map(x=>x.id===id?{...x,status:'生成中',error:undefined,startedAt:new Date().toISOString(),finishedAt:undefined,attempts:x.attempts+1}:x)}}}
}
export function failStudioTask(s:Store,u:User,id:string,error:string):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id);if(!a||!t||t.status!=='生成中')return s;const p=s.personal[a.id];return {...s,personal:{...s.personal,[a.id]:{...p,studioTasks:(p.studioTasks||[]).map(x=>x.id===id?{...x,status:'失败',finishedAt:new Date().toISOString(),error:error.slice(0,500)}:x)}}}
}
export function deriveStudioOutput(t:StudioTask,sources:Source[]):StudioOutput{
 if(t.kind==='音频播客')throw Error('音频播客需要正式语音合成服务，当前不可生成音频文件。');
 if(sources.length!==t.materials.length||t.materials.some(m=>!sources.some(x=>x.name===m&&x.assetId===t.versions[m])))throw Error('部分学习来源原文不可用或已变更。');
 const perSource=sources.map(s=>s.sections.flatMap(section=>section.text.split(/\n+/).map(x=>x.trim()).filter(x=>x.length>=8).slice(0,3).map(block=>({heading:block.slice(0,24)+(block.length>24?'…':''),text:block.slice(0,1000),source:s.name,label:section.label}))).slice(0,12));
 const cards:StudioOutput['cards']=[];for(let i=0;i<12&&cards.length<12;i++)for(const rows of perSource)if(rows[i]&&cards.length<12)cards.push(rows[i]);
 if(!cards.length)throw Error('选定资料没有可提取文本，可能是扫描件或图片型文档。');
 const output:StudioOutput={kind:t.kind,cards};
 if(t.kind==='自测题'){
  output.quiz=cards.slice(0,6).map((c,i)=>{const text=c.text.trim(),words=text.match(/[\u3400-\u9fff]{2,6}|[A-Za-z]{4,}/g)||[];const answer=words.find(w=>w.length>=2);if(!answer)return undefined;const question=text.replace(answer,'____'),other=[...new Set(cards.flatMap(x=>x.text.match(/[\u3400-\u9fff]{2,6}|[A-Za-z]{4,}/g)||[]))].filter(x=>x!==answer&&!question.includes(x)).slice(0,3);return {type:'单选题' as const,question:'根据原文填空：'+question,answer,options:[answer,...(other.length?other:['原文未提供该信息'])].sort((a,b)=>a.localeCompare(b)),source:c.source,label:c.label}}).filter((v):v is NonNullable<typeof v>=>!!v);
  if(!output.quiz.length)throw Error('资料文本不足以构造原文填空题。');
 }
 return output;
}
export function completeStudioTask(s:Store,u:User,id:string,output:StudioOutput):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id);if(!a||!t||t.status!=='生成中'||output.kind!==t.kind||!output.cards.length||output.cards.some(c=>!t.materials.includes(c.source)))return s;
 const p=s.personal[a.id],artifactId=crypto.randomUUID(),createdAt=new Date().toISOString();
 const label=t.kind==='知识卡片与学习笔记'?'知识卡片':t.kind;
 const item:LearningArtifact={id:artifactId,kind:t.kind,sourceId:t.id,title:t.personalContent?'个人学习 · '+label+(t.kind==='自测题'&&t.goal?' · '+t.goal:''):(t.batchId.startsWith('demo-artifact-v1-')?'【演示】大语言模型学习':t.courseName)+' · '+label+(t.kind==='自测题'&&t.goal?' · '+t.goal:''),content:output.cards.map(c=>c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n'),...(t.courseId?{courseId:t.courseId,courseName:t.courseName}:{}),materials:t.personalContent?[]:t.materials,createdAt,studio:output,...(!t.personalContent?{sourceVersions:t.versions}:{}),taskId:t.id};
 return {...s,personal:{...s.personal,[a.id]:{...p,learningArtifacts:[item,...(p.learningArtifacts||[])],studioTasks:(p.studioTasks||[]).map(x=>x.id===id?{...x,status:'已完成',finishedAt:createdAt,artifactId,partialQuiz:undefined,partialCards:undefined}:x)}}};
}
export function studioArtifactAuthorized(s:Store,u:User,a:LearningArtifact){if(!a.taskId)return true;const t=studioTasksFor(s,u).find(t=>t.id===a.taskId);return !!t&&t.status==='已完成'&&t.artifactId===a.id}

export function updateStudioProgress(s:Store,u:User,id:string,progress:{answers?:Record<number,string>;mastered?:number[];partial?:boolean}):Store{
 const a=owner(s,u),p=a&&s.personal[a.id],item=p?.learningArtifacts?.find(x=>x.id===id);if(!a||!p||!item?.studio||!studioArtifactAuthorized(s,a,item))return s;
 const submitted=Object.fromEntries(Object.entries(progress.answers||item.studyProgress?.answers||{}).filter(([i,v])=>{const q=item.studio!.quiz?.[Number(i)];if(!q)return false;if((q.type||'单选题')!=='多选题')return q.options.includes(v);try{const values=JSON.parse(v);return Array.isArray(values)&&values.length>=2&&values.every(value=>typeof value==='string'&&q.options.includes(value))}catch{return false}}));
 const now=new Date().toISOString(),previous=item.studyProgress,history=[...(previous?.quizHistory||[])];
 const answers=progress.partial&&progress.answers?{...(previous?.answers||{}),...submitted}:submitted;
 if(progress.answers&&item.studio.kind==='自测题'&&Object.keys(answers).length){if(!history.length&&previous?.updatedAt&&Object.keys(previous.answers).length)history.push({id:crypto.randomUUID(),answers:previous.answers,createdAt:previous.updatedAt});history.push({id:crypto.randomUUID(),answers:submitted,createdAt:now})}
 const mastered=[...new Set(progress.mastered||item.studyProgress?.mastered||[])].filter(i=>Number.isInteger(i)&&i>=0&&i<item.studio!.cards.length);
 return {...s,personal:{...s.personal,[a.id]:{...p,learningArtifacts:(p.learningArtifacts||[]).map(x=>x.id===id?{...x,studyProgress:{answers,mastered,updatedAt:now,quizHistory:history}}:x)}}};
}

export function completeAIStudioQuiz(s:Store,u:User,id:string,output:StudioOutput,modelId:number,result:GrsaiResult):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id),model=s.models.find(m=>m.id===modelId&&m.enabled);
 if(!a||!t||t.kind!=='自测题'||t.status!=='生成中'||!model||!output.quiz?.length||output.quiz.length!==(t.quizCount||5)||
  output.quiz.some(q=>!q.explanation||!t.materials.includes(q.source)||(q.type||'单选题')!==(t.quizType||'单选题')))return s;
 const rates=modelPointRates(s,modelId),p=s.personal[a.id]||emptyPersonal();
 if(!rates||![result.inputTokens,result.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||result.inputTokens+result.outputTokens<=0)return s;
 const points=roundPoints((result.inputTokens*Number(rates.inputRate)+result.outputTokens*Number(rates.outputRate))/1000);
 const parts=debitParts(p.ledger,points);if(!Number.isFinite(points)||points<=0||p.points<points||!parts)return s;
 const next=completeStudioTask(s,a,id,{...output,...(t.goal?{focus:t.goal}:{})});if(next===s)return s;
 const time=Math.max(Date.now(),...p.ledger.map(l=>l.id+1));
 return {...next,tokenUsage:[{id:'studio-quiz-'+id,userId:a.id,modelId,modelName:result.model,scene:t.mode,inputTokens:result.inputTokens,outputTokens:result.outputTokens,...rates,points,time:new Date(time).toISOString(),account:'个人'},...(next.tokenUsage||[])],
  personal:{...next.personal,[a.id]:{...next.personal[a.id],points:roundPoints(p.points-points),ledger:[{id:time,amount:-points,reason:'AI 自测题 · '+t.courseName,courseId:t.courseId,walletParts:parts},...p.ledger],studioTasks:(next.personal[a.id].studioTasks||[]).map(x=>x.id===id?{...x,partialQuiz:undefined}:x)}}};
}

/** Persist and settle a successfully generated question before requesting the next one. */
export function recordAIStudioQuizBatch(s:Store,u:User,id:string,question:NonNullable<StudioOutput['quiz']>[number]|undefined,modelId:number,result:GrsaiResult):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id),model=s.models.find(m=>m.id===modelId&&m.enabled);
 if(!a||!t||t.kind!=='自测题'||t.status!=='生成中'||!model||
  question&&(!question.question.trim()||!question.explanation?.trim()||!t.materials.includes(question.source)||(question.type||'单选题')!==(t.quizType||'单选题'))||
  ![result.inputTokens,result.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||result.inputTokens+result.outputTokens<=0)return s;
 const rates=modelPointRates(s,modelId),p=s.personal[a.id]||emptyPersonal();if(!rates)return s;
 const points=roundPoints((result.inputTokens*Number(rates.inputRate)+result.outputTokens*Number(rates.outputRate))/1000);
 const parts=debitParts(p.ledger,points);if(!Number.isFinite(points)||points<=0||p.points<points||!parts)return s;
 const quiz=[...(t.partialQuiz||[])];
 if(question){const key=question.question.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');if(quiz.some(q=>q.question.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')===key))return s;quiz.push(question)}
 const time=Math.max(Date.now(),...p.ledger.map(l=>l.id+1));
 return {...s,tokenUsage:[{id:'studio-quiz-batch-'+id+'-'+crypto.randomUUID(),userId:a.id,modelId,modelName:result.model,scene:t.mode,inputTokens:result.inputTokens,outputTokens:result.outputTokens,...rates,points,time:new Date(time).toISOString(),account:'个人'},...(s.tokenUsage||[])],
  personal:{...s.personal,[a.id]:{...p,points:roundPoints(p.points-points),ledger:[{id:time,amount:-points,reason:'AI 自测题分批生成 · '+t.courseName,courseId:t.courseId,walletParts:parts},...p.ledger],studioTasks:(p.studioTasks||[]).map(x=>x.id===id?{...x,partialQuiz:quiz}:x)}}};
}

export function completeAIStudioCards(s:Store,u:User,id:string,output:StudioOutput,modelId:number,result:GrsaiResult):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id),model=s.models.find(m=>m.id===modelId&&m.enabled);
 if(!a||!t||t.kind==='自测题'||t.kind==='音频播客'||t.status!=='生成中'||!model||
  output.cards.length<4||output.cards.some(c=>!c.evidence||!t.materials.includes(c.source)))return s;
 const rates=modelPointRates(s,modelId),p=s.personal[a.id];
 if(!rates||![result.inputTokens,result.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||result.inputTokens+result.outputTokens<=0)return s;
 const points=roundPoints((result.inputTokens*Number(rates.inputRate)+result.outputTokens*Number(rates.outputRate))/1000);
 const parts=debitParts(p.ledger,points);if(!Number.isFinite(points)||points<=0||p.points<points||!parts)return s;
 const next=completeStudioTask(s,a,id,output);if(next===s)return s;
 const time=Math.max(Date.now(),...p.ledger.map(l=>l.id+1));
 return {...next,tokenUsage:[{id:'studio-cards-'+id,userId:a.id,modelId,modelName:result.model,scene:t.mode,inputTokens:result.inputTokens,outputTokens:result.outputTokens,...rates,points,time:new Date(time).toISOString(),account:'个人'},...(next.tokenUsage||[])],
  personal:{...next.personal,[a.id]:{...next.personal[a.id],points:roundPoints(p.points-points),ledger:[{id:time,amount:-points,reason:'AI '+t.kind+' · '+t.courseName,courseId:t.courseId,walletParts:parts},...p.ledger]}}};
}

/** Persist and settle each flashcard before requesting the next one. */
export function aiStudioCardBatchError(s:Store,u:User,id:string,card:StudioOutput['cards'][number]|undefined,modelId:number,result:GrsaiResult):string{
 const a=owner(s,u);if(!a)return '当前账号不可保存个人学习产物，请重新登录后重试。';
 const rawTask=(s.personal[a.id]?.studioTasks||[]).find(x=>x.id===id);
 if(!rawTask)return '生成任务已不存在，请刷新学习产物页面后重试。';
  if(rawTask.personalContent)return '个人生成任务不使用课程资料批次校验。';
  const courseId=rawTask.courseId;if(!courseId)return '课程任务缺少课程信息，请重新创建闪卡。';
  const c=s.courses.find(x=>x.id===courseId);
  if(!c||!courseIds(s,a).includes(courseId)||rawTask.materials.some(m=>!c.materials.includes(m)||c.materialAssets?.[m]?.id!==rawTask.versions[m]))return '课程或资料授权已变化，请重新选择资料创建闪卡。';
 if(rawTask.status!=='生成中')return '闪卡任务状态已变化，请刷新后再重试。';
 if(rawTask.kind!=='记忆闪卡')return '任务类型已变化，请重新创建闪卡。';
 if(!s.models.some(m=>m.id===modelId&&m.enabled))return '生成所用模型已停用或不存在，请联系管理员同步模型配置。';
 if(card&&(!card.heading.trim()||!card.text.trim()||!card.evidence?.trim()||!rawTask.materials.includes(card.source)))return '模型返回的闪卡内容或资料出处无效，请重试生成本张。';
 if(![result.inputTokens,result.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||result.inputTokens+result.outputTokens<=0)return '模型未返回有效 Token 用量，本张未能入账保存，请重试。';
 const rates=modelPointRates(s,modelId);if(!rates)return '当前模型缺少积分费率配置，请联系管理员检查模型设置。';
 const points=roundPoints((result.inputTokens*Number(rates.inputRate)+result.outputTokens*Number(rates.outputRate))/1000);
 const p=s.personal[a.id]||emptyPersonal();
 if(!Number.isFinite(points)||points<=0)return '本次模型用量未能换算为有效积分，请联系管理员检查模型费率。';
 if(p.points<points||!debitParts(p.ledger,points))return `个人积分不足以保存本张闪卡（需要 ${points.toFixed(4)} 分，当前 ${p.points.toFixed(4)} 分）。`;
 const key=card?.heading.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
 if(key&&(rawTask.partialCards||[]).some(x=>x.heading.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')===key))return '模型重复生成了已有闪卡，本张未重复保存。';
 return '';
}
export function recordAIStudioCardBatch(s:Store,u:User,id:string,card:StudioOutput['cards'][number]|undefined,modelId:number,result:GrsaiResult):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id),model=s.models.find(m=>m.id===modelId&&m.enabled);
 if(!a||!t||t.kind!=='记忆闪卡'||t.status!=='生成中'||!model||
  card&&(!card.heading.trim()||!card.text.trim()||!card.evidence?.trim()||!t.materials.includes(card.source))||
  ![result.inputTokens,result.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||result.inputTokens+result.outputTokens<=0)return s;
 const rates=modelPointRates(s,modelId),p=s.personal[a.id]||emptyPersonal();if(!rates)return s;
 const points=roundPoints((result.inputTokens*Number(rates.inputRate)+result.outputTokens*Number(rates.outputRate))/1000);
 const parts=debitParts(p.ledger,points);if(!Number.isFinite(points)||points<=0||p.points<points||!parts)return s;
 const cards=[...(t.partialCards||[])];
 if(card){const key=card.heading.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');if(cards.some(c=>c.heading.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')===key))return s;cards.push(card)}
 const time=Math.max(Date.now(),...p.ledger.map(l=>l.id+1));
 return {...s,tokenUsage:[{id:'studio-card-batch-'+id+'-'+crypto.randomUUID(),userId:a.id,modelId,modelName:result.model,scene:t.mode,inputTokens:result.inputTokens,outputTokens:result.outputTokens,...rates,points,time:new Date(time).toISOString(),account:'个人'},...(s.tokenUsage||[])],
  personal:{...s.personal,[a.id]:{...p,points:roundPoints(p.points-points),ledger:[{id:time,amount:-points,reason:'AI 记忆闪卡分批生成 · '+t.courseName,courseId:t.courseId,walletParts:parts},...p.ledger],studioTasks:(p.studioTasks||[]).map(x=>x.id===id?{...x,partialCards:cards}:x)}}};
}

/** Delete a personal generation record and its own generated artifact. Running requests cannot be recalled. */
export function deleteStudioTask(s:Store,u:User,id:string):Store{
 const actor=owner(s,u),task=studioTasksFor(s,u).find(t=>t.id===id);
 if(!actor||!task||task.status==='生成中')return s;
 const personal=s.personal[actor.id];if(!personal)return s;
 return {...s,personal:{...s.personal,[actor.id]:{...personal,
  studioTasks:(personal.studioTasks||[]).filter(t=>t.id!==id),
  learningArtifacts:(personal.learningArtifacts||[]).filter(a=>!(a.id===task.artifactId&&a.taskId===id))
 }}};
}
