import {update} from 'idb-keyval';
import {listSchema,workSchema,type BatchInput,type Command,type Me,type WorkDetail,type WorkSummary} from '../shared/teaching-api.ts';
import {formatItemAnswer,type AssignmentQuestionInput} from '../shared/assignment-rules.ts';
import {actorKey,base,deliver,matchesReceipt,readReceipt,recoverAttempt,request,TeachingError,type Attempt} from './remote-teaching/client.ts';
import {teachingDrafts} from './remote-teaching/draft-store.ts';
import type {Store,Work} from './identity.ts';
import type {QuizQuestion} from './course-quiz.ts';

type SchoolWork=Work & Pick<WorkSummary,'revision'|'paperVersion'|'assignmentRevision'>;
type AssignmentCommand=Extract<Command,{kind:'batch'|'grade'|'submit'|'publish'|'quiz'|'ask'}>;
type Scope={courseId:number;workId?:number;assignmentId?:string};
const stale=(message='任务已变更，请刷新后核对。')=>new TeachingError(409,message);

function project(me:Me,row:WorkSummary,detail?:WorkDetail):SchoolWork{
 const course=me.courses.find(c=>c.id===row.courseId);
 if(!course||me.role==='学生端'&&row.studentId!==me.userId)throw stale();
 return {
  ...row,course:course.name,score:row.score??0,comment:detail?.comment??'',
  question:detail?.items.map(q=>q.question).join('\n')??'',
  answer:detail?.items.map(q=>formatItemAnswer(q,q.answer)).join('\n')??'',
  ...(detail?{items:detail.items,gradedAt:detail.gradedAt,resultPublishedAt:detail.publishedAt}:{}),
 };
}

// The teacher's /me projection contains labels and references, never bank keys.
// The original form has no explicit consent for papers with public answers.
export function schoolAssignmentBank(me:Me,courseId:number):QuizQuestion[]{
 const course=me.courses.find(c=>c.id===courseId);
 if(!course||me.role!=='教师端')return [];
 return course.questions.filter(q=>!q.disclosure).map(q=>({
  courseId,courseGroupId:course.groupId,id:q.id,version:q.version,question:q.question,type:q.type,
  enabled:true,assignmentEnabled:true,selfTestEnabled:false,point:'',options:[],correct:-1,explanation:'',
 }));
}

export async function loadSchoolAssignments(me:Me,store:Store,signal:AbortSignal):Promise<Store>{
 if(me.role==='管理端')return store;
 const works=new Map<number,Work>();
 // Never initiate an unbounded request per submission. Load summary pages
 // only, then fetch a single authorized paper when its original dialog opens.
 for(const course of me.courses){
  let page=1;
  for(;;){
   const result=await request('/courses/'+course.id+'/works?page='+page+'&pageSize=100',listSchema,me,signal);
   if(result.page!==page||result.items.some(row=>row.courseId!==course.id))throw stale();
   for(const row of result.items)works.set(row.id,project(me,row));
   if(page*result.pageSize>=result.total)break;
   if(!result.items.length)throw stale();
   page++;
  }
 }
 return {...store,works:[...works.values()]};
}

// Polling returns summaries only. Leave the active paper mounted while
// both revisions and the owner still match. Lost rows are never retained.
export function refreshedWorks(previous:Work[],incoming:Work[]){
 const details=new Map(previous.filter(w=>w.items?.length).map(w=>[w.id,w as SchoolWork]));
 return incoming.map(w=>{
  const before=details.get(w.id),row=w as SchoolWork;
  if(before&&row.revision!==undefined&&row.revision===before.revision&&before.assignmentRevision===row.assignmentRevision&&
    before.assignmentId===row.assignmentId&&before.studentId===row.studentId&&before.courseId===row.courseId&&before.status===row.status)return before;
  return w;
 });
}

export async function readSchoolWork(me:Me,summary:Work,signal:AbortSignal){
 const detail=await request('/works/'+summary.id,workSchema,me,signal);
 if(detail.id!==summary.id||detail.assignmentId!==summary.assignmentId||detail.courseId!==summary.courseId||
   detail.studentId!==summary.studentId||detail.assignmentRevision!==(summary as SchoolWork).assignmentRevision||detail.revision!==(summary as SchoolWork).revision||detail.status!==summary.status)
  throw stale();
 return project(me,detail,detail);
}

