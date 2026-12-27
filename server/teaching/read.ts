import type {Pool,PoolClient} from 'pg';
import type {Me,Study,TeachingCourse,WorkDetail,WorksPage,WorkSummary} from '../../shared/teaching-api.ts';
import {projectAssignmentItems,type PaperGrades,type PaperItem} from '../../shared/assignment-rules.ts';
import {account,authorizeCourse,identityCourses,authorizeWork,roster,snapshot} from './db.ts';
import {experimentAdmin,knowledgeAdmin,fail,type Actor} from './context.ts';
import {interventionEffect} from './intervention-read.ts';

export function me(pool:Pool,actor:Actor):Promise<Me>{
 return snapshot(pool,async client=>{
  const user=await account(client,actor);
  const courses=actor.role==='管理端'&&!experimentAdmin(actor)?[]:await identityCourses(client,actor);
  const labels=new Map<number,TeachingCourse['questions']>();
  const pending=new Map<number,number>();
  if(actor.role==='学生端'&&courses.length){
   const {rows}=await client.query<{course_id:number;amount:number}>(`
    SELECT course_id,count(*)::int AS amount FROM teaching.interventions
    WHERE student_id=$1 AND course_id=ANY($2::int[]) AND feedback_at IS NULL
    GROUP BY course_id`,[actor.sub,courses.map(c=>c.course_id)]);
   for(const row of rows)pending.set(row.course_id,row.amount);
  }
  if(actor.role==='教师端'&&courses.length){
   const result=await client.query<{course_id:number;id:string;version:number;question:string}>(`
    SELECT course_id,id,version,question FROM teaching.questions
    WHERE course_id=ANY($1::int[]) AND enabled AND NOT practice ORDER BY course_id,id`,[courses.map(c=>c.course_id)]);
   for(const {course_id,...question} of result.rows){
    const list=labels.get(course_id)??[];
    list.push(question);
    labels.set(course_id,list);
   }
  }
  return {school:actor.iss,userId:actor.sub,name:user.name,role:actor.role,
   ...(knowledgeAdmin(actor)?{knowledgeManager:true as const}:{}),courses:courses.map(c=>({
   id:c.course_id,name:c.name,className:c.class_name,term:c.term,groupId:c.group_id,phase:c.phase,
   rosterVersion:c.roster_version,bankVersion:c.bank_version,pendingInterventions:pending.get(c.course_id)??0,
   questions:labels.get(c.course_id)??[]
  }))};
 });
}

type WorkRow={
 id:number;assignment_id:string;assignment_revision:number;course_id:number;student_id:string;
 student_name:string;title:string;revision:number;status:WorkSummary['status'];
 due_at:Date|null;submitted_at:Date|null;score_units:number|null;
};
type DetailRow=WorkRow&{
 items:PaperItem[];answers:Record<string,string>|null;grades:PaperGrades|null;
 comment:string|null;graded_at:Date|null;result_published_at:Date|null;
};

const summaryFields=`
 w.id,w.assignment_id,a.revision AS assignment_revision,w.course_id,w.student_id,
 u.name AS student_name,a.title,w.revision,w.status,w.due_at,w.submitted_at,w.score_units`;
const visibleWorks=`
 FROM teaching.works w
 JOIN teaching.assignments a ON a.id=w.assignment_id
 JOIN teaching.courses c ON c.course_id=w.course_id
 JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=w.student_id
 JOIN teaching.accounts u ON u.iss=m.iss AND u.id=m.account_id
 WHERE w.course_id=$1 AND ($2::text IS NULL OR w.student_id=$2)
   AND u.role='学生端' AND u.enabled`;

function summary(row:WorkRow,actor:Actor):WorkSummary{
 return {
  id:row.id,assignmentId:row.assignment_id,assignmentRevision:row.assignment_revision,
  courseId:row.course_id,studentId:row.student_id,studentName:row.student_name,
  title:row.title,revision:row.revision,status:row.status,
  ...(row.due_at?{dueAt:row.due_at.toISOString()}:{}),
  ...(row.submitted_at?{submittedAt:row.submitted_at.toISOString()}:{}),
  ...(row.score_units!==null&&(actor.role==='教师端'||row.status==='已发布')?{score:row.score_units/100}:{})
 };
}

export function listWorks(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number):Promise<WorksPage>{
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  const params=[courseId,actor.role==='学生端'?actor.sub:null];
  const count=await client.query<{total:number}>(`SELECT count(*)::int AS total ${visibleWorks}`,params);
  const {rows}=await client.query<WorkRow>(`
   SELECT ${summaryFields} ${visibleWorks}
   ORDER BY w.id DESC LIMIT $3 OFFSET $4`,[...params,pageSize,(page-1)*pageSize]);
  return {items:rows.map(row=>summary(row,actor)),total:count.rows[0].total,page,pageSize};
 });
}

