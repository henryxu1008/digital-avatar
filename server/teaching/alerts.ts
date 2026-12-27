import type {Pool,PoolClient} from 'pg';
import {
 alertPolicy,evidenceSchema,type AlertRecord,type AlertsQuery,type TeachingAlert,type TeachingAlerts,
} from '../../shared/teaching-alerts.ts';
import {alertEvidence} from './alert-evidence.ts';
import {authorizeCourse,roster,snapshot,type CourseRow} from './db.ts';
import {fail,type Actor} from './context.ts';
import {digest} from './digest.ts';
import {interventionEffect,trackedProgress} from './intervention-read.ts';

type Clock={now:Date;cutoff:string;today:string;until:string};
type Latest={student_id:string;revision:number;action:AlertRecord['action'];basis:string;created_at:Date;
 watch_until:string|null;item_id:string|null};
type Historical=Latest&{id:string;teacher_name:string;note:string|null;evidence:unknown};
type Stage=TeachingAlert['stage'];
const order:Record<Stage,number>={followUp:0,pending:1,review:2,tracking:3,watching:4,closed:5,clear:6};
const pageSize=20;
const clamp=(page:number,total:number)=>Math.min(page,Math.max(1,Math.ceil(total/pageSize)));

function stageFor(latest:Latest|undefined,progress:TeachingAlert['progress'],active:boolean,basis:string,today:string):Stage{
 if(progress&&!progress.feedbackAt)return 'tracking';
 if(!active)return !latest?'clear':latest.action==='review'?'closed':'review';
 if(latest?.action==='watch'&&latest.basis===basis&&latest.watch_until&&latest.watch_until>today)return 'watching';
 return progress?'followUp':'pending';
}

// Caller holds either a repeatable read snapshot or the decision lock for
// this course. Use the database clock *after* acquiring any pending locks.
export async function alertState(client:PoolClient,course:CourseRow,studentId?:string){
 const {course_id:courseId,timezone:timeZone,roster_version:rosterVersion}=course;
 const {rows:[clock]}=await client.query<Clock>(`
  SELECT statement_timestamp() AS now,statement_timestamp()::text AS cutoff,
   to_char(day,'YYYY-MM-DD') AS today,to_char(day+$2::int,'YYYY-MM-DD') AS until
  FROM (SELECT (statement_timestamp() AT TIME ZONE $1)::date AS day) local_day`,[timeZone,alertPolicy.watchDays]);
 const people=await alertEvidence(client,{courseId,studentId:studentId??null,timeZone,cutoff:clock.cutoff,
  query:{days:alertPolicy.practiceDays,range:'all',pageSize:1},includePrivate:false});
 if(studentId&&!people.length)fail(404,'教学资源不存在。');
 const {rows}=await client.query<Latest>(`
  WITH roster AS (${roster}), recent AS (
   SELECT DISTINCT ON (d.student_id) d.student_id,d.action,d.revision,d.created_at,d.basis,
    to_char(d.watch_until,'YYYY-MM-DD') AS watch_until
   FROM teaching.alert_decisions d JOIN roster r ON r.id=d.student_id WHERE d.course_id=$1
   ORDER BY d.student_id,d.revision DESC
  )
  -- A completed review ends this chain. A later warning must not attach
  -- a new intervention to an earlier, already reviewed problem.
  SELECT recent.*,(
   SELECT item_id FROM teaching.alert_decisions d WHERE d.course_id=$1 AND d.student_id=recent.student_id
    AND d.action IN ('intervene','review') ORDER BY d.revision DESC LIMIT 1
  ) AS item_id FROM recent`,[courseId,studentId??null]);
 const latestByStudent=new Map(rows.map(row=>[row.student_id,row]));
 const items=await trackedProgress(client,courseId,studentId??null,rows.flatMap(row=>row.item_id?[row.item_id]:[]));
 const entries=people.map(({studentId,studentName,evidence,basis})=>{
  const latest=latestByStudent.get(studentId);
  const progress=latest?.item_id?items.get(latest.item_id):undefined;
  const revision=latest?.revision??0;
  const stage=stageFor(latest,progress,evidence.signals.length>0,basis,clock.today);
  const alertVersion=digest({courseId,studentId,rosterVersion,timeZone,phase:course.phase,basis,stage,revision,
   lastActivityAt:evidence.lastActivityAt,itemId:progress?.itemId,step:progress?.revision});
  const row:TeachingAlert={studentId,studentName,evidence,stage,alertVersion,revision,progress,
   watchUntil:stage==='watching'?latest?.watch_until??undefined:undefined,lastDecisionAt:latest?.created_at.toISOString()};
  return {row,basis};
 });
 return {clock,entries};
}

