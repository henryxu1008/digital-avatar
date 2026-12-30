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

// The school pilot issues an explicit three-part stop. One zero can
// prevent dispatch today but cannot attest to the approved budget policy.
export async function schoolDispatchStopped(db:Pool|PoolClient,iss:string):Promise<boolean>{
 const {rowCount}=await db.query(`SELECT 1 FROM teaching.ai_limits WHERE iss=$1
  AND scope='school' AND subject='*' AND daily_calls=0 AND daily_nano_usd=0 AND concurrency=0`,[iss]);
 return rowCount===1;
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
 iss:string;accountKey?:string;courseId?:number;provider:string;model:string;reserveNanoUSD?:number;projectId?:string;
};
const localProviders=['local-compatible','ollama'];
export class LimitExceeded extends TeachingError{
 readonly reason:string;
 constructor(reason:string){
  super(429,'AI 调用已超出额度或无法核算费用，请稍后重试或联系管理员。');
  this.reason=reason;
 }
}

// One UTC window and one spend calculation for admission and reporting.
// Expand each dispatch into its matching dimensions so a school-wide report
// can join by key rather than comparing every account rule with every call.
function policyTotals(forCall:boolean){
 return `
  WITH calls AS (
   SELECT d.scope,d.subject,
    started_at BETWEEN date_trunc('day',statement_timestamp(),'UTC') AND statement_timestamp() AS today,
    outcome='dispatched' AND lease_until>statement_timestamp() AS active,
    CASE WHEN pricing='local' OR provider=ANY($2::text[]) THEN 0 ELSE cost_nano_usd END AS estimated,
    nullif(reserve_nano_usd,0) AS reserved
   FROM teaching.studio_provider_calls
   CROSS JOIN LATERAL (VALUES ('school','*'),('course',course_id::text),
    ('account',account_key),('model',model)) AS d(scope,subject)
   WHERE iss=$1
  ), totals AS (
   SELECT r.scope,r.subject,r.daily_calls,r.concurrency,r.daily_nano_usd,
    count(*) FILTER (WHERE c.today) AS attempts,
    count(*) FILTER (WHERE c.active) AS active,
    coalesce(sum(c.estimated) FILTER (WHERE c.today),0) AS estimated_nano_usd,
    coalesce(sum(c.reserved) FILTER (WHERE c.today AND c.estimated IS NULL),0) AS reserved_nano_usd,
    count(*) FILTER (WHERE c.today AND c.estimated IS NULL) AS unpriced,
    count(*) FILTER (WHERE c.today AND c.estimated IS NULL AND c.reserved IS NULL) AS unbounded
   FROM teaching.ai_limits r
   LEFT JOIN calls c ON (c.today OR c.active) AND c.scope=r.scope AND c.subject=r.subject
   WHERE r.iss=$1 ${forCall?`AND (
    (r.scope='school' AND r.subject='*') OR (r.scope='course' AND r.subject=$3::integer::text)
    OR (r.scope='account' AND r.subject=$4) OR (r.scope='model' AND r.subject=$5))`:''}
   GROUP BY r.iss,r.scope,r.subject
  )`;
}

// The caller inserts the dispatch before committing this same READ COMMITTED
// transaction. A separate statement after the lock sees the previous winner.
export async function admitCall(client:PoolClient,scope:CallScope):Promise<void>{
 const {iss,accountKey,courseId,model,provider,reserveNanoUSD}=scope;
 await lockLimits(client,iss);
 // An isolated OpenAI project needs a finite budget before its first dispatch.
 // This check and the regular admission share the rule-update lock.
 if(scope.projectId){
  const binding=await client.query(`SELECT 1 FROM pilot.binding b
   JOIN teaching.ai_limits l ON l.iss=b.issuer AND l.scope='school' AND l.subject='*'
   WHERE b.issuer=$1 AND b.project_id=$2 AND l.daily_nano_usd IS NOT NULL AND l.concurrency IS NOT NULL`,
   [iss,scope.projectId]);
  if(binding.rowCount!==1)throw new LimitExceeded('school/pilot_policy');
 }
 // A local call costs zero. A paid call with no reliable bound must stay NULL.
 const reserve=localProviders.includes(provider)?0:
  reserveNanoUSD!==undefined&&Number.isSafeInteger(reserveNanoUSD)&&reserveNanoUSD>0?reserveNanoUSD:null;
 const denied=await client.query<{reason:string}>(`${policyTotals(true)}, policies AS (
  SELECT scope,CASE
   WHEN attempts>=daily_calls THEN 'daily_calls'
   WHEN active>=concurrency THEN 'concurrency'
   WHEN daily_nano_usd IS NOT NULL AND $6::bigint IS DISTINCT FROM 0 THEN CASE
    WHEN $6 IS NULL OR unbounded>0 THEN 'unknown_cost'
    WHEN estimated_nano_usd+reserved_nano_usd+$6>daily_nano_usd THEN 'daily_budget'
   END
  END AS denial
  FROM totals
  )
  SELECT scope||'/'||denial AS reason FROM policies WHERE denial IS NOT NULL
  ORDER BY scope LIMIT 1`,[iss,localProviders,courseId,accountKey,model,reserve]);
 if(denied.rowCount)throw new LimitExceeded(denied.rows[0].reason);
}

// One read-only statement. The clock row also timestamps an empty rule set.
// Keep bigint and numeric amounts as decimal strings, including overages.
export async function aiBudgets(pool:Pool,iss:string){
 if(!issuer.safeParse(iss).success)fail(400,'AI 预算查询范围无效。');
 const {rows}=await pool.query(`${policyTotals(false)}
  SELECT statement_timestamp() AS as_of,scope,
   CASE WHEN scope='account' THEN CASE WHEN subject ~ '^[a-f0-9]{64}$' THEN left(subject,16) END
    ELSE subject END AS subject,
   daily_calls,attempts::int,
   CASE WHEN daily_calls IS NOT NULL THEN greatest(daily_calls-attempts,0)::int END AS remaining_calls,
   concurrency,active::int,
   CASE WHEN concurrency IS NOT NULL THEN greatest(concurrency-active,0)::int END AS available_slots,
   daily_nano_usd,estimated_nano_usd,reserved_nano_usd,unpriced::int,unbounded::int,
   CASE WHEN daily_nano_usd IS NOT NULL AND unbounded=0
    THEN greatest(daily_nano_usd-estimated_nano_usd-reserved_nano_usd,0) END AS remaining_nano_usd
  FROM (SELECT 1) clock LEFT JOIN totals ON true ORDER BY scope,totals.subject`,[iss,localProviders]);
 const asOf=rows[0].as_of.toISOString();
 return {asOf,utcDay:asOf.slice(0,10),rows:rows.filter(r=>r.scope).map(({as_of,...row})=>row)};
}
