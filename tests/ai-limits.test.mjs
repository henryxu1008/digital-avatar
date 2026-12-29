import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {accountKey,admitCall,setLimit} from '../server/teaching/ai-limits.ts';
import {inTransaction,migrate} from '../server/teaching/db.ts';
import {contend,teachingDatabase} from './teaching-postgres.mjs';

const school={scope:'school',subject:'*'};
const account={scope:'account',subject:'S001'};
const course={scope:'course',subject:'42'};
const model={scope:'model',subject:'org/test-model:1'};

test('AI limit rules reject malformed input before connecting and bind account digests to the issuer',async()=>{
 const expected=createHash('sha256').update('["a","S001"]').digest('hex');
 assert.equal(accountKey('a','S001'),expected);
 assert.notEqual(accountKey('b','S001'),expected);
 for(const rule of [
  null,[],school,{...school,remove:false},{...school,remove:true,dailyCalls:0},
  {...school,extra:1,dailyCalls:1},{...school,dailyCalls:null},{...school,dailyCalls:'1'},
  {...school,dailyCalls:2147483648},{...school,concurrency:-1},{...school,concurrency:0.5},
  {...school,dailyNanoUSD:1.5},{...school,dailyNanoUSD:Number.MAX_SAFE_INTEGER+1},
  ...[{scope:'tenant',subject:'*'},{...school,subject:'a'},{...model,subject:'*'},
   {...account,subject:''},{...course,subject:'0'},{...course,subject:'042'},
   {...course,subject:'2147483648'},{...course,subject:42}].map(key=>({...key,dailyCalls:1}))
 ])await assert.rejects(setLimit(null,'a',rule),{status:400});
 await assert.rejects(setLimit(null,'',{...school,dailyCalls:1}),{status:400});
});

function call(iss,overrides={}){
 return {iss,accountKey:accountKey(iss,account.subject),courseId:42,model:model.subject,
  provider:'openai',reserveNanoUSD:10,...overrides};
}

// Exercise the same transaction boundary as the gateway without an HTTP call.
async function dispatch(pool,scope){
 return inTransaction(pool,async client=>{
  await admitCall(client,scope);
  const id=randomUUID();
  await client.query(`INSERT INTO teaching.studio_provider_calls
   (call_id,invocation_id,iss,account_key,course_id,provider,model,reserve_nano_usd,
    lease_until,channel,kind,phase,step,batch_key)
   VALUES ($1,$1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '5 minutes',
    'chat','chat','generation',1,repeat('a',64))`,
  [id,scope.iss,scope.accountKey,scope.courseId,scope.provider,scope.model,scope.reserveNanoUSD]);
  return id;
 });
}

