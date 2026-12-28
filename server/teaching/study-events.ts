import type {PoolClient} from 'pg';
import type {Study} from '../../shared/teaching-api.ts';
import {eventTypes,type EventKind,type LearningEvent,type StudyQuery} from '../../shared/study-events.ts';
import {scoreBands} from '../../shared/study-policy.ts';
import {roster} from './db.ts';
import {fail} from './context.ts';

export type Scope={
 courseId:number;studentId:string|null;cutoff:string;timeZone:string;query:StudyQuery;includePrivate:boolean;
};

// Define the population, time cutoff and event classification once. Neither
// command auditing nor wallet delivery is a second source of student activity.
const rules=JSON.stringify(Object.entries(eventTypes).map(([kind,{category,activity}],order)=>({
 kind,category,activity,position:order,
})));
export const scopedEvents=`
 WITH roster AS (${roster}), policy AS (
  SELECT * FROM jsonb_to_recordset($6::jsonb) AS p(kind text,category text,activity text,position int)
 ), events AS NOT MATERIALIZED (
  SELECT e.*,r.name AS student_name,p.category,p.activity,p.position,
   (e.occurred_at AT TIME ZONE $4)::date AS day
  FROM teaching.learning_events e JOIN roster r ON r.id=e.student_id
  JOIN policy p ON p.kind=e.kind
  WHERE e.course_id=$1 AND e.occurred_at<=$3::timestamptz
 ), calendar AS (
  SELECT ($3::timestamptz AT TIME ZONE $4)::date-n AS day FROM generate_series(0,$5::int-1) n
 )`;
export function parameters({courseId,studentId,cutoff,timeZone,query}:Scope){
 return [courseId,studentId,cutoff,timeZone,query.days,rules];
}
// Apply the same scope to the visible count and the page itself. Count rows
// while aggregating instead of buffering every event's JSON for a page.
const visible=`($7::boolean OR NOT private) AND ($8::text IS NULL OR category=$8)
 AND (NOT $9::boolean OR day>=(SELECT min(day) FROM calendar))`;
function pageParameters(scope:Scope){
 return [...parameters(scope),scope.includePrivate,scope.query.category??null,scope.query.range==='window'];
}

export type Counts=Partial<Record<EventKind,number>>;
type Row={id:string;name:string;counts:Counts;units:number;last_activity:Date|null;last_submission:Date|null;active:boolean;visible:number};
export async function studentTotals(client:PoolClient,scope:Scope){
 // Include inactive learners in the denominator. Round only after summing
 // all published scores, including genuine zeros.
 const {rows}=await client.query<Row>(`
  ${scopedEvents}, grouped AS (
   SELECT student_id,kind,count(*)::int AS n,sum(score_units) AS units,
    count(*) FILTER (WHERE ${visible}) AS visible,
    max(occurred_at) FILTER (WHERE activity IS NOT NULL) AS last_activity,
    max(occurred_at) FILTER (WHERE kind='submitted') AS last_submission
   FROM events GROUP BY student_id,kind
  ), totals AS (
   SELECT student_id,jsonb_object_agg(kind,n) AS counts,sum(units)::float8 AS units,
    sum(visible)::int AS visible,
    max(last_activity) AS last_activity,max(last_submission) AS last_submission
   FROM grouped GROUP BY student_id
  )
  SELECT r.id,r.name,coalesce(t.counts,'{}'::jsonb) AS counts,coalesce(t.units,0) AS units,
   t.last_activity,t.last_submission,coalesce(t.visible,0) AS visible,
   coalesce((t.last_activity AT TIME ZONE $4)::date>=(SELECT min(day) FROM calendar),false) AS active
  FROM roster r LEFT JOIN totals t ON t.student_id=r.id ORDER BY r.id`,pageParameters(scope));
 return rows;
}

// Distribution is per published work, not per student average or timeline
// page. Keep the same roster, cutoff and snapshot as the headline totals.
export async function publishedDistribution(client:PoolClient,scope:Scope){
 const {rows}=await client.query<{band:number;n:number}>(`
  ${scopedEvents}
  SELECT width_bucket(score_units,$7::int[]) AS band,count(*)::int AS n
  FROM events WHERE kind='published' GROUP BY 1`,
  [...parameters(scope),scoreBands.map(b=>b.min*100)]);
 const bands=scoreBands.map(()=>0);
 for(const row of rows)bands[row.band-1]=row.n;
 return bands;
}

