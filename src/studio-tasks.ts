import {studioAnswered} from './student-quiz-ai.ts';
import type {StudentQuizType} from '../shared/studio-batch.mjs';
import type {OutlineNode,OutlineSlide,OutlineTopic} from '../shared/studio-outline.mjs';
import type {OutlineCoverage} from './studio-outline-sources.ts';
import {isOutlineKind,matchesOutlinePlan,outlineScope,outlineText} from './studio-outline.ts';
import {prependLedger} from './ledger-index.ts';
import {randomId} from './random-id.ts';
import {isPersonalUser} from './personal-access.ts';
import type {Store,User} from './identity.ts';
import {artifactCardCount} from './learning-summary.ts';
import {nextLedgerId,activeUser,courseIds,visibleCourseChats} from './identity.ts';
import type {DocumentSection} from './course-file-meta.ts';
import {debitParts} from './wallet-allocation.ts';
import {modelPointRates,validModelPointRates} from './model-point-pricing.ts';
import {validQuizCount} from './quiz-counts.ts';
import type {QuizCount} from './quiz-counts.ts';
import {roundPoints} from './identity.ts';
import {courseUsageUnits,isCardDeckPlan,hasStudioSourceRefs,type StudioSourceRef,type StudioEvent} from '../shared/studio-batch.mjs';
import {matchesTokenReceipt} from '../shared/token-points.mjs';
import type {GrsaiResult} from './grsai-client';
import type {LearningArtifact} from './learning-artifacts.ts';
export const studioKinds=['自测题','记忆闪卡','思维导图','课件PPT','音频播客','知识信息图','知识卡片与学习笔记'] as const;
export const studioKindLabel=(kind:string)=>kind==='知识卡片与学习笔记'?'知识卡片':kind;
export type StudioKind=typeof studioKinds[number];
export type StudioOutput={kind:StudioKind;teaching?:import('../shared/studio-lesson.mjs').LessonNotes;semantic?:import('../shared/studio-course.mjs').SemanticPair[];focus?:string;
 outline?:OutlineTopic[];nodes?:OutlineNode[];slides?:OutlineSlide[];coverage?:OutlineCoverage;sourceDigest?:string;
 cards:{heading:string;text:string;source:string;label:string;evidence?:string;parent?:number|null}[];quiz?:{question:string;type?:StudentQuizType;correctAnswers?:string[];answer:string;options:string[];source:string;label:string;explanation?:string;evidence?:string}[]};
export type StudioRun={
 backend:'local'|'gateway'|'queue';modelId:number;model:string;revision:number;inputRate:string;outputRate:string;
 digest:string;createdAt:number;events:StudioEvent[];pending?:{id:string;digest:string;startedAt:number;attempt:number};
 library?:boolean;restored?:{role:User['role'];saved:number;localSources:string[]};
 queued?:boolean;failedAttempt?:number;resumeRequested?:boolean;
};
export type StudioTask={schoolIntent?:string;sourceRefs?:StudioSourceRef[];batchVersion?:1;run?:StudioRun;id:string;batchId:string;courseId:number;courseName:string;kind:StudioKind;mode:string;materials:string[];versions:Record<string,string>;template:'本地原文学习模板'|'课程资料与模型';templateVersion:1|2;freshOutline?:boolean;courseVersion?:1|2;outlineScope?:string;outlinePart?:number;outlinePreviewDigest?:string;
 useCourseReview?:true;
 pendingOutline?:{scope:string;semantic?:StudioOutput['semantic'];sourceDigest:string;outline?:OutlineTopic[];courseIndex?:OutlineCoverage['courseIndex']};goal:string;difficulty:'基础'|'进阶'|'综合';createdAt:string;status:'待生成'|'生成中'|'已完成'|'失败';error?:string;artifactId?:string;attempts:number;startedAt?:string;finishedAt?:string;chatTurnIds?:number[];quizCount?:QuizCount;quizType?:StudentQuizType;cardCount?:number;avoidQuestion?:string;partialQuiz?:StudioOutput['quiz'];partialCards?:StudioOutput['cards']};
