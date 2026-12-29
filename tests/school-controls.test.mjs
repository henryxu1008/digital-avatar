import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {Pool} from 'pg';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {inTransaction,lockSchool,migrate,teachingDatabaseReady} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession,readSchoolSession,revokeSchoolSessions,schoolSessionsReady} from '../server/teaching/school-sessions.ts';
import {auditSchool,auditSchoolBatch,controlSchool,readSchoolAudit,readSchoolHolds} from '../server/teaching/school-controls.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {contend,installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';

const status=n=>error=>error.status===n;
const code=n=>error=>error.code===n;
const iss=teachingSnapshot().iss,other='https://other-school.test';
const student={scope:'account',accountId:'S001',action:'suspend',ticket:'INC-1'};
const school={scope:'school',action:'suspend',ticket:'INC-2'};
const resume=hold=>({...hold,action:'resume',ticket:'FIX-'+hold.ticket,expectedTicket:hold.ticket});
function roster(revision=1){
 const data=teachingSnapshot(revision);
 data.accounts[0].oidcSubject='teacher-identity';
 data.accounts[2].oidcSubject='student-identity';
 return data;
}

test('emergency and reader grants are independent, scoped holds survive roster changes and cannot restore old sessions',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,23);
 await replaceRoster(pool,roster());
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await migrate(pool);
 await replaceRoster(pool,{...roster(),iss:other});
 const url=new URL(connectionString);
 url.username='incident_on_call';
 url.password=randomUUID();
 await pool.query("CREATE ROLE incident_on_call LOGIN PASSWORD '"+url.password+"';"+
  ' GRANT USAGE ON SCHEMA teaching TO incident_on_call;');
 const duty=new Pool({connectionString:url.href});
 const apply=command=>controlSchool(duty,iss,command);
 const login=(sub='student-identity',source=iss)=>createSchoolSession(pool,source,sub,3600);
 const read=({sessionId})=>readSchoolSession(pool,iss,sessionId);
 try{
  await assert.rejects(apply(student),status(403));
  await pool.query('GRANT EXECUTE ON FUNCTION teaching.control_school(text,text,boolean,text,text) TO incident_on_call');
  for(const bad of [{...student,accountId:undefined},{...student,scope:'school'},{...student,ticket:'name here'},
     {...school,action:'resume'},{...school,accountId:''},{...student,reason:'email'}]){
   await assert.rejects(apply(bad),status(400));
  }
  await assert.rejects(apply({...student,accountId:'unknown'}),status(404));
  const first=await login(),second=await login(),teacher=await login('teacher-identity'),foreign=await login('student-identity',other);
  await assert.rejects(inTransaction(pool,c=>auditSchool(c,iss,{action:'emergency.suspend',
   accountId:student.accountId,ticket:student.ticket})),code('42501'));
  assert.deepEqual(await apply(student),{changed:true,active:true,revoked:2});
  assert.deepEqual(await apply(student),{changed:false,active:true,revoked:0});
  await assert.rejects(read(first),status(401));
  await assert.rejects(read(second),status(401));
  await assert.rejects(inTransaction(pool,c=>lockSchool(c,first.actor)),status(401));
  await assert.rejects(login(),status(403));
  assert.equal((await read(teacher)).sub,'T001');
  assert.equal(await schoolSessionsReady(pool,iss),true);
  await replaceRoster(pool,roster(2));
  await assert.rejects(login(),status(403));
  assert.deepEqual(await apply(school),{changed:true,active:true,revoked:1});
  await assert.rejects(read(teacher),status(401));
  await assert.rejects(login('teacher-identity'),status(403));
  assert.equal(await schoolSessionsReady(pool,iss),false);
  assert.equal((await readSchoolSession(pool,other,foreign.sessionId)).sub,'S001');
  await assert.rejects(readSchoolAudit(duty,iss),code('42501'));
  await assert.rejects(readSchoolHolds(duty,iss),code('42501'));
  await assert.rejects(duty.query('SELECT * FROM teaching.accounts'),code('42501'));
  const page=await readSchoolHolds(pool,iss,{limit:1});
  assert.equal(page.items[0].scope,'school');
  assert.equal(page.after,'');
  const next=await readSchoolHolds(pool,iss,{limit:1,after:page.after});
  assert.equal(next.items[0].accountId,'S001');
  assert.equal(next.after,null);
  assert.deepEqual(await apply(resume(school)),{changed:true,active:false,revoked:0});
  assert.equal(await schoolSessionsReady(pool,iss),true);
  await assert.rejects(login(),status(403));
  await assert.rejects(read(teacher),status(401));
  await apply(resume(student));
  await assert.rejects(read(first),status(401));
  await assert.rejects(apply(student),status(409));
  await login();
  const later={...student,ticket:'INC-3'};
  assert.equal((await apply(later)).revoked,1);
  await assert.rejects(apply(resume(student)),status(409));
  await assert.rejects(login(),status(403));
  const disabled=roster(3);
  disabled.accounts[2].enabled=false;
  await replaceRoster(pool,disabled);
  await apply(resume(later));
  await assert.rejects(login(),status(403));
  await replaceRoster(pool,roster(4));
  await login();
  const {items}=await readSchoolAudit(pool,iss);
  const holds=items.filter(r=>r.action==='emergency.suspend');
  assert.deepEqual(holds.map(r=>r.ticket),['INC-3','INC-2','INC-1']);
  assert.deepEqual(holds.map(r=>r.count),[1,1,2]);
  assert.ok(holds.every(r=>r.actor==='incident_on_call'));
  assert.equal((await readSchoolHolds(pool,iss)).items.length,0);
  await pool.query('REVOKE EXECUTE ON FUNCTION teaching.control_school(text,text,boolean,text,text) FROM incident_on_call');
  await assert.rejects(apply(later),status(403));
 }finally{await duty.end()}
});

