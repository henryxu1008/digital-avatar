import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {fail,TeachingError} from './context.ts';
import {inTransaction} from './db.ts';

export function accountKey(iss:string,sub:string):string{
 return createHash('sha256').update(JSON.stringify([iss,sub])).digest('hex');
}

const issuer=z.string().min(1).max(512).refine(s=>s===s.trim()&&!/[\u0000\ud800-\udfff]/u.test(s));
const subjects={
 school:z.literal('*'),
 course:z.string().regex(/^[1-9]\d{0,9}$/).refine(s=>Number(s)<=2147483647),
 account:z.string().regex(/^[-\w.:]{1,128}$/),
 model:z.string().regex(/^[-\w.:/]{1,150}$/)
};
const target={scope:z.enum(['school','course','account','model']),subject:z.string()};
const ruleSchema=z.union([
 z.strictObject({...target,remove:z.literal(true)}),
 z.strictObject({...target,dailyCalls:z.int32().nonnegative().optional(),
  dailyNanoUSD:z.int().nonnegative().optional(),concurrency:z.int32().nonnegative().optional()
 }).refine(r=>r.dailyCalls!==undefined||r.dailyNanoUSD!==undefined||r.concurrency!==undefined)
]).refine(r=>subjects[r.scope].safeParse(r.subject).success);

async function lockLimits(client:PoolClient,iss:string){
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended('teaching.ai_limits:' || $1,0))",[iss]);
}

// Replacing a rule clears omitted dimensions. Only explicit removal deletes it.
export async function setLimit(pool:Pool,iss:string,rule:unknown):Promise<void>{
 const parsed=ruleSchema.safeParse(rule);
 if(!issuer.safeParse(iss).success||!parsed.success)fail(400,'AI 调用额度规则无效。');
 const r=parsed.data;
 const key=[iss,r.scope,r.scope==='account'?accountKey(iss,r.subject):r.subject];
 await inTransaction(pool,async client=>{
  await lockLimits(client,iss);
  if('remove' in r){
   await client.query('DELETE FROM teaching.ai_limits WHERE iss=$1 AND scope=$2 AND subject=$3',key);
   return;
  }
  await client.query(`INSERT INTO teaching.ai_limits (iss,scope,subject,daily_calls,daily_nano_usd,concurrency)
   VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (iss,scope,subject) DO UPDATE SET
    daily_calls=excluded.daily_calls,daily_nano_usd=excluded.daily_nano_usd,concurrency=excluded.concurrency`,
  [...key,r.dailyCalls,r.dailyNanoUSD,r.concurrency]);
 });
}

type CallScope={
 iss:string;accountKey?:string;courseId?:number;provider:string;model:string;reserveNanoUSD?:number;
};
const localProviders=['local-compatible','ollama'];
export class LimitExceeded extends TeachingError{
 readonly reason:string;
 constructor(reason:string){
  super(429,'AI 调用已超出额度或无法核算费用，请稍后重试或联系管理员。');
  this.reason=reason;
 }
}

// The caller inserts the dispatch before committing this same READ COMMITTED
// transaction. A separate statement after the lock sees the previous winner.
export async function admitCall(client:PoolClient,scope:CallScope):Promise<void>{
 const {iss,accountKey,courseId,model,provider,reserveNanoUSD}=scope;
 await lockLimits(client,iss);
 // A local call costs zero. A paid call with no reliable bound must stay NULL.
 const reserve=localProviders.includes(provider)?0:
  reserveNanoUSD!==undefined&&Number.isSafeInteger(reserveNanoUSD)&&reserveNanoUSD>0?reserveNanoUSD:null;
 const denied=await client.query<{reason:string}>(`
  WITH calls AS (
   SELECT course_id,account_key,model,
    started_at BETWEEN date_trunc('day',statement_timestamp(),'UTC') AND statement_timestamp() AS today,
    outcome='dispatched' AND lease_until>statement_timestamp() AS active,
    CASE WHEN pricing='local' OR provider=ANY($6::text[]) THEN 0
     ELSE coalesce(cost_nano_usd,nullif(reserve_nano_usd,0)) END AS spend
   FROM teaching.studio_provider_calls WHERE iss=$1
  ), policies AS (
  SELECT r.scope,CASE
   WHEN count(*) FILTER (WHERE c.today)>=r.daily_calls THEN 'daily_calls'
   WHEN count(*) FILTER (WHERE c.active)>=r.concurrency THEN 'concurrency'
   WHEN r.daily_nano_usd IS NOT NULL AND $5::bigint IS DISTINCT FROM 0 THEN CASE
    WHEN $5 IS NULL OR bool_or(c.today AND c.spend IS NULL) THEN 'unknown_cost'
    WHEN coalesce(sum(c.spend) FILTER (WHERE c.today),0)+$5>r.daily_nano_usd THEN 'daily_budget'
   END
  END AS denial
  FROM teaching.ai_limits r
  LEFT JOIN calls c ON (c.today OR c.active) AND (
   r.scope='school' OR (r.scope='course' AND c.course_id=$2::integer)
   OR (r.scope='account' AND c.account_key=$3) OR (r.scope='model' AND c.model=$4))
  WHERE r.iss=$1 AND (
   (r.scope='school' AND r.subject='*') OR (r.scope='course' AND r.subject=$2::integer::text)
   OR (r.scope='account' AND r.subject=$3) OR (r.scope='model' AND r.subject=$4))
  GROUP BY r.iss,r.scope,r.subject
  )
  SELECT scope||'/'||denial AS reason FROM policies WHERE denial IS NOT NULL
  ORDER BY scope LIMIT 1`,[iss,courseId,accountKey,model,reserve,localProviders]);
 if(denied.rowCount)throw new LimitExceeded(denied.rows[0].reason);
}