export function getWork(pool:Pool,actor:Actor,workId:number):Promise<WorkDetail>{
 return snapshot(pool,async client=>{
  const course=await authorizeWork(client,actor,workId,false);
  const student=actor.role==='学生端';
  const {rows}=await client.query<DetailRow>(`
   SELECT ${summaryFields},a.items,w.answers,w.grades,w.comment,w.graded_at,w.result_published_at
   ${visibleWorks} AND w.id=$3`,[course.course_id,student?actor.sub:null,workId]);
  const row=rows[0];
  if(!row)fail(404,'教学资源不存在。');
  const published=row.status==='已发布',showGrades=!student||published;
  return {
   ...summary(row,actor),
   items:projectAssignmentItems(row.items,row.answers,row.grades,published,student),
   ...(showGrades&&row.comment!==null?{comment:row.comment}:{}),
   ...(showGrades&&row.graded_at?{gradedAt:row.graded_at.toISOString()}:{}),
   ...(published&&row.result_published_at?{publishedAt:row.result_published_at.toISOString()}:{})
  };
 });
}

type Totals={
 assigned:number;submitted:number;published:number;units:number;questions:number;
 quizzes:number;resources:number;last_activity:Date|null;
};
type StudentRow=Totals&{id:string;name:string;last_submission:Date|null;active:boolean};
function metrics(row:Totals,quizAnswered:number,quizCorrect:number){
 const {assigned,submitted,published,units,questions,quizzes,resources,last_activity}=row;
 return {assigned,submitted,published,average:published?Math.round(units/published)/100:null,
  questions,quizAttempts:quizzes,quizAnswered,quizCorrect,resourcesCompleted:resources,
  lastActivityAt:last_activity?.toISOString()??null};
}

// These are student actions, not notifications or command receipts. A reply
// does not create a second question. Only the completion of a resource version
// is an event. No private question text is selected for these aggregates.
const events=`
 SELECT student_id,submitted_at AS occurred,'submit' AS kind
 FROM teaching.works WHERE course_id=$1 AND status<>'待提交'
 UNION ALL SELECT student_id,asked_at,'ask' FROM teaching.discussions WHERE course_id=$1
 UNION ALL SELECT student_id,created_at,'quiz' FROM teaching.quiz_attempts WHERE course_id=$1
 UNION ALL SELECT student_id,completed_at,'resource' FROM teaching.resource_progress
 WHERE course_id=$1 AND completed_at IS NOT NULL`;

async function quizSummary(client:PoolClient,params:(string|number|null)[]){
 type Group={student_id:string|null;point:string|null;material:string|null;answered:number;correct:number;coverage:number};
 // Grade the latest attempt per student and question ID, across versions.
 // Labels can only come from a matching, currently enabled bank version.
 // Group in PostgreSQL so no historical labels or individual answers escape.
 const {rows}=await client.query<Group>(`
  WITH roster AS (${roster}), latest AS (
   SELECT DISTINCT ON (a.student_id,a.question_id)
    a.student_id,a.question_id,a.version,a.selected=a.correct AS correct
   FROM teaching.quiz_attempts a JOIN roster r ON r.id=a.student_id
   WHERE a.course_id=$1 AND a.created_at<=$3::timestamptz
   ORDER BY a.student_id,a.question_id,a.created_at DESC,a.seq DESC
  )
  SELECT l.student_id,q.point,q.material,count(*)::int AS answered,
   count(*) FILTER (WHERE l.correct)::int AS correct,count(DISTINCT l.student_id)::int AS coverage
  FROM latest l LEFT JOIN teaching.questions q ON q.course_id=$1 AND q.id=l.question_id
   AND q.version=l.version AND q.enabled AND q.practice AND btrim(q.point)<>''
  GROUP BY GROUPING SETS ((l.student_id),(q.point,q.material))
  ORDER BY q.point,q.material`,params);
 const byStudent=new Map<string,Group>(),knowledge:Study['knowledge']=[];
 for(const g of rows){
  if(g.student_id!==null)byStudent.set(g.student_id,g);
  else knowledge.push({point:g.point??'其他自测（未关联课程题库）',recognized:g.point!==null,
   ...(g.material?{material:g.material}:{}),answered:g.answered,correct:g.correct,studentCoverage:g.coverage});
 }
 knowledge.sort((a,b)=>Number(b.recognized)-Number(a.recognized)||a.correct/a.answered-b.correct/b.answered||b.answered-a.answered);
 return {byStudent,knowledge};
}

