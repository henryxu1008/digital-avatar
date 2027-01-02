import assert from 'node:assert/strict';
import {copyFile} from 'node:fs/promises';
import test from 'node:test';
import {migrate,teachingDatabaseReady,verifyTeachingRelease} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import * as ledger from '../server/teaching/studio-cost.ts';
import {prepareSettlement} from '../server/teaching/ai-settlements.ts';
import {studioReport} from '../server/teaching/studio-report.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';

test('only the exact Studio 020 fork can join teaching accounting with every historic document attempt',async t=>{
 const {pool}=await teachingDatabase(t);
 const old=await installTeachingRelease(t,pool,19);
 const name='020_studio_documents.sql';
 await copyFile(new URL('./fixtures/'+name,import.meta.url),new URL(name,old));
 await migrate(pool,old);
 await verifyTeachingRelease(pool,old);
 const migration=async()=> (await pool.query('SELECT * FROM teaching.migrations WHERE version=20')).rows[0];
 const before=await migration(),current=new URL('../server/teaching/migrations/',import.meta.url);
 const history=async()=> (await pool.query(`SELECT call_id,invocation_id,step,kind,phase,started_at::text,
   pricing,cost_nano_usd,price_version,outcome,receipt_confirmed,issues
   FROM teaching.studio_provider_calls ORDER BY started_at,call_id`)).rows;
 await pool.query(`INSERT INTO teaching.studio_provider_calls
   (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,
    started_at,receipt_confirmed,pricing,cost_nano_usd,price_version,outcome,issues)
   SELECT gen_random_uuid(),md5(kind)::uuid,'old',repeat('a',64),1,1,1,kind,1,phase,'openai','fixture',
    now()+n*interval '1 microsecond',n<4,'estimated',100+n,'old','validated',ARRAY['retained']
   FROM (VALUES (1,'自测题','generation'),(2,'课件PPT','generation'),(3,'课件PPT','continuation'),
                (4,'课件PPT','continuation'),(5,'思维导图','generation')) AS attempts(n,kind,phase)`);
 const data=await history();
 assert.equal(await ledger.studioDocumentsReady(pool),false);
 await pool.query("UPDATE teaching.migrations SET digest='unknown' WHERE version=20");
 await assert.rejects(migrate(pool),/Modified teaching migration/);
 await pool.query('UPDATE teaching.migrations SET digest=$1 WHERE version=20',[before.digest]);
 await pool.query(`ALTER INDEX teaching.studio_provider_calls_single_phase RENAME TO original_phase;
   CREATE UNIQUE INDEX studio_provider_calls_single_phase ON teaching.studio_provider_calls(call_id)`);
 await assert.rejects(migrate(pool),/Unexpected Studio schema/);
 await pool.query(`DROP INDEX teaching.studio_provider_calls_single_phase;
   ALTER INDEX teaching.original_phase RENAME TO studio_provider_calls_single_phase`);
 // Fail after staging the continuations. The whole original release must still work.
 await pool.query('CREATE TABLE teaching.ai_settlements(block boolean)');
 await assert.rejects(migrate(pool),/already exists/);
 await pool.query('DROP TABLE teaching.ai_settlements');
 await verifyTeachingRelease(pool,old);
 assert.deepEqual(await history(),data);
 assert.deepEqual(await migration(),before);
 await Promise.all([migrate(pool),migrate(pool)]);
 await verifyTeachingRelease(pool,current);
 await assert.rejects(verifyTeachingRelease(pool,old),/Rollback release/);
 assert.deepEqual(await migration(),before);
 assert.deepEqual(await history(),data);
 assert.deepEqual((await pool.query('SELECT ordinal FROM teaching.studio_provider_calls ORDER BY started_at')).rows.map(r=>r.ordinal),[1,1,2,3,1]);
 assert.equal((await pool.query('SELECT 1 FROM teaching.studio_provider_calls WHERE provider_project_id IS NOT NULL OR provider_request_id IS NOT NULL')).rowCount,0);
 assert.equal((await pool.query('SELECT 1 FROM teaching.ai_settlements')).rowCount,0);
 assert.equal(await ledger.studioDocumentsReady(pool),true);
 await pool.query('DELETE FROM teaching.migration_conversions WHERE source_version=20');
 assert.equal(await ledger.studioDocumentsReady(pool),false);
 await assert.rejects(migrate(pool),/Inconsistent teaching migration conversion 020/);
});

