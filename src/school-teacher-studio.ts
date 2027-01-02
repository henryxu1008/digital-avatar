import {teacherStudioId,teacherStudioKinds,teacherDraftPayload,validTeacherDraft,teacherStudioContinuation} from '../shared/teacher-studio.mjs';
import {studioPlanInput,type StudioPlan,type StudioDeckMode,type StudioRecord,type StudioSummary,type StudioBatchView,type TeacherStudioDraftFields,type TeacherStudioDraft} from '../shared/studio-batch.mjs';
import type {Me} from '../shared/teaching-api';
import type {Course} from './identity';
import type {DocumentHit} from './course-file-meta';
import {courseAIGateway} from './course-ai-gateway';
import {checkStudioRecord,studioHash} from './studio-record';

export type TeacherStudioKind=Exclude<StudioPlan['kind'],'自测题'>;
type TeacherPage={rows:StudioSummary[];next?:string};
function gateway<T>(me:Me,courseId:number,operation:object,signal:AbortSignal){
 if(me.role!=='教师端'||!me.courses.some(c=>c.id===courseId))throw Error('需要本课程的教师授权。');
 return courseAIGateway<T>('course-ai-studio-batch',{...operation,ownerId:me.userId,courseId},signal,{sameOrigin:true});
}
export function teacherStudioList(me:Me,courseId:number,saved:boolean,signal:AbortSignal,before?:string){
 return gateway<TeacherPage>(me,courseId,{op:'teacher-list',saved,before},signal);
}
export async function teacherStudioRead(me:Me,courseId:number,id:string,signal:AbortSignal){
 const r=await gateway<StudioRecord>(me,courseId,{op:'restore',id},signal);
 if(!r.plan?.teacherConversation||r.plan.id!==await teacherStudioId({iss:me.school,role:me.role,sub:me.userId},r.plan))throw Error('未找到原教师会话。');
 const checked=await checkStudioRecord(r,id,courseId);
 if(checked.teacherDraft&&(!checked.teacherSaved||!checked.artifact||!validTeacherDraft(checked.teacherDraft,checked.artifact.output)||!Number.isSafeInteger(checked.teacherDraft.revision)||checked.teacherDraft.revision<1||!Number.isFinite(Date.parse(checked.teacherDraft.savedAt))))throw Error('未能核对教师整理稿。');
 return checked;
}
export async function teacherStudioSave(me:Me,r:StudioRecord,fields:TeacherStudioDraftFields,signal:AbortSignal,expectedRevision=r.teacherDraft?.revision??0,announce=true){
 const draft={title:fields.title.trim(),cards:fields.cards.map(c=>({heading:c.heading.trim(),text:c.text.trim()}))};
 if(!r.artifact||!validTeacherDraft(draft,r.artifact.output))throw Error('请补全整理稿的标题与卡片内容。');
 let result:{id:string;saved:boolean;draft:TeacherStudioDraft}|undefined,restore:StudioRecord|undefined;
 try{
  result=await gateway<{id:string;saved:boolean;draft:TeacherStudioDraft}>(me,r.plan.courseId,{op:'teacher-save',id:r.id,digest:r.digest,expectedRevision,draft},signal);
 }catch(error){
  if(signal.aborted)throw error;
  // Read-only recovery of a committed save; never retry a different edit
  // against a newer revision because transport acknowledgment was lost.
  try{restore=await teacherStudioRead(me,r.plan.courseId,r.id,signal)}catch{throw error}
  if(!restore.teacherDraft||restore.teacherDraft.revision<expectedRevision||teacherDraftPayload(restore.teacherDraft)!==teacherDraftPayload(draft))throw error;
 }
 if(result&&(result.id!==r.id||!result.saved||!result.draft||!Number.isSafeInteger(result.draft.revision)||result.draft.revision<expectedRevision||teacherDraftPayload(result.draft)!==teacherDraftPayload(draft)))
  throw Error('未能核对原成果。');
 const restored=restore??await teacherStudioRead(me,r.plan.courseId,r.id,signal);
 if(!restored.teacherDraft||result&&restored.teacherDraft.revision!==result.draft.revision||teacherDraftPayload(restored.teacherDraft)!==teacherDraftPayload(draft))
  throw Error('整理稿可能已有更新，请核对最新版本。');
 if(announce)window.dispatchEvent(new Event('school-teacher-studio-changed'));
 return restored.teacherDraft;
}
export async function submitTeacherStudio(me:Me,course:Course,mode:StudioDeckMode,kind:TeacherStudioKind,instructions:string,selected:string[],hits:DocumentHit[],modelId:number,revision:number,signal:AbortSignal,assertCurrent:()=>void,parent?:StudioRecord,cardCount?:number){
 if(!teacherStudioKinds.includes(kind)||selected.length<1||selected.length>12||instructions.trim().length>500)throw Error('请选择 1–12 份课程原件和一种创作类型。');
 const sourceRefs=selected.map(material=>{
  const asset=course.materialAssets?.[material],ref=asset?.school;
  if(!asset||!ref?.file||ref.courseId!==course.id||ref.file.fileId!==asset.id||!hits.some(h=>h.material===material&&h.assetId===asset.id))throw Error('所选资料缺少当前版本的可读原件；本次未发送。');
  return {material,edition:ref.resourceId,revision:ref.revision,fileId:asset.id};
 });
 const sources=hits.slice(0,12).map((h,i)=>({id:'D'+(i+1),material:h.material,section:'片段'+(i+1),text:h.excerpt.replace(/^…|…$/gu,'').trim().slice(0,800)}));
 if(parent&&(!parent.artifact||parent.state!=='completed'||parent.plan.kind!==kind||parent.plan.courseId!==course.id||
  !parent.plan.teacherConversation||!parent.plan.sourceRefs?.every(ref=>sourceRefs.some(r=>r.material===ref.material&&r.edition===ref.edition&&r.revision===ref.revision&&r.fileId===ref.fileId))))
  throw Error('原成果资料已变化，请核对原会话及原件。');
 const plan:StudioPlan={id:'',courseId:course.id,kind,modelId,revision,count:1,goal:'',avoidQuestion:'',sources,sourceRefs,deckMode:mode,teacherConversation:{instructions:instructions.trim(),...(kind==='记忆闪卡'&&cardCount!==undefined&&cardCount!==6?{cardCount}:{}),...(parent?.artifact?{continuation:teacherStudioContinuation(parent.plan,parent.digest,parent.artifact.output)}:{})}};
 plan.id=await teacherStudioId({iss:me.school,sub:me.userId,role:me.role},plan);
 const digest=await studioHash(studioPlanInput(plan));
 assertCurrent();
 // Server accepts exactly this operation ID across tabs/devices. A lost response
 // cannot launch a second task: the existing queue checkpoint owns recovery.
 const result=await gateway<StudioBatchView>(me,course.id,{op:'submit',id:plan.id,digest,plan},signal);
 if(result.id!==plan.id||result.digest!==digest)throw Error('教师会话任务与原请求不一致。');
 return result;
}
