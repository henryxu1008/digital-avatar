import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {promisify} from 'node:util';
import {migrate} from '../server/teaching/db.ts';
import {prepareSettlement} from '../server/teaching/ai-settlements.ts';
import {studioDocumentsReady,studioMeter,confirmStudioCalls} from '../server/teaching/studio-cost.ts';
import {studioReport,studioCalls} from '../server/teaching/studio-report.ts';
import {studioItem} from '../shared/studio-batch.mjs';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {live,providerInfo,observation,savedOutput,sources} from './studio-live-cases.mjs';
import reviewSample from './fixtures/studio-reviewed.json' with {type:'json'};

const iss='studio-regression';
const hash=key=>createHash('sha256').update(key).digest('hex');
const scope=(side,batch,step)=>({
 iss,batchKey:hash(side+'-'+batch),step,
 plan:{modelId:9,revision:1,courseId:42,kind:batch.startsWith('quiz')?'自测题':'记忆闪卡',sources}
});

test('Studio upgrades a 019 ledger without losing old receipts or counting document continuations as items',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,19);
 const quiz=scope('legacy','quiz',1),invocation=randomUUID(),id=randomUUID();
 const call=phase=>({phase,provider:'local-compatible',model:'fixture'});
 const record=async(meter,phase)=>{
  await meter.start(call(phase));
  await meter.observe({outcome:'received',input:42,output:14});
 };
 assert.equal(await studioDocumentsReady(pool),false);
 // Exercise the actual 019 schema, before the dispatch budget columns existed.
 const interrupted=randomUUID();
 await pool.query(`INSERT INTO teaching.studio_provider_calls
  (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,
   receipt_confirmed,input_tokens,output_tokens,outcome)
  VALUES ($1,$2,$3,$4,42,9,1,'自测题',1,'generation','local-compatible','fixture',true,42,14,'validated'),
         (gen_random_uuid(),$5,$3,$4,42,9,1,'自测题',2,'generation','local-compatible','fixture',false,42,14,'validated')`,
 [id,invocation,iss,quiz.batchKey,interrupted]);
 await migrate(pool);
 assert.equal(await studioDocumentsReady(pool),true);
 await confirmStudioCalls(pool,{...quiz,step:2},interrupted,0);
 const history=(await studioCalls(pool,iss,quiz.batchKey)).rows;
 assert.equal(history.find(r=>r.invocation_id===interrupted).receipt_confirmed,true);
 const receipt=history.find(r=>r.call_id===id);
 assert.deepEqual([receipt.call_id,receipt.invocation_id,receipt.receipt_confirmed],[id,invocation,true]);
 const legacy=studioMeter(pool,quiz,[],invocation);
 await pool.query('ALTER INDEX teaching.studio_provider_calls_single_phase RENAME TO missing_phase_guard');
 assert.equal(await studioDocumentsReady(pool),false);
 await pool.query('ALTER INDEX teaching.missing_phase_guard RENAME TO studio_provider_calls_single_phase');
 assert.equal(await studioDocumentsReady(pool),true);
 // Preserve the old one-call-per-phase guard and restrict continuations to documents.
 await assert.rejects(legacy.start(call('generation')),{status:503});
 await assert.rejects(legacy.start(call('continuation')),{status:503});
 for(const kind of ['思维导图','课件PPT']){
  const task=scope(kind,'document',1);
  task.plan.kind=kind;
  const meter=studioMeter(pool,task,[]);
  for(const phase of ['generation','continuation','continuation'])await record(meter,phase);
  await meter.verdict(true,[]);
  const report=async()=>(await studioReport(pool,iss,{byBatch:true})).rows.find(r=>r.kind===kind);
  const pending=await report();
  assert.deepEqual([pending.attempts,pending.validated,pending.unconfirmed_items],[3,3,1]);
  await prepareSettlement(pool,{...meter.billing,units:0});
  await confirmStudioCalls(pool,task,meter.id,0);
  const paid=await report();
  assert.deepEqual([paid.confirmed_items,paid.unconfirmed_items],[1,0]);
  const {rows}=await studioCalls(pool,iss,task.batchKey);
  assert.equal(new Set(rows.map(r=>r.call_id)).size,3);
  assert.ok(rows.every(r=>r.invocation_id===meter.id&&r.receipt_confirmed));
 }
});

