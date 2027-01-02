import {activeUser,courseIds,type Store,type User} from './identity.ts';
import {isPersonalUser} from './personal-access.ts';
import {studioArtifact,studioTasksFor,type StudioTask} from './studio-tasks.ts';
import {savedCount} from './studio-batch-state.ts';
import {courseAIGateway} from './course-ai-gateway.ts';
import {isDocumentPlan,hasStudioSourceRefs,studioMaterials,type StudioRecord,type StudioSummary,type StudioStudy} from '../shared/studio-batch.mjs';
import {checkStudioRecord} from './studio-record.ts';
import {studioDeckActionKey} from './school-paid-action.ts';
export {studioHash,checkStudioRecord} from './studio-record.ts';

export function listStudioRecords(ownerId:string,courseId:number,signal:AbortSignal,before?:string){
 return courseAIGateway<{rows:StudioSummary[];next?:string}>('course-ai-studio-batch',{op:'list',ownerId,courseId,before},signal);
}
export async function loadStudioRecord(ownerId:string,courseId:number,id:string,signal:AbortSignal){
 const record=await courseAIGateway<StudioRecord>('course-ai-studio-batch',{op:'restore',ownerId,courseId,id},signal);
 return checkStudioRecord(record,id,courseId);
}

// A delayed acknowledgement must never restore a withdrawn course or
// replace a fresher revision. An access denial evicts only this batch.
export function applyStudioStudy(s:Store,user:User,me:NonNullable<Store['school']>,id:string,digest:string,progress?:StudioStudy):Store{
 if(s.school!==me||me.userId!==user.id||me.role!==user.role)return s;
 const p=s.personal[user.id],task=studioTasksFor(s,user).find(t=>t.id===id);
 if(!p||task?.status!=='已完成'||task.run?.backend!=='queue'||task.run.digest!==digest)return s;
 const rows=p.learningArtifacts??[],item=rows.find(a=>a.taskId===id&&a.id===task.artifactId);
 if(!item||!['自测题','记忆闪卡'].includes(item.kind))return s;
 if(!progress)return {...s,personal:{...s.personal,[user.id]:{...p,
  studioTasks:p.studioTasks?.filter(t=>t.id!==id),learningArtifacts:rows.filter(a=>a!==item)}}};
 if((item.studyProgress?.revision??-1)>=progress.revision)return s;
 return {...s,personal:{...s.personal,[user.id]:{...p,
  learningArtifacts:rows.map(a=>a===item?{...item,studyProgress:progress}:a)}}};
}

// Importing never regenerates or settles. Campus records may carry a
// newer study receipt. Demo and unrelated local work remain untouched.
export function restoreStudioRecord(s:Store,user:User,record:StudioRecord,finishing=false):Store{
 const actor=activeUser(s,user.id),{plan,id,digest,artifact,state,context,steps,createdAt,updatedAt}=record;
 const course=s.courses.find(c=>c.id===plan.courseId),p=s.personal[user.id];
 if(s.school&&(s.school.userId!==user.id||s.school.role!==user.role))return s;
 if(!p||!isPersonalUser(actor)||actor.role!==user.role||!course||!courseIds(s,actor).includes(course.id))return s;
 const materials=studioMaterials(plan),document=isDocumentPlan(plan)?plan.document:undefined;
 if(hasStudioSourceRefs(plan)&&!plan.sourceRefs.every(r=>{
  const asset=course.materialAssets?.[r.material];return course.materials.includes(r.material)&&(!asset||asset.id===r.fileId&&asset.school?.resourceId===r.edition&&asset.school?.revision===r.revision);
 }))return s;
 const tasks=p.studioTasks??[],artifacts=p.learningArtifacts??[],prior=tasks.find(t=>t.id===id);
 if(prior){
  if(prior.run?.backend!=='queue'||prior.run.digest!==digest||prior.courseId!==course.id||prior.kind!==plan.kind)return s;
  // Re-importing cannot erase a previous device's local withdrawal checks.
  const visible=studioTasksFor(s,actor).includes(prior);
  if(prior.run.restored&&!visible)return s;
  // Never overwrite an active runner's checkpoint, even on the same device.
  if(prior.status==='生成中'&&!finishing&&visible)return s;
  if(prior.status==='已完成'&&(!artifact||visible&&
   artifacts.some(a=>a.id===prior.artifactId&&a.taskId===id)))
   return s.school&&record.studyProgress?applyStudioStudy(s,user,s.school,id,digest,record.studyProgress):s;
  if(savedCount(prior)>steps.length)return s;
 }
 if(artifact&&artifacts.some(a=>a.id===artifact.id&&a.taskId!==id))return s;
 const failed=state==='failed',first=steps[0];
 const schoolIntent=prior?.schoolIntent??(s.school?studioDeckActionKey(s.school,plan,context):undefined);
 const task:StudioTask={
  id,batchId:context?.batchId??prior?.batchId??id,...(schoolIntent?{schoolIntent}:{}),courseId:course.id,courseName:course.name,
  kind:plan.kind,mode:document?.mode??plan.deckMode??context?.mode??prior?.mode??'课后复习',materials,versions:hasStudioSourceRefs(plan)?Object.fromEntries(plan.sourceRefs.map(r=>[r.material,r.fileId])):{},...(hasStudioSourceRefs(plan)?{sourceRefs:plan.sourceRefs}:{}),template:'课程资料与模型',
  templateVersion:document?2:1,batchVersion:1,goal:plan.goal,difficulty:document?.difficulty??context?.difficulty??prior?.difficulty??'基础',
  ...(document?{outlinePart:document.coverage.selection?.part??0}:{}),
  createdAt,startedAt:createdAt,attempts:Math.max(1,prior?.attempts??0,record.attempt),
  ...(plan.kind==='自测题'?{quizCount:plan.count,avoidQuestion:plan.avoidQuestion}:plan.kind==='记忆闪卡'?{cardCount:plan.count}:{}),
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
  if(s.school&&record.studyProgress&&(old?.studyProgress?.revision??-1)<record.studyProgress.revision)
   item.studyProgress=record.studyProgress;
  else if(old?.studyProgress)item.studyProgress=old.studyProgress;
  learningArtifacts=[item,...artifacts.filter(a=>a.taskId!==id)];
 }
 return {...s,personal:{...s.personal,[user.id]:{...p,studioTasks:[task,...tasks.filter(t=>t.id!==id)],learningArtifacts}}};
}
