import assert from 'node:assert/strict';
import test from 'node:test';
import {Pool} from 'pg';
import {migrate,inTransaction,lockSchool,verifyTeachingRelease} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {applySchoolFeed,configureSchoolSync,schoolSyncStatus,schoolRevocationStatus} from '../server/teaching/school-directory.ts';
import {createSchoolSession,readSchoolSession,schoolSessionsReady} from '../server/teaching/school-sessions.ts';
import {readSchoolAudit,controlSchool} from '../server/teaching/school-controls.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase,contend,installTeachingRelease} from './teaching-postgres.mjs';

const status=n=>error=>error.status===n;
const {iss}=teachingSnapshot();
const stamp=(offset=0)=>new Date(Date.now()+offset).toISOString();
const policy={ticket:'SYNC-1',maxAgeSeconds:600};
function source(revision=1){
 const roster=teachingSnapshot(revision);
 for(const account of roster.accounts)account.oidcSubject='subject-'+account.id;
 roster.accounts.push({id:'A001',name:'校内审核',enabled:true,role:'管理端',
  oidcSubject:'subject-A001',oidcPermissions:['knowledge:manage']});
 return roster;
}
function snapshot(revision=2){
 const {accounts,classes,courses}=source();
 return {kind:'snapshot',iss,revision,issuedAt:stamp(),accounts,classes,
  courses:courses.map(({materials,questions,resources,faqs,...section})=>section)};
}
function delta(revision,patch={}){
 return {kind:'delta',iss,revision,baseRevision:revision-1,issuedAt:stamp(),
  accounts:[],classes:[],courses:[],remove:{accounts:[],classes:[],courses:[]},...patch};
}
const deliver=(pool,input)=>applySchoolFeed(pool,iss,input);
const login=(pool,account='S001')=>createSchoolSession(pool,iss,'subject-'+account,3600);
const read=(pool,session)=>readSchoolSession(pool,iss,session.sessionId);
async function setup(t,automatic=true){
 const db=await teachingDatabase(t);
 const {pool}=db;
 await migrate(pool);
 const courseIds=Array.from((await replaceRoster(pool,source())).values());
 if(automatic){
  await configureSchoolSync(pool,iss,policy);
  await deliver(pool,snapshot());
 }
 return {...db,courseIds};
}

test('046 feed handles full and delta roster writes before the academic-year migration',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,46);
 await replaceRoster(pool,source());
 await configureSchoolSync(pool,iss,policy);
 assert.equal((await deliver(pool,snapshot())).revision,2);
 const course=snapshot().courses[0];
 const old={...course,name:'前置版本课程'};
 const accepted=delta(3,{courses:[old]});
 assert.equal((await deliver(pool,accepted)).revision,3);
 const row=()=>pool.query('SELECT name FROM teaching.courses WHERE iss=$1 AND external_id=$2',[iss,course.externalId]).then(r=>r.rows[0].name);
 assert.equal(await row(),old.name);
 await assert.rejects(deliver(pool,delta(4,{courses:[{...old,academicYear:'2026-2027'}]})),status(409));
 assert.equal((await schoolSyncStatus(pool,iss)).revision,3);
 assert.equal(await row(),old.name);
 await migrate(pool);
 assert.equal((await deliver(pool,delta(4,{courses:[{...old,academicYear:'2026-2027'}]}))).revision,4);
 assert.equal((await pool.query('SELECT academic_year FROM teaching.courses WHERE iss=$1 AND external_id=$2',[iss,course.externalId])).rows[0].academic_year,'2026–2027');
});

