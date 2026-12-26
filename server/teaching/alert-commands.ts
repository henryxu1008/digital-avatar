import type {PoolClient} from 'pg';
import type {AlertDecisionInput,AlertRecord,TeachingAlert} from '../../shared/teaching-alerts.ts';
import type {InterveneInput} from '../../shared/teaching-api.ts';
import {alertState} from './alerts.ts';
import {authorizeCourse,roster,type CourseRow} from './db.ts';
import {fail,type Actor} from './context.ts';

const missing=()=>fail(404,'教学资源不存在。');
const stale=()=>fail(409,'预警依据或处置进度已更新，请刷新预警后重新核对。');

export async function authorizeDecision(client:PoolClient,actor:Actor,courseId:number,studentId:string){
 if(actor.role!=='教师端')return missing();
 const course=await authorizeCourse(client,actor,courseId,false);
 if(!(await client.query(roster,[courseId,studentId])).rowCount)return missing();
 return course;
}

export async function authorizeDecisionReceipt(client:PoolClient,actor:Actor,id:string){
 const {rows:[decision]}=await client.query<{course_id:number;student_id:string}>(`
  SELECT course_id,student_id FROM teaching.alert_decisions WHERE id=$1 AND teacher_id=$2`,[id,actor.sub]);
 if(!decision)return missing();
 await authorizeDecision(client,actor,decision.course_id,decision.student_id);
}

type Decision={id:string;action:AlertRecord['action'];note?:string;itemId?:string};

// Rebuild the evidence on the server. Never accept a client-supplied risk,
// verdict, timestamp, or snapshot of a student's activity.
async function prepare(client:PoolClient,course:CourseRow,studentId:string){
 const {entries:[{row,basis}],clock}=await alertState(client,course,studentId);
 const revision=row.revision+1;
 async function save(teacher:string,{id,action,note,itemId}:Decision){
  const inserted=await client.query(`
   INSERT INTO teaching.alert_decisions
    (id,course_id,student_id,teacher_id,revision,action,created_at,evidence,basis,note,watch_until,item_id)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
   [id,course.course_id,studentId,teacher,revision,action,clock.cutoff,JSON.stringify(row.evidence),basis,
    note??null,action==='watch'?clock.until:null,itemId??null]);
  if(!inserted.rowCount)stale();
  return revision;
 }
 return {row,save};
}

function canIntervene(stage:TeachingAlert['stage']){
 return stage==='pending'||stage==='followUp'||stage==='watching';
}

export async function recordDecision(client:PoolClient,actor:Actor,course:CourseRow,body:AlertDecisionInput){
 if(course.phase!=='进行中')fail(409,'仅进行中的课程可以处置预警。');
 if(body.rosterVersion!==course.roster_version)stale();
 const {row,save}=await prepare(client,course,body.studentId);
 if(body.expectedRevision!==row.revision||body.alertVersion!==row.alertVersion)stale();
 if(body.action==='review'?row.stage!=='review':row.stage!=='pending'&&row.stage!=='followUp')stale();
 const revision=await save(actor.sub,{id:body.decisionId,action:body.action,note:body.note});
 return [{courseId:course.course_id,learningId:body.decisionId,revision}];
}

// A follow-up composed directly in the intervention inbox must stay in its
// original alert history too. If another teacher made a newer decision, the
// next step requires the current alert version from the student detail.
export async function prepareAlertIntervention(client:PoolClient,course:CourseRow,body:InterveneInput){
 if(!body.studentId||(!body.alertVersion&&!body.parentId))return;
 const {studentId,parentId,alertVersion}=body;
 let previous:number|undefined;
 if(!alertVersion){
  const {rows}=await client.query<{revision:number}>(`
   SELECT revision FROM teaching.alert_decisions WHERE course_id=$1 AND student_id=$2 AND item_id=$3`,
   [course.course_id,studentId,parentId]);
  if(!rows.length)return;
  previous=rows[0].revision;
 }
 const {row,save}=await prepare(client,course,studentId);
 if(row.progress?.itemId!==parentId||row.stage==='tracking')stale();
 if(alertVersion?row.alertVersion!==alertVersion||!canIntervene(row.stage):previous!==row.revision)stale();
 return (teacher:string,itemId:string)=>save(teacher,{id:body.interventionId,action:'intervene',itemId});
}
