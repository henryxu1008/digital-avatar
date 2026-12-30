import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {
 experimentInputs,type ExperimentCommand,type ExperimentKind,type ExperimentRunSummary,type ExperimentTemplate,
} from '../../shared/experiment-api.ts';
import {experimentCatalog} from '../../shared/experiment-catalog.ts';
import type {Command,Receipt} from '../../shared/teaching-api.ts';
import {fail,type Actor} from './context.ts';
import {activeStudentIds,type CourseRow} from './db.ts';
import {
 assertExperimentReviewer,authorizeExperimentAssignment,authorizeExperimentCourse,authorizeExperimentRun,authorizeExperimentTemplate,
} from './experiment-read.ts';
import {queueRewards} from './experiment-rewards.ts';

type Input<K extends ExperimentKind>=Extract<ExperimentCommand,{kind:K}>['body'];
type RunCommand=Exclude<ExperimentCommand,{kind:'expTemplate'|'expAssign'|'expExtend'}>;
type Targets=Receipt['targets'];
const missing=()=>fail(404,'教学资源不存在。');
const changed=()=>fail(409,'实验已更新，请刷新后核对。');
const target=(courseId:number,learningId:string,revision:number):Targets=>[{courseId,learningId,revision}];

export function isExperiment(command:Command):command is ExperimentCommand{
 return Object.hasOwn(experimentInputs,command.kind);
}

// Direct calls and HTTP requests must use the same normalized content for
// both persistence and the receipt digest. Validate before taking any locks.
export function parseExperiment(command:ExperimentCommand):ExperimentCommand{
 const parsed=experimentInputs[command.kind].safeParse(command.body);
 if(!parsed.success)fail(400,'实验请求参数无效，请核对后重试。');
 return {...command,body:parsed.data} as ExperimentCommand;
}

// Check the live role, course and recipient before claiming or replaying a
// receipt. Mutable workflow state is checked only by the first writer.
export async function authorizeExperimentCommand(client:PoolClient,actor:Actor,command:ExperimentCommand){
 const {kind,courseId}=command;
 let course:CourseRow;
 if(kind==='expTemplate'){
  if(actor.role!=='教师端'&&actor.role!=='管理端')return missing();
  course=command.body.expectedRevision===0?await authorizeExperimentCourse(client,actor,courseId):
   await authorizeExperimentTemplate(client,actor,command.body.templateId);
 }else if(kind==='expAssign'||kind==='expExtend'){
  if(actor.role!=='教师端')return missing();
  course=kind==='expAssign'?await authorizeExperimentCourse(client,actor,courseId):
   await authorizeExperimentAssignment(client,actor,command.body.assignmentId);
 }else{
  const role=kind==='expFinalize'?'管理端':kind==='expReview'||kind==='expAnswer'?'教师端':'学生端';
  if(actor.role!==role)return missing();
  course=await authorizeExperimentRun(client,actor,command.body.runId);
 }
 return course.course_id===courseId?course:missing();
}

