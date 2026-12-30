import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {migrate} from '../server/teaching/db.ts';
import {aiBudgets,setLimit} from '../server/teaching/ai-limits.ts';
import {finishSettlement,prepareSettlement,reconcileSettlements} from '../server/teaching/ai-settlements.ts';
import {confirmStudioCalls,reservePrice,studioMeter} from '../server/teaching/studio-cost.ts';
import {aiHealth,aiReport,pilotOpenWork,studioReport} from '../server/teaching/studio-report.ts';
import {studioWorkAccess} from '../server/teaching/exit-access.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';

const key=()=>createHash('sha256').update(randomUUID()).digest('hex');
const request={provider:'openai',model:'gpt-5.4-mini',phase:'generation',payloadBytes:800,maxOutputTokens:200};
const response={model:'gpt-5.4-mini-2026-03-17',tier:'default',input:120,output:50,cached:20,outcome:'received'};
const task=(iss,courseId=1,sub='S001')=>({iss,sub,step:1,batchKey:key(),plan:{courseId,modelId:1,revision:1,kind:'课件PPT'}});
const status=async(db,iss)=>(await db.query(pilotOpenWork,[iss])).rows[0];

test('Studio uses existing school, course and account rules for each paid phase, with one settlement per item',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const iss='budget-school',scope=task(iss),hold=reservePrice(request);
 const school={scope:'school',subject:'*'},course={scope:'course',subject:'1'},account={scope:'account',subject:'S001'};
 for(const rule of [school,course,account])await setLimit(pool,iss,{...rule,concurrency:1,dailyNanoUSD:hold*2});
 const meter=studioMeter(pool,scope,[]);
 await meter.start(request);
 const check=async(active,attempts,reserved)=>{
  const {rows}=await aiBudgets(pool,iss);
  assert.equal(rows.length,3);
  for(const row of rows){
   assert.deepEqual([row.active,row.attempts,row.reserved_nano_usd],[active,attempts,String(reserved)]);
   assert.equal(Number(row.remaining_nano_usd),hold*2-Number(row.estimated_nano_usd)-reserved);
  }
 };
 await check(1,1,hold);
 for(const [next,rule] of [[task(iss),account],[task(iss,1,'S002'),course],[task(iss,2,'S002'),school]])
  await assert.rejects(studioMeter(pool,next,[]).start(request),{reason:rule.scope+'/concurrency'});
 await meter.observe(response);
 await check(0,1,0);
 await meter.start({...request,phase:'continuation'});
 await check(1,2,hold);
 await meter.observe(response);
 await meter.verdict(true,[]);
 await prepareSettlement(pool,{...meter.billing,units:123});
 await confirmStudioCalls(pool,scope,meter.id,0.0123);
 await check(0,2,0);
 const report=await aiReport(pool,iss);
 assert.equal(report.blocked,3);
 assert.deepEqual(report.rows.map(r=>[r.attempts,r.continuations,r.confirmed,r.confirmed_units]),[[2,1,1,'123']]);
 await setLimit(pool,iss,{...course,dailyNanoUSD:hold});
 await assert.rejects(studioMeter(pool,task(iss),[]).start(request),{reason:'course/daily_budget'});
 await setLimit(pool,iss,{...school,dailyCalls:0});
 await assert.rejects(studioMeter(pool,task(iss,2,'S002'),[]).start(request),{reason:'school/daily_calls'});
});