test('manual school enrollment, exact replay, time window, heartbeat, missed change and stale recovery',async t=>{
 const {pool}=await setup(t,false);
 const mode=async()=>(await schoolSyncStatus(pool,iss)).mode;
 assert.equal(await mode(),'manual');
 assert.equal((await schoolSyncStatus(pool,iss)).remainingMs,null);
 const old=await login(pool);
 await assert.rejects(deliver(pool,snapshot()),status(403));
 await assert.rejects(configureSchoolSync(pool,iss,{...policy,maxAgeSeconds:0}),status(400));
 assert.deepEqual(await configureSchoolSync(pool,iss,policy),{changed:true,revoked:1});
 assert.equal(await mode(),'pending');
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await assert.rejects(read(pool,old),status(401));
 await assert.rejects(deliver(pool,delta(2)),status(409));
 const first={...snapshot(),issuedAt:stamp(-4000)};
 for(const change of [{accounts:[]},{courses:source().courses},{iss:'different'},{classes:undefined}]){
  await assert.rejects(deliver(pool,{...first,...change}),status(400));
 }
 for(const issuedAt of [stamp(-700000),stamp(60000)])await assert.rejects(deliver(pool,{...first,issuedAt}),status(409));
 assert.deepEqual(await deliver(pool,first),{revision:2,replayed:false});
 assert.deepEqual(await deliver(pool,first),{revision:2,replayed:true});
 assert.deepEqual(await configureSchoolSync(pool,iss,policy),{changed:false});
 assert.equal(await mode(),'current');
 const session=await login(pool);
 const heartbeat={kind:'heartbeat',iss,revision:2,issuedAt:stamp(-2000)};
 for(const event of [snapshot(),delta(4),{...delta(3),baseRevision:1},{...heartbeat,revision:3},{...heartbeat,issuedAt:stamp(-5000)}])
  await assert.rejects(deliver(pool,event),status(409));
 await deliver(pool,heartbeat);
 assert.equal((await deliver(pool,heartbeat)).replayed,true);
 assert.equal((await schoolSyncStatus(pool,iss)).verifiedAt.toISOString(),heartbeat.issuedAt);
 await pool.query("UPDATE teaching.school_sync_policy SET verified_at=clock_timestamp()-interval '12 minutes'");
 assert.equal(await mode(),'expired');
 assert.ok((await schoolSyncStatus(pool,iss)).remainingMs<0);
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await assert.rejects(read(pool,session),status(401));
 await assert.rejects(login(pool),status(403));
 await assert.rejects(deliver(pool,{...heartbeat,issuedAt:stamp()}),status(409));
 await assert.rejects(deliver(pool,delta(3)),status(409));
 await deliver(pool,snapshot(5));
 await assert.rejects(read(pool,session),status(401));
 const active=await login(pool);
 await replaceRoster(pool,source(6));
 assert.equal(await mode(),'pending');
 await assert.rejects(deliver(pool,delta(7)),status(409));
 await deliver(pool,snapshot(7));
 await assert.rejects(read(pool,active),status(401));
});

test('source clock reversal and an expiry during import cannot extend old device access',async t=>{
 const {pool}=await setup(t);
 const session=await login(pool);
 // Block an actual write after the transaction has checked the old cursor.
 // Age the cursor in that test transaction instead of relying on sleeps.
 await assert.rejects(contend(pool,'LOCK TABLE teaching.class_members IN SHARE MODE',
  [()=>deliver(pool,delta(3,{classes:snapshot().classes}))],
  client=>client.query("UPDATE teaching.school_sync_policy SET verified_at=clock_timestamp()-interval '12 minutes'")),status(409));
 assert.equal((await schoolSyncStatus(pool,iss)).revision,2);
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await assert.rejects(read(pool,session),status(401));
 await deliver(pool,snapshot(4));
 await assert.rejects(read(pool,session),status(401));
 const next=await login(pool);
 await pool.query("UPDATE teaching.school_sync_policy SET verified_at=clock_timestamp()+interval '3 minutes'");
 assert.equal((await schoolSyncStatus(pool,iss)).mode,'pending');
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await assert.rejects(read(pool,next),status(401));
 await assert.rejects(login(pool),status(403));
});

