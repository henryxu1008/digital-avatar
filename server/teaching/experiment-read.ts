import type {Pool,PoolClient} from 'pg';
import type {
 ExperimentAssignment,ExperimentReviewRequest,ExperimentRun,ExperimentRunSummary,Experiments,ExperimentTemplate,
} from '../../shared/experiment-api.ts';
import {experimentCatalog} from '../../shared/experiment-catalog.ts';
import {identityCourses,roster,snapshot,type CourseRow} from './db.ts';
import {fail,type Actor} from './context.ts';
import {rewardsFor} from './experiment-rewards.ts';

const missing=()=>fail(404,'教学资源不存在。');
const studentId=(actor:Actor)=>actor.role==='学生端'?actor.sub:null;

export async function authorizeExperimentCourse(client:PoolClient,actor:Actor,courseId:number){
 const [course]=await identityCourses(client,actor,courseId);
 return course??missing();
}

// Recheck the current school, the recipient and the caller's current course
// assignment before replaying a receipt. The caller holds the school lock or
// uses one read snapshot for the whole operation.
async function authorizeRecipient(client:PoolClient,actor:Actor,id:string,assignment:boolean):Promise<CourseRow>{
 if(assignment&&actor.role!=='教师端')return missing();
 const {rows}=await client.query<{course_id:number}>(`
  SELECT r.course_id FROM teaching.experiment_runs r
  JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
  JOIN teaching.courses c ON c.course_id=r.course_id
  JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=r.student_id
  JOIN teaching.accounts s ON s.iss=m.iss AND s.id=m.account_id
  WHERE c.iss=$2 AND s.enabled AND s.role='学生端'
   AND ${assignment?'r.assignment_id=$1 AND a.teacher_id=$3':'r.id=$1 AND ($3::text IS NULL OR r.student_id=$3)'}
  LIMIT 1`,[id,actor.iss,assignment?actor.sub:studentId(actor)]);
 if(!rows.length)return missing();
 return authorizeExperimentCourse(client,actor,rows[0].course_id);
}
export function authorizeExperimentRun(client:PoolClient,actor:Actor,id:string){
 return authorizeRecipient(client,actor,id,false);
}
export function authorizeExperimentAssignment(client:PoolClient,actor:Actor,id:string){
 return authorizeRecipient(client,actor,id,true);
}
export async function authorizeExperimentTemplate(client:PoolClient,actor:Actor,id:string):Promise<CourseRow>{
 if(actor.role==='学生端')return missing();
 const {rows}=await client.query<{course_id:number}>(`
  SELECT course_id FROM teaching.experiment_templates
  WHERE id=$1 AND owner_id=$2 AND official=$3`,[id,actor.sub,actor.role==='管理端']);
 if(!rows.length)return missing();
 return authorizeExperimentCourse(client,actor,rows[0].course_id);
}

type AssignmentRow=Omit<ExperimentAssignment,'createdAt'|'dueAt'>&{createdAt:Date;dueAt:Date};
type SummaryRow=Omit<ExperimentRunSummary,'startedAt'|'submittedAt'>&{startedAt:Date|null;submittedAt:Date|null};
const assignmentFields=`
 a.id,a.course_id AS "courseId",a.template_id AS "templateId",a.template_version AS "templateVersion",
 a.teacher_id AS "teacherId",a.title,a.reference_text AS "references",a.guide,a.acceptance,a.revision,
 a.created_at AS "createdAt",a.due_at AS "dueAt",a.whole_class AS "wholeClass",a.official,
 a.reward_points::float8 AS "rewardPoints",a.teacher_reward_points::float8 AS "teacherRewardPoints"`;
const summaryFields=`
 r.id,r.course_id AS "courseId",r.assignment_id AS "assignmentId",r.student_id AS "studentId",s.name AS "studentName",
 r.revision,r.round AS "submissionVersion",r.status,r.started_at AS "startedAt",v.submitted_at AS "submittedAt",q.unanswered`;
const runs=`
 FROM teaching.experiment_runs r
 JOIN roster s ON s.id=r.student_id
 JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
 LEFT JOIN teaching.experiment_submissions v ON v.run_id=r.id AND v.round=r.round
 CROSS JOIN LATERAL (
  SELECT count(*)::int AS unanswered FROM teaching.experiment_questions
  WHERE run_id=r.id AND answered_at IS NULL
 ) q WHERE r.course_id=$1`;
function summary({startedAt,submittedAt,...row}:SummaryRow):ExperimentRunSummary{
 return {...row,...(startedAt?{startedAt:startedAt.toISOString()}:{}),...(submittedAt?{submittedAt:submittedAt.toISOString()}:{})};
}
function assignment(row:AssignmentRow):ExperimentAssignment{
 return {...row,createdAt:row.createdAt.toISOString(),dueAt:row.dueAt.toISOString()};
}

