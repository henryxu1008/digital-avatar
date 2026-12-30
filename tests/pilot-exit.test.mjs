import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {controlSchool} from '../server/teaching/school-controls.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {setLimit} from '../server/teaching/ai-limits.ts';
import {schoolGrants} from '../server/teaching/school-grants.mjs';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {web} from './deployment-fixture.mjs';
import {recoveryFixture} from './pilot-recovery-fixture.mjs';
import {sha256,context} from '../deploy/pilot-evidence.mjs';
import {exitSnapshot,prepareExit,reviewExit} from '../deploy/pilot-exit.mjs';

const config={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'school',SKILL_SESSION_ISSUER:'test',PLATFORM_ORIGIN:'https://exit.test',
 PILOT_RELEASE:'a'.repeat(40),PILOT_TARGET:'lab',PILOT_CONFIG_VERSION:'trial',PILOT_ENVIRONMENT:'simulation'};
const ticket='EXIT-1';
test('exit reads the frozen source with independent grants and refuses individual holds, unclosed budgets or receipts',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const roster=teachingSnapshot(),{iss}=roster;
 const db=new URL(connectionString);
 db.username='school_exit';db.password=randomUUID();
 const env={...config,SKILL_SESSION_ISSUER:iss,PILOT_EXIT_DATABASE_URL:db.href};
 await migrate(pool);
 await initializePilotDatabase({...web,...env,SKILL_SESSION_SECRET:randomUUID(),PILOT_BINDING_KEY:randomUUID(),
  SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 for(const account of roster.accounts)account.oidcSubject=randomUUID();
 await replaceRoster(pool,roster);
 const actor=roster.accounts[2];
 await createSchoolSession(pool,iss,actor.oidcSubject,3600);
 await createSchoolSession(pool,iss,actor.oidcSubject,3600);
 await pool.query("CREATE ROLE school_exit LOGIN PASSWORD '"+db.password+"';"+schoolGrants('exit',db.username).sql);
 await controlSchool(pool,iss,{scope:'account',accountId:roster.accounts[0].id,action:'suspend',ticket:'ACCOUNT-1'});
 await assert.rejects(exitSnapshot(env),/Missing school hold/);
 const stop=await controlSchool(pool,iss,{scope:'school',action:'suspend',ticket});
 assert.equal(stop.revoked,2);
 await setLimit(pool,iss,{scope:'school',subject:'*',dailyNanoUSD:0});
 assert.equal((await exitSnapshot(env)).dispatchStopped,false);
 await setLimit(pool,iss,{scope:'school',subject:'*',concurrency:0});
 assert.equal((await exitSnapshot(env)).dispatchStopped,false);
 await setLimit(pool,iss,{scope:'school',subject:'*',dailyCalls:0,dailyNanoUSD:0,concurrency:0});
 await pool.query("INSERT INTO teaching.ai_settlements(invocation_id,iss,request_key,units) VALUES(gen_random_uuid(),$1,repeat('b',64),3)",[iss]);
 const state=await exitSnapshot(env);
 assert.equal(state.dispatchStopped,true);
 assert.equal(state.sessions,0);
 assert.equal(state.revokedSessions,2);
 assert.equal(state.unconfirmed,1);
 assert.equal(state.pending,1);
 assert.equal(state.mismatch,0);
 assert.equal(state.failed,0);
 assert.equal(state.ticket,ticket);
 assert.equal(state.activeHolds,2);
 assert.ok(!JSON.stringify(state).includes(actor.oidcSubject));
 await assert.rejects(exitSnapshot({...env,SKILL_SESSION_SECRET:randomUUID()}));
 await pool.query('GRANT SELECT ON teaching.school_sessions TO school_exit');
 await assert.rejects(exitSnapshot(env),/Excess operator read access/);
});

test('independent exit review matches freeze, school, checkpoint, audit and handover without authorizing deletion',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pilot-exit-'));
 t.after(()=>rm(dir,{force:true,recursive:true}));
 const now=Date.now(),ago=ms=>new Date(now-ms).toISOString();
 async function bundle(edit=()=>{},environment='target'){
  const site=context({...config,PILOT_ENVIRONMENT:environment});
  const archive='b'.repeat(64);
  const policy={...site,ticket,archive,maxRestoreSeconds:30,maxRecoveryAgeSeconds:600};
  const positions={issuer:'test',count:3,highWater:'6'};
  const checkpoint={tables:[{relation:'teaching.school_sessions',count:0},{relation:'teaching.school_audit',count:3},
   {relation:'teaching.school_holds',count:2},{relation:'teaching.studio_batches',count:3}]};
  const evidence={snapshot:{...site,...positions,checkedAt:ago(1000),heldAt:ago(12000),ticket,dispatchStopped:true,
   activeHolds:1,sessions:0,grants:0,orders:0,feed:0,batches:0,rewards:0,active:0,stale:0,unconfirmed:0,
   waiting:0,running:0,overdue:0,pending:0,mismatch:0,failed:1,revokedSessions:2},
   audit:{...positions,schoolId:site.schoolId,verifiedAt:ago(4000),digest:'d'.repeat(64)},
   recovery:{...recoveryFixture({...site,digest:archive},now-6000),rollbackCheckpoint:sha256(JSON.stringify(checkpoint)),
    rollbackRelease:site.release,rollbackConfigVersion:site.configVersion},
   checkpoint,
   handover:{...site,ticket,archive,checkedAt:ago(2000),auditDigest:'d'.repeat(64),inventoryDigest:'e'.repeat(64),
    schoolApproval:'SCH-1',operatorApproval:'OPS-1',received:'D-1',ingressClosed:'D-2',credentialsRevoked:'D-3',
    queueDrained:'D-4',ledgerClosed:'D-5',retentionOwner:'OPS',retentionUntil:ago(-86400000),devicesDenied:2,
    reloginDeniedAt:ago(8000),deviceProofs:[1,2].map(device=>({device,signal:'notification',hiddenAt:ago(11000),
     deniedAt:ago(10000),evidence:sha256(String(device))}))}};
  evidence.inventory={...site,ticket,archive,checkedAt:ago(3000),auditDigest:evidence.audit.digest,sqliteCount:1,fileSets:1,
   checkpointDigest:evidence.recovery.rollbackCheckpoint,retainedFailed:1,retentionOwner:'OPS',retentionUntil:ago(-86400000),
   tables:Object.fromEntries(checkpoint.tables.map(t=>[t.relation,t.count]))};
  evidence.handover.inventoryDigest=sha256(JSON.stringify(evidence.inventory));
  edit(evidence);
  await rm(join(dir,'exit-plan.json'),{force:true});
  for(const [name,value] of Object.entries({...evidence,policy}))await writeFile(join(dir,name+'.json'),JSON.stringify(value));
  return (await prepareExit(dir,join(dir,'policy.json'),now)).digest;
 }
 const digest=await bundle();
 assert.equal((await reviewExit(dir,digest,now)).decision,'eligible-for-exit-review');
 await assert.rejects(prepareExit(dir,join(dir,'policy.json'),now),{code:'EEXIST'});
 assert.equal((await reviewExit(dir,digest,now+121000)).decision,'blocked');
 assert.equal((await reviewExit(dir,'a'.repeat(64),now)).decision,'blocked');
 await writeFile(join(dir,'handover.json'),'{}');
 assert.deepEqual((await reviewExit(dir,digest,now)).blocked,['handover']);
 for(const edit of [
  e=>e.snapshot.ticket='OTHER',e=>e.snapshot.heldAt=ago(1500),e=>e.snapshot.dispatchStopped=false,
  ...['sessions','grants','orders','feed','batches','rewards','active','stale','unconfirmed'].map(key=>e=>e.snapshot[key]++),
  e=>e.audit.issuer='other',e=>e.audit.highWater='5',e=>e.audit.verifiedAt=ago(9000),
  ...['pending','mismatch','waiting','running','overdue','failed'].map(key=>e=>e.snapshot[key]++),
  e=>e.handover.inventoryDigest='e'.repeat(64),e=>e.handover.retentionOwner='OTHER',
  e=>e.snapshot.revokedSessions=1,
  e=>{e.handover.devicesDenied=3;e.handover.deviceProofs.push({...e.handover.deviceProofs[0],device:3,evidence:sha256('3')})},
  e=>e.handover.reloginDeniedAt=ago(5000),e=>e.handover.deviceProofs[1].device=1,
  e=>e.handover.deviceProofs[1].hiddenAt=ago(13000),e=>e.handover.deviceProofs[1].deniedAt=ago(1000),
  e=>e.handover.deviceProofs[1].evidence=e.handover.deviceProofs[0].evidence,
  ...[i=>i.tables['teaching.school_holds']++,i=>i.fileSets++,i=>i.sqliteCount++,i=>i.checkedAt=ago(5000),
   i=>i.ticket='OTHER',i=>i.retainedFailed++,i=>i.checkpointDigest='a'.repeat(64),i=>i.auditDigest='a'.repeat(64)]
   .map(change=>e=>{change(e.inventory);e.handover.inventoryDigest=sha256(JSON.stringify(e.inventory))}),
  e=>e.recovery.activeHolds=0,e=>e.recovery.validModelGrants=1,e=>e.recovery.digest='a'.repeat(64),
  e=>e.recovery.rollbackRelease='b'.repeat(40),e=>delete e.recovery.rollbackConfigVersion,
  e=>e.checkpoint.tables[0].count=1,e=>e.handover.checkedAt=ago(7000),e=>e.handover.retentionUntil=ago(1),
  e=>e.handover.release='e'.repeat(40),e=>e.handover.devicesDenied=1,e=>delete e.handover.received
 ])assert.equal((await reviewExit(dir,await bundle(edit),now)).decision,'blocked',String(edit));
 const simulated=await bundle(undefined,'simulation');
 const out=spawnSync(process.execPath,['--experimental-strip-types','deploy/pilot-exit.mjs',dir,simulated],{encoding:'utf8'});
 assert.equal(out.status,1);
 assert.deepEqual(JSON.parse(out.stdout).blocked,['simulation']);
});
