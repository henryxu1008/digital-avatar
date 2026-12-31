import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {creditAdmin,fail,type Actor} from './context.ts';
import {inTransaction} from './db.ts';
import {digest} from './digest.ts';
import {marketActor} from './market-actor.ts';
import type {Principal} from './market-policy.ts';

const input={requestId:z.uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/)};
const schema=z.discriminatedUnion('action',[
 z.strictObject({...input,action:z.literal('settlement-propose'),id:z.string().min(1).max(100),version:z.int().positive()}),
 z.strictObject({...input,action:z.enum(['settlement-approve','settlement-reject','settlement-retry']),batch:z.uuid()})
]);
type Command=z.infer<typeof schema>;
type Statement={id:string;ownerId:string;version:number;units:number;count:number;digest:string};
type Batch=Statement&{batch:string;proposer:string;reviewer?:string;attempt?:string;status:'pending'|'approved'|'rejected'|'paid'};
type Config={issuer:string;oidc:boolean;enabled:boolean;post:(id:string,account:string,units:number)=>Promise<void>};
export const settlementOperator='market-settlement';
const conflict=():never=>fail(409,'结算明细或状态已变更，请刷新核对。');
const denied=():never=>fail(403,'需要有积分管理权限的独立复核人。');

// P5 records a liability at debit time. Only confirmed debits with terminal
// delivery and the original frozen commission can enter a payout statement.
const sources=`SELECT a.iss,a.attempt,a.owner_id,a.author_units,m.product_id,m.version
 FROM teaching.market_accruals a JOIN teaching.market_calls m USING(iss,task_id)
 JOIN teaching.market_products p ON p.iss=m.iss AND p.id=m.product_id AND p.owner_id=a.owner_id
 JOIN teaching.market_versions v ON (v.iss,v.product_id,v.version)=(m.iss,m.product_id,m.version)
 JOIN teaching.conversation_tasks t ON t.iss=m.iss AND t.id=m.task_id AND t.author_id=m.buyer_id
 JOIN teaching.wallet_intents i ON i.iss=a.iss AND i.attempt=a.attempt AND i.kind='charge'
 JOIN teaching.wallet_confirmations c ON c.iss=i.iss AND c.attempt=i.attempt AND c.applied AND c.posted_key=i.operation_key
 JOIN teaching.wallet_entries e ON e.iss=i.iss AND e.attempt=i.attempt AND e.account_id=m.buyer_id
 WHERE a.iss=$1 AND t.status='completed' AND t.points*10000=a.charged_units
 AND e.usage_units=a.charged_units AND e.delta_units=-a.charged_units
 AND a.author_units>0 AND m.buyer_id<>a.owner_id AND i.account_ids=ARRAY[m.buyer_id]
 AND i.metadata->'accrual' @> jsonb_build_object('status','accrued','taskId',m.task_id,'ownerId',a.owner_id,
  'serviceId',m.product_id,'serviceVersion',m.version::text,'chargedUnits',a.charged_units,
  'authorUnits',a.author_units,'platformUnits',a.platform_units,'commissionUnits',a.commission_units,
  'commissionVersion',v.spec->'commissionVersion','commissionRate',v.spec->'commissionRate')`;
