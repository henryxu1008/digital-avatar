import type {Pool,PoolClient} from 'pg';
import type {Me,Study,TeachingCourse,WorkDetail,WorksPage,WorkSummary} from '../../shared/teaching-api.ts';
import {projectAssignmentItems,type PaperGrades,type PaperItem} from '../../shared/assignment-rules.ts';
import {account,authorizeCourse,authorizedCourses,authorizeWork,inTransaction} from './db.ts';
import {fail,type Actor} from './context.ts';

// One snapshot for authorization, pagination and aggregates. Roster imports
// that commit during a read take effect on the very next request.
function snapshot<T>(pool:Pool,run:(client:PoolClient)=>Promise<T>){
 return inTransaction(pool,async client=>{
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  return run(client);
 });
}

export function me(pool:Pool,actor:Actor):Promise<Me>{
 return snapshot(pool,async client=>{
  const user=await account(client,actor);
  const courses=await authorizedCourses(client,actor);
  const labels=new Map<number,TeachingCourse['questions']>();
  if(actor.role==='教师端'&&courses.length){
   const result=await client.query<{course_id:number;id:string;version:number;question:string}>(`
    SELECT course_id,id,version,question FROM teaching.questions
    WHERE course_id=ANY($1::int[]) AND enabled ORDER BY course_id,id`,[courses.map(c=>c.course_id)]);
   for(const {course_id,...question} of result.rows){
    const list=labels.get(course_id)??[];
    list.push(question);
    labels.set(course_id,list);
   }
  }
  return {school:actor.iss,userId:actor.sub,name:user.name,role:actor.role,courses:courses.map(c=>({
   id:c.course_id,name:c.name,className:c.class_name,term:c.term,groupId:c.group_id,phase:c.phase,
   rosterVersion:c.roster_version,bankVersion:c.bank_version,questions:labels.get(c.course_id)??[]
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

type Totals={assigned:number;submitted:number;published:number;units:number};
type StudentRow=Totals&{id:string;name:string;last_submission:Date|null};
function metrics({assigned,submitted,published,units}:Totals){
 return {assigned,submitted,published,average:published?Math.round(units/published)/100:null};
}

// Neither students added after a batch nor previously assigned students who
// have since left a class should contribute extra rows to the denominator.
const roster=`
 SELECT u.id,u.name FROM teaching.courses c
 JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id
 JOIN teaching.accounts u ON u.iss=m.iss AND u.id=m.account_id
 WHERE c.course_id=$1 AND u.enabled AND u.role='学生端' AND ($2::text IS NULL OR u.id=$2)`;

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
  const {rows}=await client.query<StudentRow>(`
   WITH roster AS (${roster})
   SELECT r.id,r.name,count(w.id)::int AS assigned,
    count(w.id) FILTER (WHERE w.status<>'待提交')::int AS submitted,
    count(w.id) FILTER (WHERE w.status='已发布')::int AS published,
    coalesce(sum(w.score_units) FILTER (WHERE w.status='已发布'),0)::float8 AS units,
    max(w.submitted_at) FILTER (WHERE w.status<>'待提交' AND w.submitted_at<=$3::timestamptz) AS last_submission
   FROM roster r LEFT JOIN teaching.works w ON w.course_id=$1 AND w.student_id=r.id
   GROUP BY r.id,r.name ORDER BY r.id`,[...params,clock.cutoff]);
  const total:Totals={assigned:0,submitted:0,published:0,units:0};
  const students=rows.map(row=>{
   total.assigned+=row.assigned;
   total.submitted+=row.submitted;
   total.published+=row.published;
   total.units+=row.units;
   return {studentId:row.id,studentName:row.name,...metrics(row),lastSubmittedAt:row.last_submission?.toISOString()??null};
  });
  // Generate calendar dates rather than subtracting multiples of 24 hours.
  const trend=await client.query<Study['trend'][number]>(`
   WITH roster AS (${roster}), calendar AS (
    SELECT ($5::timestamptz AT TIME ZONE $3)::date - n AS day FROM generate_series(0,$4::int-1) n
   ), submissions AS (
    SELECT (w.submitted_at AT TIME ZONE $3)::date AS day,count(*)::int AS amount
    FROM teaching.works w JOIN roster r ON r.id=w.student_id
    WHERE w.course_id=$1 AND w.status<>'待提交' AND w.submitted_at<=$5::timestamptz
      AND w.submitted_at>=((SELECT min(day) FROM calendar)::timestamp AT TIME ZONE $3)
    GROUP BY 1
   )
   SELECT to_char(c.day,'YYYY-MM-DD') AS date,coalesce(s.amount,0) AS submissions
   FROM calendar c LEFT JOIN submissions s USING(day) ORDER BY c.day`,[...params,timeZone,days,clock.cutoff]);
  return {courseId,asOf:clock.as_of.toISOString(),timeZone,days,...metrics(total),students,trend:trend.rows};
 });
}