type Source={name:string;assetId:string;sections:DocumentSection[]};
const modes=['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'];
const owner=(s:Store,u:User)=>{const a=activeUser(s,u.id);return isPersonalUser(a)?a:undefined};
// Build the authorization indexes once per read, never across store changes.
// A list of N artifacts referencing N jobs should visit those jobs only once.
export function studioScope(s:Store,u:User){
 const actor=owner(s,u),allowed=new Set(actor?courseIds(s,actor):[]);
 const courses=new Map(s.courses.filter(c=>allowed.has(c.id)).map(c=>[c.id,c]));
 const materials=new Map<number,Set<string>>();
 const tasks=(actor?s.personal[actor.id]?.studioTasks||[]:[]).filter(t=>{
  const c=courses.get(t.courseId);
  if(!c)return false;
  let names=materials.get(c.id);
  if(!names){names=new Set(c.materials);materials.set(c.id,names)}
  if(t.run?.restored)return t.run.backend==='queue'&&actor?.role===t.run.restored.role&&t.run.restored.localSources.every(m=>names.has(m))&&(!hasStudioSourceRefs(t)||!!t.sourceRefs?.every(ref=>{
   const asset=c.materialAssets?.[ref.material];return names.has(ref.material)&&(!asset||asset.id===ref.fileId&&asset.school?.resourceId===ref.edition&&asset.school?.revision===ref.revision);
  }));
  return t.materials.every(m=>names.has(m)&&c.materialAssets?.[m]?.id===t.versions[m])&&
   (!s.school||!hasStudioSourceRefs(t)||t.sourceRefs?.length===t.materials.length&&t.sourceRefs.every(r=>{
    const asset=c.materialAssets?.[r.material];return !!asset&&asset.id===r.fileId&&
     asset.school?.resourceId===r.edition&&asset.school?.revision===r.revision;
   }));
 });
 let byId:Map<string,StudioTask>|undefined;
 function allowsArtifact(a:LearningArtifact){
  if(!a.taskId)return true;
  if(!byId){
   byId=new Map();
   for(const task of tasks)if(!byId.has(task.id))byId.set(task.id,task);
  }
  const task=byId.get(a.taskId);
  return !!task&&task.status==='已完成'&&task.artifactId===a.id;
 }
 return {courses,tasks,allowsArtifact};
}
export function studioTasksFor(s:Store,u:User){return studioScope(s,u).tasks}
export function schoolStudioKind(kind:StudioKind){
 return kind==='自测题'||kind==='记忆闪卡'||isOutlineKind(kind)||isCardDeckPlan({kind});
}
export function createStudioTasks(s:Store,u:User,input:{courseId:number;kinds:StudioKind[];materials:string[];mode:string;goal:string;difficulty:StudioTask['difficulty'];batchId:string;schoolIntent?:string;freshOutline?:boolean;courseVersion?:1|2;outlinePart?:number;outlinePreviewDigest?:string;quizCount?:QuizCount;quizType?:StudentQuizType;cardCount?:number;avoidQuestion?:string},selectedDeckRefs?:StudioSourceRef[]):Store{
 const a=owner(s,u),c=s.courses.find(c=>c.id===input.courseId),p=a&&s.personal[a.id];if(!a||!p||!c||!courseIds(s,a).includes(c.id)||!input.batchId||(!modes.includes(input.mode)&&input.mode!=='自由创作')||!['基础','进阶','综合'].includes(input.difficulty)||input.goal.length>300||(input.quizCount!==undefined&&!validQuizCount(input.quizCount))||(input.cardCount!==undefined&&(!Number.isSafeInteger(input.cardCount)||input.cardCount<1||input.cardCount>20)))return s;
 const kinds=[...new Set(input.kinds)],materials=[...new Set(input.materials)];if(!kinds.length||kinds.some(k=>!studioKinds.includes(k))||!materials.length||materials.some(m=>!c.materials.includes(m)||!c.materialAssets?.[m]))return s;
 if(s.school&&(s.school.userId!==u.id||!input.schoolIntent||kinds.length!==1||!schoolStudioKind(kinds[0])))return s;
 const deck=!!s.school&&isCardDeckPlan({kind:kinds[0]});
 const pinned=deck||!!s.school&&kinds[0]==='记忆闪卡';
 if(pinned&&(deck&&input.goal||materials.length>12||selectedDeckRefs?.length!==materials.length||!selectedDeckRefs.every((ref,i)=>{
  const asset=c.materialAssets![materials[i]],source=asset.school;
  return ref.material===materials[i]&&source?.courseId===c.id&&source.resourceId===ref.edition&&source.revision===ref.revision&&
   asset.id===ref.fileId&&source.file?.fileId===ref.fileId&&Number.isSafeInteger(ref.revision)&&ref.revision>0;
 })))return s;
 const existing=p.studioTasks||[];if(existing.some(t=>t.batchId===input.batchId))return s;
 const outlinePart=input.outlinePart===undefined?0:input.outlinePart;
 if(!Number.isSafeInteger(outlinePart)||outlinePart<0)return s;
 const {outlinePreviewDigest}=input;
 if(outlinePreviewDigest!==undefined&&!/^[0-9a-f]{64}$/.test(outlinePreviewDigest))return s;
 const versions=Object.fromEntries(materials.map(m=>[m,c.materialAssets![m].id]));
 // The button captured these pins before awaiting the action claim. Never
 // derive replacement pins from a newer Store in a deferred React updater.
 const sourceRefs=pinned?selectedDeckRefs!.map(ref=>({...ref})):undefined;
 // Only link actual authorized turns whose selected sources belong to this generation scope.
 const chatTurnIds=visibleCourseChats(s,a,c.id).filter(m=>m.sources.every(name=>materials.includes(name))).map(m=>m.time);
 const tasks:StudioTask[]=kinds.map(kind=>({id:s.school&&input.schoolIntent&&kinds.length===1?input.batchId:randomId(),batchId:input.batchId,...(s.school&&input.schoolIntent?{schoolIntent:input.schoolIntent}:{}),courseId:c.id,courseName:c.name,kind,mode:input.mode,materials,versions,...(sourceRefs?{sourceRefs}:{}),goal:input.goal.trim(),difficulty:input.difficulty,template:'课程资料与模型',
  ...(isOutlineKind(kind)&&!input.batchId.startsWith('demo-artifact-v1-')?
   {templateVersion:2 as const,outlinePart,...(input.courseVersion?{courseVersion:input.courseVersion}:{}),
    ...(input.courseVersion===2&&c.studioReview?{useCourseReview:true as const}:{}),
    ...(outlinePreviewDigest?{outlinePreviewDigest}:{}),...(input.freshOutline?{freshOutline:true}:{})}:{templateVersion:1 as const}),
  createdAt:new Date().toISOString(),status:'待生成',attempts:0,chatTurnIds,...(kind==='自测题'?{quizCount:input.quizCount||5,...(input.quizType?{quizType:input.quizType}:{}),...(input.avoidQuestion?.trim()?{avoidQuestion:input.avoidQuestion.trim().slice(0,500)}:{})}:kind==='记忆闪卡'?{cardCount:input.cardCount||6}: {})}));
 return {...s,personal:{...s.personal,[a.id]:{...p,studioTasks:[...tasks,...existing]}}}
}
export function studioTaskChats(s:Store,u:User,id:string){const t=studioTasksFor(s,u).find(t=>t.id===id);return t?visibleCourseChats(s,u,t.courseId).filter(m=>t.chatTurnIds?.includes(m.time)):[]}
export function studioRetryAllowed(t:StudioTask){return t.status==='失败'&&t.kind!=='音频播客'&&!/没有可提取文本|文本不足以构造|原文不可用或已变更|资料已变更|所选分册超出资料范围/.test(t.error||'')}
export function startStudioTask(s:Store,u:User,id:string):Store{
 const a=owner(s,u),task=studioTasksFor(s,u).find(t=>t.id===id);
 if(!a||!task||!['待生成','失败'].includes(task.status))return s;
 const p=s.personal[a.id];
 // V2 pins the validated plan after reading its authorized body, before dispatch.
 const scope=task.templateVersion===2&&!task.run?.restored?task.outlineScope??outlineScope(a,task):undefined;
 const started:StudioTask={...task,...(scope?{outlineScope:scope}:{}),status:'生成中',error:undefined,startedAt:new Date().toISOString(),
  finishedAt:undefined,attempts:task.attempts+1,
  ...(task.status==='失败'&&task.run?.backend==='queue'&&task.run.failedAttempt?
   {run:{...task.run,resumeRequested:true}}:{}),
  ...(task.kind==='自测题'||task.kind==='记忆闪卡'?{batchVersion:1 as const}:{})};
 return {...s,personal:{...s.personal,[a.id]:{...p,studioTasks:p.studioTasks!.map(t=>t===task?started:t)}}};
}
// Persist the exact reused topics before the model call. Recovering an already
// paid result must not depend on another artifact still existing.
export function pinOutline(s:Store,u:User,task:StudioTask,plan:NonNullable<StudioTask['pendingOutline']>):Store{
 const a=owner(s,u);
 if(!a||task.templateVersion!==2||task.status!=='生成中'||task.pendingOutline||
    !studioTasksFor(s,a).includes(task)||task.outlineScope!==plan.scope||outlineScope(a,task)!==plan.scope)
  throw Error('资料或生成记录已变化，请重新核对。');
 const p=s.personal[a.id];
 return {...s,personal:{...s.personal,[a.id]:{...p,studioTasks:p.studioTasks!.map(t=>t===task?{...t,pendingOutline:plan}:t)}}};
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
  output.quiz=cards.slice(0,6).map((c,i)=>{const text=c.text.trim(),words=text.match(/[\u3400-\u9fff]{2,6}|[A-Za-z]{4,}/g)||[];const answer=words.find(w=>w.length>=2);if(!answer)return undefined;const question=text.replace(answer,'____'),other=[...new Set(cards.flatMap(x=>x.text.match(/[\u3400-\u9fff]{2,6}|[A-Za-z]{4,}/g)||[]))].filter(x=>x!==answer&&!question.includes(x)).slice(0,3);return {question:'根据原文填空：'+question,answer,options:[answer,...(other.length?other:['原文未提供该信息'])].sort((a,b)=>a.localeCompare(b)),source:c.source,label:c.label}}).filter((v):v is NonNullable<typeof v>=>!!v);
  if(!output.quiz.length)throw Error('资料文本不足以构造原文填空题。');
 }
 return output;
}
export function completeStudioTask(s:Store,u:User,id:string,output:StudioOutput):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id);if(!a||!t||t.status!=='生成中'||t.kind==='音频播客'||output.kind!==t.kind||!output.cards.length||output.cards.some(c=>!t.materials.includes(c.source)))return s;
 if(t.templateVersion===2&&!matchesOutlinePlan(a,t,output))return s;
 const p=s.personal[a.id],artifactId=t.run?.library?t.id:randomId(),createdAt=new Date().toISOString();
 const item=studioArtifact(t,output,artifactId,createdAt);
 return {...s,personal:{...s.personal,[a.id]:{...p,learningArtifacts:[item,...(p.learningArtifacts||[])],studioTasks:(p.studioTasks||[]).map(x=>x.id===id?{...x,status:'已完成',finishedAt:createdAt,artifactId,...(t.templateVersion===2?{pendingOutline:undefined}:{}),partialQuiz:undefined,partialCards:undefined}:x)}}};
}
export function studioArtifact(t:StudioTask,output:StudioOutput,artifactId:string,createdAt:string):LearningArtifact{
 const suffix=t.outlinePart?' · 分册 '+t.outlinePart:t.kind==='自测题'&&t.goal?' · '+t.goal:'';
 return {id:artifactId,kind:t.kind,sourceId:t.id,title:(t.batchId.startsWith('demo-artifact-v1-')?'大语言模型学习':t.courseName)+' · '+t.kind+suffix,content:isOutlineKind(output.kind)?outlineText(output):output.cards.map(c=>c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n'),courseId:t.courseId,courseName:t.courseName,materials:t.materials,createdAt,studio:output,sourceVersions:t.run?.restored&&!hasStudioSourceRefs(t)?undefined:t.versions,taskId:t.id};
}
export function studioArtifactAuthorized(s:Store,u:User,a:LearningArtifact){return !a.taskId||studioScope(s,u).allowsArtifact(a)}

export function updateStudioProgress(s:Store,u:User,id:string,progress:{answers?:Record<number,string>;mastered?:number[];partial?:boolean}):Store{
 if(s.school)return s; // Campus progress requires the original batch receipt.
 const a=owner(s,u),p=a&&s.personal[a.id],item=p?.learningArtifacts?.find(x=>x.id===id);if(!a||!p||!item?.studio||!studioArtifactAuthorized(s,a,item))return s;
 const submitted=Object.fromEntries(Object.entries(progress.answers||item.studyProgress?.answers||{}).filter(([i,v])=>{const q=item.studio!.quiz?.[Number(i)];return !!q&&studioAnswered(q,v)}));
 const now=new Date().toISOString(),previous=item.studyProgress,history=[...(previous?.quizHistory||[])];
 const answers=progress.partial&&progress.answers?{...(previous?.answers||{}),...submitted}:submitted;
 if(progress.answers&&item.studio.kind==='自测题'&&Object.keys(answers).length){if(!history.length&&previous?.updatedAt&&Object.keys(previous.answers).length)history.push({id:randomId(),answers:previous.answers,createdAt:previous.updatedAt});history.push({id:randomId(),answers:submitted,createdAt:now})}
 const count=artifactCardCount(item);
 const mastered=[...new Set(progress.mastered||item.studyProgress?.mastered||[])].filter(i=>Number.isInteger(i)&&i>=0&&i<count);
 return {...s,personal:{...s.personal,[a.id]:{...p,learningArtifacts:(p.learningArtifacts||[]).map(x=>x.id===id?{...x,studyProgress:{...previous,answers,mastered,updatedAt:now,quizHistory:history}}:x)}}};
}


export function completeAIStudioCards(s:Store,u:User,id:string,output:StudioOutput,modelId:number,
 result:GrsaiResult&{points?:number;inputRate?:string;outputRate?:string},remoteBalance=false):Store{
 const a=owner(s,u),t=studioTasksFor(s,u).find(t=>t.id===id);
 if(!a||!t||t.kind==='自测题'||t.kind==='记忆闪卡'||t.kind==='音频播客'||t.status!=='生成中'||
  output.cards.length<(t.templateVersion===2&&t.kind==='思维导图'?3:4)||output.cards.some(c=>!c.evidence||!t.materials.includes(c.source)))return s;
 // A completed worker receipt belongs to the rates pinned before admission,
 // even if the model has since been disabled or repriced.
 const run=t.run;
 if(run){
  if(run.backend!=='queue'||run.restored||t.templateVersion!==2||modelId!==run.modelId||
     result.model!==run.model||!validModelPointRates(run)||result.points===undefined||
     Number(result.inputRate)!==Number(run.inputRate)||Number(result.outputRate)!==Number(run.outputRate))return s;
 }else if(!s.models.some(m=>m.id===modelId&&m.enabled))return s;
 const rates=run?{inputRate:run.inputRate,outputRate:run.outputRate}:modelPointRates(s,modelId),p=s.personal[a.id];
 if(!rates||![result.inputTokens,result.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||result.inputTokens+result.outputTokens<=0)return s;
 const usageId='studio-cards-'+id;
 if(s.tokenUsage?.some(entry=>entry.id===usageId)||result.points!==undefined&&
  !matchesTokenReceipt(rates,result.inputTokens,result.outputTokens,result.points))return s;
 const points=result.points??courseUsageUnits(rates,result.inputTokens,result.outputTokens)/10000;
 const time=remoteBalance?Date.now():nextLedgerId(p.ledger);
 const next=completeStudioTask(s,a,id,output);if(next===s)return s;
 const saved:Store={...next,tokenUsage:[{id:usageId,userId:a.id,modelId,modelName:result.model,scene:t.mode,inputTokens:result.inputTokens,outputTokens:result.outputTokens,...rates,points,time:new Date(time).toISOString(),account:'个人'},...(next.tokenUsage||[])]};
 // A production wallet snapshot may already include this settlement.
 if(remoteBalance)return saved;
 const parts=debitParts(p.ledger,points);if(p.points<points||!parts)return s;
 return {...saved,personal:{...saved.personal,[a.id]:{...saved.personal[a.id],points:roundPoints(p.points-points),ledger:prependLedger(p.ledger,{id:time,amount:-points,reason:'AI '+t.kind+' · '+t.courseName,courseId:t.courseId,walletParts:parts})}}};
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
