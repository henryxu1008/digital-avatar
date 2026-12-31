import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {Pool} from 'pg';
import {teachingBase} from '../shared/request-limits.mjs';
import {libraryPath} from '../shared/library-api.ts';
import {inSchoolRequest} from '../server/school-request.mjs';
import {authenticate} from '../server/skill-gateway.mjs';
import {createTeachingApp} from '../server/teaching/api.ts';
import {migrate} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession,readSchoolSession,endSchoolSession,revokeSchoolSessions,
 purgeSchoolSessions,schoolSessionsReady} from '../server/teaching/school-sessions.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {contend,installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';

const status=code=>error=>error.status===code;
const iss=teachingSnapshot().iss,other='https://second.test';
const experiments=['experiments:manage','experiments:finalize'];
function school(revision=1){
 const data=teachingSnapshot(revision);
 data.accounts[0].oidcSubject='Teacher';
 data.accounts[2].oidcSubject='Student';
 data.accounts[3].oidcSubject='student';
 data.accounts.push({id:'A001',role:'管理端',enabled:true,name:'审核员',oidcSubject:'Reviewer'});
 return data;
}

test('upgrade keeps ordinary accounts unbound, locks each subject to one school account and authorizes current courses',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,22);
 const before=await replaceRoster(pool,teachingSnapshot());
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await assert.rejects(replaceRoster(pool,school(2)),status(409));
 await migrate(pool);
 assert.deepEqual(await replaceRoster(pool,teachingSnapshot()),before);
 assert.equal(await schoolSessionsReady(pool,iss),false);
 const login=(subject,ttl=900)=>createSchoolSession(pool,iss,subject,ttl);
 await assert.rejects(login('S001'),status(403));
 for(const subject of ['',null,'a'.repeat(256),'bad\0subject','\t']){
  const bad=school(2);
  bad.accounts[2].oidcSubject=subject;
  await assert.rejects(replaceRoster(pool,bad),status(400));
 }
 const duplicate=school(2);
 duplicate.accounts[2].oidcSubject='Teacher';
 await assert.rejects(replaceRoster(pool,duplicate),status(400));
 const [first,second]=(await replaceRoster(pool,school(2))).values();
 assert.equal(await schoolSessionsReady(pool,iss),true);
 await pool.query('ALTER TABLE teaching.school_sessions DISABLE TRIGGER session_change');
 assert.equal(await schoolSessionsReady(pool,iss),false);
 await pool.query('ALTER TABLE teaching.school_sessions ENABLE TRIGGER session_change');
 assert.equal(await schoolSessionsReady(pool,iss),true);
 assert.equal(await schoolSessionsReady(pool,other),false);
 for(const ttl of [0,-1,1.5,86401])await assert.rejects(login('Student',ttl),status(400));
 for(const subject of ['S001','STUDENT',' Student','Reviewer'])await assert.rejects(login(subject),status(403));
 const student=await login('Student'),teacher=await login('Teacher');
 const get=token=>readSchoolSession(pool,iss,token);
 assert.equal(student.actor.sub,'S001');
 assert.deepEqual(student.actor.courseIds,[first]);
 assert.deepEqual(teacher.actor.courseIds,[first,second]);
 assert.equal((await login('student')).actor.sub,'S002');
 const changed=school(3);
 changed.accounts[2].name='同学甲';
 changed.classes[0].studentIds=['S002'];
 changed.classes[1].studentIds.push('S001');
 changed.courses[0].teacherIds=['T002'];
 changed.classes[1].teacherIds=[];
 await replaceRoster(pool,changed);
 assert.deepEqual(await get(student.sessionId),{...student.actor,courseIds:[second],name:'同学甲'});
 assert.deepEqual((await get(teacher.sessionId)).courseIds,[]);
 const disabled=school(4);
 disabled.accounts[2].enabled=false;
 disabled.courses[1].questions[0].question='不更新版本导致整批失败';
 await assert.rejects(replaceRoster(pool,disabled),status(409));
 assert.deepEqual((await get(student.sessionId)).courseIds,[second]);
 await replaceRoster(pool,school(4));
 for(const [n,kind] of ['disable','remove','unbind','role'].entries()){
  const old=await login('Student');
  const data=school(5+n*2);
  if(kind==='disable')data.accounts[2].enabled=false;
  if(kind==='unbind')delete data.accounts[2].oidcSubject;
  if(kind==='remove'||kind==='role'){
   data.classes[0].studentIds=['S002'];
   if(kind==='remove')data.accounts.splice(2,1);
   else data.accounts[2].role='教师端';
  }
  await replaceRoster(pool,data);
  await assert.rejects(get(old.sessionId),status(401));
  if(kind!=='role')await assert.rejects(login('Student'),status(403));
  if(kind==='remove'){
   const stolen=school(data.revision+1);
   delete stolen.accounts[2].oidcSubject;
   stolen.accounts[4].oidcSubject='Student';
   await assert.rejects(replaceRoster(pool,stolen),status(409));
   const recycled=school(data.revision+1);
   recycled.accounts[2].oidcSubject='new-owner';
   await assert.rejects(replaceRoster(pool,recycled),status(409));
  }
  await replaceRoster(pool,school(data.revision+1));
  await assert.rejects(get(old.sessionId),status(401));
 }
 assert.equal((await get(teacher.sessionId)).role,'教师端');
 await pool.query('ALTER TABLE teaching.school_sessions RENAME TO missing_sessions');
 await assert.rejects(replaceRoster(pool,teachingSnapshot(99)),status(409));
});

