import type {Pool,PoolClient} from 'pg';
import {teacherTaskDraftId} from '../../shared/teacher-task-draft-id.ts';
import {teacherTaskBusinessDigest,teacherTaskModelInput,type TeacherTask,type TeacherTaskInput,type TeacherTaskPrepRef,type TeacherTaskPrepStage} from '../../shared/teacher-tasks.ts';
import {type Actor,fail} from './context.ts';
import {authorizeCourse,authorizedCourses,inTransaction,lockCourseActivity,lockSchool} from './db.ts';
import {createHash} from 'node:crypto';
import {teacherQAIdentity,teacherQAPrompt} from '../../shared/teacher-qa-draft.ts';
import {verifyTaskQA} from './course-qa-requests.ts';

const fields=`id,mode,model_id::float8 AS "modelId",model_revision::float8 AS revision,digest,sources,
 (SELECT business_digest FROM teaching.teacher_task_business_refs b WHERE (b.iss,b.teacher_id,b.id)=(teacher_task_refs.iss,teacher_task_refs.teacher_id,teacher_task_refs.id)) AS "businessDigest",
 created_at AS "createdAt",created_at<=statement_timestamp()-interval '24 hours' AS expired,prep_stage AS "prepStage",prep_task_id AS "prepId"`;
type Row=Omit<TeacherTask,'createdAt'|'businessDigest'|'prepStage'>&{createdAt:Date;businessDigest:string|null;prepStage:TeacherTaskPrepStage|null;prepId:string|null};
const view=({businessDigest,prepStage,prepId,...row}:Row):TeacherTask=>({...row,...(businessDigest?{businessDigest}:{}),...(prepStage?{prepStage}:{}),createdAt:row.createdAt.toISOString()});
async function noHold(c:PoolClient,actor:Actor){
 if((await c.query("SELECT FROM teaching.school_holds WHERE iss=$1 AND active AND target IN ('',$2)",[actor.iss,actor.sub])).rowCount)fail(403,'学校或教师账户已暂停。');
}
async function course(c:PoolClient,actor:Actor,id:number){
 if(actor.role!=='教师端'||!actor.courseIds?.includes(id))fail(403,'需要本课程的教师授权。');
 await lockSchool(c,actor);
 await noHold(c,actor);
 const base=await authorizeCourse(c,actor,id,false),courses=(await authorizedCourses(c,actor)).filter(x=>x.group_id===base.group_id&&x.term===base.term).map(x=>x.course_id);
 await lockCourseActivity(c,courses);
 await authorizeCourse(c,actor,id,false);
 return courses;
}
export async function editions(c:PoolClient,courseId:number,ids:string[],includeText=false){
 const {rows}=await c.query<{id:string;version:number;file:string;name:string;body:string|null}>(`
  SELECT id,version,content->>'fileId' AS file,content->>'name' AS name,CASE WHEN $3 THEN content->>'text' END AS body FROM (
   SELECT DISTINCT ON(id) id,version,kind,removed,content FROM teaching.course_editions
   WHERE course_id=$1 AND id=ANY($2::text[]) ORDER BY id,version DESC
  ) e WHERE NOT removed AND kind='material'`,[courseId,ids,includeText]);
 return new Map(rows.map(r=>[r.id,r]));
}
function available(sources:TeacherTaskInput['sources'],current:Awaited<ReturnType<typeof editions>>){
 return sources.every(s=>current.get(s.edition)?.version===s.revision&&current.get(s.edition)?.file===s.fileId);
}
const prepFailure=()=>fail(409,'前序备课回执或原件范围已变化，请重新核对；未发送新请求。');
const equalSourceRefs=(a:TeacherTaskInput['sources'],b:TeacherTaskInput['sources'])=>a.length===b.length&&a.every((x,i)=>{const y=b[i];return x.edition===y.edition&&x.revision===y.revision&&x.fileId===y.fileId});
function equalPrepRef(a:TeacherTaskPrepRef|undefined,b:TeacherTaskPrepRef|undefined){
 return !a&&!b||!!a&&!!b&&a.id===b.id&&a.modelId===b.modelId&&a.revision===b.revision&&a.digest===b.digest&&a.phase===b.phase;
}
async function prepDependency(c:PoolClient,actor:Actor,courseId:number,mode:string,modelId:number,revision:number,sources:TeacherTaskInput['sources'],stage:TeacherTaskPrepStage|undefined,previousId:string|undefined,currentId:string):Promise<TeacherTaskPrepRef|undefined>{
 if(!stage||stage==='review'){
  if(previousId||stage&&mode!=='备课')prepFailure();
  return;
 }
 if(mode!=='备课'||!previousId||previousId===currentId)prepFailure();
 const {rows:[prior]}=await c.query<Row>(`SELECT ${fields} FROM teaching.teacher_task_refs WHERE iss=$1 AND teacher_id=$2 AND course_id=$3 AND id=$4`,[actor.iss,actor.sub,courseId,previousId]);
 if(!prior||prior.expired||prior.mode!=='备课'||(stage==='supplement'?prior.prepStage!=='review':prior.prepStage==='review')||
    prior.modelId!==modelId||prior.revision!==revision||!equalSourceRefs(prior.sources,sources))prepFailure();
 if(!(await c.query(`SELECT FROM teaching.teacher_task_settlements s JOIN teaching.teacher_task_dispatches d USING(iss,teacher_id,id) WHERE s.iss=$1 AND s.teacher_id=$2 AND s.id=$3`,[actor.iss,actor.sub,prior.id])).rowCount)prepFailure();
 return {id:prior.id,modelId:prior.modelId,revision:prior.revision,digest:prior.digest,phase:stage==='supplement'?'review':'lesson'};
}
export function registerTeacherTask(pool:Pool,actor:Actor,courseId:number,id:string,input:TeacherTaskInput){
 return inTransaction(pool,async c=>{
  const courses=await course(c,actor,courseId);
  const sources=input.sources;
  const previous=await prepDependency(c,actor,courseId,input.mode,input.modelId,input.revision,sources,input.prepStage,input.prepRef?.id,id);
  if(!equalPrepRef(previous,input.prepRef))prepFailure();
  const qa=input.qa,identity=qa&&await teacherQAIdentity(qa.ids);
  if(qa){
   if(input.mode!=='答疑'||identity!.id!==id)fail(409,'学生疑问与原拟答任务不匹配。');
   await verifyTaskQA(c,courses,qa.ids,hashText(qa.question));
  }
  if(!available(sources,await editions(c,courseId,sources.map(s=>s.edition))))fail(409,'原课程资料已更新或撤回，请重新核对。');
  const scope=[actor.iss,actor.sub,courseId];
  // Serialize both the original wire digest and the canonical business key.
  // Duplicate registrations return the authoritative original operation.
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teacher-task',...scope,input.businessDigest])]);
  let {rows}=await c.query<Row>(`SELECT ${fields} FROM teaching.teacher_task_refs WHERE iss=$1 AND teacher_id=$2 AND course_id=$3
   AND (id=$4 OR digest=$5 OR EXISTS(SELECT FROM teaching.teacher_task_business_refs b WHERE (b.iss,b.teacher_id,b.id)=(teacher_task_refs.iss,teacher_task_refs.teacher_id,teacher_task_refs.id) AND b.business_digest=$6))`,
   [...scope,id,input.digest,input.businessDigest]);
  if(!rows.length){
  await c.query(`INSERT INTO teaching.teacher_task_refs(iss,teacher_id,course_id,id,mode,model_id,model_revision,digest,sources,prep_stage,prep_task_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
   [...scope,id,input.mode,input.modelId,input.revision,input.digest,JSON.stringify(sources),input.prepStage??null,previous?.id??null]);
  ({rows}=await c.query<Row>(`SELECT ${fields} FROM teaching.teacher_task_refs WHERE iss=$1 AND teacher_id=$2 AND course_id=$3 AND (id=$4 OR digest=$5)`,[...scope,id,input.digest]));
  }
  if(!rows.length)fail(409,'任务登记内容不一致。');
  const row=rows[0];
  if(rows.length!==1||row.id===id&&row.digest!==input.digest||row.businessDigest&&row.businessDigest!==input.businessDigest||row.mode!==input.mode||row.modelId!==input.modelId||row.revision!==input.revision||row.prepStage!==(input.prepStage??null)||row.prepId!==(previous?.id??null)||
   row.sources.length!==sources.length||!row.sources.every((s,i)=>s.edition===sources[i].edition&&s.revision===sources[i].revision&&s.fileId===sources[i].fileId))
   fail(409,'请求编号或课程资料与原登记不一致。');
  await c.query('INSERT INTO teaching.teacher_task_business_refs(iss,teacher_id,id,course_id,business_digest) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[actor.iss,actor.sub,row.id,courseId,input.businessDigest]);
  const stored=await c.query('SELECT FROM teaching.teacher_task_business_refs WHERE iss=$1 AND teacher_id=$2 AND id=$3 AND business_digest=$4',[actor.iss,actor.sub,row.id,input.businessDigest]);
  if(!stored.rowCount)fail(409,'任务业务键与原记录不匹配。');
  row.businessDigest=input.businessDigest;
  if(qa&&row.id!==identity!.id)fail(409,'学生疑问与原任务编号不匹配。');
  if(qa)await c.query('INSERT INTO teaching.teacher_task_qa(iss,teacher_id,id,request_ids,question_digest) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[actor.iss,actor.sub,row.id,[...qa.ids].sort(),hashText(qa.question)]);
  const link=await taskQA(c,actor,row.id);
  if(!!link!==!!qa||link&&qa&&(link.question_digest!==hashText(qa.question)||JSON.stringify(link.request_ids)!==JSON.stringify([...qa.ids].sort())))fail(409,'学生疑问与原登记不一致。');
  return view(row);
 });
}
export function listTeacherTasks(pool:Pool,actor:Actor,courseId:number,id?:string){
 return inTransaction(pool,async c=>{
  await course(c,actor,courseId);
  const {rows}=await c.query<Row>(`SELECT ${fields} FROM teaching.teacher_task_refs WHERE iss=$1 AND teacher_id=$2 AND course_id=$3
   AND ($4::uuid IS NULL OR id=$4) ORDER BY created_at DESC,id DESC LIMIT 30`,[actor.iss,actor.sub,courseId,id??null]);
  const current=await editions(c,courseId,[...new Set(rows.flatMap(r=>r.sources.map(s=>s.edition)))]);
  return {items:rows.filter(r=>available(r.sources,current)).map(view)};
 });
}
// Called under the same school + all target course locks as the quiz insert.
// A shared question bank may not broaden a class-private original's audience.
export async function attachTaskDraft(c:PoolClient,actor:Actor,ref:{courseId:number;operation:string;index:number},targets:number[],quizId:string){
 await noHold(c,actor);
 if(!targets.includes(ref.courseId)||quizId!==await teacherTaskDraftId(actor.iss,actor.sub,ref.operation,ref.index))fail(409,'题目与原任务不一致。');
 const {rows:[r]}=await c.query<Row>(`SELECT ${fields} FROM teaching.teacher_task_refs
  WHERE iss=$1 AND teacher_id=$2 AND course_id=$3 AND id=$4`,[actor.iss,actor.sub,ref.courseId,ref.operation]);
 if(!r||r.mode!=='出题'||r.expired||!(await c.query('SELECT FROM teaching.teacher_task_quiz_counts WHERE iss=$1 AND teacher_id=$2 AND id=$3 AND quiz_count>$4',[actor.iss,actor.sub,r.id,ref.index])).rowCount)fail(409,'原出题回执缺少对应题目，请核对。');
 for(const id of targets){
  if(!available(r.sources,await editions(c,id,r.sources.map(s=>s.edition))))fail(409,'原件并未授权给共享题库的所有教学班；未写入题库。');
 }
 await c.query('INSERT INTO teaching.teacher_task_quiz_refs(iss,teacher_id,task_id,quiz_id) VALUES($1,$2,$3,$4)',[actor.iss,actor.sub,ref.operation,quizId]);
}
const hashText=(value:string)=>createHash('sha256').update(value).digest('hex');
async function taskQA(c:PoolClient,actor:Actor,id:string){
 const {rows:[r]}=await c.query<{request_ids:string[];question_digest:string}>('SELECT request_ids,question_digest FROM teaching.teacher_task_qa WHERE iss=$1 AND teacher_id=$2 AND id=$3',[actor.iss,actor.sub,id]);return r;
}
type Target={id:string;courseId:number;modelId:number;revision:number;digest:string;settledText?:string;input?:{question:string;mode:string;coverageScope?:unknown;prepStage?:unknown;prepRef?:unknown;recentContext?:unknown;currentLessonDraft?:unknown;previousReview?:unknown;sources:{material:string;text:string}[]}};
async function check(c:PoolClient,actor:Actor,t:Target){
  const courses=await course(c,actor,t.courseId);
  const {rows:[r]}=await c.query<Row>(`SELECT ${fields} FROM teaching.teacher_task_refs
   WHERE iss=$1 AND teacher_id=$2 AND course_id=$3 AND id=$4`,[actor.iss,actor.sub,t.courseId,t.id]);
  if(!r||r.digest!==t.digest||r.modelId!==t.modelId||r.revision!==t.revision||r.expired)fail(409,'未找到有效的原教学请求，请核对用量，不会重新生成。');
  const current=await editions(c,t.courseId,r.sources.map(s=>s.edition),!!t.input);
  if(!available(r.sources,current))fail(409,'原课程资料已更新或撤回。');
  const qa=await taskQA(c,actor,r.id);
  const previous=await prepDependency(c,actor,t.courseId,r.mode,r.modelId,r.revision,r.sources,r.prepStage??undefined,r.prepId??undefined,r.id);
  if(t.input){
   const typed=teacherTaskModelInput.safeParse(t.input);
   if(!typed.success||typed.data.prepStage!==(r.prepStage??undefined)||!equalPrepRef(typed.data.prepRef,previous)||!r.businessDigest||r.businessDigest!==await teacherTaskBusinessDigest(t.courseId,t.modelId,t.revision,r.sources,typed.data,qa?.request_ids))fail(409,'教学任务业务键不匹配，请核对原记录。');
   const names=r.sources.map((s,i)=>t.input!.coverageScope?'资料'+(i+1):current.get(s.edition)!.name);
   const used=[...new Set(t.input.sources.map(s=>s.material))];
   for(const hit of t.input.sources){
    const ref=r.sources[names.indexOf(hit.material)],excerpt=typeof hit.text==='string'?hit.text.replace(/^…|…$/gu,'').trim():'';
    if(!ref||!excerpt||!current.get(ref.edition)?.body?.includes(excerpt))fail(409,'资料引文与已登记版本原文不符。');
   }
   if(t.input.currentLessonDraft!==undefined||t.input.previousReview!==undefined||t.input.recentContext!==undefined||t.input.mode!==r.mode||names.length!==used.length||names.some((n,i)=>n!==used[i]))fail(409,'教学输入和登记原件不一致。');
  }
  const identity=qa&&await teacherQAIdentity(qa.request_ids);
  if(qa){
   const question=await verifyTaskQA(c,courses,qa.request_ids,qa.question_digest);
   if(identity!.id!==r.id||t.input&&t.input.question!==teacherQAPrompt(question))fail(409,'学生疑问与原拟答任务不匹配。');
  }
  return {mode:r.mode,legacyId:identity?.legacyId,prepRef:previous};
}
export async function verifyTeacherTask(pool:Pool,actor:Actor,t:Target,launch?:()=>Promise<{response:Promise<Response>}>,commit?:()=>Promise<unknown>){
 if(commit)return inTransaction(pool,async c=>{await check(c,actor,t);return commit()});
 const key=[actor.iss,actor.sub,t.id];
 const proof=await inTransaction(pool,async c=>{
  const {mode,legacyId,prepRef}=await check(c,actor,t);
  if(launch){
   const claim=await c.query('INSERT INTO teaching.teacher_task_dispatches(iss,teacher_id,id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',key);
   if(!claim.rowCount)fail(409,'原任务已提交或结果未知，只能核对回执。');
  }
  if(t.settledText!==undefined){
   await c.query('INSERT INTO teaching.teacher_task_settlements(iss,teacher_id,id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',key);
   if(mode==='出题'){
    const parsed=JSON.parse(t.settledText),count=Array.isArray(parsed.quizzes)?parsed.quizzes.length:0;
    if(count>10)fail(409,'原出题回执不符合结构。');
    await c.query('INSERT INTO teaching.teacher_task_quiz_counts(iss,teacher_id,id,quiz_count) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[...key,count]);
   }
  }
  const dispatched=!!(await c.query('SELECT FROM teaching.teacher_task_dispatches WHERE iss=$1 AND teacher_id=$2 AND id=$3',key)).rowCount;
  return {dispatched,legacyId,prepRef};
 });
 if(!launch)return proof;
 // A committed dispatch fence survives process death. Reacquire the same
 // authoritative locks for actual synchronous transport start, not for the
 // network wait. If revocation wins this gap no transport leaves the process.
 return inTransaction(pool,async c=>{
  await check(c,actor,t);
  const {response}=await launch();
  return {...proof,response};
 });
}
