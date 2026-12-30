import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {ExperimentReward} from '../../shared/experiment-api.ts';
import {fail,type Actor} from './context.ts';
import {authorizedCourses} from './db.ts';
import {deliveryFailures,deliveryRecovery,type DeliveryFailure,type RecoveryContext} from './recovery-log.ts';

type Acceptance={
 iss:string;courseId:number;assignmentId:string;runId:string;studentId:string;teacherId:string;
 rewardPoints:number;teacherRewardPoints:number;official:boolean;
};

// Caller holds the assignment lock. A new statement after updating the run
// sees prior finalizations even if this transaction had to wait for the lock.
export async function queueRewards(client:PoolClient,a:Acceptance){
 const {iss,courseId,assignmentId,runId,studentId,teacherId,rewardPoints,teacherRewardPoints,official}=a;
 if(!rewardPoints&&!teacherRewardPoints)return;
 if(!official||teacherRewardPoints){
  const active=await authorizedCourses(client,{iss,sub:teacherId,role:'教师端',courseIds:[courseId]},courseId);
  if(!active.length)fail(409,'实验安排教师已变更，请先核对奖励归属。');
 }
 if(rewardPoints)await client.query(`
  INSERT INTO teaching.experiment_rewards (id,iss,course_id,assignment_id,run_id,recipient_id,payer_id,points)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
  ['exp-reward:'+runId,iss,courseId,assignmentId,runId,studentId,official?null:teacherId,rewardPoints]);
 if(official&&teacherRewardPoints){
  // Lock the settlement identity before reading the other classrooms. The
  // statement after the wait sees earlier committed finalizations.
  const {rows:[root]}=await client.query(`
   SELECT b.id,b.course_id FROM teaching.experiment_assignments a
   JOIN teaching.experiment_assignments b ON b.id=coalesce(a.batch_root,a.id)
   WHERE a.id=$1 FOR NO KEY UPDATE OF b`,[assignmentId]);
  const {rows:classes}=await client.query(`SELECT course_id FROM teaching.experiment_assignments
   WHERE batch_root=$1 OR id=$1`,[root.id]);
  for(const row of classes){
   if(row.course_id===courseId)continue;
   const current=await authorizedCourses(client,{iss,sub:teacherId,role:'教师端',courseIds:[row.course_id]},row.course_id);
   if(!current.length)fail(409,'实验安排教师已变更，请先核对奖励归属。');
  }
  await client.query(`
   INSERT INTO teaching.experiment_rewards (id,iss,course_id,assignment_id,recipient_id,points)
   SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS (
    SELECT 1 FROM teaching.experiment_runs r JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
    WHERE (a.batch_root=$4 OR a.id=$4) AND r.status<>'已验收')`,
   ['exp-teacher-reward:'+root.id,iss,root.course_id,root.id,teacherId,teacherRewardPoints]);
 }
}

export async function rewardsFor(client:PoolClient,actor:Actor,courseId:number,runId:string):Promise<ExperimentReward[]>{
 const {rows}=await client.query<{id:string;recipientId:string;points:number;credited_at:Date|null}>(`
  SELECT e.id,e.recipient_id AS "recipientId",e.points::float8,e.credited_at
  FROM teaching.experiment_rewards e JOIN teaching.experiment_runs r ON r.assignment_id=e.assignment_id
  WHERE e.iss=$1 AND e.course_id=$2 AND r.id=$3 AND
   (e.run_id=r.id OR (e.run_id IS NULL AND $4::boolean)) ORDER BY e.run_id NULLS LAST`,
  [actor.iss,courseId,runId,actor.role!=='学生端']);
 return rows.map(({credited_at,...item})=>credited_at?
  {...item,status:'已到账',creditedAt:credited_at.toISOString()}:{...item,status:'待入账'});
}

type Redis=(command:(string|number)[])=>Promise<unknown>;
type Delivery={id:string;course_id:number|null;recipient_id:string;payer_id:string|null;units:number};

import {rewardScript as settle} from '../wallet-scripts.mjs';

export function experimentRewards(pool:Pool,issuer:string,redis:Redis,context?:RecoveryContext){
 const prefix='teaching:reward:'+createHash('sha256').update(issuer).digest('hex')+':';
 async function deliver(row:Delivery):Promise<DeliveryFailure|'insufficient'|'processed'|undefined>{
  const {id,course_id:courseId,recipient_id:recipient,payer_id:payer,units}=row;
  const keys=[prefix+id,'wallet:units:'+recipient,'account:ledger:'+recipient];
  const entry={id,...(courseId===null?{}:{courseId}),time:new Date().toISOString()};
  const args=[JSON.stringify([courseId,recipient,payer,units]),units,
   JSON.stringify({...entry,accountId:recipient,units,kind:payer?'transfer-in':'grant'})];
  if(payer){
   keys.push('wallet:units:'+payer,'account:ledger:'+payer);
   args.push(JSON.stringify({...entry,accountId:payer,units:-units,kind:'transfer-out'}));
  }
  let status:unknown;
  try{status=await redis(['EVAL',settle,keys.length,...keys,...args])}
  catch{return 'redisFailed'}
  if(status===0||status==='0')return 'insufficient';
  if(status!==1&&status!=='1')return 'invalid';
  const {rowCount}=await pool.query(`
   UPDATE teaching.experiment_rewards SET credited_at=statement_timestamp()
   WHERE id=$1 AND iss=$2 AND credited_at IS NULL`,[id,issuer]);
  if(rowCount===1)return 'processed'; // another worker may have credited it first
 }
 const scan=()=>pool.query<Delivery>(`
   WITH pending AS (
    SELECT id FROM teaching.experiment_rewards WHERE iss=$1 AND credited_at IS NULL
    ORDER BY last_attempt_at NULLS FIRST,created_at,id LIMIT 100 FOR UPDATE SKIP LOCKED
   )
   UPDATE teaching.experiment_rewards r SET last_attempt_at=statement_timestamp()
   FROM pending WHERE pending.id=r.id
   RETURNING r.id,r.course_id,r.recipient_id,r.payer_id,(r.points*10000)::float8 AS units`,[issuer]);
 return deliveryRecovery('experiment-rewards','postgres',scan,async ({rows})=>{
  const failures=deliveryFailures();
  let processed=0,insufficient=0;
  for(let i=0;i<rows.length;i+=8){
   if(context?.signal.aborted)return;
   const results=await Promise.allSettled(rows.slice(i,i+8).map(deliver));
   for(const result of results){
    if(result.status==='rejected')failures.record('postgresFailed');
    else if(result.value==='insufficient')insufficient++;
    else if(result.value==='processed')processed++;
    else if(result.value)failures.record(result.value);
   }
  }
  if(context?.signal.aborted)return;
  // Include locked rows and obligations beyond the current 100-row batch.
  const {rows:[{pending}]}=await pool.query<{pending:number}>(`
   SELECT count(*)::float8 AS pending FROM teaching.experiment_rewards
   WHERE iss=$1 AND credited_at IS NULL`,[issuer]);
  if(!Number.isSafeInteger(pending)||pending<0)throw Error('Invalid pending reward count');
  return {pending,processed,insufficient,...failures.counts};
 },context);
}
