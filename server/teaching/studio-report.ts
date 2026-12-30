import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {snapshot} from './db.ts';

// Server-side operator report only. Monetary amounts are fixed-point USD
// strings. SUM over an entirely unpriced group must remain NULL.
const attemptTotals=`
   count(*)::int AS attempts,
   count(*) FILTER (WHERE phase='repair')::int AS repairs,
   count(*) FILTER (WHERE phase='review')::int AS reviews,
   count(*) FILTER (WHERE outcome='dispatched')::int AS awaiting_response,
   count(*) FILTER (WHERE outcome='received')::int AS awaiting_validation,
   count(*) FILTER (WHERE outcome IN ('network','http-error'))::int AS transport_errors,
   count(*) FILTER (WHERE outcome='invalid-response')::int AS invalid_responses,
   count(*) FILTER (WHERE phase<>'review' AND outcome='rejected')::int AS rejected,
   count(*) FILTER (WHERE phase<>'review' AND outcome='validated')::int AS validated,
   count(*) FILTER (WHERE pricing='unknown')::int AS unknown_usage,
   count(*) FILTER (WHERE pricing='unpriced')::int AS unpriced,
   count(*) FILTER (WHERE pricing='local')::int AS local_calls,
   count(*) FILTER (WHERE pricing='estimated')::int AS priced,
   sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens,
   sum(cached_tokens) AS cached_tokens,sum(reasoning_tokens) AS reasoning_tokens,
   array_agg(DISTINCT price_version) FILTER (WHERE price_version IS NOT NULL) AS price_versions,
   sum(cost_nano_usd)*0.000000001 AS estimated_usd`;

export async function studioReport(pool:Pool,issuer:string,{days=7,byBatch=false,courseId}:{
 days?:number;byBatch?:boolean;courseId?:number
}={}){
 if(!issuer?.trim()||!Number.isInteger(days)||days<1||days>365||courseId!==undefined&&
  (!Number.isSafeInteger(courseId)||courseId<1||courseId>2147483647))throw Error('Invalid Studio report scope');
 const {rows}=await pool.query(`
  SELECT provider,model,model_id,revision,
   CASE WHEN $3 THEN batch_key END AS batch_key,
   CASE WHEN $3 THEN course_id END AS course_id,
   CASE WHEN $3 THEN kind END AS kind,
   ${attemptTotals},
   count(DISTINCT batch_key)::int AS batches,
   count(*) FILTER (WHERE phase='review' AND outcome='validated')::int AS reviews_completed,
   count(*) FILTER (WHERE phase='review' AND outcome='validated' AND cardinality(issues)>0)::int AS review_flags,
   count(*) FILTER (WHERE phase<>'review' AND outcome='rejected' AND issues && ARRAY['cross-batch-exact','cross-batch-topic'])::int AS duplicates_blocked,
   count(*) FILTER (WHERE phase<>'review' AND outcome='validated' AND cardinality(issues)>0)::int AS review_suggested,
   count(DISTINCT invocation_id) FILTER (WHERE phase<>'review' AND outcome='validated' AND NOT receipt_confirmed)::int AS unconfirmed_items,
   count(DISTINCT invocation_id) FILTER (WHERE phase<>'review' AND receipt_confirmed)::int AS confirmed_items,
   round(sum(CASE WHEN phase='review' THEN cost_nano_usd ELSE 0 END)
    FILTER (WHERE pricing='estimated')/1000000000,9) AS review_usd,
   round(sum(CASE WHEN phase<>'review' AND outcome='rejected' THEN cost_nano_usd ELSE 0 END)
    FILTER (WHERE pricing='estimated')/1000000000,9) AS rejected_usd,
   round(sum(CASE WHEN NOT receipt_confirmed THEN cost_nano_usd ELSE 0 END)
    FILTER (WHERE pricing='estimated')/1000000000,9) AS unconfirmed_usd
  FROM teaching.studio_provider_calls
  WHERE iss=$1 AND channel='studio' AND started_at>=statement_timestamp()-make_interval(days=>$2)
   AND started_at<=statement_timestamp() AND ($4::integer IS NULL OR course_id=$4)
  GROUP BY 1,2,3,4,5,6,7
  ORDER BY 1,2,3,4,5`,[issuer,days,byBatch,courseId]);
 return {days,byBatch,courseId,rows};
}

