import {interventionSchema,interventionsSchema,learningSchema,meSchema,receiptSchema,workSchema} from '../../shared/teaching-api.ts';
import type {Command,Me,Receipt} from '../../shared/teaching-api.ts';

export const base='/api/teaching/v1';
export const actorKey=(me:Me)=>encodeURIComponent(JSON.stringify([me.school,me.userId,me.role]));

export class TeachingError extends Error{
 constructor(publicStatus:number,message:string){
  super(message);
  this.status=publicStatus;
 }
 readonly status:number;
}

export async function request<T>(path:string,schema:{parse:(data:unknown)=>T},me?:Me,
 signal?:AbortSignal,write?:{id:string;command:Command}):Promise<T>{
 const headers:Record<string,string>={Accept:'application/json'};
 if(me)headers['X-Teaching-Actor']=actorKey(me);
 if(write){
  headers['Content-Type']='application/json';
  headers['Idempotency-Key']=write.id;
 }
 const timeout=AbortSignal.timeout(20000);
 const response=await fetch(base+path,{
  method:write?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',
  headers,body:write?JSON.stringify(write.command.body):undefined,
  signal:signal?AbortSignal.any([timeout,signal]):timeout,
 });
 const data=await response.json().catch(()=>null);
 if(!response.ok)throw new TeachingError(response.status,typeof data?.error==='string'?data.error:'教学服务暂时无法响应。');
 return schema.parse(data);
}

export const identify=(signal?:AbortSignal)=>request('/me',meSchema,undefined,signal);
export const errorMessage=(error:unknown)=>error instanceof TeachingError?error.message:'连接中断或响应无效，请重新连接后核对。';

const interventionBase=(courseId:number)=>'/courses/'+courseId+'/interventions';
export const interventionPath=(courseId:number,itemId:string)=>interventionBase(courseId)+'/'+encodeURIComponent(itemId);
export function interventionsPath(courseId:number,page=1,interventionId?:string){
 const params=new URLSearchParams({page:String(page),pageSize:'20'});
 if(interventionId)params.set('interventionId',interventionId);
 return interventionBase(courseId)+'?'+params.toString();
}

export function destination(command:Command){
 switch(command.kind){
  case 'batch':return '/assignment-batches';
  case 'deadline':return '/assignments/'+encodeURIComponent(command.assignmentId)+'/deadline';
  case 'submit':return '/works/'+command.workId+'/submissions';
  case 'grade':return '/works/'+command.workId+'/grades';
  case 'publish':return '/works/'+command.workId+'/publication';
  case 'ask':return '/courses/'+command.courseId+'/questions';
  case 'reply':return '/courses/'+command.courseId+'/replies';
  case 'quiz':return '/courses/'+command.courseId+'/quiz-attempts';
  case 'progress':return '/courses/'+command.courseId+'/resource-progress';
  case 'intervene':return interventionBase(command.courseId);
  case 'learn':return interventionBase(command.courseId)+'/study';
  case 'receive':case 'retest':case 'feedback':return interventionBase(command.courseId)+'/'+command.kind;
 }
}

export type LearningPage='questions'|'quiz'|'resources';
export function learningPath(courseId:number,section:LearningPage,page=1,questionId?:string){
 const params=new URLSearchParams({section,page:String(page),pageSize:'20'});
 if(questionId)params.set('questionId',questionId);
 return '/courses/'+courseId+'/learning?'+params.toString();
}

export type Attempt={id:string;stamp:string;command:Command;original:Record<string,string>};
export function deliver(me:Me,attempt:Attempt){
  return request(destination(attempt.command),receiptSchema,me,undefined,attempt);
}
export function readReceipt(me:Me,attempt:Attempt){
 return request('/receipts/'+attempt.id,receiptSchema,me);
}

type Context={courseId:number;assignmentId?:string;workId?:number};
export function matchesReceipt(receipt:Receipt,attempt:Attempt,{courseId,assignmentId}:Context){
 const {command,id}=attempt;
 if(receipt.requestId!==id||receipt.kind!==command.kind)return false;
 const [target]=receipt.targets;
 if('courseId' in command){
  const {body}=command;
  const learningId='interventionId' in body?body.interventionId:'itemId' in body?body.itemId:
   'resourceId' in body?body.resourceId:body.questionId;
  return receipt.targets.length===1&&target.courseId===courseId&&command.courseId===courseId&&
   target.assignmentId===undefined&&target.workId===undefined&&
   target.learningId===learningId&&
   target.revision===('expectedRevision' in body?body.expectedRevision+1:1)&&
   target.version===('version' in body?body.version:undefined);
 }
 if(receipt.targets.some(t=>!t.assignmentId||t.learningId!==undefined||t.version!==undefined))return false;
 if(command.kind==='batch'){
  const expected=new Set(command.body.targets.map(t=>t.courseId));
  return expected.size===receipt.targets.length&&new Set(receipt.targets.map(t=>t.assignmentId)).size===expected.size&&
   receipt.targets.every(t=>t.revision===1&&t.workId===undefined&&expected.delete(t.courseId));
 }
 if(receipt.targets.length!==1||target.courseId!==courseId||target.revision!==command.body.expectedRevision+1)return false;
 return command.kind==='deadline'?target.assignmentId===command.assignmentId&&target.workId===undefined:
  target.workId===command.workId&&target.assignmentId===assignmentId;
}

// Receipt 404 is intentionally ambiguous. Check current ownership before
// allowing a retry, including a student's membership in the teacher's class.
export async function verifyScope(me:Me,attempt:Attempt,context:Context){
 const {command}=attempt;
 if(command.kind==='intervene'){
  const {courseId,body}=command;
  const catalog=await request(interventionsPath(courseId),interventionsSchema,me);
  const parent=body.parentId?await request(interventionPath(courseId,body.parentId),interventionSchema,me):undefined;
  if(me.role==='教师端'&&courseId===context.courseId&&catalog.courseId===courseId&&
   (!body.studentId||catalog.students.some(s=>s.id===body.studentId))&&
   (!parent||parent.id===body.parentId&&parent.courseId===courseId&&parent.studentId===body.studentId))return;
 }else if('itemId' in command.body&&'courseId' in command){
  const {itemId}=command.body;
  const item=await request(interventionPath(command.courseId,itemId),interventionSchema,me);
  if(me.role==='学生端'&&item.id===itemId&&item.studentId===me.userId&&
   item.courseId===command.courseId&&item.courseId===context.courseId)return;
 }else if('courseId' in command){
  const questionId=command.kind==='reply'?command.body.questionId:undefined;
  const section=command.kind==='quiz'?'quiz':command.kind==='progress'?'resources':'questions';
  const data=await request(learningPath(command.courseId,section,1,questionId),learningSchema,me);
  if(data.courseId===command.courseId&&command.courseId===context.courseId&&
   (!questionId||data.questions.some(q=>q.id===questionId)))return;
 }else if(context.workId){
  const work=await request('/works/'+context.workId,workSchema,me);
  if(work.id===context.workId&&work.assignmentId===context.assignmentId&&work.courseId===context.courseId)return;
 }else if(attempt.command.kind==='batch'){
  const active=await request('/me',meSchema,me);
  if(actorKey(active)===actorKey(me)&&attempt.command.body.targets.every(t=>active.courses.some(c=>t.courseId===c.id)))return;
 }
 throw new TeachingError(404,'当前身份无法查看原请求对应的教学记录。');
}