async function previews(c:PoolClient,iss:string,owner?:string,id?:string,version?:number,batch?:string){
 const {rows}=await c.query<{id:string;version:number;ownerId:string;units:number;charges:string[]}>(`
  WITH source AS (${sources}), candidates AS (
   SELECT s.*,row_number() OVER(PARTITION BY product_id,version ORDER BY s.attempt) AS rank
   FROM source s WHERE ($2::text IS NULL OR owner_id=$2) AND ($3::text IS NULL OR product_id=$3 AND version=$4)
   AND CASE WHEN $5::uuid IS NULL THEN NOT EXISTS (
    SELECT FROM teaching.market_settlement_lines l LEFT JOIN teaching.market_settlement_decisions d USING(iss,batch)
    WHERE l.iss=s.iss AND l.charge=s.attempt AND d.approved IS DISTINCT FROM false)
   ELSE EXISTS(SELECT FROM teaching.market_settlement_lines l WHERE l.iss=s.iss AND l.charge=s.attempt AND l.batch=$5)
   END)
  SELECT product_id AS id,version,owner_id AS "ownerId",sum(author_units)::float8 AS units,array_agg(attempt ORDER BY attempt) charges
  FROM candidates WHERE rank<=500 GROUP BY product_id,version,owner_id ORDER BY product_id,version`,[iss,owner,id,version,batch]);
 return rows.map(({charges,...item})=>{
  if(!Number.isSafeInteger(item.units))fail(409,'批次金额超出积分账本范围。');
  return {charges,statement:{...item,count:charges.length,digest:digest([iss,item,charges])}};
 });
}

export const settlementStatus=`CASE WHEN p.attempt IS NOT NULL THEN 'paid' WHEN d.approved THEN 'approved'
  WHEN d.approved IS FALSE THEN 'rejected' ELSE 'pending' END`;
const statements=`SELECT b.product_id AS id,b.version,b.owner_id AS "ownerId",b.id AS batch,b.proposer,
 d.reviewer,b.digest,b.units::float8 AS units,b.line_count AS count,p.attempt,b.created_at AS "createdAt",
 ${settlementStatus} AS status
 FROM teaching.market_settlements b LEFT JOIN teaching.market_settlement_decisions d ON d.iss=b.iss AND d.batch=b.id
 LEFT JOIN teaching.market_settlement_payments p ON p.iss=b.iss AND p.batch=b.id WHERE b.iss=$1`;
export async function settlementSummary(c:PoolClient,a:Actor,enabled:boolean){
 const finance=creditAdmin(a);
 if(finance){
  const {rowCount}=await c.query(`SELECT FROM teaching.school_identities
   WHERE iss=$1 AND account_id=$2 AND active AND 'credits:manage'=ANY(permissions)`,[a.iss,a.sub]);
  if(!rowCount)return {enabled:false,previews:[],batches:[]};
 }
 const {rows}=await c.query<Batch>(statements+` AND ($2 OR b.owner_id=$3) ORDER BY b.created_at DESC,b.id`,[a.iss,finance,a.sub]);
 const pending=await previews(c,a.iss,finance?undefined:a.sub);
 return {enabled,previews:pending.map(r=>r.statement),batches:finance?rows:rows.map(({proposer,reviewer,...b})=>b)};
}
async function lock(c:PoolClient,iss:string,scope:string){
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['settlement',iss,scope])]);
}
async function get(c:PoolClient,iss:string,batch:string){
 await lock(c,iss,batch);
 const {rows:[b]}=await c.query<Batch>(statements+' AND b.id=$2',[iss,batch]);
 return b??fail(404,'结算批次不存在。');
}
async function check(c:PoolClient,cfg:Config,b:Statement,resuming=false){
 const {rows:[p]}=await c.query<{owner_role:Actor['role']}>(`SELECT owner_role FROM teaching.market_products
  WHERE iss=$1 AND id=$2 AND owner_id=$3`,[cfg.issuer,b.id,b.ownerId]);
 if(!p||!['学生端','教师端'].includes(p.owner_role))conflict();
 await marketActor(c,{iss:cfg.issuer,sub:b.ownerId,role:p.owner_role,courseIds:[]},undefined,cfg.oidc);
 // An interrupted, already approved payout must be resumable even if the
 // latest quiet audit lists it as pending. Never waive any other difference.
 const {rows:[last]}=await c.query(`SELECT ok OR ($3 AND report->'wallet'->>'ok'='true'
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(report->'issues') issue
    WHERE issue->>'code' NOT IN ('settlement_credit_pending','settlement_receipt_pending'))) AS ok,
   block_all OR $2=ANY(blocked_accounts) AS blocked FROM teaching.wallet_audits
  WHERE iss=$1 ORDER BY created_at DESC LIMIT 1`,[cfg.issuer,b.ownerId,resuming]);
 if(!last?.ok||last.blocked)fail(409,'请先完成全量核账并处理差异。');
}
async function validate(c:PoolClient,cfg:Config,b:Batch){
 await check(c,cfg,b,b.status==='approved');
 const [frozen]=await previews(c,cfg.issuer,b.ownerId,b.id,b.version,b.batch);
 if(!frozen||frozen.statement.digest!==b.digest||frozen.statement.units!==b.units||frozen.statement.count!==b.count)conflict();
 const original:Actor={iss:cfg.issuer,sub:b.proposer,role:'管理端',permissions:['credits:manage'],courseIds:[]};
 await marketActor(c,original,'credits:manage',true);
}