test('Studio PostgreSQL operator report reconciles all 61 historic calls without any model, browser or wallet',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);await migrate(pool);
 await t.test('The real SQL single-choice item has four valid filters for a NULL status',async()=>{
  const {options,review}=reviewSample.courses.pg.entries[0];
  // All values are parameters. Only this fixed classroom statement is run.
  const {rows}=await pool.query(`SELECT label,
   (SELECT count(*)::int FROM (VALUES (NULL::text)) AS states(state) WHERE states.state=label) AS kept
   FROM unnest($1::text[]) AS answers(label)`,[options]);
  assert.equal(rows.length,4);
  assert.ok(rows.every(r=>r.kept===0));
  assert.equal(review,'pass');
  assert.equal(reviewSample.runs['pg-recheck-v4'].find(r=>r.id==='1').verdict,'ambiguous');
 });
 const previous=new Map();
 for(const [side,{calls}] of Object.entries(live)){
  for(const c of calls){
   const key=scope(side,c.batch,c.step),items=previous.get(key.batchKey)??[];
   const meter=studioMeter(pool,key,items);
   await meter.start({...providerInfo(side),phase:'generation'});
   await meter.observe(observation(side,c));
   if(c.outcome==='network')continue;
   if(c.outcome==='rejected'){await meter.decide(undefined,c.issue);continue}
   const item=studioItem({kind:key.plan.kind,previous:items.map(i=>i.question??i.heading),sources},JSON.stringify(savedOutput(c)));
   assert.ok(item);
   await meter.decide(item);
   items.push(item);previous.set(key.batchKey,items);
   await prepareSettlement(pool,{...meter.billing,units:10000});
   await Promise.all([confirmStudioCalls(pool,key,meter.id,1),confirmStudioCalls(pool,key,meter.id,1)]);
  }
 }
 const report=await studioReport(pool,iss);
 const {rows}=report;
 assert.equal(rows.length,2);
 for(const row of rows){
  assert.equal(row.batches,8);
  assert.equal(row.confirmed_items,24);
  assert.equal(row.unconfirmed_items,0);
  assert.equal(row.validated,24);
  assert.equal(row.awaiting_response+row.awaiting_validation,0);
  assert.equal(row.estimated_usd,row.provider==='openai'?'0.029910750':null);
  assert.equal(row.rejected_usd,row.provider==='openai'?'0.006021750':null);
  assert.equal(row.unconfirmed_usd,row.rejected_usd);
 }
 const byProvider=provider=>rows.find(row=>row.provider===provider);
 for(const [provider,expected] of [
  ['openai',[30,29,5,1,1,24641,2540,0,8,0]],
  ['local-compatible',[31,0,7,0,0,20098,2134,6785,19,31]]
 ]){
  const r=byProvider(provider);
  assert.deepEqual([r.attempts,r.priced,r.rejected,r.unknown_usage,r.transport_errors,
   Number(r.input_tokens),Number(r.output_tokens),Number(r.cached_tokens),r.review_suggested,r.local_calls],expected);
 }
 assert.deepEqual((await studioReport(pool,'not-this-school')).rows,[]);
 assert.deepEqual((await studioReport(pool,iss,{courseId:21})).rows,[]);
 await assert.rejects(studioReport(pool,''),/scope/);
 await assert.rejects(studioReport(pool,iss,{days:-2}),/scope/);
 const batchReport=await studioReport(pool,iss,{courseId:42,byBatch:true});
 assert.equal(batchReport.rows.length,16);
 for(const row of batchReport.rows)assert.equal(row.confirmed_items,3);
 assert.equal(batchReport.rows.find(r=>r.batch_key===hash('openai-quiz3')).attempts,7);
 const calls=await studioCalls(pool,iss,hash('openai-quiz3'));
 assert.equal(calls.rows.length,7);
 assert.deepEqual(calls.rows.filter(r=>r.outcome==='rejected').map(r=>r.issues).sort(),
  [['answer'],['answer'],['answer'],['number']]);
 assert.deepEqual((await studioCalls(pool,'another-issuer',calls.batchKey)).rows,[]);
 await assert.rejects(studioCalls(pool,iss,'not-a-key'),/key/);
 const args=['--experimental-strip-types','server/teaching/manage.ts','studio-report','--course','42','--by-batch'];
 const {stdout}=await promisify(execFile)(process.execPath,args,{
  env:{...process.env,TEACHING_DATABASE_URL:connectionString,SKILL_SESSION_ISSUER:iss}
 });
 assert.deepEqual(JSON.parse(stdout),batchReport);
 const published=JSON.stringify((await pool.query('SELECT * FROM teaching.studio_provider_calls')).rows);
 assert.doesNotMatch(published,/模型甲|模型乙|训练误差|\.docx|S001|api\.openai\.com|requestId|prompt|secret|"answer"\s*:|explanation/u);

 await t.test('unknown spend is never zero, pending and failed calls cannot be associated with another batch',async()=>{
  const ctx={...scope('openai','quiz1',1),iss:'other-issuer'};
  const start=async()=>{
   const meter=studioMeter(pool,ctx,[]);
   await meter.start({...providerInfo('openai'),phase:'generation'});
   return meter;
  };
  const pending=await start();
  const bad=await start();await bad.observe({outcome:'invalid-response',status:200});
  const failed=await start();await failed.observe({outcome:'http-error',status:429});
  const expired=await start();
  await pool.query("UPDATE teaching.studio_provider_calls SET started_at=now()-interval '30 days' WHERE invocation_id=$1",[expired.id]);
  const result=(await studioReport(pool,ctx.iss)).rows[0];
  assert.deepEqual([result.attempts,result.awaiting_response,result.transport_errors,result.invalid_responses,result.unknown_usage,result.estimated_usd],[3,1,1,1,3,null]);
  const returned=observation('openai',live.openai.calls[0]);
  await pending.observe(returned);
  assert.equal((await studioReport(pool,ctx.iss)).rows[0].awaiting_validation,1);
  await pending.decide(studioItem({sources},JSON.stringify(savedOutput(live.openai.calls[0]))));
  await assert.rejects(confirmStudioCalls(pool,ctx,pending.id,1),{status:409});
  await prepareSettlement(pool,{...pending.billing,units:10000});
  for(const other of [{...ctx,batchKey:hash('other')},{...ctx,step:2},{...ctx,iss}])
   await assert.rejects(confirmStudioCalls(pool,other,pending.id,1),{status:409});
  await assert.rejects(confirmStudioCalls(pool,ctx,randomUUID(),1),{status:409});
  const last=(await studioReport(pool,ctx.iss)).rows[0];
  assert.equal(last.confirmed_items,0);
  assert.equal(last.unconfirmed_items,1);
  assert.equal(last.estimated_usd,last.unconfirmed_usd);
 });
});