// Drill down by the opaque queue key from --by-batch. All attempts belong
// to this issuer and the same task, including any older explicit retries.
export async function studioCalls(pool:Pool,issuer:string,batchKey:string){
 if(!issuer?.trim()||!/^[a-f0-9]{64}$/.test(batchKey))throw Error('Invalid Studio batch key');
 const {rows}=await pool.query(`
  SELECT call_id,invocation_id,step,phase,provider,model,started_at,responded_at,http_status,
   outcome,issues,receipt_confirmed,input_tokens,output_tokens,cached_tokens,reasoning_tokens,
   pricing,price_version,round(cost_nano_usd::numeric/1000000000,9) AS estimated_usd
  FROM teaching.studio_provider_calls WHERE iss=$1 AND channel='studio' AND batch_key=$2
  ORDER BY started_at,call_id`,[issuer,batchKey]);
 return {batchKey,rows};
}

// Rolling periods use the attempt's dispatch time. Keep both range predicates
// on the indexed columns, including for the once-per-minute 24h health check.
const period=`BETWEEN now()-$2::int*interval '24 hours' AND now()`;
const blocked=`SELECT count(*)::int FROM teaching.ai_denials WHERE iss=$1 AND created_at ${period}`;
// A Studio worker may stop between receiving a billable answer and
// recording the item verdict. Keep that gap visible after lease expiry.
// Provider concurrency still ends when the HTTP response is recorded.
const inProgress=`(outcome='dispatched' OR (channel='studio' AND outcome='received'))`;
const recentCalls=`
 SELECT c.channel,c.provider,c.model,c.call_id,c.invocation_id,c.phase,c.started_at,c.outcome,c.provider_request_id,
  c.input_tokens,c.output_tokens,c.cached_tokens,c.reasoning_tokens,c.pricing,c.price_version,
  c.cost_nano_usd,c.reserve_nano_usd,s.state,s.units,s.created_at,s.updated_at,
  ${inProgress} AND (c.lease_until>now()) IS TRUE AS active,
  ${inProgress} AND (c.lease_until>now()) IS NOT TRUE AS stale,
  c.outcome IN ('network','http-error','invalid-response','rejected') AS failed,
  COALESCE(s.state IN ('pending','mismatch'),
   c.channel='studio' AND c.phase<>'review' AND c.outcome='validated' AND NOT c.receipt_confirmed) AS unconfirmed
 FROM teaching.studio_provider_calls c
 LEFT JOIN teaching.ai_settlements s ON s.invocation_id=c.invocation_id AND s.iss=c.iss
  AND s.created_at ${period}
 WHERE c.iss=$1 AND c.started_at ${period}`;
const inFlight=`
  count(*) FILTER (WHERE active)::int AS active,
  count(*) FILTER (WHERE stale)::int AS stale`;

// The operator report has a strict rolling window. The periodic monitor
// keeps open work visible until resolved, even if the last attempt is older.
// These probes use the partial indexes for dispatches and unresolved items.
const openDispatches=`SELECT invocation_id,lease_until FROM teaching.studio_provider_calls
 WHERE iss=$1 AND ${inProgress}`;
const leaseCounts=`count(*) FILTER (WHERE lease_until>now())::int AS active,
 count(*) FILTER (WHERE (lease_until>now()) IS NOT TRUE)::int AS stale`;
const openDecisions=`
 SELECT invocation_id,state FROM teaching.ai_settlements WHERE iss=$1 AND state IN ('pending','mismatch')
 UNION ALL
 SELECT c.invocation_id,NULL AS state FROM teaching.studio_provider_calls c
 WHERE c.iss=$1 AND c.channel='studio' AND c.phase<>'review' AND c.outcome='validated'
  AND NOT c.receipt_confirmed AND NOT EXISTS (
   SELECT 1 FROM teaching.ai_settlements s WHERE s.iss=c.iss AND s.invocation_id=c.invocation_id)
 GROUP BY c.invocation_id`;