export async function dailyTrend(client:PoolClient,scope:Scope):Promise<Study['trend']>{
 // Each activity contributes to one bucket only. Submission rounds and
 // platform acceptances are breakdowns, not additional learning actions.
 const {rows}=await client.query<Study['trend'][number]>(`
  ${scopedEvents}
  SELECT to_char(c.day,'YYYY-MM-DD') AS date,
   count(DISTINCT e.student_id) FILTER (WHERE e.activity IS NOT NULL)::int AS active,
   count(*) FILTER (WHERE activity='submissions')::int AS submissions,
   count(*) FILTER (WHERE activity='questions')::int AS questions,
   count(*) FILTER (WHERE activity='quizzes')::int AS quizzes,
   count(*) FILTER (WHERE activity='resources')::int AS resources,
   count(*) FILTER (WHERE activity='studies')::int AS studies,
   count(*) FILTER (WHERE activity='experiments')::int AS experiments,
   count(*) FILTER (WHERE kind IN ('labSubmitted','resubmitted'))::int AS "experimentSubmissions",
   count(*) FILTER (WHERE kind='accepted')::int AS "experimentAccepted"
  FROM calendar c LEFT JOIN events e ON e.day=c.day
   -- Bound the index scan in UTC. Local midnight can occur twice on a
   -- clock change. Only the school-day equality decides membership.
   AND e.occurred_at>=(((SELECT min(day) FROM calendar)-1)::timestamp AT TIME ZONE 'UTC')
  GROUP BY c.day ORDER BY c.day`,parameters(scope));
 return rows;
}

type EventRow=Pick<LearningEvent,'kind'|'details'|'studentId'|'studentName'|'schoolTime'>&{
 event_id:string;occurred_at:Date;score_units:number|null;
};
const encode=(key:string)=>Buffer.from(key,'utf8').toString('base64url');
function decode(value:string){
 const key=Buffer.from(value,'base64url').toString('utf8');
 if(encode(key)!==value||key.includes('\0'))fail(400,'时间线页码无效，请从最新记录开始。');
 return key;
}

export async function timeline(client:PoolClient,scope:Scope,total:number):Promise<Study['timeline']>{
 const {category,range,before,pageSize}=scope.query;
 // The anchor is resolved among visible rows in this same snapshot. Never
 // trust client timestamps (JS loses PostgreSQL microseconds), page offsets,
 // or a cursor from a revoked recipient. An attempt's seq matches the latest
 // answer query even when two writes have the same timestamp.
 const anchor=before?decode(before):null;
 const {rows}=await client.query<EventRow>(`
  ${scopedEvents}, feed AS NOT MATERIALIZED (
   SELECT (kind||':'||source_key) COLLATE "C" AS event_id,occurred_at,kind,student_id AS "studentId",
    student_name AS "studentName",details,score_units,tie_seq,position
   FROM events WHERE ${visible}
  )
  SELECT event_id,occurred_at,kind,"studentId","studentName",details,score_units,
   to_char(occurred_at AT TIME ZONE $4,'YYYY-MM-DD"T"HH24:MI:SS') AS "schoolTime"
  FROM feed WHERE $10::text IS NULL OR (occurred_at,tie_seq,position,event_id)<=(
   SELECT occurred_at,tie_seq,position,event_id FROM feed
   WHERE kind=split_part($10,':',1) AND event_id=$10
  )
  ORDER BY occurred_at DESC,tie_seq DESC,position DESC,event_id DESC LIMIT $11`,
  [...pageParameters(scope),anchor,pageSize+(anchor?2:1)]);
 if(anchor&&rows.shift()?.event_id!==anchor)fail(409,'本页记录已不在查看范围内，请返回最新记录。');
 const items=rows.slice(0,pageSize).map(({event_id,occurred_at,score_units,kind,studentId,studentName,details,schoolTime})=>({
  id:encode(event_id),kind,studentId,studentName,occurredAt:occurred_at.toISOString(),schoolTime,details,
  ...(score_units===null?{}:{score:score_units/100}),
 }));
 return {items,total,range,pageSize,...(category?{category}:{}),
  ...(rows.length>pageSize?{next:items[items.length-1].id}:{})};
}