async function history(client:PoolClient,course:CourseRow,studentId:string,page:number):Promise<AlertRecord[]>{
 const {rows}=await client.query<Historical>(`
  SELECT d.id,d.action,d.revision,d.created_at,d.note,d.item_id,d.evidence,t.name AS teacher_name,
   to_char(d.watch_until,'YYYY-MM-DD') AS watch_until
  FROM teaching.alert_decisions d JOIN teaching.accounts t ON t.iss=$3 AND t.id=d.teacher_id
  WHERE d.course_id=$1 AND d.student_id=$2 ORDER BY d.revision DESC LIMIT $4 OFFSET $5`,
  [course.course_id,studentId,course.iss,pageSize,(page-1)*pageSize]);
 const items=await trackedProgress(client,course.course_id,studentId,rows.flatMap(row=>row.item_id?[row.item_id]:[]));
 return rows.map(row=>({
  id:row.id,revision:row.revision,action:row.action,teacherName:row.teacher_name,createdAt:row.created_at.toISOString(),
  note:row.note??undefined,watchUntil:row.watch_until??undefined,evidence:evidenceSchema.parse(row.evidence),
  progress:row.item_id?items.get(row.item_id):undefined,
 }));
}

export async function alerts(pool:Pool,actor:Actor,courseId:number,query:AlertsQuery):Promise<TeachingAlerts>{
 if(actor.role!=='教师端')fail(404,'教学资源不存在。');
 return snapshot(pool,async client=>{
  const course=await authorizeCourse(client,actor,courseId,false);
  const {studentId,search,stage,rule}=query;
  const {clock,entries}=await alertState(client,course,studentId);
  const effect=await interventionEffect(client,actor,courseId,{selectedStudent:studentId,asOf:clock.cutoff,alertsOnly:true});
  const rows=entries.map(e=>e.row);
  const common={
   courseId,rosterVersion:course.roster_version,asOf:clock.now.toISOString(),timeZone:course.timezone,effect,
   policyVersion:alertPolicy.version,population:rows.length,active:rows.filter(r=>r.evidence.signals.length).length,
   actionable:course.phase==='进行中'?rows.filter(r=>['pending','followUp','review'].includes(r.stage)).length:0,
   tracking:rows.filter(r=>r.stage==='tracking').length,pageSize,
  };
  if(studentId){
   const total=rows[0].revision,page=clamp(query.page,total);
   return {...common,studentId,page,total,items:rows,history:await history(client,course,studentId,page)};
  }
  const term=search?.toLowerCase();
  const students=rows.filter(r=>r.stage!=='clear'&&(!stage||r.stage===stage)
   &&(!rule||r.evidence.signals.some(s=>s.kind===rule))
   &&(!term||r.studentName.toLowerCase().includes(term)||r.studentId.toLowerCase().includes(term)));
  // alertEvidence returns the roster in ID order, the stable tie breaker.
  students.sort((a,b)=>order[a.stage]-order[b.stage]||b.evidence.signals.length-a.evidence.signals.length);
  const page=clamp(query.page,students.length);
  return {...common,page,total:students.length,items:students.slice((page-1)*pageSize,page*pageSize),history:[]};
 });
}
