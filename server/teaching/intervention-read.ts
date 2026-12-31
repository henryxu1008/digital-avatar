import type {Pool,PoolClient} from 'pg';
import type {BankQuestion} from '../../shared/question-types.ts';
import {practiceFace} from './practice-grading.ts';
import type {AlertProgress} from '../../shared/teaching-alerts.ts';
import type {Intervention,InterventionEffect,Interventions,InterventionSummary} from '../../shared/teaching-api.ts';
import {authorizeCourse,roster,snapshot,type CourseRow} from './db.ts';
import {fail,type Actor} from './context.ts';

const missing=()=>fail(404,'教学资源不存在。');
const studentId=(actor:Actor)=>actor.role==='学生端'?actor.sub:null;

// Called inside a snapshot or after lockSchool. A batch receipt has no
// student names or IDs, but must still have at least one current recipient.
async function authorizeTarget(client:PoolClient,actor:Actor,id:string,batch:boolean):Promise<CourseRow>{
 if(batch&&actor.role!=='教师端')return missing();
 const {rows}=await client.query<{course_id:number}>(`
  SELECT i.course_id FROM teaching.interventions i
  JOIN teaching.intervention_batches b ON b.id=i.batch_id
  JOIN teaching.courses c ON c.course_id=i.course_id
  JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=i.student_id
  JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
  WHERE c.iss=$2 AND a.enabled AND a.role='学生端'
   AND ${batch?'i.batch_id=$1 AND b.teacher_id=$3':'i.id=$1 AND ($3::text IS NULL OR i.student_id=$3)'}
  LIMIT 1`,[id,actor.iss,batch?actor.sub:studentId(actor)]);
 if(!rows.length)return missing();
 return authorizeCourse(client,actor,rows[0].course_id,false);
}
export function authorizeIntervention(client:PoolClient,actor:Actor,id:string){
 return authorizeTarget(client,actor,id,false);
}
export function authorizeInterventionBatch(client:PoolClient,actor:Actor,id:string){
 return authorizeTarget(client,actor,id,true);
}

// A publication's denominator is its original recipients intersected with
// today's roster. A later attempt outside the assigned task cannot substitute
// for either of the two fixed observations.
const recipients=`
 FROM teaching.interventions i
 JOIN roster r ON r.id=i.student_id
 JOIN teaching.intervention_batches b ON b.id=i.batch_id
 LEFT JOIN teaching.quiz_attempts pre ON pre.id=i.baseline_id
  AND pre.question_id=b.question_id AND pre.version=b.question_version
 LEFT JOIN teaching.quiz_attempts post ON post.id=i.attempt_id
  AND post.question_id=b.question_id AND post.version=b.question_version`;
const scope='WHERE i.course_id=$1 AND ($3::uuid IS NULL OR i.batch_id=$3)';

// Keep effects and the rest of the study report on the caller's authorized
// repeatable-read snapshot. Before/after totals use the same matched pairs.
type EffectScope={batchId?:string;selectedStudent?:string|null;asOf?:string;alertsOnly?:boolean};
export async function interventionEffect(client:PoolClient,actor:Actor,courseId:number,
 {batchId,selectedStudent,asOf,alertsOnly}:EffectScope={}):Promise<InterventionEffect>{
 const {rows}=await client.query<InterventionEffect>(`
  WITH roster AS (${roster}), observations AS (
   SELECT b.question_id,i.accepted_at<=at AS received,i.learned_at<=at AS learned,i.feedback_at<=at AS feedback,
    CASE WHEN pre.created_at<=at THEN pre.is_correct END AS baseline,
    CASE WHEN post.created_at<=at THEN post.is_correct END AS result
   ${recipients} CROSS JOIN (SELECT coalesce($4::timestamptz,statement_timestamp()) AS at) clock
   ${scope} AND b.created_at<=at
   ${alertsOnly?'AND EXISTS (SELECT 1 FROM teaching.alert_decisions d WHERE d.item_id=i.id)':''}
  )
  SELECT count(*)::int AS sent,count(*) FILTER (WHERE received)::int AS received,
   count(*) FILTER (WHERE learned)::int AS learned,count(question_id)::int AS "assignedRetests",
   count(result)::int AS retested,count(*) FILTER (WHERE feedback)::int AS "feedbackCount",
   count(*) FILTER (WHERE baseline IS NOT NULL AND result IS NOT NULL)::int AS comparable,
   count(*) FILTER (WHERE result IS NOT NULL AND baseline)::int AS "beforeCorrect",
   count(*) FILTER (WHERE baseline IS NOT NULL AND result)::int AS "afterCorrect",
   count(*) FILTER (WHERE NOT baseline AND result)::int AS improved
  FROM observations`,[courseId,studentId(actor)??selectedStudent??null,batchId??null,asOf??null]);
 return rows[0];
}