test('administrator authority is explicit, paired and withdrawn atomically on change',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const apply=(revision,permissions,index=-1)=>{
  const data=school(revision);
  data.accounts.at(index).oidcPermissions=permissions;
  return replaceRoster(pool,data);
 };
 for(const values of [['memory:use'],['nonexistent:permission'],['experiments:manage'],['experiments:finalize'],['knowledge:manage','knowledge:manage']])
  await assert.rejects(apply(1,values),status(400));
 await assert.rejects(apply(1,experiments,0),status(400));
 const all=await apply(1,experiments);
 const login=()=>createSchoolSession(pool,iss,'Reviewer',3600);
 const a=await login();
 assert.deepEqual(a.actor.courseIds,[...all.values()]);
 await apply(2,[...experiments].reverse());
 assert.deepEqual(await readSchoolSession(pool,iss,a.sessionId),a.actor);
 await apply(3,['knowledge:manage']);
 await assert.rejects(readSchoolSession(pool,iss,a.sessionId),status(401));
 const b=await login();
 assert.deepEqual(b.actor.courseIds,[]);
 assert.deepEqual(b.actor.permissions,['knowledge:manage']);
 await apply(4,[]);
 await assert.rejects(login(),status(403));
 await apply(5,['knowledge:manage']);
 await assert.rejects(readSchoolSession(pool,iss,b.sessionId),status(401));
 const knowledge=await login();
 await apply(6,['skills:manage']);
 await assert.rejects(readSchoolSession(pool,iss,knowledge.sessionId),status(401));
 const skills=await login();
 assert.deepEqual(skills.actor.courseIds,[]);
 assert.deepEqual(skills.actor.permissions,['skills:manage']);
});

