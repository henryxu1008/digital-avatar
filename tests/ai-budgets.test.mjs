import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {promisify} from 'node:util';
import {accountKey,admitCall,aiBudgets,setLimit} from '../server/teaching/ai-limits.ts';
import {inTransaction,migrate} from '../server/teaching/db.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

test('UTC budget report agrees with admission across scopes, midnight and missing prices',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const iss='campus',other='second-campus',account='student-private',key=accountKey(iss,account);
 const cli=(school,...options)=>promisify(execFile)(process.execPath,
  ['--experimental-strip-types','server/teaching/manage.ts','ai-report','--budgets',...options],
  {env:{TEACHING_DATABASE_URL:connectionString,SKILL_SESSION_ISSUER:school,
   PGOPTIONS:'-c default_transaction_read_only=on -c timezone=Pacific/Kiritimati'}});
 await assert.rejects(aiBudgets(null,' '),{status:400});
 const empty=await aiBudgets(pool,iss);
 assert.deepEqual(empty.rows,[]);
 assert.equal(empty.utcDay,empty.asOf.slice(0,10));
 const school={scope:'school',subject:'*'};
 for(const rule of [
  {...school,dailyCalls:9,dailyNanoUSD:1000,concurrency:4},
  {scope:'course',subject:'9',dailyNanoUSD:Number.MAX_SAFE_INTEGER},
  {scope:'course',subject:'10',dailyCalls:0,dailyNanoUSD:0,concurrency:0},
  {scope:'account',subject:account,dailyNanoUSD:601},
  {scope:'model',subject:'mini',dailyNanoUSD:700}
 ])await setLimit(pool,iss,rule);
 await setLimit(pool,other,{...school,dailyCalls:5});
 async function attempt({owner=iss,subject=account,course=9,model='mini',
  provider='openai',cost=null,reserve=null,active=false,yesterday=false}={}){
  await pool.query(`INSERT INTO teaching.studio_provider_calls (
   call_id,invocation_id,iss,channel,kind,step,phase,batch_key,account_key,course_id,provider,model,
   cost_nano_usd,pricing,price_version,reserve_nano_usd,started_at,lease_until,outcome)
   VALUES ($1,$1,$2,'course','course',1,'generation',repeat('f',64),$3,$4,$5,$6,
    $7,$8,$9,$10,date_trunc('day',now(),'UTC')-CASE WHEN $11 THEN interval '1 second' ELSE interval '0' END,
    now()+CASE WHEN $12 THEN interval '1 hour' ELSE interval '-1 hour' END,$13)`,
  [randomUUID(),owner,accountKey(owner,subject),course,provider,model,cost,
   cost===null?'unknown':'estimated',cost===null?null:'rate-v1',reserve,yesterday,active,
   active?'dispatched':cost===null?'network':'validated']);
 }
 await attempt({cost:100,reserve:400});
 await attempt({active:true,reserve:300});
 await attempt({subject:'second',course:2,reserve:100});
 await attempt({subject:'second',course:2,model:'other',reserve:0});
 await attempt({model:'other',provider:'ollama'});
 await attempt({yesterday:true,active:true,reserve:999});
 await attempt({yesterday:true,cost:999});
 await attempt({owner:other,active:true,reserve:777});
 const {stdout}=await cli(iss);
 const report=JSON.parse(stdout);
 assert.deepEqual(report.rows,(await aiBudgets(pool,iss)).rows);
 assert.equal(report.utcDay,new Date(report.asOf).toISOString().slice(0,10));
 assert.equal(report.rows.length,5);
 for(const value of [account,key,other,'second',connectionString,'f'.repeat(64)])
  assert.ok(!stdout.includes(value));
 const by=(scope,subject)=>report.rows.find(r=>r.scope===scope&&r.subject===subject);
 assert.deepEqual(by('school','*'),{
  ...school,daily_calls:9,attempts:5,remaining_calls:4,concurrency:4,active:2,available_slots:2,
  daily_nano_usd:'1000',estimated_nano_usd:'100',reserved_nano_usd:'400',unpriced:3,
  unbounded:1,remaining_nano_usd:null
 });
 const a=by('account',key.slice(0,16));
 assert.deepEqual([a.attempts,a.active,a.unpriced,a.unbounded,a.remaining_nano_usd],[3,2,1,0,'201']);
 assert.deepEqual([a.daily_calls,a.remaining_calls,a.concurrency,a.available_slots],[null,null,null,null]);
 assert.equal(by('course','9').remaining_nano_usd,String(Number.MAX_SAFE_INTEGER-400));
 assert.equal(by('model','mini').remaining_nano_usd,'200');
 const unused=by('course','10');
 assert.deepEqual([unused.attempts,unused.active,unused.remaining_calls,unused.available_slots,unused.remaining_nano_usd],
  [0,0,0,0,'0']);
 const [foreign]=(await aiBudgets(pool,other)).rows;
 assert.deepEqual([foreign.attempts,foreign.active,foreign.reserved_nano_usd,foreign.remaining_nano_usd],[1,1,'777',null]);
 const check=reserveNanoUSD=>inTransaction(pool,client=>admitCall(client,{
  iss,model:'mini',courseId:9,accountKey:key,provider:'openai',reserveNanoUSD
 }));
 await assert.rejects(check(1),{reason:'school/unknown_cost'});
 await setLimit(pool,iss,{...school,dailyCalls:9});
 await check(200);
 await assert.rejects(check(201),{reason:'model/daily_budget'});
 await setLimit(pool,iss,{scope:'account',subject:account,dailyCalls:2,dailyNanoUSD:1,concurrency:1});
 const over=(await aiBudgets(pool,iss)).rows.find(r=>r.scope==='account');
 assert.deepEqual([over.remaining_calls,over.available_slots,over.remaining_nano_usd],[0,0,'0']);
 await assert.rejects(check(1),{reason:'account/daily_calls'});
 await t.test('budget CLI is issuer-only and cannot mix rolling report switches',async()=>{
  for(const options of [['--days','1'],['--exceptions'],['--issuer',other]])
   await assert.rejects(cli(iss,...options),/AI report failed/);
  await assert.rejects(cli(''),/SKILL_SESSION_ISSUER/);
 });
});
