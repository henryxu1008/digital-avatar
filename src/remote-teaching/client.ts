import {schoolFetch} from '../school-session.ts';
import type {ReviewRequestInput} from '../../shared/assignment-requests.ts';
import {requestBody,teachingBase} from '../../shared/request-limits.mjs';
import type {LibraryCommand} from '../../shared/library-api.ts';
import type {AvatarCommand} from '../../shared/avatar-api.ts';
import type {ResourceCommand} from '../../shared/resource-api.ts';
import type {ResourceReviewCommand} from '../../shared/resource-review.ts';
import type {ConversationCommandBody} from '../../shared/conversation-api.ts';
import type {StudioArchiveCommand} from '../../shared/studio-archive.ts';
import {courseGraphSchema,graphPath,type GraphCommand} from '../../shared/knowledge-api.ts';
import {interventionSchema,interventionsSchema,learningSchema,meSchema,receiptSchema,workSchema} from '../../shared/teaching-api.ts';
import type {Command,Me,Receipt} from '../../shared/teaching-api.ts';
import {alertsPath,alertsSchema} from '../../shared/teaching-alerts.ts';
import {experimentBase,experimentPaths,experimentRunSchema,experimentsSchema,type ExperimentCommand} from '../../shared/experiment-api.ts';

export const base=teachingBase;
export const actorKey=(me:Me)=>encodeURIComponent(JSON.stringify([me.school,me.userId,me.role]));

export class TeachingError extends Error{
 constructor(publicStatus:number,message:string){
  super(message);
  this.status=publicStatus;
 }
 readonly status:number;
}