type Row={
 id:string;batch_id:string;course_id:number;revision:number;advice_only:boolean;student_id:string;student_name:string;
 teacher_id:string;teacher_name:string;kind:InterventionSummary['kind'];message:string;created_at:Date;whole_class:boolean;
 parent_id:string|null;follow_up_id:string|null;accepted_at:Date|null;learned_at:Date|null;retested_at:Date|null;
 feedback_at:Date|null;feedback:string|null;resource_title:string|null;point:string|null;
 baseline_correct:boolean|null;retest_correct:boolean|null;
};
const fields=`
 i.id,i.batch_id,i.course_id,i.revision,i.advice_only,i.student_id,r.name AS student_name,
 b.teacher_id,t.name AS teacher_name,b.kind,b.message,b.created_at,b.whole_class,
 i.parent_id,f.id AS follow_up_id,i.accepted_at,i.learned_at,post.created_at AS retested_at,
 i.feedback_at,i.feedback,d.title AS resource_title,b.point,
 pre.is_correct AS baseline_correct,post.is_correct AS retest_correct`;
const details=`
 ${recipients}
 JOIN teaching.courses c ON c.course_id=i.course_id
 JOIN teaching.accounts t ON t.iss=c.iss AND t.id=b.teacher_id
 LEFT JOIN teaching.interventions f ON f.parent_id=i.id
 LEFT JOIN teaching.resources d ON d.course_id=i.course_id AND d.id=b.resource_id AND d.version=b.resource_version`;

function summary(row:Row):InterventionSummary{
 return {
  id:row.id,interventionId:row.batch_id,courseId:row.course_id,revision:row.revision,
  ...(row.advice_only?{adviceOnly:true as const}:{}),
  studentId:row.student_id,studentName:row.student_name,teacherId:row.teacher_id,teacherName:row.teacher_name,
  kind:row.kind,message:row.message,createdAt:row.created_at.toISOString(),wholeClass:row.whole_class,
  ...(row.parent_id?{parentId:row.parent_id}:{}),
  ...(row.follow_up_id?{followUpId:row.follow_up_id}:{}),
  ...(row.accepted_at?{receivedAt:row.accepted_at.toISOString()}:{}),
  ...(row.learned_at?{learnedAt:row.learned_at.toISOString()}:{}),
  ...(row.retested_at?{retestedAt:row.retested_at.toISOString()}:{}),
  ...(row.feedback_at?{completedAt:row.feedback_at.toISOString(),feedback:row.feedback!}:{}),
  ...(row.resource_title?{resourceTitle:row.resource_title}:{}),
  ...(row.point!==null?{point:row.point}:{}),
  ...(row.baseline_correct!==null?{baselineCorrect:row.baseline_correct}:{}),
  ...(row.retest_correct!==null?{retestCorrect:row.retest_correct}:{})
 };
}

export async function trackedProgress(client:PoolClient,courseId:number,student:string|null,ids:string[]){
 const result=new Map<string,AlertProgress>();
 if(!ids.length)return result;
 const {rows}=await client.query<Row>(`WITH roster AS (${roster})
  SELECT ${fields} ${details} WHERE i.course_id=$1 AND i.id=ANY($3::uuid[])`,[courseId,student,ids]);
 for(const row of rows){
  const item=summary(row);
  result.set(item.id,{itemId:item.id,revision:item.revision,teacherName:item.teacherName,sentAt:item.createdAt,
   hasQuiz:item.point!==undefined,receivedAt:item.receivedAt,learnedAt:item.learnedAt,retestedAt:item.retestedAt,
   feedbackAt:item.completedAt,baselineCorrect:item.baselineCorrect,retestCorrect:item.retestCorrect});
 }
 return result;
}