export function study(pool:Pool,actor:Actor,courseId:number,days:number):Promise<Study>{
 return snapshot(pool,async client=>{
  const course=await authorizeCourse(client,actor,courseId,false);
  const timeZone=course.timezone,params=[courseId,actor.role==='学生端'?actor.sub:null];
  // BEGIN precedes the first data snapshot. A submission committed between
  // those two points is visible, so take the cutoff after authorization.
  // Preserve PostgreSQL microseconds for predicates even though JS Dates
  // serialize only milliseconds.
  const {rows:[clock]}=await client.query<{as_of:Date;cutoff:string}>(
   'SELECT statement_timestamp() AS as_of, statement_timestamp()::text AS cutoff');
  const {byStudent,knowledge}=await quizSummary(client,[...params,clock.cutoff]);
  const window=[...params,clock.cutoff,timeZone,days];
  const {rows}=await client.query<StudentRow>(`
   WITH roster AS (${roster}), events AS (${events}), activity AS (
    SELECT e.student_id,count(*) FILTER (WHERE kind='ask')::int AS questions,
     count(*) FILTER (WHERE kind='quiz')::int AS quizzes,count(*) FILTER (WHERE kind='resource')::int AS resources,
     max(occurred) FILTER (WHERE kind='submit') AS last_submission,max(occurred) AS last_activity
    FROM events e JOIN roster r ON r.id=e.student_id WHERE occurred<=$3::timestamptz GROUP BY e.student_id
   ), grades AS (
    SELECT r.id,r.name,count(w.id)::int AS assigned,
     count(w.id) FILTER (WHERE w.status<>'待提交')::int AS submitted,
     count(w.id) FILTER (WHERE w.status='已发布')::int AS published,
     coalesce(sum(w.score_units) FILTER (WHERE w.status='已发布'),0)::float8 AS units
    FROM roster r LEFT JOIN teaching.works w ON w.course_id=$1 AND w.student_id=r.id
    GROUP BY r.id,r.name
   )
   SELECT g.*,coalesce(a.questions,0) AS questions,coalesce(a.quizzes,0) AS quizzes,coalesce(a.resources,0) AS resources,
    a.last_submission,a.last_activity,
    (a.last_activity AT TIME ZONE $4)::date>=($3::timestamptz AT TIME ZONE $4)::date-($5::int-1) AS active
   FROM grades g LEFT JOIN activity a ON a.student_id=g.id ORDER BY g.id`,window);
  const total:Totals={assigned:0,submitted:0,published:0,units:0,questions:0,quizzes:0,resources:0,last_activity:null};
  let active=0,answered=0,correct=0;
  const students=rows.map(row=>{
   total.assigned+=row.assigned;
   total.submitted+=row.submitted;
   total.published+=row.published;
   total.units+=row.units;
   total.questions+=row.questions;
   total.quizzes+=row.quizzes;
   total.resources+=row.resources;
   if(row.last_activity&&(!total.last_activity||total.last_activity<row.last_activity))total.last_activity=row.last_activity;
   if(row.active)active++;
   const quiz=byStudent.get(row.id);
   answered+=quiz?.answered??0;
   correct+=quiz?.correct??0;
   return {studentId:row.id,studentName:row.name,...metrics(row,quiz?.answered??0,quiz?.correct??0),
    lastSubmittedAt:row.last_submission?.toISOString()??null};
  });
  // Generate calendar dates rather than subtracting multiples of 24 hours.
  const trend=await client.query<Study['trend'][number]>(`
   WITH roster AS (${roster}), events AS (${events}), calendar AS (
    SELECT ($3::timestamptz AT TIME ZONE $4)::date - n AS day FROM generate_series(0,$5::int-1) n
   ), recent AS (
    SELECT (e.occurred AT TIME ZONE $4)::date AS day,e.student_id,e.kind
    FROM events e JOIN roster r ON r.id=e.student_id
    WHERE e.occurred<=$3::timestamptz AND e.occurred>=((SELECT min(day) FROM calendar)::timestamp AT TIME ZONE $4)
   )
   SELECT to_char(c.day,'YYYY-MM-DD') AS date,count(DISTINCT e.student_id)::int AS active,
    count(*) FILTER (WHERE kind='submit')::int AS submissions,count(*) FILTER (WHERE kind='ask')::int AS questions,
    count(*) FILTER (WHERE kind='quiz')::int AS quizzes,count(*) FILTER (WHERE kind='resource')::int AS resources
   FROM calendar c LEFT JOIN recent e USING(day) GROUP BY c.day ORDER BY c.day`,window);
  const effect=await interventionEffect(client,actor,courseId);
  return {courseId,asOf:clock.as_of.toISOString(),timeZone,days,...metrics(total,answered,correct),
   active,knowledge,students,trend:trend.rows,interventionEffect:effect};
 });
}