export function assignmentBatch(me:Me,baseCourseId:number,courseIds:number[],draft:Record<string,string>,
 questions:AssignmentQuestionInput[]):BatchInput{
 const baseCourse=me.courses.find(c=>c.id===baseCourseId);
 if(me.role!=='教师端'||!baseCourse||!courseIds.length||new Set(courseIds).size!==courseIds.length)throw stale('请重新确认发布班级。');
 const validate=(courseId:number)=>{
  const course=me.courses.find(c=>c.id===courseId);
  if(!course||course.phase==='已结束'||course.id!==baseCourse.id&&(!baseCourse.groupId||baseCourse.groupId!==course.groupId||baseCourse.term!==course.term))
   throw stale('课程分组或授课范围已变化，请重新选班。');
  for(const [index,q] of questions.entries()){
   const ref=q.sourceQuestion;
   if(!ref)continue;
   const row=course.questions.find(item=>item.id===ref.id&&item.version===ref.version);
   if(!row||row.disclosure||row.question!==q.question||(row.type??'单选题')!==(q.type??'单选题'))
    throw stale(course.className+'第 '+(index+1)+' 题已公开、停用或版本不同，请重新选题。');
  }
  return {courseId,rosterVersion:course.rosterVersion,bankVersion:course.bankVersion};
 };
 const targets=courseIds.map(validate);
 // Keep the unchecked source section in the authorization and version checks
 // without creating an assignment for that section.
 const sourceCourse=courseIds.includes(baseCourseId)?undefined:validate(baseCourseId);
 return {...(sourceCourse?{sourceCourse}:{}),title:draft.title.trim(),paperVersion:2,kind:draft.kind==='测验'?'测验':'作业',targets,
  ...(draft.dueAt?{dueAt:new Date(draft.dueAt).toISOString()}:{}),
  questions:questions.map(q=>q.sourceQuestion?{sourceQuestion:q.sourceQuestion,max:q.max,question:''}:q)};
}

export function assignmentAction(work:Work,kind:'submit'|'grade'|'publish',draft:Record<string,string>={}):AssignmentCommand{
 const {revision:expectedRevision,paperVersion,id:workId,items}=work as SchoolWork;
 if(!Number.isSafeInteger(expectedRevision)||!work.assignmentId)throw stale();
 if(kind==='publish')return {kind,workId,body:{expectedRevision}};
 if(!items?.length)throw stale();
 if(kind==='submit'){
  const answers=Object.fromEntries(items.map(q=>[q.id,draft['answer:'+q.id]||'']));
  return {kind,workId,body:{paperVersion,expectedRevision,answers}};
 }
 const grades=Object.fromEntries(items.map(q=>[q.id,{awarded:Number(draft['grade:'+q.id]),comment:draft['comment:'+q.id]||'',
  releaseAnswer:draft['release:'+q.id]==='true'}]));
 return {kind,workId,body:{expectedRevision,grades,comment:draft.comment||''}};
}

// Persist only a fingerprint and the request ID. No answer, mark or teacher
// comment is copied into the pending ledger. IndexedDB serializes tabs.
export async function commitSchoolAssignment(me:Me,command:AssignmentCommand|import('../shared/teaching-api.ts').InterventionCommand|import('../shared/experiment-api.ts').ExperimentCommand,scope:Scope,requestId:string=crypto.randomUUID(),
 storage=teachingDrafts){
 const started=Date.now();
 const bytes=new TextEncoder().encode(JSON.stringify(command));
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const key=base+'/'+actorKey(me)+'/assignment/'+digest;
 type Intent={id:string;confirmedAt?:number};
 let id=requestId,recover=false;
 await update<Intent>(key,previous=>{
  // A tab can start its digest before a competing tab confirms the same
  // request. Its later IDB transaction still belongs to the original turn.
  if(previous&&(previous.confirmedAt===undefined||previous.confirmedAt>=started||previous.id===requestId)){
   id=previous.id;recover=true;return previous;
  }
  return {id};
 },storage);
 const attempt:Attempt={id,stamp:id,command,original:{}};
 async function finish(confirmed=false){
  await update<Intent|undefined>(key,current=>current?.id===id&&current.confirmedAt===undefined?
   (confirmed?{id,confirmedAt:Date.now()}:undefined):current,storage);
 }
 if(recover){
  const receipt=await recoverAttempt(me,attempt,scope);
  if(receipt==='stale'){await finish();throw stale()}
  if(receipt){
   if(!matchesReceipt(receipt,attempt,scope))throw stale();
   await finish(true);return receipt;
  }
 }
 try{
  const receipt=await deliver(me,attempt);
  if(!matchesReceipt(receipt,attempt,scope))throw Error('回执与本次作业不匹配。');
  await finish(true);return receipt;
 }catch(error){
  if((command.kind==='quiz'||command.kind==='ask'||command.kind==='intervene'||command.kind==='feedback'||command.kind.startsWith('exp'))&&(!(error instanceof TeachingError)||error.status>=500)){
   // A completed attempt advances the revision. Reconcile its original
   // request before refreshing so a lost reply cannot become a new try.
   const receipt=await readReceipt(me,attempt).catch(()=>undefined);
   if(receipt&&matchesReceipt(receipt,attempt,scope)){await finish(true);return receipt}
  }
  if(error instanceof TeachingError&&[400,409,413,422].includes(error.status))await finish();
  throw error;
 }
}