async function templatesFor(client:PoolClient,actor:Actor,courseId:number):Promise<ExperimentTemplate[]>{
 if(actor.role==='学生端')return [];
 // Administrators see official templates. When a teacher schedules a
 // personal template, only that assignment's published copy is shared.
 const {rows}=await client.query<ExperimentTemplate>(`
  SELECT id,title,reference_text AS "references",guide,acceptance,enabled,official,owner_id AS "ownerId",
   lifecycle,teacher_quota AS "claimLimit",student_quota AS "studentsPerTeacher",
   CASE WHEN $2 AND official THEN publications END AS versions,
   CASE WHEN official THEN (SELECT count(DISTINCT teacher_id)::int FROM teaching.experiment_assignments a WHERE a.template_id=t.id) END AS claims,
   CASE WHEN official THEN EXISTS(SELECT 1 FROM teaching.experiment_assignments a WHERE a.template_id=t.id AND teacher_id=$3) END AS claimed,
   revision AS version,reward_points::float8 AS "rewardPoints",teacher_reward_points::float8 AS "teacherRewardPoints"
  FROM teaching.experiment_templates t
  WHERE course_id=$1 AND ((official AND ($2 OR enabled)) OR (NOT official AND NOT $2 AND owner_id=$3))
  ORDER BY updated_at DESC,id`,[courseId,actor.role==='管理端',actor.sub]);
 return [...rows.map(row=>Object.fromEntries(Object.entries(row).filter(([,v])=>v!==null)) as ExperimentTemplate),...experimentCatalog];
}

export function experiments(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number):Promise<Experiments>{
 return snapshot(pool,async client=>{
  await authorizeExperimentCourse(client,actor,courseId);
  const params=[courseId,studentId(actor)];
  const {rows:[progress]}=await client.query<Experiments['progress']>(`
   WITH roster AS (${roster})
   SELECT count(*)::int AS total,count(r.started_at)::int AS started,count(v.submitted_at)::int AS submitted,
    count(*) FILTER (WHERE r.status='待验收')::int AS "pendingTeacher",
    count(*) FILTER (WHERE r.status='待平台终验')::int AS "pendingPlatform",
    count(*) FILTER (WHERE r.status='需补充')::int AS returned,
    count(*) FILTER (WHERE r.status='已验收')::int AS accepted,coalesce(sum(q.unanswered),0)::int AS unanswered
   ${runs}`,params);
  const {rows}=await client.query<SummaryRow>(`
   WITH roster AS (${roster}) SELECT ${summaryFields} ${runs}
   ORDER BY (r.status=$3) DESC,a.created_at DESC,a.id,r.student_id
   LIMIT $4 OFFSET $5`,[...params,actor.role==='管理端'?'待平台终验':actor.role==='教师端'?'待验收':'需补充',pageSize,(page-1)*pageSize]);
  // Never expose the assignment of a peer, even through a catalog entry.
  const assignments=await client.query<AssignmentRow>(`
   WITH roster AS (${roster}) SELECT ${assignmentFields}
   FROM teaching.experiment_assignments a WHERE a.course_id=$1 AND EXISTS (
    SELECT 1 FROM teaching.experiment_runs r JOIN roster s ON s.id=r.student_id WHERE r.assignment_id=a.id
   ) ORDER BY a.created_at DESC,a.id`,params);
  const students=actor.role==='教师端'?
   (await client.query<Experiments['students'][number]>(roster+' ORDER BY a.id',[courseId,null])).rows:[];
  const templates=await templatesFor(client,actor,courseId);
  return {courseId,page,pageSize,total:progress.total,progress,templates,students,
   assignments:assignments.rows.map(assignment),items:rows.map(summary)};
 });
}

// Applied independently to submissions, review notes and file downloads.
// An earlier teacher approval is not approval for a subsequent resubmission.
const visibleRound=`
 x.run_id=$1 AND ($2::boolean OR EXISTS (
  SELECT 1 FROM teaching.experiment_reviews approved
  WHERE approved.run_id=x.run_id AND approved.round=x.round AND approved.stage='teacher' AND approved.passed
 ))`;
type Submission=ExperimentRun['submissions'][number];
type Question=ExperimentRun['questions'][number];
type Review=ExperimentRun['reviews'][number];