test('multiple devices, absolute expiry, issuer scope, logout, revocation and cleanup use the runtime grants',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await replaceRoster(pool,school());
 await replaceRoster(pool,{...school(),iss:other});
 const loginRole=new URL(connectionString);
 loginRole.username='login_runtime';
 loginRole.password=randomUUID();
 await pool.query("CREATE ROLE login_runtime LOGIN PASSWORD '"+loginRole.password+"';"
  +' GRANT USAGE ON SCHEMA teaching TO login_runtime;'
  +' GRANT SELECT ON ALL TABLES IN SCHEMA teaching TO login_runtime;'
  +' GRANT UPDATE(revision) ON teaching.schools TO login_runtime;'
  +' GRANT INSERT ON teaching.school_sessions TO login_runtime');
 const db=new Pool({connectionString:loginRole.href});
 try{
  assert.equal(await schoolSessionsReady(db,iss),false);
  await pool.query('GRANT DELETE ON teaching.school_sessions TO login_runtime');
  await pool.query(`REVOKE SELECT ON teaching.school_audit,teaching.school_holds,teaching.school_sync_policy FROM login_runtime;
   GRANT SELECT(iss,target,active) ON teaching.school_holds TO login_runtime;
   GRANT SELECT(iss,verified_at,instance_started,relation_oid,max_age_seconds) ON teaching.school_sync_policy TO login_runtime`);
  assert.equal(await schoolSessionsReady(db,iss),false);
  await pool.query('GRANT SELECT(database_oid) ON teaching.school_sync_policy TO login_runtime');
  assert.equal(await schoolSessionsReady(db,iss),true);
  const login=(school=iss)=>createSchoolSession(db,school,'Student',3600);
  const [a,b,foreign]=await Promise.all([login(),login(),login(other)]);
  assert.match(a.sessionId,/^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.sessionId,b.sessionId);
  const {rows}=await pool.query('SELECT session_digest FROM teaching.school_sessions WHERE iss=$1',[iss]);
  assert.equal(rows.length,2);
  const hash=createHash('sha256').update(a.sessionId).digest();
  assert.ok(rows.some(row=>row.session_digest.equals(hash)));
  const get=token=>readSchoolSession(db,iss,token);
  await assert.rejects(get(undefined),status(401));
  await assert.rejects(get(foreign.sessionId),status(401));
  assert.equal(await endSchoolSession(db,other,a.sessionId,true),false);
  await pool.query("UPDATE teaching.school_sessions SET expires_at=now()-interval '1 second' WHERE session_digest=$1",[hash]);
  await assert.rejects(get(a.sessionId),status(401));
  assert.equal(await endSchoolSession(db,iss,a.sessionId,true),false);
  assert.equal(await purgeSchoolSessions(db,iss),1);
  assert.deepEqual(await get(b.sessionId),b.actor);
  const c=await login();
  assert.equal(await endSchoolSession(db,iss,c.sessionId),true);
  assert.equal(await endSchoolSession(db,iss,c.sessionId),false);
  await assert.rejects(get(c.sessionId),status(401));
  const d=await login();
  assert.equal(await endSchoolSession(db,iss,d.sessionId,true),true);
  for(const s of [b,d])await assert.rejects(get(s.sessionId),status(401));
  await Promise.all([login(),login()]);
  await assert.rejects(revokeSchoolSessions(db,iss,'S001'),e=>e.code==='42501');
  assert.equal(await revokeSchoolSessions(pool,iss,'S001'),2);
  assert.deepEqual(await readSchoolSession(db,other,foreign.sessionId),foreign.actor);
  const stale=await login();
  await pool.query('UPDATE teaching.school_sessions SET relation_oid=0 WHERE iss=$1',[iss]);
  await assert.rejects(get(stale.sessionId),status(401));
  assert.equal(await purgeSchoolSessions(db,iss),1);
 }finally{await db.end()}
});

