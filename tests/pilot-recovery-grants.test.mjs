import assert from 'node:assert/strict';
import test from 'node:test';
import {migrate} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {verifyRecoveryEvidence} from '../deploy/pilot-recovery-evidence.mjs';
import {recoveryFixture} from './pilot-recovery-fixture.mjs';

test('a restored checkpoint detects changed named grants even when rows, sequences and routines still agree',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 await pool.query('CREATE ROLE viewer; GRANT USAGE ON SCHEMA teaching TO viewer');
 const saved=await databaseCheckpoint(pool);
 const {access,...legacy}=saved;
 assert.match(access,/^[a-f0-9]{64}$/);
 await verifyCheckpoint(pool,legacy);
 await assert.rejects(verifyCheckpoint(pool,legacy,{requireAccess:true}),/checkpoint mismatch/);
 for(const permission of ['SELECT ON teaching.schools','SELECT(source_digest) ON teaching.schools',
  'SELECT ON SEQUENCE teaching.school_audit_event_id_seq','CREATE ON SCHEMA teaching']){
  await pool.query('GRANT '+permission+' TO viewer');
  await assert.rejects(verifyCheckpoint(pool,saved),/checkpoint mismatch/);
  await pool.query('REVOKE '+permission+' FROM viewer');
  await verifyCheckpoint(pool,saved);
 }
});

test('recovery admission requires approved bindings, archive digest, fresh data, bounded time and a cold-start gate',()=>{
 const expected={schoolId:'alpha',configVersion:'release-config',release:'e'.repeat(40),
  digest:'d'.repeat(64),maxAgeSeconds:60,maxRestoreSeconds:1};
 const now=Date.now(),report=recoveryFixture(expected,now);
 assert.deepEqual(verifyRecoveryEvidence(report,expected,now),report);
 for(const change of [{schoolId:'beta'},{configVersion:'v3'},{release:'b'.repeat(40)},
  {digest:'f'.repeat(64)},{elapsedMs:1},{completedAt:new Date(now+1).toISOString()},
  {frozenAt:new Date(now-61000).toISOString()},{frozenAt:new Date(now).toISOString()},
  {elapsedMs:1500,frozenAt:new Date(now-2000).toISOString(),startedAt:new Date(now-1500).toISOString()},
  {directory:'current'},{validSessions:1},{validModelGrants:1},{openModelOrders:1},
  {upgradedCheckpoint:null},{unexpected:'report must be redacted'}])
  assert.throws(()=>verifyRecoveryEvidence({...report,...change},expected,now));
 assert.throws(()=>verifyRecoveryEvidence(report,{...expected,maxAgeSeconds:NaN},now));
 assert.throws(()=>verifyRecoveryEvidence(report,expected,now+61000));
});
