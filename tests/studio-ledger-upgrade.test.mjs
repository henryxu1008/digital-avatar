import assert from 'node:assert/strict';
import test from 'node:test';
import {migrate,teachingDatabaseReady,verifyTeachingRelease} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import * as ledger from '../server/teaching/studio-cost.ts';
import {studioReport} from '../server/teaching/studio-report.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';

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
  await ledger.confirmStudioCalls(pool,scope,meter.id);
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
