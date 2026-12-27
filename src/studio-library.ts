import {activeUser,courseIds,type Store,type User} from './identity.ts';
import {studioArtifact,studioTasksFor,type StudioTask} from './studio-tasks.ts';
import {savedCount} from './studio-batch-state.ts';
import {courseAIGateway} from './course-ai-gateway.ts';
import {studioPlanInput,type StudioRecord,type StudioSummary} from '../shared/studio-batch.mjs';

export function listStudioRecords(ownerId:string,courseId:number,signal:AbortSignal,before?:string){
 return courseAIGateway<{rows:StudioSummary[];next?:string}>('course-ai-studio-batch',{op:'list',ownerId,courseId,before},signal);
}
export async function loadStudioRecord(ownerId:string,courseId:number,id:string,signal:AbortSignal){
 const record=await courseAIGateway<StudioRecord>('course-ai-studio-batch',{op:'restore',ownerId,courseId,id},signal);
 return checkStudioRecord(record,id,courseId);
}

export async function studioHash(body:string){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// Verify the authenticated snapshot before changing any local records. Neither
// the server's source plan nor the original receipts are kept in this device.
export async function checkStudioRecord(record:StudioRecord,id:string,courseId:number){
 const {plan,steps,artifact,state}=record;
 if(!plan||plan.id!==id||record.id!==id||plan.courseId!==courseId||
  !['自测题','记忆闪卡'].includes(plan.kind)||!Number.isSafeInteger(plan.count)||plan.count<1||plan.count>20||
  !Array.isArray(steps)||steps.length>plan.count||!Array.isArray(record.events)||record.events.length>128||
  !['waiting','running','completed','failed'].includes(state)||!plan.sources?.length||
  record.digest!==await studioHash(studioPlanInput(plan)))throw Error('云端生成记录与原任务不匹配。');
 if(state==='completed'){
  const output=artifact?.output,items=plan.kind==='自测题'?output?.quiz:output?.cards;
  const materials=new Set(plan.sources.map(source=>source.material));
  if(!artifact||artifact.id!==id||output?.kind!==plan.kind||!output.cards?.length||
   steps.length!==plan.count||items?.length!==plan.count||
   ![...output.cards,...items].every(item=>materials.has(item.source)))
   throw Error('云端学习产物不完整，请稍后重新找回。');
 }else if(artifact)throw Error('任务尚未完成，无法读取学习产物。');
 return record;
}

// This is an import, never a generation or a settlement. Leave wallet, usage,
// study progress, notes and unrelated local work untouched on repeated imports.
export function restoreStudioRecord(s:Store,user:User,record:StudioRecord,finishing=false):Store{
 const actor=activeUser(s,user.id),{plan,id,digest,artifact,state,context,steps,createdAt,updatedAt}=record;
 const course=s.courses.find(c=>c.id===plan.courseId),p=s.personal[user.id];
 const materials=[...new Set(plan.sources.map(source=>source.material))];
 if(!p||!actor||actor.role!==user.role||!course||!courseIds(s,actor).includes(course.id))return s;
 const tasks=p.studioTasks??[],artifacts=p.learningArtifacts??[],prior=tasks.find(t=>t.id===id);
 if(prior){
  if(prior.run?.backend!=='queue'||prior.run.digest!==digest||prior.courseId!==course.id)return s;
  // Never overwrite an active runner's checkpoint, even on the same device.
  if(prior.status==='生成中'&&!finishing&&studioTasksFor(s,actor).includes(prior))return s;
  if(prior.status==='已完成'&&(!artifact||studioTasksFor(s,actor).includes(prior)&&
   artifacts.some(a=>a.id===prior.artifactId&&a.taskId===id)))return s;
  if(savedCount(prior)>steps.length)return s;
 }
 if(artifact&&artifacts.some(a=>a.id===artifact.id&&a.taskId!==id))return s;
 const failed=state==='failed',first=steps[0];
 const task:StudioTask={
  id,batchId:context?.batchId??prior?.batchId??id,courseId:course.id,courseName:course.name,
  kind:plan.kind,mode:context?.mode??prior?.mode??'课后复习',materials,versions:{},template:'课程资料与模型',
  templateVersion:1,batchVersion:1,goal:plan.goal,difficulty:context?.difficulty??prior?.difficulty??'基础',
  createdAt,startedAt:createdAt,attempts:Math.max(1,prior?.attempts??0,record.attempt),
  ...(plan.kind==='自测题'?{quizCount:plan.count,avoidQuestion:plan.avoidQuestion}:{cardCount:plan.count}),
  status:artifact?'已完成':failed?'失败':'生成中',error:failed?record.error:undefined,
  artifactId:artifact?.id,finishedAt:artifact?.createdAt??(failed?updatedAt:undefined),
  run:{backend:'queue',library:true,queued:true,digest,createdAt:Date.parse(createdAt),events:record.events,
   // A freshly reset browser may not have a file catalogue. The server has
   // checked every source. Also honor withdrawal of locally listed sources.
   restored:{role:actor.role,saved:steps.length,localSources:materials.filter(name=>course.materials.includes(name))},
   failedAttempt:failed?record.attempt:undefined,
   modelId:plan.modelId,revision:plan.revision,model:first?.model??'',inputRate:first?.inputRate??'',outputRate:first?.outputRate??''}
 };
 let learningArtifacts=p.learningArtifacts;
 if(artifact){
  const old=artifacts.find(a=>a.taskId===id);
  const item=studioArtifact(task,artifact.output,artifact.id,artifact.createdAt);
  if(old?.studyProgress)item.studyProgress=old.studyProgress;
  learningArtifacts=[item,...artifacts.filter(a=>a.taskId!==id)];
 }
 return {...s,personal:{...s.personal,[user.id]:{...p,studioTasks:[task,...tasks.filter(t=>t.id!==id)],learningArtifacts}}};
}