async function saveTemplate(client:PoolClient,actor:Actor,courseId:number,body:Input<'expTemplate'>){
 const official=actor.role==='管理端';
 if(!official&&body.teacherRewardPoints)fail(400,'教师自建实验不能设置教师奖励。');
 if(!official&&(body.lifecycle||body.claimLimit||body.studentsPerTeacher))fail(400,'教师自建实验不能设置官方领取规则。');
 const lifecycle=official?body.lifecycle??(body.enabled?'已发布':'已下架'):null;
 if(official&&(lifecycle==='已发布')!==body.enabled)fail(400,'请核对实验发布状态。');
 if(body.claimLimit){
  const {rows:[n]}=await client.query('SELECT count(DISTINCT teacher_id)::int AS used FROM teaching.experiment_assignments WHERE template_id=$1 AND official',[body.templateId]);
  if(n.used>body.claimLimit)fail(409,'名额不能少于已领取教师数。');
 }
 const snapshot=official&&body.enabled?[{version:body.expectedRevision+1,publishedAt:new Date().toISOString(),
  title:body.title,references:body.references,guide:body.guide,acceptance:body.acceptance,teacherOnly:true,
  rewardPoints:body.rewardPoints,teacherRewardPoints:body.teacherRewardPoints,claimLimit:body.claimLimit,
  studentsPerTeacher:body.studentsPerTeacher}]:[];
 const params=[body.templateId,courseId,actor.sub,official,body.title,body.references,body.guide,
  body.acceptance,body.enabled,body.rewardPoints,body.teacherRewardPoints,
  lifecycle,body.claimLimit,body.studentsPerTeacher,JSON.stringify(snapshot)];
 const {rows}=body.expectedRevision===0?await client.query<{revision:number}>(`
  INSERT INTO teaching.experiment_templates(id,course_id,owner_id,official,title,reference_text,guide,
   acceptance,enabled,reward_points,teacher_reward_points,lifecycle,teacher_quota,student_quota,publications)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
  ON CONFLICT DO NOTHING RETURNING revision`,params):await client.query<{revision:number}>(`
  UPDATE teaching.experiment_templates SET title=$5,reference_text=$6,guide=$7,acceptance=$8,enabled=$9,
   reward_points=$10,teacher_reward_points=$11,lifecycle=$12,teacher_quota=$13,student_quota=$14,
   publications=publications||$15::jsonb,revision=revision+1,updated_at=statement_timestamp()
  WHERE id=$1 AND course_id=$2 AND owner_id=$3 AND official=$4 AND revision=$16 RETURNING revision`,
  [...params,body.expectedRevision]);
 if(!rows.length)changed();
 return target(courseId,body.templateId,rows[0].revision);
}

async function templateFor(client:PoolClient,actor:Actor,courseId:number,id:string):Promise<ExperimentTemplate>{
 const seed=experimentCatalog.find(t=>t.id===id);
 if(seed)return seed;
 const {rows}=await client.query<ExperimentTemplate>(`
  SELECT id,revision AS version,title,reference_text AS "references",guide,acceptance,enabled,official,teacher_quota AS "claimLimit",student_quota AS "studentsPerTeacher",
   reward_points::float8 AS "rewardPoints",teacher_reward_points::float8 AS "teacherRewardPoints"
  FROM teaching.experiment_templates WHERE id=$1 AND course_id=$2 AND (official OR owner_id=$3)
  FOR SHARE`,[id,courseId,actor.sub]);
 return rows[0]??missing();
}

// Both creation and extension hold the course row lock. The overlap query
// must run in a fresh statement after waiting, including for built-in seeds
// which have no editable template row to lock.
async function checkOverlap(client:PoolClient,courseId:number,templateId:string,dueAt:string,ids:string[],exclude?:string){
 const overlap=await client.query(`
  SELECT 1 FROM teaching.experiment_assignments a JOIN teaching.experiment_runs r ON r.assignment_id=a.id
  WHERE a.course_id=$1 AND a.template_id=$2 AND a.due_at=$3 AND r.student_id=ANY($4::text[])
   AND ($5::uuid IS NULL OR a.id<>$5) LIMIT 1`,[courseId,templateId,dueAt,ids,exclude??null]);
 if(overlap.rowCount)fail(409,'部分学生已有相同项目和截止时间的安排。');
}

