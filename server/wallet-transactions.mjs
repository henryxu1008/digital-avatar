import {createHash,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import * as scripts from './wallet-scripts.mjs';
import {creditScript,reverseScript} from './payment-scripts.mjs';
import {marketAccrual} from './market-accrual.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const fail=(message,status=503)=>Object.assign(Error(message),{status});
const frozen=()=>fail('积分账目待核对，相关交易已暂停。');
const receiptTypes={
 'general-ai':['general-chat','avatar-test-chat','review-ai-chat','market-ai-chat'],
 skill:['generation'],voice:['clone','preview','review-preview'],'qwen-speech':['qwen-speech'],
 'bailian-media':['image-generation','video-generation'],
 'course-ai':['course-qa','course-teaching','course-studio','course-quiz','avatar-knowledge-graph']
};
function receiptScope(key){
 const [prefix,id]=key.split(':receipt:');
 if(!id)return;
 if(prefix.startsWith('campus-conversations:'))return {id:key.slice(prefix.length+9),kinds:[...receiptTypes['course-ai'],'market-ai-chat']};
 const route=prefix.startsWith('teaching:chat:')?'course-ai':prefix;
 if(receiptTypes[route])return {id:key.slice(prefix.length+9),kinds:receiptTypes[route]};
}
const expired=()=>fail('原请求已结算，内容回执已过期，请核对原记录。',409);
const receiptOperation=(issuer,key)=>sha(JSON.stringify([issuer,'usage',key]));
const kinds=new Map([
 [scripts.initializeScript,'initialize'],[scripts.codeScript,'redeem'],
 [scripts.awardScript,'grant'],[scripts.transferScript,'transfer'],[scripts.rewardScript,'reward'],
 [scripts.recoverScript,'recover'],[scripts.balanceSnapshotScript,'snapshot'],
 [scripts.reserveScript,'reserve'],[scripts.reserveSpeechScript,'speech'],
 [scripts.extendHoldScript,'extend'],[scripts.releaseScript,'release'],
 [scripts.settleScript,'charge'],[scripts.freeRecordScript,'free'],
 [creditScript,'payment'],[reverseScript,'refund']
]);

// Never persist a model response, payment notification, redemption secret or
// note in the intent. Only the immutable business references and unit counts.
function describe(command,issuer){
 const [,script,n]=command,kind=kinds.get(script);
 const keys=command.slice(3,3+n),args=command.slice(3+n);
 if(kind==='redeem'&&args[0]!=='redeem')return;
 const accounts=keys.filter(k=>k.startsWith('wallet:units:')).map(k=>k.slice(13));
 let business=keys[0],signature,source,usage=0,courseId,courseIds,credit=0,actor,accrual;
 switch(kind){
  case 'initialize':{
   const entry=JSON.parse(args[1]);business=entry.id;signature=[entry.actor,args[0]];source='account';credit=Number(args[0]);break;
  }
  case 'redeem':business=args[4];signature=args[1];source='account';break;
  case 'grant':case 'transfer':case 'reward':{
   const entry=JSON.parse(args[kind==='transfer'?3:2]);
   business=entry.id;signature=args[0];source='account';courseId=entry.courseId;actor=entry.actor;
   if(kind==='transfer'&&keys[0].startsWith('course:receipt:')){
    // One teacher debit across courses, with a course on each recipient.
    courseIds=[courseId??null,...args.slice(4).map(raw=>JSON.parse(raw).courseId)];
   }
   credit=Number(args[kind==='transfer'?2:1]);break;
  }
  case 'payment':case 'refund':{
   const entry=JSON.parse(args[1]);business=entry.orderId;signature=[entry.channel,args[0]];
   source='payment';if(kind==='payment')credit=Number(args[0]);break;
  }
  case 'charge':case 'free':{
   const free=kind==='free',row=JSON.parse(args[free?1:2]);
   if(free)accounts.push(row.userId);
   business=keys[free?0:1];source=keys[free?1:2].split(':')[0];
   const receipt=JSON.parse(args[free?0:1]);
   usage=Number(row.units);courseId=row.courseId;
   signature=[receipt.digest??receipt.fingerprint,usage,row.kind];
   if(row.marketTaskId){
    const split=marketAccrual(row);
    if(free||split.status!=='accrued'||row.userId!==accounts[0]||row.id!==row.userId+':'+row.marketTaskId)throw frozen();
    accrual={...split,taskId:row.marketTaskId};
    signature.push(accrual);
   }
   break;
  }
  case 'reserve':case 'speech':business=JSON.parse(args[2]).id;signature=args[1];break;
  case 'extend':case 'release':business=args[0];signature=args.slice(1);break;
  default:signature=args[0];
 }
 if(!accounts.length||new Set(accounts).size!==accounts.length||!Number.isSafeInteger(usage)||usage<0)throw frozen();
 const operation=['free','charge'].includes(kind)?receiptOperation(issuer,business):
  sha(JSON.stringify([issuer,kind,actor,business,kind==='redeem'?accounts:undefined]));
 const digest=sha(JSON.stringify([operation,accounts,signature]));
 const ai=keys.at(-1)?.startsWith('ai:proof:')?{key:keys.at(-1),value:args.at(-1)}:undefined;
 return {kind,business,accounts,operation,digest,source,usage,courseId,courseIds,credit,actor,ai,accrual};
}

// Overlay a compare-and-set on the existing operation, including its original
// outbox/AI proof. No financial action happens in the PG confirmation path.
const guard=`
local meta=cjson.decode(table.remove(ARGV))
local proofKey='wallet:proof:'..meta.attempt
local existing=redis.call('GET',proofKey)
if existing then return {'duplicate',existing} end
local function refuse()
 -- A live CAS refusal proves this dispatch did nothing. During a later
 -- probe, a different version with a missing proof proves no such thing.
 if meta.kind=='fence' then return {'unverified'} end
 local lines={}
 for i,r in ipairs(meta.rows) do lines[i]={r.available,r.held} end
 local proof=cjson.encode({attempt=meta.attempt,digest=meta.digest,applied=false,lines=lines})
 redis.call('SET',proofKey,proof)
 return {'mismatch',proof}
end
if meta.repeatProof then
 if redis.call('EXISTS',meta.repeatProof)==0 then return refuse() end
end
local function state(id)
 local available=redis.call('GET','wallet:units:'..id) or '0'
 local raw=redis.call('GET','skill:hold:'..id)
 local held=raw and cjson.decode(raw).units or 0
 return available,string.format('%.0f',held),redis.call('GET','wallet:version:'..id) or ''
end
for _,r in ipairs(meta.rows) do
 local a,h,v=state(r.id)
 if v~=r.version or a~=r.available or h~=r.held then return refuse() end
 if r.fresh then
  for _,prefix in ipairs({'wallet:units:','skill:hold:','account:ledger:','payment:ledger:','voice:usage:','skill:usage:'}) do
   if redis.call('EXISTS',prefix..r.id)==1 then return refuse() end
  end
 end
 local credit=meta.credit
 if meta.kind=='redeem' then
  local code=redis.call('GET',KEYS[1])
  if code then credit=cjson.decode(code).units end
 end
 if tonumber(a)+tonumber(h)+credit>9007199254740991 then return refuse() end
end
`;
const capture=`
local result=apply()
if type(result)=='table' and result.err then return result end
local changed=false
local lines={}
for i,r in ipairs(meta.rows) do
 local a,h=state(r.id)
 if a~=r.available or h~=r.held then changed=true end
 lines[i]={a,h}
end
if meta.kind=='free' and not previous and result~='' then changed=true end
if meta.kind=='charge' and result[1]==1 then changed=true end
if (meta.kind=='reserve' or meta.kind=='speech') and result==1 then changed=true end
if changed then
 for _,r in ipairs(meta.rows) do redis.call('SET','wallet:version:'..r.id,meta.attempt) end
end
local proof=cjson.encode({attempt=meta.attempt,digest=meta.digest,applied=changed,lines=lines})
redis.call('SET',proofKey,proof)
return {'done',proof,result}
`;
const wrapped=new Map([...kinds.keys()].map(script=>[script,guard+`
local previous=meta.kind=='free' and redis.call('EXISTS',KEYS[1])==1
local function apply()
`+script+'\nend\n'+capture]));

// A lost connection can leave a durable intent before dispatch. Fence it in
// Redis. A delayed original EVAL will then see the same terminal proof.
// An existing proof is always returned unchanged. Never resend the command.
const fence=guard+`
local lines={}
for i,r in ipairs(meta.rows) do lines[i]={r.available,r.held} end
local proof=cjson.encode({attempt=meta.attempt,digest=meta.digest,applied=false,lines=lines})
redis.call('SET',proofKey,proof)
return {'fenced',proof}
`;

async function confirm(client,issuer,meta,raw){
 const p=JSON.parse(raw);
 if(p.attempt!==meta.attempt||p.digest!==meta.digest||p.lines?.length!==meta.rows.length||typeof p.applied!=='boolean')throw frozen();
 const lines=meta.rows.map((r,i)=>{
  const [a,h]=p.lines[i].map(Number);
  if(![a,h,a+h].every(n=>Number.isSafeInteger(n)&&n>=0)||!p.applied&&(a!==Number(r.available)||h!==Number(r.held)))throw frozen();
  return {id:r.id,a,h,da:a-Number(r.available),dh:h-Number(r.held),seq:i+1,course:meta.courseIds?.[i]};
 });
 await client.query('BEGIN');
 try{
  const {rowCount}=await client.query(`INSERT INTO teaching.wallet_confirmations(iss,attempt,proof_digest,applied,posted_key)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT(iss,attempt) DO NOTHING`,
   [issuer,meta.attempt,sha(raw),p.applied,p.applied?meta.postedKey:null]);
  if(rowCount&&p.applied){
   const data=JSON.stringify(lines);
   // Recovery uses the split captured before Redis settlement. Never
   // recompute a previous charge using today's price or commission.
   if(meta.accrual){
    const a=meta.accrual;
    const posted=await client.query(`INSERT INTO teaching.market_accruals
      (iss,attempt,task_id,owner_id,charged_units,author_units,platform_units,commission_units)
     SELECT m.iss,$2,m.task_id,$11::text,$6,$7::bigint,$8,$9 FROM teaching.market_calls m
     JOIN teaching.market_products p ON p.iss=m.iss AND p.id=m.product_id
     WHERE m.iss=$1 AND m.task_id=$3 AND m.product_id=$4 AND m.version=$5
       AND m.buyer_id=$10 AND (p.owner_id=$11 OR ($11='platform' AND p.owner_role='管理端'
         AND m.product_id LIKE 'official-%' AND $7::bigint=0 AND EXISTS (SELECT 1 FROM teaching.market_versions v
           WHERE v.iss=m.iss AND v.product_id=m.product_id AND v.version=m.version AND v.spec ? 'official')))`,
     [issuer,meta.attempt,a.taskId,a.serviceId,a.serviceVersion,a.chargedUnits,a.authorUnits,a.platformUnits,
      a.commissionUnits,lines[0].id,a.ownerId]);
    if(!posted.rowCount)throw frozen();
   }
   await client.query(`INSERT INTO teaching.wallet_entries(iss,attempt,sequence,account_id,available_delta,held_delta,usage_units,source,course_id)
    SELECT $1,$2,seq,id,da,dh,$4,$5,coalesce(course,$6::int) FROM jsonb_to_recordset($3) AS l(id text,seq int,da bigint,dh bigint,course int)`,
    [issuer,meta.attempt,data,meta.usage,meta.source,meta.courseId]);
   await client.query(`INSERT INTO teaching.wallet_heads(iss,account_id,available,held,version)
    SELECT $1,id,a,h,$2 FROM jsonb_to_recordset($3) AS l(id text,a bigint,h bigint)
    ON CONFLICT(iss,account_id) DO UPDATE SET available=excluded.available,held=excluded.held,version=excluded.version`,
    [issuer,meta.attempt,data]);
  }
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK');throw e}
}

// Hold sorted session locks across the separately committed intent and
// confirmation. Use an independent direct pool: roster locks may already be
// held by every connection in the HTTP pool. Redis also checks each version.
async function locked(pool,issuer,accounts,run){
 const client=await pool.connect();
 let discard=false;
 try{
  await client.query('SELECT pg_advisory_lock_shared(hashtextextended($1,0))',['wallet:'+issuer]);
  await client.query(`SELECT pg_advisory_lock(k) FROM (
   SELECT DISTINCT hashtextextended($1||id,1) k FROM unnest($2::text[]) id ORDER BY k) locks`,[issuer,accounts]);
  return await run(client);
 }finally{
  try{await client.query('SELECT pg_advisory_unlock_all()')}catch{discard=true}
  client.release(discard);
 }
}

export function walletClient({redis,issuer,pool}){
 if(!issuer||!redis||!pool)throw Error('钱包缺少签发方或存储。');
 // Old deployments discarded response bodies after 24h. A missing payload
 // cannot authorize a second inference, even if its tombstone was lost.
 async function checkReceipt(key,client){
  const scope=receiptScope(key);
  if(!scope)return;
  const {rowCount}=await client.query(`SELECT 1 FROM teaching.wallet_confirmations WHERE iss=$1 AND posted_key=$2
    UNION ALL SELECT 1 FROM teaching.wallet_shadow_entries WHERE iss=$1 AND business_id=$3 AND kind=ANY($4::text[])
    LIMIT 1`,[issuer,receiptOperation(issuer,key),scope.id,scope.kinds]);
  if(rowCount||await redis(['GET','wallet:posted:'+key])!==null)throw expired();
 }
 async function repeatProof(client,intent,command){
  const {operation,actor,kind,digest,business,accounts}=intent;
  if(kind==='free'||kind==='charge'){
   if(!await redis(['GET',business]))await checkReceipt(business,client);
   return;
  }
  // Match even a pre-migration grant whose administrator later changes the
  // recipients. Redis still verifies the complete original fingerprint.
  const {rows:[prior]}=await client.query(`SELECT i.digest FROM teaching.wallet_confirmations c
   JOIN teaching.wallet_intents i USING(iss,attempt) WHERE c.iss=$1 AND c.posted_key=$2`,[issuer,operation]);
  if(prior&&prior.digest!==digest)throw fail('交易编号已用于其他内容。',409);
  const historical=prior||!!(await client.query(`SELECT 1 FROM teaching.wallet_shadow_entries
   WHERE iss=$1 AND business_id=$2 AND
    (kind=$3 AND account_id=$4 OR source='account' AND actor IS NOT DISTINCT FROM $5 AND
     kind IN ('grant','transfer-out','transfer-in') AND $3 IN ('grant','transfer','reward')) LIMIT 1`,
   [issuer,kind==='refund'?'refund:'+business:business,kind,accounts[0],actor])).rowCount;
  if(!historical)return;
  if(kind==='initialize'||kind==='redeem')throw fail('该账户已处理过这笔交易。',409);
  return command[kind==='refund'||kind==='payment'?4:3];
 }
 async function recoverOne(meta){
  return locked(pool,issuer,meta.rows.map(r=>r.id),async client=>{
   const found=await client.query('SELECT 1 FROM teaching.wallet_confirmations WHERE iss=$1 AND attempt=$2',[issuer,meta.attempt]);
   if(found.rowCount)return;
   const [status,proof]=await redis(['EVAL',fence,0,JSON.stringify({...meta,kind:'fence',credit:0,repeatProof:undefined})]);
   if(!['duplicate','fenced'].includes(status))throw frozen();
   await confirm(client,issuer,meta,proof);
  });
 }
 let recovery,after;
 async function drain(){
  const {rows}=await pool.query(`SELECT metadata, i.attempt FROM teaching.wallet_intents i LEFT JOIN teaching.wallet_confirmations c USING(iss,attempt)
   WHERE i.iss=$1 AND c.attempt IS NULL AND ($2::uuid IS NULL OR i.attempt>$2) ORDER BY i.attempt LIMIT 100`,[issuer,after]);
  after=rows.length===100?rows.at(-1).attempt:undefined;
  let pending=0;
  for(const {metadata} of rows)try{await recoverOne(metadata)}catch{pending++}
  return {checked:rows.length,pending};
 }
 async function execute(command,...rest){
  const [verb,script,n]=command;
  // P3's AI accounting probe uses a short-lived Redis marker. A confirmed
  // P4 posting can still attest its exact private proof after that TTL.
  if(verb==='MGET'&&command.slice(1).every(k=>k.startsWith('ai:proof:'))){
   const values=await redis(command,...rest);
   const missing=command.slice(1).filter((_,i)=>values[i]===null);
   if(!missing.length)return values;
   const {rows}=await pool.query(`SELECT i.metadata->'ai' AS proof FROM teaching.wallet_intents i
    JOIN teaching.wallet_confirmations c USING(iss,attempt) WHERE i.iss=$1 AND c.applied
    AND i.metadata->'ai'->>'key'=ANY($2::text[])`,[issuer,missing]);
   const known=new Map(rows.map(r=>[r.proof.key,r.proof.value]));
   return values.map((v,i)=>v??known.get(command[i+1])??null);
  }
  if(verb==='GET'&&receiptScope(script)){
   const raw=await redis(command,...rest);
   if(raw===null)await checkReceipt(script,pool);
   return raw;
  }
  if(verb==='EVAL'&&script===scripts.acquireRequestScript&&!await redis(['GET',command[3]])){
   try{await checkReceipt(command[3],pool)}
   catch(error){if(error.status===409)return [-1];throw error}
  }
  if(verb!=='EVAL'||!kinds.has(script)){
   if(verb==='EVAL'&&command.slice(3,3+n).some(k=>String(k).startsWith('wallet:units:')))throw frozen();
   return redis(command,...rest);
  }
  const intent=describe(command,issuer);
  if(!intent)return redis(command,...rest);
  const {accounts,kind,business,digest,operation}=intent;
  if(kind==='snapshot'||kind==='recover'){
   const [raw,held]=await redis(['MGET',command[3],command[4]]);
   if(!held||JSON.parse(held).expires>Number(command[5]))return kind==='snapshot'?[Number(raw??0),held?1:0]:Number(raw??0);
  }
  // If a previous worker died, finish the exact proof before admission.
  const pending=await pool.query(`SELECT metadata FROM teaching.wallet_intents i LEFT JOIN teaching.wallet_confirmations c USING(iss,attempt)
    WHERE i.iss=$1 AND i.account_ids && $2::text[] AND c.attempt IS NULL`,[issuer,accounts]);
  for(const row of pending.rows)await recoverOne(row.metadata);
  return locked(pool,issuer,accounts,async client=>{
   const {rows:[audit]}=await client.query(`SELECT block_all OR blocked_accounts && $2::text[] blocked
    FROM teaching.wallet_audits WHERE iss=$1 ORDER BY created_at DESC LIMIT 1`,[issuer,accounts]);
   if(audit?.blocked)throw frozen();
   const heads=await client.query('SELECT * FROM teaching.wallet_heads WHERE iss=$1 AND account_id=ANY($2::text[])',[issuer,accounts]);
   const byId=new Map(heads.rows.map(r=>[r.account_id,r]));
   const rows=accounts.map(id=>{
    const h=byId.get(id);
    return {id,version:h?.version??'',available:h?.available??'0',held:h?.held??'0',fresh:!h};
   });
   const attempt=randomUUID();
   const meta={attempt,kind,digest,rows,usage:intent.usage,courseId:intent.courseId,courseIds:intent.courseIds,source:intent.source,
    credit:intent.credit,ai:intent.ai,accrual:intent.accrual};
   if(kind==='grant'&&business?.startsWith?.('settlement:'))meta.actor=intent.actor;
   if(intent.source){
    meta.postedKey=operation;
    meta.repeatProof=await repeatProof(client,intent,command);
   }
   await client.query(`INSERT INTO teaching.wallet_intents(iss,attempt,operation_key,kind,business_id,metadata,account_ids,digest)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[issuer,attempt,operation,kind,business,meta,accounts,digest]);
   const [status,proof,response]=await redis(['EVAL',wrapped.get(script),...command.slice(2),JSON.stringify(meta)],...rest);
   await confirm(client,issuer,meta,proof);
   if(status==='mismatch')throw frozen();
   if(status!=='done')throw fail('交易已处理，请核对原始回执。',409);
   return response;
  });
 }
 execute.recover=()=>recovery??=drain().finally(()=>{recovery=undefined});
 // Gate checkout before exposing a payment link. A notification for a
 // previously accepted order is still saved independently in PAYMENT_DB.
 execute.checkoutBalance=async id=>locked(pool,issuer,[id],async client=>{
  const {rows:[audit]}=await client.query(`SELECT block_all OR $2=ANY(blocked_accounts) blocked
    FROM teaching.wallet_audits WHERE iss=$1 ORDER BY created_at DESC LIMIT 1`,[issuer,id]);
  if(audit?.blocked)throw frozen();
  const {rows:[head]}=await client.query('SELECT * FROM teaching.wallet_heads WHERE iss=$1 AND account_id=$2',[issuer,id]);
  const [balance,hold,version]=await redis(['MGET','wallet:units:'+id,'skill:hold:'+id,'wallet:version:'+id]);
  if(!head){
   if(balance!==null||hold!==null||version!==null||await redis(['EXISTS','account:ledger:'+id,'skill:usage:'+id,'voice:usage:'+id,'payment:ledger:'+id]))
    throw frozen();
  }else if((balance??'0')!==head.available||version!==head.version||Number(head.held)!==(hold?JSON.parse(hold).units:0))throw frozen();
  return Number(balance??0)/10000;
 });
 return execute;
}

export function walletRuntime(env,redis,onConnect){
 if(!env.TEACHING_DATABASE_URL||!env.SKILL_SESSION_ISSUER||!redis)return;
 const pool=new Pool({connectionString:env.TEACHING_DATABASE_URL,max:4,onConnect,connectionTimeoutMillis:5000,
  statement_timeout:15000,allowExitOnIdle:true});
 pool.on('error',()=>console.error('Wallet journal unavailable'));
 const client=walletClient({pool,redis,issuer:env.SKILL_SESSION_ISSUER});
 return {client,close:()=>pool.end()};
}