export async function request<T>(path:string,schema:{parse:(data:unknown)=>T},me?:Me,
 signal?:AbortSignal,write?:{id:string;command:Command|LibraryCommand|AvatarCommand|ResourceCommand|ResourceReviewCommand|StudioArchiveCommand|
  {kind:'publishNotice';body:import('../../shared/school-announcements.ts').PublishInput}|{kind:'noticeRead';body:import('../../shared/school-announcements.ts').MarkNotices}|
  {kind:'personalLanguage';body:import('../../shared/school-preferences.ts').PreferenceInput}|{kind:'teacherTask';body:import('../../shared/teacher-tasks.ts').TeacherTaskInput}|{kind:'schoolTool';body:import('../../shared/school-tools.ts').ToolInput}|{kind:'selfExperiment';body:import('../../shared/self-experiment-api.ts').SelfInput}|
  {kind:'schoolMcpCall';body:import('../../shared/school-mcp-call.ts').SchoolMcpCall}|{kind:'studioNote';body:import('../../shared/resource-api.ts').StudioNoteInput}|{kind:'courseDiscussionNote';body:import('../../shared/resource-api.ts').CourseDiscussionNoteInput}|
  {kind:'teacherStudioKnowledge';body:import('../../shared/resource-api.ts').TeacherStudioKnowledgeInput}|
  {kind:'qaRequest';body:import('../../shared/teaching-editions.ts').QARequestBody}|
  {kind:'reviewProgress';body:import('../../shared/teaching-editions.ts').ReviewStep}|{kind:'edition';body:import('../../shared/teaching-editions.ts').EditionBody}|{kind:'conversation';body:ConversationCommandBody}|{kind:'reviewRequest';body:ReviewRequestInput}|{kind:'rosterProposal';body:import('../../shared/roster-proposals.ts').RosterProposalInput}|{kind:'flashcard';body:import('../../shared/flashcard-publication.ts').FlashcardDraftInput|import('../../shared/flashcard-publication.ts').FlashcardPublicationInput}},current?:{tag:string;data:T},timeoutMs=20000):Promise<T>{
 const headers:Record<string,string>={Accept:'application/json'};
 if(!write)headers['X-Teaching-Format']='2';
 if(me)headers['X-Teaching-Actor']=actorKey(me);
 if(current&&!write)headers['If-None-Match']=current.tag;
 if(write){
  headers['Content-Type']='application/json';
  headers['Idempotency-Key']=write.id;
 }
 const timeout=AbortSignal.timeout(timeoutMs);
 const response=await schoolFetch(base+path,{
  method:write?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',
  headers,body:write?requestBody(base+path,write.command.body,()=>new TeachingError(413,'教学请求过大。')):undefined,
  signal:signal?AbortSignal.any([timeout,signal]):timeout,
 });
 if(current&&!write&&response.status===304&&response.headers.get('etag')===current.tag)return current.data;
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

const isExperiment=(command:Command):command is ExperimentCommand=>Object.hasOwn(experimentPaths,command.kind);
export const experimentsPath=(courseId:number,page=1)=>experimentBase(courseId)+'?page='+page+'&pageSize=20';
export const experimentRunPath=(courseId:number,runId:string)=>experimentBase(courseId)+'/runs/'+encodeURIComponent(runId);

export function destination(command:Command){
 if(isExperiment(command))return experimentBase(command.courseId)+experimentPaths[command.kind];
 switch(command.kind){
  case 'graph':return graphPath(command.courseId);
  case 'restoreGraph':return graphPath(command.courseId)+'/restore';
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
  case 'alertDecision':return '/courses/'+command.courseId+'/alerts/decisions';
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

type Context={courseId:number;assignmentId?:string;workId?:number;alertStudent?:string;experiment?:{projectId?:string;assignmentId?:string;runId?:string}};
function experimentContext(command:ExperimentCommand,context:Context){
 const {experiment}=context;
 if(command.courseId!==context.courseId)return false;
 if(command.kind==='expTemplate')return !experiment?.projectId||experiment.projectId===command.body.templateId;
 if(command.kind==='expAssign'||command.kind==='expExtend')
  return !experiment?.assignmentId||experiment.assignmentId===command.body.assignmentId;
 return !experiment?.runId||experiment.runId===command.body.runId;
}

function learningTarget(body:Extract<Exclude<Command,GraphCommand>,{courseId:number}>['body']){
 // A question advances the experiment run. Scheduling creates an assignment.
 // Match these objects before considering the question or template IDs.
 if('runId' in body)return body.runId;
 if('assignmentId' in body)return body.assignmentId;
 if('templateId' in body)return body.templateId;
 if('decisionId' in body)return body.decisionId;
 if('interventionId' in body)return body.interventionId;
 if('itemId' in body)return body.itemId;
 if('resourceId' in body)return body.resourceId;
 return body.questionId;
}

export function matchesReceipt(receipt:Receipt,attempt:Attempt,context:Context){
 const {courseId,assignmentId}=context;
 const {command,id}=attempt;
 if(receipt.requestId!==id||receipt.kind!==command.kind)return false;
 if((command.kind==='alertDecision'||command.kind==='intervene'&&command.body.alertVersion)&&
  (!context.alertStudent||command.body.studentId!==context.alertStudent))return false;
 const [target]=receipt.targets;
 if(command.kind==='graph'||command.kind==='restoreGraph'){
  const action=command.kind==='graph'?command.body.studio?.action:undefined;
  const next=command.body.expectedRevision+(!action||action==='approve'?1:0);
  return receipt.targets.length===1&&command.courseId===courseId&&target.courseId===courseId&&
   target.revision===next&&!target.learningId&&!target.workId&&!target.assignmentId&&!target.version;
 }
 if(isExperiment(command)&&!experimentContext(command,context))return false;
 if(command.kind==='expAssign'&&command.body.additional){
  const expected=[{courseId,assignmentId:command.body.assignmentId},...command.body.additional];
  return expected.length===receipt.targets.length&&receipt.targets.every((t,i)=>
   t.courseId===expected[i].courseId&&t.learningId===expected[i].assignmentId&&t.revision===1&&!t.workId&&!t.assignmentId);
 }
 if('courseId' in command){
  const {body}=command;
  return receipt.targets.length===1&&target.courseId===courseId&&command.courseId===courseId&&
   target.assignmentId===undefined&&target.workId===undefined&&
   target.learningId===learningTarget(body)&&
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
 if(command.kind==='publish'&&JSON.stringify(target.withdrawAnswers)!==JSON.stringify(command.body.withdrawAnswers))return false;
 return target.assignmentId===assignmentId&&(command.kind==='deadline'?target.assignmentId===command.assignmentId&&target.workId===undefined:
  target.workId===command.workId&&target.workId===context.workId);
}

async function experimentScope(me:Me,command:ExperimentCommand){
 const {courseId,kind}=command;
 if(kind==='expTemplate'||kind==='expAssign'||kind==='expExtend'){
  if(me.role!=='教师端'&&!(kind==='expTemplate'&&me.role==='管理端'))return false;
  const catalog=await request(experimentsPath(courseId),experimentsSchema,me);
  if(catalog.courseId!==courseId)return false;
  if(kind==='expExtend')return catalog.assignments.some(a=>a.id===command.body.assignmentId&&a.courseId===courseId&&a.teacherId===me.userId);
  const template=catalog.templates.find(t=>t.id===command.body.templateId);
  if(kind==='expTemplate')return template?template.ownerId===me.userId&&template.official===(me.role==='管理端'):command.body.expectedRevision===0;
  if(!template||!template.official&&template.ownerId!==me.userId)return false;
  const enrolled=new Set(catalog.students.map(s=>s.id));
  return command.body.wholeClass===true||!!command.body.studentIds?.every(id=>enrolled.has(id));
 }
 const role=kind==='expFinalize'?'管理端':kind==='expReview'||kind==='expAnswer'?'教师端':'学生端';
 if(me.role!==role)return false;
 const {runId}=command.body;
 const run=await request(experimentRunPath(courseId,runId),experimentRunSchema,me);
 const {assignment}=run;
 if(kind==='expReview'&&assignment.official&&(assignment.rewardPoints||assignment.teacherRewardPoints)&&assignment.teacherId!==me.userId)return false;
 return run.id===runId&&run.courseId===courseId&&assignment.courseId===courseId&&assignment.id===run.assignmentId&&
  (role!=='学生端'||run.studentId===me.userId)&&
  (kind!=='expAnswer'||run.questions.some(q=>q.id===command.body.questionId));
}

// Receipt 404 is intentionally ambiguous. Check current ownership before
// allowing a retry, including a student's membership in the teacher's class.
export async function verifyScope(me:Me,attempt:Attempt,context:Context){
 const {command}=attempt;
 if(command.kind==='graph'||command.kind==='restoreGraph'){
  if(me.role==='教师端'&&context.courseId===command.courseId){
   const data=await request(graphPath(command.courseId),courseGraphSchema,me);
   if(data.courseId===command.courseId&&data.canEdit){
    const review=command.kind==='graph'?command.body.studio:undefined;
    if(review&&(data.model.revision!==command.body.expectedRevision||
      (review.action==='propose'?!!data.pending||!data.materialsDigest||data.materialsDigest!==review.materialsDigest:
       data.pending?.id!==review.id)))return 'stale' as const;
    return;
   }
  }
 }else if(isExperiment(command)){
  if(experimentContext(command,context)&&await experimentScope(me,command))return;
 }else if(command.kind==='alertDecision'){
  const {courseId,body:{studentId}}=command;
  if(me.role==='教师端'&&courseId===context.courseId&&context.alertStudent===studentId){
   const report=await request(alertsPath(courseId,{studentId,page:1}),alertsSchema,me);
   if(report.courseId===courseId&&report.studentId===studentId&&report.items.length===1&&report.items[0].studentId===studentId)return;
  }
 }else if(command.kind==='intervene'){
  const {courseId,body}=command;
  const catalog=await request(interventionsPath(courseId),interventionsSchema,me);
  const parent=body.parentId?await request(interventionPath(courseId,body.parentId),interventionSchema,me):undefined;
  if(me.role==='教师端'&&courseId===context.courseId&&catalog.courseId===courseId&&
   (!body.alertVersion||!!body.studentId&&body.studentId===context.alertStudent)&&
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
 }else if(context.workId&&(command.kind==='deadline'||'workId' in command)){
  const work=await request('/works/'+context.workId,workSchema,me);
  const owner=command.kind==='submit'?me.role==='学生端'&&work.studentId===me.userId:me.role==='教师端';
  const target=command.kind==='deadline'?work.assignmentId===command.assignmentId:work.id===command.workId;
  if(owner&&target&&work.id===context.workId&&work.assignmentId===context.assignmentId&&work.courseId===context.courseId){
   // The class deadline has its own version. A submission by one student
   // does not invalidate a deadline change for the rest of the class.
   const revision=command.kind==='deadline'?work.assignmentRevision:work.revision;
   if(revision!==command.body.expectedRevision)return 'stale' as const;
   return;
  }
 }else if(attempt.command.kind==='batch'){
  const active=await request('/me',meSchema,me);
  const {targets,sourceCourse}=attempt.command.body;
  const required=sourceCourse?[...targets,sourceCourse]:targets;
  if(actorKey(active)===actorKey(me)&&required.every(t=>active.courses.some(c=>t.courseId===c.id)))return;
 }
 throw new TeachingError(404,'当前身份无法查看原请求对应的教学记录。');
}

// A commit can become visible between the first receipt read and the work
// read. Once the original revision is gone, it cannot commit again. Check
// its receipt once more before deciding it lost to a different device.
export async function recoverAttempt(me:Me,attempt:Attempt,context:Context){
 async function lookup(){
  try{return await readReceipt(me,attempt)}
  catch(error){if(!(error instanceof TeachingError)||error.status!==404)throw error}
 }
 const receipt=await lookup();
 if(receipt)return receipt;
 if(await verifyScope(me,attempt,context)!=='stale')return;
 const committed=await lookup();
 if(committed)return committed;
 // Receipt reads intentionally hide a revoked scope behind the same 404.
 // Retain the original request ID unless the superseding work is still readable.
 if(await verifyScope(me,attempt,context)==='stale')return 'stale' as const;
 throw new TeachingError(409,'版本冲突，请核对最新记录。');
}