async function assign(client:PoolClient,actor:Actor,course:CourseRow,body:Input<'expAssign'>,templateCourse=course.course_id,root=body.assignmentId){
 const courseId=course.course_id;
 if(course.roster_version!==body.rosterVersion)fail(409,'班级名单已更新，请重新选择。');
 const t=await templateFor(client,actor,templateCourse,body.templateId);
 if(!t.enabled||t.version!==body.templateVersion)fail(409,'实验项目已更新或停用，请刷新后核对。');
 const enrolled=new Set(await activeStudentIds(client,courseId));
 const ids=body.wholeClass?[...enrolled]:body.studentIds;
 if(!ids||!ids.length)fail(409,'班级暂无可安排的学生。');
 if(ids.some(id=>!enrolled.has(id)))return missing();
 if(t.official&&root===body.assignmentId){
  const total=ids.length+(body.additional??[]).reduce((sum,r)=>sum+r.studentIds.length,0);
  if(t.studentsPerTeacher&&total>t.studentsPerTeacher)fail(409,'超出每位教师可安排的学生人数。');
  if(t.claimLimit||t.studentsPerTeacher||t.teacherRewardPoints||t.rewardPoints){
   // The template course is already locked. Built-ins have no funded quota.
   const {rows:[claim]}=await client.query(`SELECT count(DISTINCT teacher_id)::int AS used,
     bool_or(teacher_id=$2) AS mine FROM teaching.experiment_assignments WHERE template_id=$1 AND official`,[t.id,actor.sub]);
   if(claim.mine||t.claimLimit&&claim.used>=t.claimLimit)fail(409,'该项目已领取或名额已用完。');
  }
 }
 await checkOverlap(client,courseId,t.id,body.dueAt,ids);
 const {rows}=await client.query<{revision:number}>(`
  INSERT INTO teaching.experiment_assignments(id,course_id,template_id,template_version,teacher_id,title,
   reference_text,guide,acceptance,due_at,whole_class,official,reward_points,teacher_reward_points,batch_root)
  SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15 WHERE $10::timestamptz>statement_timestamp()
  ON CONFLICT DO NOTHING RETURNING revision`,
  [body.assignmentId,courseId,t.id,t.version,actor.sub,t.title,t.references,t.guide,t.acceptance,body.dueAt,
   !!body.wholeClass,t.official,t.rewardPoints,t.teacherRewardPoints,root]);
 if(!rows.length)fail(409,'请核对截止时间，确认安排未重复且带奖官方项目未领取。');
 await client.query(`
  INSERT INTO teaching.experiment_runs(id,course_id,assignment_id,student_id)
  SELECT gen_random_uuid(),$1,$2,id FROM unnest($3::text[]) AS students(id)`,[courseId,body.assignmentId,ids]);
 return target(courseId,body.assignmentId,rows[0].revision);
}

async function extend(client:PoolClient,courseId:number,body:Input<'expExtend'>){
 const {assignmentId,expectedRevision,dueAt}=body;
 const {rows}=await client.query<{template_id:string}>(`
  SELECT template_id FROM teaching.experiment_assignments WHERE id=$1 AND course_id=$2 AND revision=$3
  FOR NO KEY UPDATE`,[assignmentId,courseId,expectedRevision]);
 if(!rows.length)changed();
 const active=new Set(await activeStudentIds(client,courseId));
 const {rows:runs}=await client.query<{student_id:string;status:string}>(`
  SELECT student_id,status FROM teaching.experiment_runs WHERE assignment_id=$1`,[assignmentId]);
 if(!runs.some(r=>active.has(r.student_id)&&['待开始','进行中','需补充'].includes(r.status))){
  fail(409,'该安排已无待完成实验的学生。');
 }
 await checkOverlap(client,courseId,rows[0].template_id,dueAt,runs.map(r=>r.student_id),assignmentId);
 const updated=await client.query<{revision:number}>(`
  UPDATE teaching.experiment_assignments SET due_at=$3,revision=revision+1
  WHERE id=$1 AND revision=$2 AND due_at<$3 AND $3::timestamptz>statement_timestamp()
  RETURNING revision`,[assignmentId,expectedRevision,dueAt]);
 if(!updated.rows.length)fail(409,'请选择晚于现在和原截止时间的新截止时间。');
 return target(courseId,assignmentId,updated.rows[0].revision);
}

type Run={
 status:ExperimentRunSummary['status'];revision:number;round:number;assignment_id:string;student_id:string;
 teacher_id:string;official:boolean;reward_points:number;teacher_reward_points:number;
};