export const openWork=`
 SELECT * FROM (
  SELECT ${leaseCounts} FROM (${openDispatches}) attempts
 ) dispatches CROSS JOIN (
  SELECT count(*) FILTER (WHERE state='pending')::int AS pending,
   count(*) FILTER (WHERE state='mismatch')::int AS mismatch,
   count(*)::int AS unconfirmed
  FROM (${openDecisions}) decisions
 ) outstanding`;

// Only the reporting login can read these locators. Bound the output by
// invocation, even for a document with many continuations. Retain a pending
// wallet decision even if the matching provider record is unavailable.
export async function aiOpenWork(pool:Pool|PoolClient,issuer:string,after?:string){
 if(!issuer?.trim()||after!==undefined&&!z.guid().safeParse(after).success)throw Error('Invalid AI report scope');
 const limit=50;
 const {rows}=await pool.query(`
  WITH leases AS (
   SELECT invocation_id,${leaseCounts} FROM (${openDispatches}) attempts GROUP BY invocation_id
  ), decisions AS (${openDecisions}), page AS (
   SELECT invocation_id,coalesce(active,0) AS active,coalesce(stale,0) AS stale,
    decisions.invocation_id IS NOT NULL AS unconfirmed,state
   FROM leases FULL JOIN decisions USING(invocation_id)
   WHERE $2::uuid IS NULL OR invocation_id>$2
   ORDER BY invocation_id LIMIT $3
  )
  SELECT p.*,sample.* FROM page p LEFT JOIN LATERAL (
   SELECT channel,call_id,provider_request_id,started_at,phase,step,
    CASE WHEN channel='studio' AND batch_key ~ '^[0-9a-f]{64}$' THEN batch_key END AS studio_batch
   FROM teaching.studio_provider_calls WHERE iss=$1 AND invocation_id=p.invocation_id
   ORDER BY ${inProgress} DESC,phase='review',started_at,call_id LIMIT 1
  ) sample ON true ORDER BY p.invocation_id`,[issuer,after,limit+1]);
 return {rows:rows.slice(0,limit),nextAfter:rows.length>limit?rows[limit-1].invocation_id:null};
}

// The restricted pilot runs no Studio consumer. Inspect durable queue
// checkpoints even when there is no worker to publish BullMQ counters.
// A retained failure is not a waiting job or proof of an unpaid operation.
export const pilotOpenWork=`
 SELECT * FROM (${openWork}) work CROSS JOIN (
  SELECT count(*) FILTER (WHERE state IN ('waiting','running'))::int AS batches,
   count(*) FILTER (WHERE state IN ('waiting','running') AND updated_at<now()-interval '15 minutes')::int AS overdue,
   count(*) FILTER (WHERE state='waiting')::int AS waiting,
   count(*) FILTER (WHERE state='running')::int AS running,
   count(*) FILTER (WHERE state='failed')::int AS failed
  FROM teaching.studio_batches WHERE iss=$1 AND state<>'completed'
 ) queue`;
const windowWork=`SELECT ${inFlight},
 count(DISTINCT invocation_id) FILTER (WHERE unconfirmed)::int AS unconfirmed FROM calls`;

type Health={active:number;stale:number;unconfirmed:number;unpriced:number;unknown:number;blocked:number};
export async function aiHealth(pool:Pool|PoolClient,issuer:string,includeOpenWork=false):Promise<Health>{
 if(!issuer?.trim())throw Error('Invalid AI report scope');
 const {rows}=await pool.query<Health>(`
  WITH calls AS (${recentCalls})
  SELECT * FROM (${includeOpenWork?openWork:windowWork}) work CROSS JOIN (
   SELECT count(*) FILTER (WHERE pricing='unpriced')::int AS unpriced,
    count(*) FILTER (WHERE pricing='unknown' AND NOT active)::int AS unknown,
    (${blocked}) AS blocked
   FROM calls
  ) day_counts`,[issuer,1]);
 const keys=['active','stale','unconfirmed','unpriced','unknown','blocked',...(includeOpenWork?['pending','mismatch']:[])];
 const counts:Record<string,number>=rows[0];
 if(!counts||keys.some(k=>!Number.isSafeInteger(counts[k])||counts[k]<0))throw Error('Invalid AI health counts');
 return rows[0];
}