test('revocation timing follows actual access reductions and ignores heartbeats, retries, grants and failed imports',async t=>{
 const {pool}=await setup(t,false);
 await configureSchoolSync(pool,iss,policy);
 await deliver(pool,{...snapshot(),issuedAt:stamp(-90000)});
 const observer=await pool.connect();
 const report=()=>schoolRevocationStatus(observer,iss);
 try{
  await observer.query(`CREATE ROLE sync_monitor;
   GRANT USAGE ON SCHEMA teaching TO sync_monitor;
   GRANT SELECT(iss,revision) ON teaching.schools TO sync_monitor;
   GRANT SELECT(iss,verified_at,instance_started,relation_oid,database_oid,max_age_seconds)
    ON teaching.school_sync_policy TO sync_monitor;
   GRANT SELECT(iss,event_id,action,revision,occurred_at,affected_count,changes) ON teaching.school_audit TO sync_monitor;
   SET ROLE sync_monitor`);
  const statusRow=await schoolSyncStatus(observer,iss);
  assert.ok(statusRow.ageMs>=90000);
  assert.equal(statusRow.ageMs+statusRow.remainingMs,policy.maxAgeSeconds*1000);
  const empty={observed:0,revokedSessions:0,lastAt:null,worstLagMs:null,latest:null};
  assert.deepEqual(await report(),empty);
  await assert.rejects(schoolRevocationStatus(observer,iss,0),status(400));
  await assert.rejects(observer.query("SELECT account_id FROM teaching.school_audit LIMIT 1"),e=>e.code==='42501');
  await assert.rejects(observer.query('SELECT * FROM teaching.school_sessions LIMIT 1'),e=>e.code==='42501');
  const a=await login(pool),b=await login(pool);
  const disabled={...snapshot().accounts[2],enabled:false};
  const stop=delta(3,{issuedAt:stamp(-60000),accounts:[disabled]});
  await pool.query("ALTER TABLE teaching.school_audit ADD CONSTRAINT block_revocations CHECK (action<>'sync.revoked')");
  await assert.rejects(deliver(pool,stop),e=>e.code==='23514');
  assert.deepEqual(await report(),empty);
  await read(pool,a);
  await pool.query("ALTER TABLE teaching.school_audit DROP CONSTRAINT block_revocations");
  await deliver(pool,stop);
  for(const token of [a,b])await assert.rejects(read(pool,token),status(401));
  const measured=await report();
  assert.equal(measured.observed,1);
  assert.equal(measured.revokedSessions,2);
  assert.deepEqual(measured.latest,{revision:3,issuedAt:stop.issuedAt,recordedAt:measured.lastAt.toISOString(),sessions:2});
  assert.equal(measured.worstLagMs,measured.lastAt.getTime()-Date.parse(stop.issuedAt));
  assert.ok(measured.worstLagMs>=60000);
  assert.deepEqual(await schoolRevocationStatus(observer,'another'),empty);
  assert.equal((await deliver(pool,stop)).replayed,true);
  await deliver(pool,{kind:'heartbeat',issuedAt:stamp(-30000),iss,revision:3});
  await deliver(pool,delta(4,{accounts:[{...disabled,enabled:true}]}));
  assert.deepEqual(await report(),measured);
  const active=await login(pool);
  const withdraw=delta(5,{courses:[{...snapshot().courses[0],linked:false}]});
  await deliver(pool,withdraw);
  assert.deepEqual((await read(pool,active)).courseIds,[]);
  const course=await report();
  assert.equal(course.observed,2);
  assert.equal(course.revokedSessions,2);
  assert.equal(course.worstLagMs,measured.worstLagMs);
  assert.deepEqual(course.latest,{revision:5,issuedAt:withdraw.issuedAt,recordedAt:course.lastAt.toISOString(),sessions:0});
  await pool.query(`INSERT INTO teaching.school_audit (iss,action,affected_count,changes)
   VALUES ($1,'sync.revoked',2,$2)`,[iss,['issued.'+Date.parse(withdraw.issuedAt)]]);
  await assert.rejects(report(),status(409));
 }finally{observer.release(true)}
});