test('school audit is append-only, transaction-bound and paged by issuer and account without subject or secret fields',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 await replaceRoster(pool,roster());
 const entry={accountId:'S001',action:'identity.updated',revision:2,changes:['role','class']};
 await assert.rejects(inTransaction(pool,async client=>{
  await auditSchool(client,iss,{...entry,ticket:'ROLLBACK'});
  throw Error('rollback');
 }),/rollback/);
 for(const bad of [{...entry,subject:'name'},{...entry,changes:['role','raw text']}])
  await assert.rejects(inTransaction(pool,c=>auditSchool(c,iss,bad)),status(400));
 await inTransaction(pool,c=>auditSchoolBatch(c,iss,[entry,{...entry,accountId:'T001'}]));
 await createSchoolSession(pool,iss,'student-identity',3600);
 await revokeSchoolSessions(pool,iss,'S001');
 const page=await readSchoolAudit(pool,iss,{accountId:'S001',limit:1});
 assert.equal(page.items[0].action,'session.revoke');
 assert.equal(page.items[0].count,1);
 assert.equal(typeof page.before,'string');
 const next=await readSchoolAudit(pool,iss,{before:page.before,accountId:'S001',limit:1});
 assert.deepEqual(next.items[0].changes,['role','class']);
 assert.equal((await readSchoolAudit(pool,other)).items.length,0);
 const {items}=await readSchoolAudit(pool,iss);
 assert.doesNotMatch(JSON.stringify(items),/ROLLBACK|student-identity|学生甲|teacher-identity/);
 for(const bad of [{limit:0},{limit:201},{before:'-1'},{before:'9223372036854775808'}])
  await assert.rejects(readSchoolAudit(pool,iss,bad),status(400));
 await pool.query(`INSERT INTO teaching.school_audit (iss,actor,action,occurred_at)
  VALUES ($1,'forged','identity.changed','1999-01-01')`,[iss]);
 const [row]=(await readSchoolAudit(pool,iss)).items;
 assert.notEqual(row.actor,'forged');
 assert.ok(row.occurredAt.getUTCFullYear()>1999);
 for(const sql of ['DELETE FROM teaching.school_audit','TRUNCATE teaching.school_audit',
   'UPDATE teaching.school_audit SET revision=2','DELETE FROM teaching.school_holds','TRUNCATE teaching.school_holds'])
  await assert.rejects(pool.query(sql),code('55000'));
});

test('concurrent hold blocks sign-in and a stale sync policy prevents both login and late write admission',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 await replaceRoster(pool,roster());
 const login=()=>createSchoolSession(pool,iss,'student-identity',3600);
 const [,issued]=await contend(pool,'LOCK TABLE teaching.schools IN ACCESS EXCLUSIVE MODE',[
  ()=>controlSchool(pool,iss,student),()=>login().catch(error=>error.status)
 ]);
 if(issued!==403)await assert.rejects(readSchoolSession(pool,iss,issued.sessionId),status(401));
 await controlSchool(pool,iss,resume(student));
 const prior=await login();
 await pool.query('INSERT INTO teaching.school_sync_policy(iss,max_age_seconds) VALUES ($1,60)',[iss]);
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await assert.rejects(login(),status(403));
 await pool.query(`UPDATE teaching.school_sync_policy SET verified_at=clock_timestamp(),last_digest=$2
  WHERE iss=$1`,[iss,'0'.repeat(64)]);
 await assert.rejects(login(),status(403));
 await pool.query(`UPDATE teaching.school_sync_policy SET instance_started=pg_postmaster_start_time(),
  relation_oid='teaching.school_sync_policy'::regclass::oid,
  database_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) WHERE iss=$1`,[iss]);
 assert.equal(await schoolSessionsReady(pool,iss),true);
 await pool.query(`UPDATE teaching.school_sync_policy SET verified_at=clock_timestamp()-interval '1 minute'
  WHERE iss=$1`,[iss]);
 await assert.rejects(readSchoolSession(pool,iss,prior.sessionId),status(401));
 await assert.rejects(inTransaction(pool,c=>lockSchool(c,prior.actor)),status(401));
 await assert.rejects(login(),status(403));
 assert.equal(await schoolSessionsReady(pool,iss),false);
});