test('PostgreSQL AI limits share the dispatch transaction across independent workers',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const blocked=scope=>assert.rejects(dispatch(pool,scope),{status:429});
 for(const [iss,rule] of [
  ['daily-calls',{...account,dailyCalls:1}],
  ['daily-budget',{...model,dailyNanoUSD:10}],
  ['concurrency',{...course,concurrency:1}]
 ])await t.test(iss+' admits one winner across competing sessions',async()=>{
  await setLimit(pool,iss,rule);
  // Prevent the first INSERT without preventing SELECT. A read-then-write
  // implementation without serialization would let every worker pass.
  const send=()=>dispatch(pool,call(iss)).then(()=>200,e=>e.status);
  const statuses=await contend(pool,'LOCK TABLE teaching.studio_provider_calls IN SHARE MODE',[send,send,send]);
  assert.deepEqual(statuses.sort(),[200,429,429]);
  assert.equal((await pool.query('SELECT 1 FROM teaching.studio_provider_calls WHERE iss=$1',[iss])).rowCount,1);
 });

 await t.test('rule writers and admissions use the same lock and read the committed rule after waiting',async()=>{
  const iss='rule-change';
  await contend(pool,"SELECT pg_advisory_xact_lock(hashtextextended('teaching.ai_limits:rule-change',0))",[
   ()=>setLimit(pool,iss,{...course,concurrency:1}),
   ()=>blocked(call(iss))
  ],async client=>{
   await client.query("INSERT INTO teaching.ai_limits (iss,scope,subject,daily_calls) VALUES ($1,'school','*',0)",[iss]);
  });
  assert.equal((await pool.query('SELECT 1 FROM teaching.ai_limits WHERE iss=$1',[iss])).rowCount,2);
 });

 await t.test('all matching rules apply and replacement and deletion are scoped to a school',async()=>{
  const iss='scope';
  await setLimit(pool,iss,{...school,dailyCalls:3});
  await setLimit(pool,iss,{...account,dailyCalls:0});
  await setLimit(pool,iss,{...course,concurrency:1});
  await setLimit(pool,iss,{...model,dailyNanoUSD:20});
  const {rows}=await pool.query("SELECT subject FROM teaching.ai_limits WHERE iss=$1 AND scope='account'",[iss]);
  assert.deepEqual(rows,[{subject:accountKey(iss,account.subject)}]);
  await blocked(call(iss));
  await dispatch(pool,call('other-school'));
  await setLimit(pool,iss,{...account,concurrency:1});
  await dispatch(pool,call(iss));
  await blocked(call(iss,{courseId:17,model:'other'}));
  await setLimit(pool,iss,{...account,remove:true});
  await blocked(call(iss,{accountKey:undefined,model:'other'}));
  await dispatch(pool,call(iss,{courseId:undefined}));
  await blocked(call(iss,{courseId:17,accountKey:undefined}));
  await dispatch(pool,call(iss,{courseId:17,model:'other'}));
  await blocked(call(iss,{courseId:undefined,model:'other',accountKey:undefined}));
 });

 await t.test('unknown spend keeps its reservation after lease expiry or response, priced calls release the difference',async()=>{
  const iss='spend';
  await setLimit(pool,iss,{...school,dailyNanoUSD:30,concurrency:1});
  const first=await dispatch(pool,call(iss));
  await blocked(call(iss));
  await pool.query("UPDATE teaching.studio_provider_calls SET lease_until=clock_timestamp()-interval '1 second' WHERE call_id=$1",[first]);
  const second=await dispatch(pool,call(iss));
  await pool.query("UPDATE teaching.studio_provider_calls SET outcome='network' WHERE call_id=$1",[second]);
  await blocked(call(iss,{reserveNanoUSD:11}));
  const third=await dispatch(pool,call(iss));
  await pool.query("UPDATE teaching.studio_provider_calls SET outcome='received',pricing='unpriced' WHERE call_id=$1",[third]);
  await blocked(call(iss,{reserveNanoUSD:1}));
  await pool.query(`UPDATE teaching.studio_provider_calls SET pricing='estimated',cost_nano_usd=4,
   price_version='test' WHERE call_id=$1`,[third]);
  await blocked(call(iss,{reserveNanoUSD:7}));
  await dispatch(pool,call(iss,{reserveNanoUSD:6}));
 });

 await t.test('a new budget covers earlier calls, unknown paid requests fail closed and local calls still count',async()=>{
  const iss='unpriced';
  const unknown=await dispatch(pool,call(iss,{reserveNanoUSD:undefined}));
  await setLimit(pool,iss,{...school,dailyNanoUSD:100});
  await blocked(call(iss));
  await pool.query("UPDATE teaching.studio_provider_calls SET started_at=clock_timestamp()-interval '24 hours' WHERE call_id=$1",[unknown]);
  for(const reserveNanoUSD of [0,undefined])await blocked(call(iss,{reserveNanoUSD}));
  await setLimit(pool,iss,{...school,dailyNanoUSD:0,dailyCalls:2});
  await blocked(call(iss));
  const local=call(iss,{provider:'ollama',reserveNanoUSD:undefined});
  await dispatch(pool,local);
  await setLimit(pool,iss,{...school,dailyNanoUSD:10,dailyCalls:2});
  await dispatch(pool,call(iss));
  await blocked(local);
 });

 await t.test('an active lease crosses UTC midnight but daily limits reset independently of session time zone',async()=>{
  const iss='midnight';
  const first=await dispatch(pool,call(iss));
  await pool.query(`UPDATE teaching.studio_provider_calls SET
   started_at=date_trunc('day',clock_timestamp(),'UTC')-interval '1 second' WHERE call_id=$1`,[first]);
  await setLimit(pool,iss,{...school,dailyNanoUSD:10,dailyCalls:1,concurrency:1});
  await blocked(call(iss));
  await pool.query("UPDATE teaching.studio_provider_calls SET outcome='network' WHERE call_id=$1",[first]);
  await inTransaction(pool,async client=>{
   await client.query("SET LOCAL TIME ZONE 'Pacific/Kiritimati'");
   await admitCall(client,call(iss));
  });
 });
});