test('029 is a valid rollback source but not a U document worker schema',async t=>{
 const {pool}=await teachingDatabase(t);
 const old=await installTeachingRelease(t,pool,29);
 await verifyTeachingRelease(pool,old);
 assert.equal(await ledger.studioDocumentsReady(pool),false);
 const attempts=async()=> (await pool.query('SELECT * FROM teaching.studio_provider_calls ORDER BY ordinal')).rows;
 await pool.query(`INSERT INTO teaching.studio_provider_calls
   (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,
    ordinal,receipt_confirmed,outcome)
   SELECT gen_random_uuid(),md5('old')::uuid,'old',repeat('a',64),1,1,1,'课件PPT',1,
    CASE WHEN n=1 THEN 'generation' ELSE 'continuation' END,'local-compatible','fixture',n,true,'validated'
   FROM generate_series(1,3) AS n`);
 const before=await attempts();
 await migrate(pool);
 const migrated=await attempts();
 // 090 adds a dispatch-intent marker, not historical intent. Every old
 // column (including IDs, outcomes, receipt state and costs) remains exact.
 assert.ok(migrated.every(row=>row.private_voice_preview===false));
 assert.deepEqual(migrated.map(({private_voice_preview,...original})=>original),before);
 await assert.rejects(verifyTeachingRelease(pool,old),/Rollback release/);
 assert.equal(await ledger.studioDocumentsReady(pool),true);
 // This valid historical index permits both continuations, but unlike
 // 030 its predicate incorrectly restricts calls outside Studio.
 await pool.query(`DROP INDEX teaching.studio_provider_calls_single_phase;
   CREATE UNIQUE INDEX studio_provider_calls_single_phase ON teaching.studio_provider_calls(invocation_id,phase)
   WHERE phase<>'continuation'`);
 assert.equal(await ledger.studioDocumentsReady(pool),false);
 await assert.rejects(migrate(pool),/Studio document ledger/);
});

test('033 gates the first layered dispatch and permits just one PPT repair per invocation',async t=>{
 const {pool}=await teachingDatabase(t);
 const iss='studio-layered',plan={kind:'课件PPT',modelId:9,revision:1,courseId:42};
 const scope={iss,batchKey:'a'.repeat(64),step:1,plan};
 const layered={...scope,batchKey:'b'.repeat(64),plan:{...plan,document:{teaching:1,layered:1}}};
 const generation={phase:'generation',provider:'local-compatible',model:'fixture'};
 const repair={...generation,phase:'repair'};
 const receive=meter=>meter.observe({outcome:'received',input:38,output:22});
 const ordinary=ledger.studioMeter(pool,scope,[]);
 const step=ledger.studioMeter(pool,layered,[]);
 for(const version of [30,32]){
  const previous=await installTeachingRelease(t,pool,version);
  await verifyTeachingRelease(pool,previous);
  await ledger.requireDocumentLedger(pool);
  await assert.rejects(ledger.requireDocumentLedger(pool,true),{status:503});
  await assert.rejects(step.start(generation),/先升级教学数据库/);
 }
 await ordinary.start(generation);
 await receive(ordinary);
 await ordinary.verdict(true,[]);
 await prepareSettlement(pool,{...ordinary.billing,units:0});
 await ledger.confirmStudioCalls(pool,scope,ordinary.id,0);
 const reports=async()=>(await studioReport(pool,iss,{byBatch:true})).rows;
 const before=await reports();
 assert.deepEqual(before.map(r=>[r.batch_key,r.confirmed_items]),[[scope.batchKey,1]]);
 const name='studio_provider_calls_document_phase_check';
 const definition=async()=>(await pool.query(`SELECT pg_get_constraintdef(oid) AS rule FROM pg_constraint
  WHERE conrelid='teaching.studio_provider_calls'::regclass AND conname=$1`,[name])).rows[0].rule;
 const previous=await definition();
 const release033=await installTeachingRelease(t,pool,33);
 assert.deepEqual(await reports(),before);
 await ledger.requireDocumentLedger(pool,true);
 const current=await definition();
 // A restore may put back the old predicate under the very same name.
 const replace=rule=>pool.query(`ALTER TABLE teaching.studio_provider_calls
  DROP CONSTRAINT ${name}, ADD CONSTRAINT ${name} ${rule}`);
 await replace(previous);
 assert.equal(await ledger.studioDocumentsReady(pool),false);
 await assert.rejects(step.start(generation),/先升级教学数据库/);
 await assert.rejects(migrate(pool),/Studio document ledger/);
 await replace(current);
 await assert.rejects(ordinary.start(repair),{status:503});
 await step.start(generation);
 await receive(step);
 await step.verdict(false,['content']);
 await step.start(repair);
 await receive(step);
 await step.verdict(true,[]);
 await assert.rejects(step.start(repair),{status:503});
 for(const assignment of ["kind='思维导图'","phase='review'"])
  await assert.rejects(pool.query(`UPDATE teaching.studio_provider_calls SET ${assignment} WHERE phase='repair'`),
   {code:'23514',constraint:name});
 await prepareSettlement(pool,{...step.billing,units:123});
 await assert.rejects(ledger.confirmStudioCalls(pool,layered,step.id,0),{status:409});
 await ledger.confirmStudioCalls(pool,layered,step.id,0.0123);
 const settled=await reports();
 const result=settled.find(r=>r.batch_key===layered.batchKey);
 assert.deepEqual([result.attempts,result.repairs,result.rejected,result.confirmed_items],[2,1,1,1]);
 await verifyTeachingRelease(pool,release033);
 await migrate(pool);
 await assert.rejects(verifyTeachingRelease(pool,release033),/Rollback release/);
 await ledger.requireDocumentLedger(pool,true);
 await ledger.confirmStudioCalls(pool,layered,step.id,0.0123);
 assert.deepEqual(await reports(),settled);
});