async function change(c:PoolClient,a:Actor,input:Command,cfg:Config){
 const {iss,sub}=a;
 if(input.action==='settlement-propose'){
  await lock(c,iss,'product:'+input.id+':'+input.version);
  const [preview]=await previews(c,iss,undefined,input.id,input.version);
  if(!preview||preview.statement.digest!==input.digest)return conflict();
  const {statement:s,charges}=preview;
  if(s.ownerId===sub)denied();
  await check(c,cfg,s);
  const batch=randomUUID();
  await c.query(`INSERT INTO teaching.market_settlements(iss,id,owner_id,product_id,version,proposer,units,line_count,digest)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[iss,batch,s.ownerId,s.id,s.version,sub,s.units,s.count,s.digest]);
  await c.query(`INSERT INTO teaching.market_settlement_lines(iss,batch,charge)
   SELECT $1,$2,charge FROM unnest($3::uuid[]) charge`,[iss,batch,charges]);
  return batch;
 }
 const b=await get(c,iss,input.batch);
 if(b.digest!==input.digest)conflict();
 if(input.action==='settlement-retry'){
  if(b.reviewer!==sub||!['approved','paid'].includes(b.status))denied();
  return b.batch;
 }
 if(b.status!=='pending')conflict();
 const approved=input.action==='settlement-approve';
 if(sub===b.ownerId||approved&&sub===b.proposer)denied();
 if(approved)await validate(c,cfg,b);
 await c.query(`INSERT INTO teaching.market_settlement_decisions(iss,batch,proposer,owner_id,reviewer,approved)
  VALUES($1,$2,$3,$4,$5,$6)`,[iss,b.batch,b.proposer,b.ownerId,sub,approved]);
 if(approved)await c.query(`INSERT INTO teaching.market_settlement_claims(iss,batch,charge)
  SELECT iss,batch,charge FROM teaching.market_settlement_lines WHERE iss=$1 AND batch=$2`,[iss,b.batch]);
 return b.batch;
}

// A receipt can be linked after the author or the reviewer is revoked. This
// path never moves money. A fresh grant requires an authenticated reviewer.
export const paidSources=`SELECT i.iss,i.attempt,b.id AS batch FROM teaching.wallet_intents i
 JOIN teaching.wallet_confirmations c USING(iss,attempt)
 JOIN teaching.wallet_entries e USING(iss,attempt)
 JOIN teaching.market_settlements b ON i.iss=b.iss AND i.business_id='settlement:'||b.id::text
 JOIN teaching.market_settlement_decisions d ON d.iss=b.iss AND d.batch=b.id AND d.approved
 WHERE i.iss=$1 AND i.kind='grant' AND i.metadata->>'actor'='${settlementOperator}' AND c.applied
 AND c.posted_key=i.operation_key AND e.account_id=b.owner_id AND e.delta_units=b.units
 AND i.account_ids=ARRAY[b.owner_id] AND e.source='account' AND e.held_delta=0
 AND (SELECT count(*) FROM teaching.market_settlement_claims q WHERE q.iss=b.iss AND q.batch=b.id)=b.line_count`;
// Full reconciliation also starts at the liabilities. A missing grant is
// not detectable by scanning wallet entries alone.
export async function auditSettlements(c:PoolClient,iss:string){
 const {rows}=await c.query(`WITH original AS (${sources}), posted AS (${paidSources}),
  approved AS (
   SELECT b.id AS batch,b.owner_id AS "accountId",
    count(s.attempt)=b.line_count AND sum(s.author_units)=b.units AS valid
   FROM teaching.market_settlements b
   JOIN teaching.market_settlement_decisions d ON d.iss=b.iss AND d.batch=b.id AND d.approved
   LEFT JOIN teaching.market_settlement_claims q ON q.iss=b.iss AND q.batch=b.id
   LEFT JOIN original s ON (s.iss,s.attempt,s.owner_id,s.product_id,s.version)=
    (b.iss,q.charge,b.owner_id,b.product_id,b.version)
   WHERE b.iss=$1 GROUP BY b.iss,b.id)
  SELECT batch,"accountId",CASE WHEN valid THEN 'settlement_credit_pending' ELSE 'settlement_source_mismatch' END AS code
  FROM approved LEFT JOIN posted USING(batch) WHERE valid IS NOT TRUE OR posted.attempt IS NULL`,[iss]);
 return rows;
}
export async function recoverSettlements(c:Pool|PoolClient,iss:string,batch?:string){
 await c.query(`INSERT INTO teaching.market_settlement_payments(iss,batch,attempt)
  SELECT src.iss,src.batch,src.attempt FROM (${paidSources}) src WHERE ($2::uuid IS NULL OR batch=$2)
  AND NOT EXISTS(SELECT FROM teaching.market_settlement_payments p WHERE p.iss=src.iss AND p.batch=src.batch)
  ON CONFLICT(iss,batch) DO NOTHING`,[iss,batch]);
}
export async function settlementCommand(pool:Pool,who:Principal|undefined,body:Record<string,unknown>,cfg:Config){
 const {actorId,...command}=body;
 if(!who||who.iss!==cfg.issuer||who.role!=='管理端'||who.sub!==actorId)return denied();
 if(!cfg.enabled)fail(403,'绩效发放已暂停。');
 const parsed=schema.safeParse(command);
 if(!parsed.success)fail(400,'结算请求格式无效。');
 const input=parsed.data,iss=who.iss;
 const batch=await inTransaction(pool,async c=>{
  const a=await marketActor(c,who,'credits:manage',true);
  const keys=[iss,a.sub,a.role,input.requestId],checksum=digest(input);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(keys)]);
  const {rows:[prior]}=await c.query(`SELECT checksum,receipt FROM teaching.market_receipts
   WHERE iss=$1 AND actor_id=$2 AND actor_role=$3 AND request_id=$4`,keys);
  if(prior){
   if(prior.checksum!==checksum)fail(409,'请求编号已用于其他操作。');
   return prior.receipt.batch as string;
  }
  const id=await change(c,a,input,cfg);
  await c.query(`INSERT INTO teaching.market_receipts(iss,actor_id,actor_role,request_id,checksum,receipt)
   VALUES($1,$2,$3,$4,$5,$6)`,[...keys,checksum,{batch:id}]);
  return id;
 });
 return inTransaction(pool,async c=>{
  await marketActor(c,who,'credits:manage',true);
  const result=await get(c,iss,batch);
  if(input.action==='settlement-approve'||input.action==='settlement-retry'){
   if(result.reviewer!==who.sub)denied();
   if(result.status==='approved'){
    await recoverSettlements(c,iss,batch);
    const linked=await get(c,iss,batch);
    if(linked.status==='paid')return linked;
    await validate(c,cfg,result);
    await cfg.post('settlement:'+batch,result.ownerId,result.units);
    await recoverSettlements(c,iss,batch);
    const receipt=await get(c,iss,batch);
    if(receipt.status!=='paid')fail(503,'绩效发放待核账，请按原批次核对。');
    return receipt;
   }
  }
  return result;
 });
}