async function submissionsFor(client:PoolClient,actor:Actor,runId:string):Promise<Submission[]>{
 const {rows}=await client.query<Omit<Submission,'submittedAt'>&{submittedAt:Date}>(`
  SELECT x.round AS version,x.result,x.evidence,x.submitted_at AS "submittedAt",coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'type',d.mime_type,'size',octet_length(d.content))
    ORDER BY d.position) FROM teaching.experiment_attachments d
   WHERE d.run_id=x.run_id AND d.round=x.round
  ),'[]'::jsonb) AS attachments
  FROM teaching.experiment_submissions x WHERE ${visibleRound} ORDER BY x.round`,[runId,actor.role!=='管理端']);
 return rows.map(row=>({...row,submittedAt:row.submittedAt.toISOString()}));
}
async function reviewsFor(client:PoolClient,actor:Actor,runId:string):Promise<Review[]>{
 const {rows}=await client.query<Omit<Review,'reviewedAt'>&{reviewedAt:Date}>(`
  SELECT x.round AS "submissionVersion",x.stage,x.passed,x.feedback,x.reviewer_id AS "reviewerId",
   x.reviewed_at AS "reviewedAt" FROM teaching.experiment_reviews x
  WHERE ${visibleRound} ORDER BY x.round,(x.stage='platform')`,[runId,actor.role!=='管理端']);
 return rows.map(row=>({...row,reviewedAt:row.reviewedAt.toISOString()}));
}
async function questionsFor(client:PoolClient,actor:Actor,runId:string):Promise<Question[]>{
 // These conversations belong to the student and their course teachers.
 if(actor.role==='管理端')return [];
 const {rows}=await client.query<{
  id:string;question:string;asked_at:Date;answer:string|null;answered_at:Date|null;answered_by:string|null;
 }>(`
  SELECT id,question,asked_at,answer,answered_at,answered_by
  FROM teaching.experiment_questions WHERE run_id=$1 ORDER BY asked_at,id`,[runId]);
 return rows.map(q=>({id:q.id,question:q.question,askedAt:q.asked_at.toISOString(),
  ...(q.answered_at?{answer:q.answer!,answeredBy:q.answered_by!,answeredAt:q.answered_at.toISOString()}:{})}));
}

export function experimentRun(pool:Pool,actor:Actor,courseId:number,runId:string):Promise<ExperimentRun>{
 return snapshot(pool,async client=>{
  await authorizeExperimentCourse(client,actor,courseId);
  const {rows:[row]}=await client.query<SummaryRow>(`
   WITH roster AS (${roster}) SELECT ${summaryFields} ${runs} AND r.id=$3`,[courseId,studentId(actor),runId]);
  if(!row)return missing();
  const {rows:[a]}=await client.query<AssignmentRow>(`
   SELECT ${assignmentFields} FROM teaching.experiment_assignments a WHERE a.id=$1`,[row.assignmentId]);
  const submissions=await submissionsFor(client,actor,runId);
  const questions=await questionsFor(client,actor,runId);
  const reviews=await reviewsFor(client,actor,runId);
  const rewards=await rewardsFor(client,actor,courseId,runId);
  return {...summary(row),assignment:assignment(a),submissions,questions,reviews,rewards};
 });
}

export function experimentAttachment(pool:Pool,actor:Actor,courseId:number,runId:string,attachmentId:string){
 return snapshot(pool,async client=>{
  const course=await authorizeExperimentRun(client,actor,runId);
  if(course.course_id!==courseId)return missing();
  const {rows}=await client.query<{name:string;data:Buffer}>(`
   SELECT x.name,x.content AS data FROM teaching.experiment_attachments x
   WHERE ${visibleRound} AND x.id=$3`,[runId,actor.role!=='管理端',attachmentId]);
  return rows[0]??missing();
 });
}

type ReviewScope={teacher_id:string;official:boolean;reward_points:number;teacher_reward_points:number};
// Human first review and assisted review share the same authority.
export function assertExperimentReviewer(actor:Actor,assignment:ReviewScope):void{
 if(actor.role!=='教师端'||(assignment.official&&(assignment.reward_points||assignment.teacher_reward_points)
  &&assignment.teacher_id!==actor.sub))missing();
}

export function experimentReview(pool:Pool,actor:Actor,input:ExperimentReviewRequest){
 return snapshot(pool,async client=>{
  if(actor.role!=='教师端')return missing();
  const {courseId,runId,submissionVersion,expectedRevision}=input;
  const course=await authorizeExperimentRun(client,actor,runId);
  if(course.course_id!==courseId)return missing();
  // Supply only the server's current rubric, submitted text and file count.
  // Never copy file bytes, evidence, student IDs or past review notes into AI.
  const {rows}=await client.query<ReviewScope&{acceptance:string;submission:string;attachmentCount:number}>(`
   SELECT a.teacher_id,a.official,a.reward_points::float8,a.teacher_reward_points::float8,a.acceptance,v.result AS submission,
    (SELECT count(*)::int FROM teaching.experiment_attachments f
     WHERE f.run_id=r.id AND f.round=r.round) AS "attachmentCount"
   FROM teaching.experiment_runs r JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
   JOIN teaching.experiment_submissions v ON v.run_id=r.id AND v.round=r.round
   WHERE r.id=$1 AND r.revision=$2 AND r.round=$3 AND r.status='待验收'`,[runId,expectedRevision,submissionVersion]);
  if(!rows.length)fail(409,'实验提交已更新或无需教师初验，请刷新后核对。');
  assertExperimentReviewer(actor,rows[0]);
  const {acceptance,submission,attachmentCount}=rows[0];
  if(!submission.trim())fail(409,'本次提交没有可供 AI 对照验收标准的正文，请人工核对。');
  return {acceptance,submission,attachmentCount};
 });
}