test('directory-only changes preserve teaching content, move members and revoke current teachers and administrators',async t=>{
 const {pool,courseIds:[one,two]}=await setup(t);
 const admin=await login(pool,'A001'),teacher=await login(pool,'T001'),student=await login(pool);
 const bank=async()=>(await pool.query(`SELECT course_id,materials,bank_digest,bank_version,
  (SELECT jsonb_agg(q ORDER BY q.id) FROM teaching.questions q WHERE course_id=c.course_id) AS questions,
  (SELECT jsonb_agg(r ORDER BY r.id) FROM teaching.resources r WHERE course_id=c.course_id) AS resources,
  (SELECT jsonb_agg(f ORDER BY f.id) FROM teaching.faqs f WHERE course_id=c.course_id) AS faqs
  FROM teaching.courses c ORDER BY course_id`)).rows;
 const saved=await bank();
 const {accounts,classes,courses}=snapshot();
 classes[0].studentIds=['S002'];
 classes[1].studentIds.push('S001');
 courses[0].teacherIds=['T002'];
 const a={...accounts.at(-1),oidcPermissions:[]};
 await deliver(pool,delta(3,{accounts:[a],classes,courses:[courses[0]]}));
 assert.deepEqual((await read(pool,student)).courseIds,[two]);
 assert.deepEqual((await read(pool,teacher)).courseIds,[two]);
 await assert.rejects(read(pool,admin),status(401));
 await assert.rejects(deliver(pool,delta(4,{accounts:[accounts.at(-1)]})),status(403));
 await assert.rejects(deliver(pool,delta(4,{accounts:[{...a,id:'A002',oidcSubject:'external'}]})),status(403));
 await assert.rejects(deliver(pool,delta(4,{accounts:[{...accounts.at(-1),enabled:false}]})),status(403));
 const add={...accounts[2],id:'S006',oidcSubject:'new-person'};
 classes[0].studentIds.push(add.id);
 await deliver(pool,delta(4,{accounts:[add],classes:[classes[0]]}));
 await assert.rejects(login(pool,add.id),status(403));
 const extra=await createSchoolSession(pool,iss,add.oidcSubject,3600);
 assert.deepEqual(extra.actor.courseIds,[one]);
 await deliver(pool,delta(5,{remove:{accounts:['S001','T001'],classes:[],courses:[]}}));
 for(const session of [teacher,student])await assert.rejects(read(pool,session),status(401));
 assert.deepEqual((await read(pool,extra)).courseIds,[one]);
 await deliver(pool,delta(6,{accounts:[accounts[2]]}));
 assert.deepEqual((await login(pool)).actor.courseIds,[]);
 assert.deepEqual(await bank(),saved);
 const audit=await readSchoolAudit(pool,iss);
 assert.ok(audit.items.some(e=>e.accountId==='S001'&&e.changes.includes('classes')&&e.revision===3));
 assert.ok(audit.items.some(e=>e.accountId==='S001'&&e.changes.includes('unbound')&&e.revision===5));
 assert.ok(audit.items.some(e=>e.accountId==='A001'&&e.changes.includes('revoke.knowledge:manage')));
 assert.doesNotMatch(JSON.stringify(audit),/subject-|new-person|学生甲|校内审核|第一章|独立测试集/);
 const revoked=snapshot(7);
 delete revoked.accounts.at(-1).oidcSubject;
 delete revoked.accounts.at(-1).oidcPermissions;
 await deliver(pool,revoked);
 await deliver(pool,{...revoked,revision:8,issuedAt:stamp()});
 await assert.rejects(login(pool,'A001'),status(403));
});

test('a conflicting batch or audit failure cannot partially revoke access, commit a cursor, or overwrite a hold',async t=>{
 const {pool}=await setup(t);
 const login1=await login(pool),login2=await login(pool);
 const {accounts,classes,courses}=snapshot(),user=accounts[2];
 const stop={...user,enabled:false};
 const valid=delta(3,{accounts:[stop]});
 const invalid=[
  {...valid,accounts:[stop,stop]},
  {...valid,remove:{accounts:[user.id],classes:[],courses:[]}},
  {...valid,classes:[{...classes[0],teacherIds:[user.id]}]},
  {...valid,courses:[{...courses[0],term:'different'}]},
  {...valid,accounts:[stop,{...accounts[1],oidcSubject:user.oidcSubject}]},
  {...valid,accounts:[{...stop,oidcSubject:'changed'}]}
 ];
 for(const input of invalid){
  await assert.rejects(deliver(pool,input),e=>[400,409].includes(e.status));
  assert.equal((await schoolSyncStatus(pool,iss)).revision,2);
  await read(pool,login1);
 }
 await pool.query("ALTER TABLE teaching.school_audit ADD CONSTRAINT injected_failure CHECK (revision<>3)");
 await assert.rejects(deliver(pool,valid),e=>e.code==='23514');
 await read(pool,login2);
 await pool.query('ALTER TABLE teaching.school_audit DROP CONSTRAINT injected_failure');
 const results=await contend(pool,'LOCK TABLE teaching.schools IN ACCESS EXCLUSIVE MODE',
  [()=>deliver(pool,valid),()=>deliver(pool,valid)]);
 assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
 for(const session of [login1,login2]){
  await assert.rejects(read(pool,session),status(401));
  await assert.rejects(inTransaction(pool,c=>lockSchool(c,session.actor)),status(401));
 }
 assert.equal((await readSchoolAudit(pool,iss)).items.filter(e=>e.action==='roster.delta').length,1);
 await controlSchool(pool,iss,{action:'suspend',scope:'account',accountId:user.id,ticket:'STOP-1'});
 await deliver(pool,snapshot(4));
 await assert.rejects(login(pool),status(403));
});