test('school operations CLI works during an IdP outage using only public site fields and independent database grants',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const site={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'pilot-a',SKILL_SESSION_ISSUER:iss,
  PLATFORM_ORIGIN:'https://pilot-a.test',PILOT_OPENAI_PROJECT_ID:'proj_school_a'};
 await migrate(pool);
 await initializePilotDatabase({...site,SCHOOL_OIDC_ISSUER:'https://offline.invalid',
  SCHOOL_OIDC_CLIENT_ID:'campus',SCHOOL_OIDC_CLIENT_SECRET:randomUUID(),PILOT_BINDING_KEY:randomUUID(),
  SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),SKILL_SESSION_AUDIENCE:'test'},pool);
 await replaceRoster(pool,roster());
 const operator=new URL(connectionString),reader=new URL(connectionString);
 operator.username='on_call';operator.password=randomUUID();
 reader.username='history_reader';reader.password=randomUUID();
 await pool.query(`CREATE ROLE on_call LOGIN PASSWORD '${operator.password}';
  CREATE ROLE history_reader LOGIN PASSWORD '${reader.password}';
  GRANT USAGE ON SCHEMA teaching,pilot TO history_reader,on_call;
  GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO history_reader,on_call;
  GRANT SELECT ON teaching.school_audit,teaching.school_holds TO history_reader;
  GRANT EXECUTE ON FUNCTION teaching.control_school(text,text,boolean,text,text) TO on_call;`);
 const invoke=async(user,command,body,overrides={})=>{
  const args=['--experimental-strip-types','server/teaching/manage.ts',command];
  const file=join(tmpdir(),'school-command-'+randomUUID()+'.json');
  if(body){
   await writeFile(file,JSON.stringify(body),{flag:'wx',mode:0o600});
   args.push(file);
  }
  try{
   const env={...site,TEACHING_DATABASE_URL:user.href,...overrides};
   const result=await promisify(execFile)(process.execPath,args,{env});
   assert.ok(!result.stdout.includes(user.password));
   return JSON.parse(result.stdout);
  }finally{if(body)await unlink(file)}
 };
 const failed=error=>error.code===1&&!error.stderr.includes(operator.password)&&!error.stderr.includes(reader.password);
 await assert.rejects(invoke(operator,'school-control',student,{PILOT_SCHOOL_ID:'wrong-school'}),failed);
 await assert.rejects(invoke(reader,'school-control',student),failed);
 await assert.rejects(invoke(new URL(connectionString),'school-control',student),failed);
 const current=await createSchoolSession(pool,iss,'student-identity',3600);
 const active=await invoke(operator,'school-control',student);
 assert.equal(active.revoked,1);
 await assert.rejects(readSchoolSession(pool,iss,current.sessionId),status(401));
 const held=await invoke(reader,'school-holds');
 assert.equal(held.items[0].ticket,student.ticket);
 const audit=await invoke(reader,'school-audit',{accountId:'S001',limit:1});
 assert.equal(audit.items[0].actor,'on_call');
 assert.equal((await invoke(operator,'school-control',resume(student))).active,false);
});

test('privileged routine grants survive restore, reject absent ACLs and track only the approved named operators',async t=>{
 const {pool,connectionString,container}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,23);
 await replaceRoster(pool,roster());
 await verifyCheckpoint(pool,await databaseCheckpoint(pool));
 await migrate(pool);
 const target='teaching.control_school(text,text,boolean,text,text)';
 await pool.query('CREATE ROLE response_team NOLOGIN; GRANT EXECUTE ON FUNCTION '+target+' TO response_team');
 assert.equal(await teachingDatabaseReady(pool,iss,false),true);
 const state=await databaseCheckpoint(pool);
 await pool.query('REVOKE EXECUTE ON FUNCTION '+target+' FROM response_team');
 await assert.rejects(verifyCheckpoint(pool,state),/checkpoint mismatch/);
 await pool.query('GRANT EXECUTE ON FUNCTION '+target+' TO response_team');
 await verifyCheckpoint(pool,state);
 const run=async(...args)=>{
  const result=await container.exec(args,{env:{PGUSER:container.getUsername()}});
  assert.equal(result.exitCode,0,result.output);
 };
 await run('pg_dump','-Fc','-f','/tmp/controls.dump',container.getDatabase());
 await run('createdb','-T','template0','missing_acl');
 await run('pg_restore','--exit-on-error','--no-acl','-d','missing_acl','/tmp/controls.dump');
 const url=new URL(connectionString);
 url.pathname='/missing_acl';
 const restored=new Pool({connectionString:url.href});
 try{
  await assert.rejects(verifyCheckpoint(restored,state),/Unsafe PUBLIC/);
  await assert.rejects(teachingDatabaseReady(restored,iss,false),/Unsafe PUBLIC/);
  await assert.rejects(migrate(restored),/Unsafe PUBLIC/);
 }finally{await restored.end()}
 await pool.query('GRANT EXECUTE ON FUNCTION teaching.model_permit(uuid) TO PUBLIC');
 await assert.rejects(teachingDatabaseReady(pool,iss,false),/Unsafe PUBLIC/);
});