test('a restored 021 kind constraint with the 029 name cannot admit documents',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 await pool.query(`ALTER TABLE teaching.studio_provider_calls
  DROP CONSTRAINT studio_provider_calls_channel_kind_check,
  ADD CONSTRAINT studio_provider_calls_channel_kind_check CHECK (
   (channel='studio' AND kind IN ('自测题','记忆闪卡') AND course_id IS NOT NULL
    AND model_id IS NOT NULL AND revision IS NOT NULL) OR (channel<>'studio' AND kind=channel))`);
 assert.equal(await ledger.studioDocumentsReady(pool),false);
 await assert.rejects(migrate(pool),/Studio document ledger/);
 await assert.rejects(verifyTeachingRelease(pool,new URL('../server/teaching/migrations/',import.meta.url)),/Studio document ledger/);
});

test('upgrade preserves old Studio receipts and checks the live document ledger on every restored release',async t=>{
 const {pool}=await teachingDatabase(t);
 const old=await installTeachingRelease(t,pool,28);
 const {courseId}=await seedTeaching(pool),{iss}=teachingSnapshot();
 const record=async(kind,key,phases)=>{
  const scope={iss,batchKey:key.repeat(64),step:1,plan:{courseId,modelId:9,revision:1,kind}};
  const meter=ledger.studioMeter(pool,scope,[]);
  for(const phase of phases){
   await meter.start({phase,provider:'local-compatible',model:'fixture'});
   await meter.observe({outcome:'received',input:42,output:14,cached:0});
  }
  await meter.verdict(true,[]);
  await prepareSettlement(pool,{...meter.billing,units:0});
  await ledger.confirmStudioCalls(pool,scope,meter.id,0);
 };
 await record('自测题','a',['generation']);
 await verifyTeachingRelease(pool,old);
 const previous=await databaseCheckpoint(pool);
 await verifyCheckpoint(pool,previous,{requireAccess:true});
 await migrate(pool);
 const current=new URL('../server/teaching/migrations/',import.meta.url);
 const ready=()=>teachingDatabaseReady(pool,iss,true,true);
 assert.equal(await ready(),true);
 const reports=async()=>(await studioReport(pool,iss,{byBatch:true})).rows;
 assert.equal((await reports()).find(r=>r.kind==='自测题').confirmed_items,1);
 if(!(await pool.query("SELECT 1 FROM teaching.migrations WHERE filename='029_studio_documents.sql'")).rowCount){
  await verifyCheckpoint(pool,previous,{requireAccess:true});
  return;
 }
 await assert.rejects(verifyTeachingRelease(pool,old),/Rollback release/);
 assert.equal(await ledger.studioDocumentsReady(pool),true);
 await record('思维导图','b',['generation','continuation','continuation']);
 await record('课件PPT','c',['generation']);
 assert.equal((await reports()).find(r=>r.kind==='思维导图').confirmed_items,1);
 const upgraded=await databaseCheckpoint(pool);
 await pool.query('ALTER TABLE teaching.studio_provider_calls RENAME CONSTRAINT studio_provider_calls_channel_kind_check TO restored_kind_check');
 // Rows, constraint expressions and the migration history all remain the same.
 const mismatch=/Studio document ledger/;
 await assert.rejects(verifyCheckpoint(pool,upgraded,{requireAccess:true}),mismatch);
 await assert.rejects(verifyTeachingRelease(pool,current),mismatch);
 await assert.rejects(ready(),mismatch);
 await assert.rejects(migrate(pool),mismatch);
 assert.equal(await ledger.studioDocumentsReady(pool),false);
 await pool.query('ALTER TABLE teaching.studio_provider_calls RENAME CONSTRAINT restored_kind_check TO studio_provider_calls_channel_kind_check');
 await verifyCheckpoint(pool,upgraded,{requireAccess:true});
 assert.equal(await ready(),true);
 assert.equal(await ledger.studioDocumentsReady(pool),true);
});
