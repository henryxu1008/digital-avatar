import type {PoolClient} from 'pg';
import {alertPolicy as policy,type AlertEvidence,type RiskSignal} from '../../shared/teaching-alerts.ts';
import {roster} from './db.ts';
import {digest} from './digest.ts';
import {parameters,scopedEvents,type Scope} from './study-events.ts';

type Activity={id:string;name:string;last_at:Date|null;inactive:boolean};
type Late={student_id:string;id:number;title:string;due_at:Date;revision:number;persistent:boolean};
type Quiz={student_id:string;id:string;question_id:string;version:number;point:string;material:string|null;
 occurred_at:Date;item_id:string|null;failed:boolean;previous_id:string|null};
type Lab={student_id:string;id:string;round:number;title:string;last_at:Date;returns:number};
type Observations={late:Late[];quiz:Quiz[];labs:Lab[]};

function summarize(person:Activity,{late,quiz,labs}:Observations){
 const signals:RiskSignal[]=[];
 const repeated=quiz.filter(q=>!q.failed),failed=quiz.filter(q=>q.failed);
 const work=late[0];
 if(work&&(work.persistent||late.length>=policy.lateCount)){
  signals.push({kind:'overdue',at:work.due_at.toISOString(),workId:work.id,title:work.title,count:late.length});
 }
 for(const group of [failed,repeated]){
  const q=group[0];
  if(!q)continue;
  const detail={at:q.occurred_at.toISOString(),count:group.length,
   quiz:{id:q.question_id,version:q.version,point:q.point,...(q.material?{material:q.material}:{})}};
  if(q.failed&&q.item_id)signals.push({kind:'retest',itemId:q.item_id,...detail});
  else signals.push({kind:'repeat',...detail});
 }
 const run=labs[0];
 if(run)signals.push({kind:'returns',at:run.last_at.toISOString(),count:run.returns,runId:run.id,title:run.title,round:run.round});
 if(person.last_at&&person.inactive)signals.push({kind:'inactive',at:person.last_at.toISOString()});
 const evidence:AlertEvidence={
  policyVersion:policy.version,signals,lastActivityAt:person.last_at?.toISOString()??null,overdue:late.length,
  repeat:repeated.length,retest:failed.length,returns:labs.length,
 };
 // Include every affected source, even when only one example is displayed.
 // A different overdue work or answer with the same count is new evidence.
 const basis=digest([policy.version,signals,signals.some(s=>s.kind==='overdue')?late.map(w=>[w.id,w.revision,w.due_at.toISOString()]):[],
  quiz.map(q=>[q.id,q.previous_id,q.failed]),labs.map(l=>[l.id,l.round,l.returns])]);
 return {studentId:person.id,studentName:person.name,evidence,basis};
}

export async function alertEvidence(client:PoolClient,scope:Scope){
 const {courseId,studentId,cutoff,timeZone}=scope;
 // Use the same activity policy as /study, including resource completions
 // and retests. A new enrollee without previous activity has no interruption.
 const {rows:people}=await client.query<Activity>(`
  ${scopedEvents}, activity AS (
   SELECT student_id,max(occurred_at) AS last_at FROM events WHERE activity IS NOT NULL GROUP BY student_id
  )
  SELECT r.id,r.name,a.last_at,coalesce((a.last_at AT TIME ZONE $4)::date<=
   ($3::timestamptz AT TIME ZONE $4)::date-$7::int,false) AS inactive
  FROM roster r LEFT JOIN activity a ON a.student_id=r.id ORDER BY r.id`,[...parameters(scope),policy.inactiveDays]);
 const groups=new Map<string,Observations>(people.map(person=>[person.id,{late:[],quiz:[],labs:[]}]));
 const params=[courseId,studentId,cutoff,timeZone];
 const {rows:late}=await client.query<Late>(`
  WITH roster AS (${roster})
  SELECT w.student_id,w.id,a.title,w.due_at,w.revision,
   (w.due_at AT TIME ZONE $4)::date<=($3::timestamptz AT TIME ZONE $4)::date-$5::int AS persistent
  FROM teaching.works w JOIN teaching.assignments a ON a.id=w.assignment_id JOIN roster r ON r.id=w.student_id
  WHERE w.course_id=$1 AND w.status='待提交' AND w.due_at<$3::timestamptz AND a.published_at<=$3
  ORDER BY w.due_at,w.id`,[...params,policy.lateDays]);
 for(const row of late)groups.get(row.student_id)!.late.push(row);

 // Consecutive mistakes must be for one enabled question version. A wrong
 // linked retest with a wrong fixed baseline takes precedence over "repeat".
 const {rows:quiz}=await client.query<Quiz>(`
  WITH roster AS (${roster}), ranked AS (
   SELECT a.*,row_number() OVER w AS n,lead(a.id) OVER w AS previous_id,
    lead(a.occurred_at) OVER w AS previous_at,lead(a.correct) OVER w AS previous_correct
   FROM teaching.practice_events a JOIN roster r ON r.id=a.student_id
   WHERE a.course_id=$1 AND a.occurred_at<=$3::timestamptz
   WINDOW w AS (PARTITION BY a.student_id,a.question_id,a.version ORDER BY a.occurred_at DESC,a.seq DESC)
  ), latest AS (
   SELECT a.student_id,a.id,a.previous_id,a.previous_at,a.previous_correct,a.question_id,a.version,
    q.point,q.material,a.occurred_at,a.item_id,
    coalesce(pre.selected<>pre.correct AND pre.created_at<=a.occurred_at,false) AS failed
   FROM ranked a JOIN teaching.questions q ON q.course_id=$1 AND q.id=a.question_id AND q.version=a.version
   LEFT JOIN teaching.interventions i ON i.id=a.item_id
   LEFT JOIN teaching.quiz_attempts pre ON pre.id=i.baseline_id
    AND pre.question_id=a.question_id AND pre.version=a.version
   WHERE a.n=1 AND NOT a.correct AND q.enabled AND q.practice
  )
  SELECT * FROM latest WHERE failed OR (NOT previous_correct AND
   (previous_at AT TIME ZONE $4)::date>=($3::timestamptz AT TIME ZONE $4)::date-($5::int-1))
  ORDER BY occurred_at DESC,id`,[...params,policy.practiceDays]);
 for(const row of quiz)groups.get(row.student_id)!.quiz.push(row);
 const {rows:labs}=await client.query<Lab>(`
  WITH roster AS (${roster})
  SELECT r.student_id,r.id,r.round,a.title,count(*)::int AS returns,max(d.reviewed_at) AS last_at
  FROM teaching.experiment_runs r JOIN roster s ON s.id=r.student_id
  JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
  JOIN teaching.experiment_reviews d ON d.run_id=r.id AND NOT d.passed AND d.reviewed_at<=$3::timestamptz
  WHERE r.course_id=$1 AND r.status='需补充'
  GROUP BY r.id,a.title HAVING count(*)>=$4::int ORDER BY returns DESC,last_at DESC,r.id`,
  [courseId,studentId,cutoff,policy.returns]);
 for(const row of labs)groups.get(row.student_id)!.labs.push(row);
 return people.map(person=>summarize(person,groups.get(person.id)!));
}
