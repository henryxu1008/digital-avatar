import type {Pool} from 'pg';

// Server-side operator report only. Monetary amounts are fixed-point USD
// strings. SUM over an entirely unpriced group must remain NULL.
export async function studioReport(pool:Pool,issuer:string,{days=7,byBatch=false,courseId}:{
 days?:number;byBatch?:boolean;courseId?:number
}={}){
 if(!issuer||!Number.isInteger(days)||days<1||days>365||courseId!==undefined&&
  (!Number.isSafeInteger(courseId)||courseId<1||courseId>2147483647))throw Error('Invalid Studio report scope');
 const {rows}=await pool.query(`
  SELECT provider,model,model_id,revision,
   CASE WHEN $3 THEN batch_key END AS batch_key,
   CASE WHEN $3 THEN course_id END AS course_id,
   CASE WHEN $3 THEN kind END AS kind,
   count(*)::int AS attempts,
   count(DISTINCT batch_key)::int AS batches,
   count(*) FILTER (WHERE phase='repair')::int AS repairs,
   count(*) FILTER (WHERE phase='review')::int AS reviews,
   count(*) FILTER (WHERE phase='review' AND outcome='validated')::int AS reviews_completed,
   count(*) FILTER (WHERE phase='review' AND outcome='validated' AND cardinality(issues)>0)::int AS review_flags,
   count(*) FILTER (WHERE phase<>'review' AND outcome='rejected' AND issues && ARRAY['cross-batch-exact','cross-batch-topic'])::int AS duplicates_blocked,
   count(*) FILTER (WHERE outcome='dispatched')::int AS awaiting_response,
   count(*) FILTER (WHERE outcome='received')::int AS awaiting_validation,
   count(*) FILTER (WHERE outcome IN ('network','http-error'))::int AS transport_errors,
   count(*) FILTER (WHERE outcome='invalid-response')::int AS invalid_responses,
   count(*) FILTER (WHERE phase<>'review' AND outcome='rejected')::int AS rejected,
   count(*) FILTER (WHERE phase<>'review' AND outcome='validated')::int AS validated,
   count(*) FILTER (WHERE phase<>'review' AND outcome='validated' AND cardinality(issues)>0)::int AS review_suggested,
   count(DISTINCT invocation_id) FILTER (WHERE phase<>'review' AND outcome='validated' AND NOT receipt_confirmed)::int AS unconfirmed_items,
   count(DISTINCT invocation_id) FILTER (WHERE phase<>'review' AND receipt_confirmed)::int AS confirmed_items,
   count(*) FILTER (WHERE pricing='unknown')::int AS unknown_usage,
   count(*) FILTER (WHERE pricing='unpriced')::int AS unpriced,
   count(*) FILTER (WHERE pricing='local')::int AS local_calls,
   count(*) FILTER (WHERE pricing='estimated')::int AS priced,
   sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens,
   sum(cached_tokens) AS cached_tokens,sum(reasoning_tokens) AS reasoning_tokens,
   array_agg(DISTINCT price_version) FILTER (WHERE price_version IS NOT NULL) AS price_versions,
   round(sum(cost_nano_usd)/1000000000,9) AS estimated_usd,
   round(sum(CASE WHEN phase='review' THEN cost_nano_usd ELSE 0 END)
    FILTER (WHERE pricing='estimated')/1000000000,9) AS review_usd,
   round(sum(CASE WHEN phase<>'review' AND outcome='rejected' THEN cost_nano_usd ELSE 0 END)
    FILTER (WHERE pricing='estimated')/1000000000,9) AS rejected_usd,
   round(sum(CASE WHEN NOT receipt_confirmed THEN cost_nano_usd ELSE 0 END)
    FILTER (WHERE pricing='estimated')/1000000000,9) AS unconfirmed_usd
  FROM teaching.studio_provider_calls
  WHERE iss=$1 AND started_at>=statement_timestamp()-make_interval(days=>$2)
   AND started_at<=statement_timestamp() AND ($4::integer IS NULL OR course_id=$4)
  GROUP BY 1,2,3,4,5,6,7
  ORDER BY 1,2,3,4,5`,[issuer,days,byBatch,courseId]);
 return {days,byBatch,courseId,rows};
}

// Drill down by the opaque queue key from --by-batch. All attempts belong
// to this issuer and the same task, including any older explicit retries.
export async function studioCalls(pool:Pool,issuer:string,batchKey:string){
 if(!issuer||!/^[a-f0-9]{64}$/.test(batchKey))throw Error('Invalid Studio batch key');
 const {rows}=await pool.query(`
  SELECT call_id,invocation_id,step,phase,provider,model,started_at,responded_at,http_status,
   outcome,issues,receipt_confirmed,input_tokens,output_tokens,cached_tokens,reasoning_tokens,
   pricing,price_version,round(cost_nano_usd::numeric/1000000000,9) AS estimated_usd
  FROM teaching.studio_provider_calls WHERE iss=$1 AND batch_key=$2
  ORDER BY started_at,call_id`,[issuer,batchKey]);
 return {batchKey,rows};
}
