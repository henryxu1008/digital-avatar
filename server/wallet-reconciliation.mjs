import {createHash,randomUUID} from 'node:crypto';
import {auditWallet} from './wallet-audit.mjs';
import {auditPayments} from './payment-audit.mjs';
import {inTransaction} from './teaching/db.ts';
import {auditSettlements,paidSources,settlementOperator} from './teaching/market-settlements.ts';

// An unresolved channel/finance step is not permission to post a compensating
// credit. Keep proven pending deliveries visible and allow only normal drains.
const pending=new Set(['expired-hold','payment_status_pending','payment_credit_pending','refund_reversal_pending','refund_status_pending','refund_finance_pending',
 'settlement_receipt_pending','settlement_credit_pending']);
const digest=value=>createHash('sha256').update(value).digest('hex');

async function compareJournal(client,issuer,redis,accounts,issues){
 for(const issue of await auditSettlements(client,issuer))issues.push(issue);
 // Reconcile in both directions. A matching credit without a link is an
 // interrupted posting, never permission to mint replacement points.
 const grants=await client.query(`WITH verified AS (${paidSources}), grants AS (
   SELECT i.account_ids[1] AS owner,i.attempt FROM teaching.wallet_intents i
   JOIN teaching.wallet_confirmations c USING(iss,attempt)
   WHERE i.iss=$1 AND c.applied AND i.kind='grant' AND i.metadata->>'actor'=$2
  ), receipts AS (SELECT attempt,batch FROM teaching.market_settlement_payments WHERE iss=$1)
  SELECT owner,coalesce(g.attempt,p.attempt) AS attempt,v.batch AS verified,p.batch AS linked
  FROM grants g FULL JOIN receipts p USING(attempt)
  LEFT JOIN verified v ON v.attempt=coalesce(g.attempt,p.attempt)
  WHERE v.batch IS NULL OR p.batch IS DISTINCT FROM v.batch`,[issuer,settlementOperator]);
 for(const r of grants.rows)issues.push({accountId:r.owner??null,attempt:r.attempt,
  code:r.verified&&!r.linked?'settlement_receipt_pending':'settlement_mismatch'});
 const splits=await client.query(`SELECT i.attempt,i.account_ids[1] AS buyer
  FROM teaching.wallet_intents i JOIN teaching.wallet_confirmations c USING(iss,attempt)
  LEFT JOIN teaching.market_accruals a USING(iss,attempt)
  LEFT JOIN teaching.market_calls m ON m.iss=i.iss AND m.task_id=a.task_id
  LEFT JOIN teaching.wallet_entries e ON e.iss=i.iss AND e.attempt=i.attempt AND e.account_id=i.account_ids[1]
  WHERE i.iss=$1 AND (a.task_id IS NOT NULL OR c.applied AND i.metadata ? 'accrual') AND
   (NOT c.applied OR a.task_id IS NULL OR e.usage_units IS DISTINCT FROM a.charged_units OR
    m.buyer_id IS DISTINCT FROM i.account_ids[1] OR
    (i.metadata->'accrual' @> jsonb_build_object('taskId',a.task_id,'ownerId',a.owner_id,'serviceId',m.product_id,
     'serviceVersion',m.version::text,'chargedUnits',a.charged_units,'authorUnits',a.author_units,
     'platformUnits',a.platform_units,'commissionUnits',a.commission_units)) IS NOT TRUE)`,[issuer]);
 for(const r of splits.rows)issues.push({accountId:r.buyer,attempt:r.attempt,code:'market_accrual_mismatch'});
 const {rows}=await client.query(`SELECT h.account_id,h.available,h.held,h.version,
   h.initial_total+coalesce(sum(e.delta_units),0) AS expected
  FROM teaching.wallet_heads h LEFT JOIN teaching.wallet_entries e USING(iss,account_id)
  WHERE h.iss=$1 GROUP BY h.iss,h.account_id`,[issuer]);
 const balances=new Map(accounts.map(a=>[a.accountId,a]));
 const known=new Set(rows.map(r=>r.account_id));
 // A newer Redis restore cannot bootstrap missing PG heads as legacy funds.
 for(const prefix of ['wallet:version:','wallet:proof:']){
  let cursor='0';
  do{
   const [next,keys]=await redis(['SCAN',cursor,'MATCH',prefix+'*','COUNT',250]);
   cursor=String(next);
   const ids=keys.map(k=>k.slice(prefix.length));
   if(!ids.length)continue;
   if(prefix==='wallet:version:'){
    for(const accountId of ids)if(!known.has(accountId))issues.push({accountId,code:'journal_head_missing'});
   }else{
    const result=await client.query('SELECT attempt FROM teaching.wallet_intents WHERE iss=$1 AND attempt=ANY($2::uuid[])',
     [issuer,ids.filter(id=>/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))]);
    const found=new Set(result.rows.map(r=>r.attempt));
    for(const attempt of ids)if(!found.has(attempt))issues.push({accountId:null,attempt,code:'journal_intent_missing'});
   }
  }while(cursor!=='0');
 }
 for(let i=0;i<rows.length;i+=250){
  const batch=rows.slice(i,i+250);
  const versions=await redis(['MGET',...batch.map(r=>'wallet:version:'+r.account_id)]);
  for(const [n,r] of batch.entries()){
   const a=balances.get(r.account_id);
   if(versions[n]!==r.version||Number(r.available)!==(a?.availableUnits??0)||
     Number(r.held)!==(a?a.heldUnits+a.expiredUnits:0)||BigInt(r.available)+BigInt(r.held)!==BigInt(r.expected))
    issues.push({accountId:r.account_id,code:'journal_balance_mismatch'});
  }
 }
 // Bounded batches also cover attempts which never made it to Redis.
 let after;
 for(;;){
  const {rows:page}=await client.query(`SELECT i.attempt,i.account_ids,c.proof_digest
    FROM teaching.wallet_intents i LEFT JOIN teaching.wallet_confirmations c USING(iss,attempt)
    WHERE i.iss=$1 AND ($2::uuid IS NULL OR i.attempt>$2) ORDER BY i.attempt LIMIT 250`,[issuer,after]);
  if(!page.length)break;
  const values=await redis(['MGET',...page.map(r=>'wallet:proof:'+r.attempt)]);
  for(const [n,r] of page.entries()){
   if(r.proof_digest&&typeof values[n]==='string'&&digest(values[n])===r.proof_digest)continue;
   for(const accountId of r.account_ids)issues.push({accountId,attempt:r.attempt,
    code:r.proof_digest?'journal_proof_mismatch':'journal_pending'});
  }
  after=page.at(-1).attempt;
 }
}