async function catalog(client:PoolClient,courseId:number,modern:boolean):Promise<Pick<Interventions,'students'|'resources'|'quizzes'>>{
 const students=await client.query<Interventions['students'][number]>(roster+' ORDER BY a.id',[courseId,null]);
 const resources=await client.query<Interventions['resources'][number]>(`
  SELECT id,version,title FROM teaching.resources WHERE course_id=$1 AND enabled ORDER BY id`,[courseId]);
 type CatalogType=NonNullable<Interventions['quizzes'][number]['type']>;
 const quizzes=await client.query<{id:string;version:number;question:string;point:string;type:CatalogType|null}>(`
  SELECT id,version,question,point,definition->>'type' AS type FROM teaching.questions
  WHERE course_id=$1 AND enabled AND practice AND ($2 OR definition IS NULL) ORDER BY id`,[courseId,modern]);
 return {students:students.rows,resources:resources.rows,quizzes:quizzes.rows.map(({type,...q})=>type?{...q,type}:q)};
}

export function interventions(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number,interventionId?:string,modern=true):Promise<Interventions>{
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  const effect=await interventionEffect(client,actor,courseId,{batchId:interventionId});
  if(interventionId&&!effect.sent)return missing();
  const {rows}=await client.query<Row>(`
   WITH roster AS (${roster})
   SELECT ${fields} ${details} ${scope}
   ORDER BY ($2::text IS NOT NULL AND i.feedback_at IS NULL) DESC,b.created_at DESC,b.id DESC,i.student_id
   LIMIT $4 OFFSET $5`,[courseId,studentId(actor),interventionId??null,pageSize,(page-1)*pageSize]);
  const choices=actor.role==='教师端'?await catalog(client,courseId,modern):{students:[],resources:[],quizzes:[]};
  return {courseId,page,pageSize,total:effect.sent,items:rows.map(summary),effect,...choices};
 });
}

export function intervention(pool:Pool,actor:Actor,courseId:number,itemId:string,modern=true):Promise<Intervention>{
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  // The student must confirm learning before seeing the retest. The answer
  // key only comes from this item's completed retest, never from its snapshot.
  const {rows}=await client.query<Row&{
   resource:Intervention['resource']|null;definition:BankQuestion|null;
   question_id:string|null;question_version:number|null;question:string|null;options:string[]|null;
   attempt_revision:number;selected:number|null;correct:number|null;explanation:string|null;
   answer:string|null;expected_answer:string|null;is_correct:boolean|null;
  }>(`
   WITH roster AS (${roster})
   SELECT ${fields},
    CASE WHEN d.id IS NOT NULL THEN jsonb_build_object(
     'id',d.id,'version',d.version,'title',d.title,'content',d.content) END AS resource,
    CASE WHEN $2::text IS NULL OR i.learned_at IS NOT NULL THEN b.question_id END AS question_id,
    b.question_version,b.question,b.options,b.definition,
    coalesce(post.revision,(
     SELECT max(a.revision) FROM teaching.quiz_attempts a
     WHERE a.course_id=i.course_id AND a.student_id=i.student_id
      AND a.question_id=b.question_id AND a.version=b.question_version
    ),0) AS attempt_revision,
    post.selected,post.correct,post.explanation,post.answer,post.expected_answer,post.is_correct
   ${details}
   WHERE i.course_id=$1 AND i.id=$3`,[courseId,studentId(actor),itemId]);
  const row=rows[0];
  if(!row)return missing();
  const result:Intervention={...summary(row),...(row.resource?{resource:row.resource}:{})};
  if(row.question_id){
   const base={id:row.question_id,version:row.question_version!,question:row.question!,
    point:row.point!,attemptRevision:row.attempt_revision};
   if(row.definition){
    if(!modern)fail(409,'本次复测含新版题型，请升级教学页面后查看。');
    result.quiz={...base,...practiceFace(row.definition),...(row.retested_at?{result:{
     answer:row.answer!,expectedAnswer:row.expected_answer!,isCorrect:row.is_correct!,explanation:row.explanation!,
    }}:{})};
   }else result.quiz={...base,options:row.options!,...(row.retested_at?{result:{
    selected:row.selected!,correct:row.correct!,explanation:row.explanation!,
   }}:{})};
  }
  return result;
 });
}