test('teaching writes recheck a session revoked while the HTTP body is still arriving',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const apply=(revision,permissions=['knowledge:manage'],unbind=false)=>{
  const data=school(revision);
  data.accounts.at(-1).oidcPermissions=permissions;
  if(unbind)delete data.accounts[0].oidcSubject;
  return replaceRoster(pool,data);
 };
 const [courseId]=(await apply(1)).values();
 const login=async subject=>(await createSchoolSession(pool,iss,subject,3600)).sessionId;
 const env={SCHOOL_OIDC_ISSUER:'https://id.school.test'};
 const rejected=[];
 // Pass the exact principal through the production request context, gateway
 // authentication and Hono. Hold JSON until the second transaction commits.
 async function send(id,path,data,withdraw){
  const actor=await readSchoolSession(pool,iss,id);
  assert.deepEqual(Object.keys(actor).sort(),['courseIds','exp','iss','name','permissions','role','sub']);
  const entered=Promise.withResolvers(),key=randomUUID();
  const app=createTeachingApp(pool,req=>{
   const admitted=authenticate(req,env);
   entered.resolve(true);
   return admitted;
  },iss);
  let stream;
  const headers={origin:iss,'X-Teaching-Actor':encodeURIComponent(JSON.stringify([iss,actor.sub,actor.role]))};
  const options=data?{method:'POST',duplex:'half',body:new ReadableStream({start(controller){stream=controller}}),
   headers:{...headers,'content-type':'application/json','idempotency-key':key}}:{headers};
  const pending=inSchoolRequest(env,actor,()=>app.request(teachingBase+path,options));
  assert.equal(await Promise.race([entered.promise,pending.then(()=>false)]),true);
  if(withdraw){await withdraw();rejected.push(key)}
  if(stream){stream.enqueue(new TextEncoder().encode(JSON.stringify(data)));stream.close()}
  const response=await pending;
  assert.equal(response.status,withdraw?401:200,path);
  return response.json();
 }
 const first=await login('Teacher'),second=await login('Teacher'),student=await login('Student');
 await send(first,'/assignment-batches',{title:'批阅权限复核',
  targets:[{courseId,rosterVersion:1,bankVersion:1}],
  questions:[{question:'请作答',type:'简答题',max:100,referenceAnswer:'参考'}]});
 const list=await send(student,'/courses/'+courseId+'/works');
 const path='/works/'+list.items[0].id,initial=await send(student,path);
 const item=initial.items[0].id;
 const submitted=await send(student,path+'/submissions',{expectedRevision:initial.revision,answers:{[item]:'作答'}});
 const grade={expectedRevision:submitted.targets[0].revision,comment:'重新审核',grades:{
  [item]:{awarded:85,comment:'通过',releaseAnswer:false},
 }};
 await send(first,path+'/grades',grade,()=>endSchoolSession(pool,iss,first));
 const third=await login('Teacher');
 await send(second,path+'/grades',grade,()=>endSchoolSession(pool,iss,third,true));
 await send(await login('Teacher'),path+'/grades',grade,()=>apply(2,['knowledge:manage'],true));
 const library={scope:'official',name:'校内资料',intro:'',entries:[],entities:[],relations:[],
  enabled:true,visibility:'internal',expectedRevision:0};
 await send(await login('Reviewer'),libraryPath,library,()=>apply(3,experiments));
 const {rows:[counts]}=await pool.query(`SELECT
  (SELECT count(*)::int FROM teaching.receipts WHERE request_id::text=ANY($1::text[])) AS receipts,
  (SELECT count(*)::int FROM teaching.events WHERE request_id::text=ANY($1::text[])) AS events,
  (SELECT count(*)::int FROM teaching.library_receipts WHERE request_id::text=ANY($1::text[])) AS libraries`,[rejected]);
 assert.deepEqual(counts,{receipts:0,events:0,libraries:0});
 const teacher=await login('Teacher');
 assert.equal((await send(teacher,path)).status,'待批阅');
 await send(teacher,path+'/grades',grade);
 assert.equal((await send(teacher,path)).score,85);
 await apply(4);
 await send(await login('Reviewer'),libraryPath,library);
});

test('a roster revocation and new sign-in serialize on the school lock without reviving sessions',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 await replaceRoster(pool,school());
 const login=()=>createSchoolSession(pool,iss,'Student',3600);
 const first=await login();
 const next=school(2);
 next.accounts[2].enabled=false;
 const [,result]=await contend(pool,'LOCK TABLE teaching.schools IN ACCESS EXCLUSIVE MODE',[
  ()=>replaceRoster(pool,next),()=>login().catch(error=>error.status)
 ]);
 if(result!==403)await assert.rejects(readSchoolSession(pool,iss,result.sessionId),status(401));
 await replaceRoster(pool,school(3));
 await assert.rejects(readSchoolSession(pool,iss,first.sessionId),status(401));
});

test('a restored database matches its checkpoint but cannot revive an old browser session',async t=>{
 const {pool,container,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await replaceRoster(pool,school());
 const {sessionId}=await createSchoolSession(pool,iss,'Student',3600);
 const state=await databaseCheckpoint(pool);
 async function run(...command){
  const result=await container.exec(command,{env:{PGUSER:container.getUsername()}});
  assert.equal(result.exitCode,0,result.output);
 }
 await run('pg_dump','-Fc','-f','/tmp/login.dump',container.getDatabase());
 assert.equal(await endSchoolSession(pool,iss,sessionId),true);
 await run('createdb','-T','template0','restored');
 await run('pg_restore','--exit-on-error','-d','restored','/tmp/login.dump');
 const url=new URL(connectionString);
 url.pathname='/restored';
 const restored=new Pool({connectionString:url.href});
 try{
  await verifyCheckpoint(restored,state);
  await assert.rejects(readSchoolSession(restored,iss,sessionId),status(401));
  assert.equal(await purgeSchoolSessions(restored,iss),1);
  const fresh=await createSchoolSession(restored,iss,'Student',3600);
  assert.equal((await readSchoolSession(restored,iss,fresh.sessionId)).sub,'S001');
 }finally{await restored.end()}
});