// Redis and PAYMENT_DB must come from the same quiet checkpoint. No gateway,
// receipt-recovery code or charge function is reachable from this module.
export async function reconcileWallet({pool,redis,env=process.env,record=false,openingUnits={},now=Date.now(),pageSize}){
 const issuer=env.SKILL_SESSION_ISSUER;
 if(!issuer)throw Error('缺少签发方');
 if(record&&!pool)throw Error('保存影子账本需要教学数据库');
 async function run(client){
  const runId=randomUUID(),batch=[];
  let courseClasses;
  if(client){
   if(record)await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['wallet:'+issuer]);
   else await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
   const courses=await client.query('SELECT course_id,class_id FROM teaching.courses WHERE iss=$1',[issuer]);
   courseClasses=new Map(courses.rows.map(c=>[c.course_id,c.class_id]));
  }
  async function flush(){
   if(!batch.length)return;
   await client.query(`INSERT INTO teaching.wallet_shadow_entries
     (iss,run_id,account_id,source,position,business_id,kind,actor,delta_units,usage_units,digest,detail)
     SELECT $1,$2,x->>'accountId',x->>'source',(x->>'ordinal')::bigint,x->>'id',x->>'kind',
      x->>'actor',(x->>'deltaUnits')::bigint,coalesce((x->>'usageUnits')::bigint,0),x->>'digest',x
     FROM jsonb_array_elements($3::jsonb) x`,[issuer,runId,JSON.stringify(batch)]);
   batch.length=0;
  }
  const wallet=await auditWallet(redis,{issuer,openingUnits,courseClasses,now,pageSize,
   onEntry:async row=>{if(record){batch.push(row);if(batch.length>=500)await flush()}}});
  await flush();
  const payments=await auditPayments({env,redis});
  const issues=[...wallet.issues,...payments.issues.map(({reason,...rest})=>({...rest,code:reason}))];
  if(client)await compareJournal(client,issuer,redis,wallet.accounts,issues);
  if(record){
   // A new LPUSH changes every visible offset. Compare from the immutable tail.
   const {rows}=await client.query(`SELECT DISTINCT p.account_id FROM teaching.wallet_shadow_entries p
    LEFT JOIN teaching.wallet_shadow_entries n ON n.iss=p.iss AND n.run_id=$2 AND n.account_id=p.account_id
     AND n.source=p.source AND n.position=p.position
    WHERE p.iss=$1 AND p.run_id=(SELECT run_id FROM teaching.wallet_audits WHERE iss=$1 AND ok
     ORDER BY created_at DESC LIMIT 1) AND n.digest IS DISTINCT FROM p.digest`,[issuer,runId]);
   for(const {account_id:accountId} of rows)issues.push({accountId,code:'history_changed'});
  }
  const errors=issues.filter(i=>!pending.has(i.code));
  const blockAll=errors.some(i=>!i.accountId);
  const blockedAccounts=[...new Set(errors.map(i=>i.accountId).filter(Boolean))].sort();
  const ok=wallet.ok&&!issues.length;
  const report={runId,issuer,recorded:record,ok,blockAll,blockedAccounts,issues,wallet,payments};
  if(record){
   await client.query(`INSERT INTO teaching.wallet_audits(iss,run_id,ok,block_all,blocked_accounts,report)
    VALUES($1,$2,$3,$4,$5,$6)`,[issuer,runId,ok,blockAll,blockedAccounts,report]);
   if(!blockAll)await client.query(`INSERT INTO teaching.wallet_heads(iss,account_id,available,held,initial_total)
    SELECT $1,id,a,h,a+h FROM (SELECT x->>'accountId' id,(x->>'availableUnits')::bigint a,
     (x->>'heldUnits')::bigint+(x->>'expiredUnits')::bigint h FROM jsonb_array_elements($2::jsonb) x) b
    WHERE NOT id=ANY($3::text[]) ON CONFLICT DO NOTHING`,[issuer,JSON.stringify(wallet.accounts),blockedAccounts]);
  }
  return report;
 }
 return pool?inTransaction(pool,run):run();
}