test('Studio responses awaiting verdict remain visible to limited operators, long after their reporting window',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,34);
 const {courseId}=await seedTeaching(pool),{iss}=teachingSnapshot();
 const scope=task(iss,courseId),meter=studioMeter(pool,scope,[]);
 await meter.start(request);
 await meter.observe(response);
 for(const state of ['waiting','running','failed','completed'])
  await pool.query(`INSERT INTO teaching.studio_batches
   (batch_key,iss,owner_id,owner_role,course_id,task_id,materials,data,state,attempt,output)
   VALUES ($1,$2,'S001','学生端',$3,$4,'{}','{"steps":[],"plan":{"count":0}}',$5,1,$6)`,
  [key(),iss,courseId,randomUUID(),state,state==='completed'?'{}':null]);
 await migrate(pool);
 await migrate(pool);
 assert.equal((await pool.query(`SELECT indexname FROM pg_indexes WHERE schemaname='teaching'
  AND indexname IN ('ai_studio_verdict_pending','studio_batch_open')`)).rowCount,2);
 const client=await pool.connect();
 try{
  await client.query('CREATE ROLE studio_watch; GRANT USAGE ON SCHEMA teaching TO studio_watch');
  for(const [table,columns] of Object.entries(studioWorkAccess))
   await client.query('GRANT SELECT ('+columns.join(',')+') ON '+table+' TO studio_watch');
  await client.query('SET ROLE studio_watch');
  for(const query of ['SELECT data FROM teaching.studio_batches','SELECT units FROM teaching.ai_settlements',
   'SELECT account_key FROM teaching.studio_provider_calls'])
   await assert.rejects(client.query(query),{code:'42501'});
  const expected={active:1,stale:0,pending:0,mismatch:0,unconfirmed:0,batches:2,waiting:1,running:1,failed:1,overdue:0};
  assert.deepEqual(await status(client,iss),expected);
  assert.ok(Object.values(await status(client,'other-school')).every(value=>value===0));
  await pool.query("UPDATE teaching.studio_batches SET updated_at=now()-interval '16 minutes' WHERE iss=$1",[iss]);
  assert.deepEqual(await status(client,iss),{...expected,overdue:2});
  await pool.query("UPDATE teaching.studio_batches SET updated_at=now() WHERE iss=$1",[iss]);
  await pool.query("UPDATE teaching.studio_provider_calls SET lease_until=now()-interval '1 second' WHERE invocation_id=$1",[meter.id]);
  assert.equal((await aiHealth(pool,iss)).stale,1);
  const details=await aiReport(pool,iss,{exceptions:true});
  assert.deepEqual(details.rows.map(row=>[row.invocation_id,row.stale]),[[meter.id,1]]);
  await pool.query("UPDATE teaching.studio_provider_calls SET started_at=now()-interval '48 hours' WHERE invocation_id=$1",[meter.id]);
  assert.equal((await aiHealth(pool,iss)).stale,0);
  assert.equal((await aiHealth(pool,iss,true)).stale,1);
  assert.deepEqual(await status(client,iss),{...expected,active:0,stale:1});
  await meter.verdict(false,['content']);
  assert.deepEqual(await status(client,iss),{...expected,active:0});
 }finally{
  await client.query('RESET ROLE');
  client.release();
 }
});

test('conflicting wallet evidence cannot become a confirmed Studio receipt during queue recovery',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 for(const state of ['mismatch','declined','pending','confirmed'])await t.test(state,async()=>{
  const scope=task('school-'+state),meter=studioMeter(pool,scope,[]);
  await meter.start(request);
  await meter.observe(response);
  await meter.verdict(true,[]);
  const intent={...meter.billing,units:123},evidence=await prepareSettlement(pool,intent);
  if(state==='mismatch'){
   await pool.query("UPDATE teaching.ai_settlements SET updated_at=now()-interval '1 minute' WHERE invocation_id=$1",[meter.id]);
   await reconcileSettlements(pool,scope.iss,async command=>{
    assert.deepEqual(command,['MGET',evidence.marker]);
    return ['not-the-original-proof'];
   });
  }else if(state!=='pending')await finishSettlement(pool,intent,state);
  const read=async()=> (await pool.query(`SELECT s.state,c.receipt_confirmed FROM teaching.ai_settlements s
   JOIN teaching.studio_provider_calls c USING(invocation_id,iss) WHERE s.invocation_id=$1`,[meter.id])).rows[0];
  const before=await read();
  if(state==='pending'||state==='confirmed'){
   await assert.rejects(confirmStudioCalls(pool,scope,meter.id,0.0124),{status:409});
   assert.deepEqual(await read(),before);
   await Promise.all([1,2].map(()=>confirmStudioCalls(pool,scope,meter.id,0.0123)));
   assert.deepEqual(await read(),{state:'confirmed',receipt_confirmed:true});
  }else{
   await assert.rejects(confirmStudioCalls(pool,scope,meter.id,0.0123),{status:409});
   assert.deepEqual(await read(),{state,receipt_confirmed:false});
   assert.equal((await studioReport(pool,scope.iss)).rows[0].confirmed_items,0);
  }
 });
});