async function lockRun(client:PoolClient,actor:Actor,command:RunCommand):Promise<Run>{
 const {kind,courseId,body:{runId,expectedRevision}}=command;
 // The deadline must not change while accepting work. Serializing passes on
 // the assignment also lets the last student trigger exactly one teacher award.
 if(kind==='expStart'||kind==='expSubmit'||kind==='expFinalize'){
  const lock=kind==='expFinalize'?'FOR NO KEY UPDATE':'FOR SHARE';
  await client.query(`
   SELECT a.id FROM teaching.experiment_assignments a JOIN teaching.experiment_runs r ON r.assignment_id=a.id
   WHERE r.id=$1 AND r.course_id=$2 ${lock} OF a`,[runId,courseId]);
 }
 const {rows:[run]}=await client.query<Run>(`
  SELECT r.status,r.revision,r.round,r.assignment_id,r.student_id,
   a.teacher_id,a.official,a.reward_points::float8,a.teacher_reward_points::float8
  FROM teaching.experiment_runs r JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
  WHERE r.id=$1 AND r.course_id=$2 FOR NO KEY UPDATE OF r`,[runId,courseId]);
 if(!run)return missing();
 if(kind==='expReview')assertExperimentReviewer(actor,run);
 if(run.revision!==expectedRevision)changed();
 return run;
}

async function saveSubmission(client:PoolClient,body:Input<'expSubmit'>,round:number,at:Date){
 const {runId,result,evidence,attachments}=body;
 const records=evidence.map(item=>({...item,id:randomUUID(),createdAt:at.toISOString()}));
 await client.query(`
  INSERT INTO teaching.experiment_submissions(run_id,round,result,evidence,submitted_at)
  VALUES ($1,$2,$3,$4::jsonb,$5)`,[runId,round,result,JSON.stringify(records),at]);
 for(const [index,file] of attachments.entries()){
  const bytes=Buffer.from(file.base64,'base64');
  if(!bytes.length||bytes.toString('base64')!==file.base64)fail(400,'请核对实验附件内容。');
  await client.query(`
   INSERT INTO teaching.experiment_attachments(id,run_id,round,position,name,mime_type,content)
   VALUES ($1,$2,$3,$4,$5,$6,$7)`,[randomUUID(),runId,round,index,file.name,file.type,bytes]);
 }
}

async function discussion(client:PoolClient,actor:Actor,command:Extract<RunCommand,{kind:'expAsk'|'expAnswer'}>){
 const {runId,questionId}=command.body;
 if(command.kind==='expAsk'){
  const asked=await client.query(`
   INSERT INTO teaching.experiment_questions(id,run_id,question)
   SELECT $1,$2,$3 WHERE NOT EXISTS (
    SELECT 1 FROM teaching.experiment_questions WHERE run_id=$2 AND question=$3 AND answer IS NULL
   ) ON CONFLICT DO NOTHING`,[questionId,runId,command.body.question]);
  if(!asked.rowCount)fail(409,'此实验问题已经提交。');
 }else{
  const replied=await client.query(`
   UPDATE teaching.experiment_questions SET answer=$3,answered_at=statement_timestamp(),answered_by=$4
   WHERE run_id=$1 AND id=$2 AND answer IS NULL`,[runId,questionId,command.body.answer,actor.sub]);
  if(!replied.rowCount){
   const found=await client.query('SELECT 1 FROM teaching.experiment_questions WHERE run_id=$1 AND id=$2',[runId,questionId]);
   if(!found.rowCount)return missing();
   fail(409,'此实验问题已有回复。');
  }
 }
}

