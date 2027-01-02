import type {Course,Store} from './identity.ts';
import type {DocumentHit} from './course-file-meta.ts';
import type {Me} from '../shared/teaching-api.ts';
import {teacherTaskBusinessDigest,teacherTaskModelInput,teacherTaskList,teacherTaskRow,teacherTaskMode,type TeacherTask,type TeacherTaskInput} from '../shared/teacher-tasks.ts';
import {actorKey,request} from './remote-teaching/client.ts';
import {courseAIGateway} from './course-ai-gateway.ts';
import type {GrsaiResult} from './grsai-client.ts';
import {teachingInput,teachingReceiptQuery,type TeachingRequest} from './teaching-turn-recovery.ts';
import {rememberCourseTurn} from './school-course-pending.ts';
import {teacherQAIdentity} from '../shared/teacher-qa-draft.ts';

const path=(n:number)=>'/courses/'+n+'/teacher-tasks';
const scope=(me:Me,courseId:number,r:TeacherTask)=>({id:r.id,modelId:r.modelId,revision:r.revision,courseId,teacherTask:true,teachingActor:actorKey(me)});
const updated=()=>window.dispatchEvent(new Event('school-teacher-tasks'));
export const readTeacherTasks=(me:Me,n:number,signal:AbortSignal)=>request(path(n),teacherTaskList,me,signal);
export const readTeacherTask=(me:Me,courseId:number,id:string,signal:AbortSignal)=>
 request(path(courseId)+'/'+encodeURIComponent(id),teacherTaskRow,me,signal);
function sourceRefs(course:Course,hits:DocumentHit[]){
 const refs=new Map<string,TeacherTaskInput['sources'][number]>();
 for(const hit of hits){
  const asset=course.materialAssets?.[hit.material],original=asset?.school;
  if(!asset||asset.id!==hit.assetId||!original||original.courseId!==course.id||original.file?.fileId!==hit.assetId)
   throw Error('请重新打开当前课程的已授权原件。');
  refs.set(original.resourceId,{edition:original.resourceId,revision:original.revision,fileId:hit.assetId});
 }
 return [...refs.values()];
}
type Receipt={state:'pending'|'unknown'|'not-sent'}|{state:'complete';result:GrsaiResult&{digest:string;points:number}};
function checked(result:GrsaiResult&{digest:string;points:number},r:TeacherTask){
 if(result.digest!==r.digest||!result.text?.trim()||!Number.isFinite(result.points)||result.points<0)
  throw Error('教学回执与原请求不符，请核对用量。');
 return result;
}
export async function readTeacherReceipt(me:Me,n:number,r:TeacherTask,signal:AbortSignal){
 const result=await courseAIGateway<Receipt>('course-ai-teaching-receipt',{...scope(me,n,r),digest:r.digest},signal,{sameOrigin:true});
 if(result.state==='complete')checked(result.result,r);
 return result;
}
export async function schoolTeacherTurn(store:Store,work:TeachingRequest,revision:number,signal:AbortSignal,assertCurrent:()=>void){
 const me=store.school!,course=store.courses.find(c=>c.id===work.courseId);
 if(!course||work.homeworkWorkId!==undefined||work.experiment)throw Error('请在原答卷入口核对对应任务。');
 const qa=work.qaRequest,identity=qa&&await teacherQAIdentity(qa.requestIds);
 if(identity){if(work.mode!=='答疑'||work.id!==identity.legacyId)throw Error('学生疑问与原拟答任务不匹配。');work.id=identity.id}
 const mode=teacherTaskMode.parse(work.mode),{digest}=await teachingReceiptQuery({...work,revision});
 const originalSources=sourceRefs(course,work.hits),businessDigest=await teacherTaskBusinessDigest(course.id,work.modelId,revision,originalSources,teacherTaskModelInput.parse(JSON.parse(teachingInput(work))),qa?.requestIds);
 const body={mode,modelId:work.modelId,revision,digest,businessDigest,sources:originalSources,...(work.prepStage?{prepStage:work.prepStage}:{}),...(work.prepRef?{prepRef:work.prepRef}:{}),...(qa?{qa:{ids:qa.requestIds,question:qa.question}}:{})};
 assertCurrent();
 const record=await request(path(course.id),teacherTaskRow,me,signal,{id:work.id,command:{kind:'teacherTask',body}});
 if(record.businessDigest!==businessDigest||record.revision!==revision||record.modelId!==work.modelId||record.mode!==mode||record.prepStage!==work.prepStage)
  throw Error('教学任务登记与本次操作不匹配。');
 rememberCourseTurn(me,course.id,record.id,undefined,signal);
 updated();
 const original=scope(me,course.id,record);
 // Registration is durable. A second browser never retries an UNKNOWN
 // delivery merely because the first browser lost its response.
 const previous=await readTeacherReceipt(me,course.id,record,signal);
 work.id=record.id;
 if(previous.state==='complete')return previous.result;
 if(record.expired||record.digest!==digest||previous.state!=='not-sent')throw Error('已有相同教学请求，请核对原回执，不会再次发送。');
 const result=await courseAIGateway<GrsaiResult&{digest:string;points:number}>('course-ai-teaching',
  {...original,input:teachingInput(work)},signal,{sameOrigin:true,beforeSend:async()=>assertCurrent()});
 updated();
 return checked(result,record);
}