test('upgrade 023, restore a current sync checkpoint into another database and honor the original rollback manifest',async t=>{
 const {pool,container,connectionString}=await teachingDatabase(t);
 const previous=await installTeachingRelease(t,pool,23);
 const withYear=source();
 withYear.courses[0].academicYear='2026-2027';
 await assert.rejects(replaceRoster(pool,withYear),status(409));
 await replaceRoster(pool,source());
 const baseline=await databaseCheckpoint(pool);
 const run=async(...args)=>{
  const result=await container.exec(args,{env:{PGUSER:container.getUsername()}});
  assert.equal(result.exitCode,0,result.output);
 };
 const copies=[];
 async function restore(db,name){
  await run('pg_dump','-Fc','-f','/tmp/'+name,db);
  await run('createdb','-T','template0',name);
  await run('pg_restore','--exit-on-error','-d',name,'/tmp/'+name);
  const url=new URL(connectionString);
  url.pathname='/'+name;
  const restored=new Pool({connectionString:url.href});
  copies.push(restored);
  return restored;
 }
 try{
  const upgraded=await restore(container.getDatabase(),'p_upgrade');
  await verifyCheckpoint(upgraded,baseline);
  await migrate(upgraded);
  await assert.rejects(verifyTeachingRelease(upgraded,previous),/Rollback/);
  await configureSchoolSync(upgraded,iss,policy);
  await deliver(upgraded,snapshot());
  await login(upgraded);
  const checkpoint=await databaseCheckpoint(upgraded);
  const restored=await restore('p_upgrade','p_restored');
  await verifyCheckpoint(restored,checkpoint);
  assert.equal((await schoolSyncStatus(restored,iss)).mode,'pending');
  assert.equal(await schoolSessionsReady(restored,iss),false);
  await assert.rejects(login(restored),status(403));
  await assert.rejects(deliver(restored,delta(3)),status(409));
  const fresh=snapshot(4);
  fresh.accounts[2].enabled=false;
  await deliver(restored,fresh);
  await assert.rejects(login(restored),status(403));
  await login(restored,'T001');
  await verifyTeachingRelease(pool,previous);
  await verifyCheckpoint(pool,baseline);
 }finally{await Promise.all(copies.map(copy=>copy.end()))}
});

test('retained history cannot prevent two-stage withdrawals or become the next directory baseline',async t=>{
 const {pool}=await setup(t);
 const token=await login(pool,'S003');
 const withdraw=delta(3,{remove:{accounts:[],classes:[],courses:['AI101-C01']}});
 await deliver(pool,withdraw);
 await deliver(pool,delta(4,{remove:{accounts:['S003'],classes:['C01'],courses:[]}}));
 await assert.rejects(read(pool,token),status(401));
 await assert.rejects(deliver(pool,delta(5,{remove:{accounts:[],classes:['C01'],courses:[]}})),status(409));
 await assert.rejects(deliver(pool,delta(5,{remove:{accounts:['S003'],classes:[],courses:[]}})),status(409));
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM teaching.courses WHERE external_id='AI101-C01' AND NOT linked")).rows[0].n,1);
 await deliver(pool,snapshot(6));
 assert.equal((await login(pool,'S003')).actor.courseIds.length,1);
});

test('an equivalent order of members or teachers never advances a pending grade publication scope',async t=>{
 const {pool}=await setup(t,false);
 const data=snapshot();
 data.classes[0].teacherIds.reverse();
 data.classes[0].studentIds.reverse();
 data.courses[0].teacherIds.reverse();
 await configureSchoolSync(pool,iss,policy);
 await deliver(pool,data);
 const versions=async()=>(await pool.query('SELECT course_id,roster_version,bank_version FROM teaching.courses ORDER BY course_id')).rows;
 const initial=await versions();
 await deliver(pool,delta(3,{courses:[snapshot().courses[0]]}));
 assert.deepEqual(await versions(),initial);
 const unlink={...data.courses[0],linked:false};
 await deliver(pool,delta(4,{courses:[unlink]}));
 const events=await readSchoolAudit(pool,iss,{accountId:'S001'});
 assert.ok(events.items.some(e=>e.revision===4&&e.changes.includes('courses')));
});