async function review(client:PoolClient,actor:Actor,command:Extract<RunCommand,{kind:'expReview'|'expFinalize'}>,run:Run){
 const {runId,submissionVersion,passed,feedback}=command.body;
 const final=command.kind==='expFinalize';
 if(run.status!==(final?'待平台终验':'待验收')||run.round!==submissionVersion)changed();
 if(final){
  const teacher=await client.query(`
   SELECT 1 FROM teaching.experiment_reviews WHERE run_id=$1 AND round=$2 AND stage='teacher' AND passed`,
   [runId,submissionVersion]);
  if(!teacher.rowCount)fail(409,'本轮提交尚未通过教师初审。');
 }
 const recorded=await client.query(`
  INSERT INTO teaching.experiment_reviews(run_id,round,stage,passed,feedback,reviewer_id)
  VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
  [runId,submissionVersion,final?'platform':'teacher',passed,feedback,actor.sub]);
 if(!recorded.rowCount)changed();
 return !passed?'需补充':final?'已验收':'待平台终验';
}

async function advance(client:PoolClient,actor:Actor,course:CourseRow,command:RunCommand){
 const {kind,courseId,body:{runId,expectedRevision}}=command;
 const run=await lockRun(client,actor,command);
 let status=run.status;
 if(kind==='expStart'||kind==='expSubmit'){
  if(course.phase!=='进行中')fail(409,'只有进行中的课程可开始或提交实验。');
  if(kind==='expStart'?status!=='待开始':status!=='进行中'&&status!=='需补充')changed();
  status=kind==='expStart'?'进行中':'待验收';
 }else if(kind==='expAsk'||kind==='expAnswer'){
  if(kind==='expAsk'&&status==='已验收')fail(409,'已验收实验不能继续提问。');
  await discussion(client,actor,command);
 }else{
  status=await review(client,actor,command,run);
 }
 // Statement time is evaluated after any row-lock wait. A Q&A update
 // advances revision only, never the submission round or its review stage.
 const {rows:[updated]}=await client.query<{revision:number;round:number;at:Date}>(`
  UPDATE teaching.experiment_runs r SET status=$3,revision=r.revision+1,
   started_at=CASE WHEN $4 THEN statement_timestamp() ELSE r.started_at END,
   round=r.round+CASE WHEN $5 THEN 1 ELSE 0 END
  FROM teaching.experiment_assignments a
  WHERE r.id=$1 AND r.revision=$2 AND r.assignment_id=a.id AND r.status=$6 AND r.round=$7
   AND (NOT ($4 OR $5) OR statement_timestamp()<=a.due_at)
  RETURNING r.revision,r.round,statement_timestamp() AS at`,
  [runId,expectedRevision,status,kind==='expStart',kind==='expSubmit',run.status,run.round]);
 if(!updated)fail(409,'实验已更新或超过截止时间。');
 if(kind==='expSubmit')await saveSubmission(client,command.body,updated.round,updated.at);
 if(kind==='expFinalize'&&command.body.passed){
  await queueRewards(client,{
   iss:actor.iss,courseId,assignmentId:run.assignment_id,runId,studentId:run.student_id,teacherId:run.teacher_id,
   rewardPoints:run.reward_points,teacherRewardPoints:run.teacher_reward_points,official:run.official,
  });
 }
 return target(courseId,runId,updated.revision);
}

export async function recordExperiment(client:PoolClient,actor:Actor,course:CourseRow,command:ExperimentCommand,courses:CourseRow[]=[course]):Promise<Targets>{
 const {kind,courseId}=command;
 if(kind==='expTemplate')return saveTemplate(client,actor,courseId,command.body);
 if(kind==='expAssign'||kind==='expExtend'){
  if(course.phase==='已结束')fail(409,'已结课，不能安排或延期实验。');
  // execute() already holds the exclusive course lock for both commands.
  if(kind==='expExtend')return extend(client,courseId,command.body);
  const result=await assign(client,actor,course,command.body);
  // Every target and the assignment snapshot share the original transaction.
  // Only an explicit course group in the same term may receive the copy.
  for(const item of command.body.additional??[]){
   const other=courses.find(c=>c.course_id===item.courseId);
   if(!other||!course.group_id.trim()||other.group_id!==course.group_id||
    other.term!==course.term||other.phase==='已结束')fail(409,'实验班级或学期已变化，请重新选择。');
   result.push(...await assign(client,actor,other,{...command.body,...item,additional:undefined},courseId,command.body.assignmentId));
  }
  return result;
 }
 return advance(client,actor,course,command);
}