// Attribute one settlement to the first non-review attempt in the window.
// A repair, continuation or independent judge still has its own provider cost.
const byModel=`
 SELECT channel,provider,model,${attemptTotals},${inFlight},
  count(*) FILTER (WHERE phase='continuation')::int AS continuations,
  count(*) FILTER (WHERE failed)::int AS failed_attempts,
  sum(cost_nano_usd) FILTER (WHERE failed)*0.000000001 AS failed_usd,
  sum(reserve_nano_usd) FILTER (WHERE cost_nano_usd IS NULL)*0.000000001 AS reserved_usd,
  count(*) FILTER (WHERE first_call AND needs_check)::int AS unconfirmed,
  count(*) FILTER (WHERE first_call AND state='pending')::int AS pending,
  count(*) FILTER (WHERE first_call AND state='declined')::int AS declined,
  count(*) FILTER (WHERE first_call AND state='mismatch')::int AS mismatch,
  count(*) FILTER (WHERE first_call AND state='confirmed')::int AS confirmed,
  sum(units) FILTER (WHERE first_call AND state='confirmed') AS confirmed_units,
  sum(units) FILTER (WHERE first_call AND state='confirmed')*0.0001 AS confirmed_points
 FROM (
  SELECT calls.*,
   row_number() OVER (PARTITION BY invocation_id ORDER BY phase='review',started_at,call_id)=1 AND phase<>'review' AS first_call,
   bool_or(unconfirmed) OVER (PARTITION BY invocation_id) AS needs_check
  FROM calls
 ) attributed
 GROUP BY channel,provider,model ORDER BY channel,provider,model`;

// An invocation is a single reconciliation item even when a paid repair
// succeeded after a rejected attempt. No request, account or content fields.
const exceptions=`
 SELECT invocation_id,(array_agg(channel ORDER BY phase='review',started_at,call_id))[1] AS channel,
  state,units,created_at,updated_at,min(started_at) AS started_at,
  array_agg(call_id ORDER BY started_at,call_id) AS call_ids,
  array_agg(provider_request_id ORDER BY started_at,call_id) AS provider_request_ids,
  array_agg(DISTINCT provider) AS providers,array_agg(DISTINCT model) AS models,
  count(*)::int AS attempts,${inFlight},
  bool_or(unconfirmed) AS unconfirmed,
  count(*) FILTER (WHERE failed)::int AS failed_attempts,
  count(*) FILTER (WHERE pricing='unknown' AND NOT active)::int AS unknown,
  count(*) FILTER (WHERE pricing='unpriced')::int AS unpriced,
  sum(cost_nano_usd)*0.000000001 AS estimated_usd
 FROM calls
 GROUP BY invocation_id,state,units,created_at,updated_at
 HAVING bool_or(unconfirmed OR stale OR failed OR state='declined' OR pricing='unpriced'
  OR (pricing='unknown' AND NOT active))
 ORDER BY min(started_at) DESC,invocation_id`;

export async function aiReport(pool:Pool,issuer:string,{days=7,exceptions:detail=false}:{
 days?:number;exceptions?:boolean
}={}){
 if(!issuer?.trim()||!Number.isInteger(days)||days<1||days>365)throw Error('Invalid AI report scope');
 return snapshot(pool,async client=>{
  const {rows}=await client.query(`WITH calls AS (${recentCalls}) ${detail?exceptions:byModel}`,[issuer,days]);
  const health24h=await aiHealth(client,issuer);
  const {rows:denials}=await client.query<{reason:string;count:number}>(`
   SELECT reason,count(*)::int AS count FROM teaching.ai_denials
   WHERE iss=$1 AND created_at ${period} GROUP BY reason ORDER BY reason`,[issuer,days]);
  return {days,exceptions:detail,rows,blocked:denials.reduce((n,d)=>n+d.count,0),denials,health24h};
 });
}
