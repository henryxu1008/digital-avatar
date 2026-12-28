import type {Pool,PoolClient} from 'pg';
import {z} from '@hono/zod-openapi';
import {eventTypes,studyQuery,type EventKind,type StudyQuery} from '../../shared/study-events.ts';
import {studySummarySchema,type Study,type StudyReport} from '../../shared/teaching-api.ts';
import {authorizeCourse,roster,snapshot} from './db.ts';
import {fail,type Actor} from './context.ts';
import {interventionEffect} from './intervention-read.ts';
import {dailyTrend,publishedDistribution,studentTotals,timeline,type Counts,type Scope} from './study-events.ts';

async function quizSummary(client:PoolClient,scope:Scope){
 type Group={student_id:string|null;point:string|null;material:string|null;answered:number;correct:number;coverage:number};
 // Grade the latest attempt per student and question ID, across versions.
 // Labels can only come from a matching, currently enabled bank version.
 // Group in PostgreSQL so no historical labels or individual answers escape.
 const {rows}=await client.query<Group>(`
  WITH roster AS (${roster}), latest AS (
   SELECT DISTINCT ON (a.student_id,a.question_id)
    a.student_id,a.question_id,a.point,a.material,a.correct
   FROM teaching.practice_events a JOIN roster r ON r.id=a.student_id
   WHERE a.course_id=$1 AND a.occurred_at<=$3::timestamptz
   ORDER BY a.student_id,a.question_id,a.occurred_at DESC,a.seq DESC
  )
  SELECT l.student_id,l.point,l.material,count(*)::int AS answered,
   count(*) FILTER (WHERE l.correct)::int AS correct,count(DISTINCT l.student_id)::int AS coverage
  FROM latest l
  GROUP BY GROUPING SETS ((l.student_id),(l.point,l.material))
  ORDER BY l.point,l.material`,[scope.courseId,scope.studentId,scope.cutoff]);
 const byStudent=new Map<string,Group>(),knowledge:Study['knowledge']=[];
 for(const g of rows){
  if(g.student_id!==null)byStudent.set(g.student_id,g);
  else knowledge.push({point:g.point??'其他自测（未关联课程题库）',recognized:g.point!==null,
   ...(g.material?{material:g.material}:{}),answered:g.answered,correct:g.correct,studentCoverage:g.coverage});
 }
 knowledge.sort((a,b)=>Number(b.recognized)-Number(a.recognized)||a.correct/a.answered-b.correct/b.answered||b.answered-a.answered);
 return {byStudent,knowledge};
}

const kinds=Object.keys(eventTypes) as EventKind[];
function metrics(c:Counts,units:number,quizAnswered:number,quizCorrect:number,lastActivity:Date|null){
 const published=c.published??0;
 return {
  assigned:c.assigned??0,submitted:c.submitted??0,published,average:published?Math.round(units/published)/100:null,
  questions:c.asked??0,quizAttempts:(c.practiced??0)+(c.retested??0),quizAnswered,quizCorrect,
  resourcesCompleted:c.completed??0,lastActivityAt:lastActivity?.toISOString()??null,
  learningActions:kinds.reduce((n,kind)=>eventTypes[kind].activity?n+(c[kind]??0):n,0),
  experiments:{
   assigned:c.scheduled??0,started:c.started??0,submitted:c.labSubmitted??0,
   submissions:(c.labSubmitted??0)+(c.resubmitted??0),accepted:c.accepted??0,
   returns:(c.returned??0)+(c.finalReturned??0),questions:c.labAsked??0,
  },
 };
}

// Whitelist only the original wire fields at the three evolving levels. Both
// formats use the same authorized snapshot, cutoff and aggregation rules.
const summaryFields=studySummarySchema.shape;
const summaryProjection=z.object({
 ...summaryFields,
 students:z.array(z.object(summaryFields.students.element.shape)),
 trend:z.array(z.object(summaryFields.trend.element.shape)),
});
type Options=Partial<Omit<StudyQuery,'days'>>;
export function study(pool:Pool,actor:Actor,courseId:number,days:number,options?:Options):Promise<Study>;
export function study(pool:Pool,actor:Actor,courseId:number,days:number,options:'summary'):Promise<z.infer<typeof studySummarySchema>>;
export function study(pool:Pool,actor:Actor,courseId:number,days:number,options:Options|'summary'={}):Promise<StudyReport>{
 return snapshot(pool,async client=>{
  const course=await authorizeCourse(client,actor,courseId,false);
  const parsed=studyQuery.safeParse(options==='summary'?{days}:{...options,days});
  if(!parsed.success)fail(400,'学情查询参数无效。');
  const query=parsed.data;
  if(actor.role==='学生端'&&query.studentId&&query.studentId!==actor.sub)fail(404,'教学资源不存在。');
  const studentId=actor.role==='学生端'?actor.sub:query.studentId??null;
  if(query.gradeBands&&(actor.role!=='教师端'||studentId))fail(400,'学情查询参数无效。');
  // BEGIN precedes the first data snapshot. A submission committed between
  // those two points is visible, so take the cutoff after authorization.
  // Keep PostgreSQL microseconds throughout the predicates and pagination.
  const {rows:[clock]}=await client.query<{as_of:Date;cutoff:string}>(
   'SELECT statement_timestamp() AS as_of, statement_timestamp()::text AS cutoff');
  const timeZone=course.timezone;
  const scope:Scope={courseId,studentId,cutoff:clock.cutoff,timeZone,query,includePrivate:actor.role==='学生端'};
  const rows=await studentTotals(client,scope);
  if(studentId&&!rows.length)fail(404,'教学资源不存在。');
  const {byStudent,knowledge}=await quizSummary(client,scope);
  const total:Counts={};
  let last:Date|null=null,active=0,units=0,answered=0,correct=0,visible=0;
  const students:Study['students']=[];
  for(const row of rows){
   const c=row.counts;
   for(const kind of kinds)total[kind]=(total[kind]??0)+(c[kind]??0);
   if(row.last_activity&&(!last||last<row.last_activity))last=row.last_activity;
   if(row.active)active++;
   visible+=row.visible;
   units+=row.units;
   const quiz=byStudent.get(row.id);
   answered+=quiz?.answered??0;
   correct+=quiz?.correct??0;
   students.push({studentId:row.id,studentName:row.name,lastSubmittedAt:row.last_submission?.toISOString()??null,
    ...metrics(c,row.units,quiz?.answered??0,quiz?.correct??0,row.last_activity),
    interventions:{sent:c.sent??0,received:c.received??0,learned:(c.studied??0)+(c.confirmedReading??0),
     retested:c.retested??0,feedbackCount:c.feedback??0}});
  }
  const trend=await dailyTrend(client,scope);
  const effect=await interventionEffect(client,actor,courseId,{selectedStudent:studentId,asOf:clock.cutoff});
  const report={courseId,asOf:clock.as_of.toISOString(),timeZone,days,...metrics(total,units,answered,correct,last),
   active,knowledge,students,trend,interventionEffect:effect};
  if(options==='summary')return summaryProjection.parse(report);
  return {...report,timeline:await timeline(client,scope,visible),
   ...(query.gradeBands?{gradeBands:await publishedDistribution(client,scope)}:{})};
 });
}
