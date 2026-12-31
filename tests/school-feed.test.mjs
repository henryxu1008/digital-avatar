import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {web} from './deployment-fixture.mjs';
import {listenLoopback,schoolCertificate,schoolTLS} from './oidc-fixture.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {runSchoolFeed,schoolFeedStatus} from '../server/teaching/school-feed.ts';
import {createSchoolSession,readSchoolSession} from '../server/teaching/school-sessions.ts';

async function setup(t,configured=true){
 const dir=await mkdtemp(join(tmpdir(),'school-feed-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const {pool,connectionString}=await teachingDatabase(t);
 const baseline=teachingSnapshot();
 const {iss,accounts,classes}=baseline;
 for(const account of accounts)account.oidcSubject=randomUUID();
 const identity={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'north',SKILL_SESSION_ISSUER:iss,PLATFORM_ORIGIN:web.PLATFORM_ORIGIN};
 await migrate(pool);
 await initializePilotDatabase({...web,...identity,TEACHING_DATABASE_URL:connectionString,
  PILOT_BINDING_KEY:randomUUID(),SCHOOL_OIDC_ISSUER:'https://school-id.example/realm',
  SCHOOL_OIDC_CLIENT_ID:'campus',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()},pool);
 await replaceRoster(pool,baseline);
 if(configured)await pool.query('INSERT INTO teaching.school_sync_policy(iss,max_age_seconds) VALUES ($1,600)',[iss]);
 const snapshot={kind:'snapshot',iss,revision:2,issuedAt:new Date().toISOString(),accounts,classes,
  courses:baseline.courses.map(({questions,materials,resources,faqs,...section})=>section)};
 return {snapshot,dir,pool,connectionString,identity,status:()=>schoolFeedStatus(pool,iss)};
}

test('scheduled file import rejects partial data, keeps a durable incident and retries failed notifications',async t=>{
 const {snapshot,dir,pool,identity,status}=await setup(t);
 const file=join(dir,'private.json'),hook='https://alert.invalid/'+randomUUID();
 const env={...identity,SCHOOL_FEED_FILE:file,SCHOOL_FEED_WEBHOOK:hook};
 const output=[],events=[];
 let accepted=false;
 t.mock.method(console,'error',line=>output.push(line));
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  events.push({target:String(url)===hook,redirect:options.redirect,event:JSON.parse(options.body),headers:options.headers});
  if(!accepted)throw Error(hook);
  return new Response(null,{status:204});
 });
 const run=(patch={})=>runSchoolFeed(pool,{...env,...patch});
 const failed=async(reason,patch)=>{
  await assert.rejects(run(patch),/^Error: School sync failed\./);
  const row=await status();
  assert.equal(row.running,false);
  assert.equal(row.error_code,reason);
 };
 assert.equal(await status(),null);
 await failed('source');
 assert.equal((await status()).alert_state,'failed');
 await writeFile(file,'{"name":"学生甲"');
 await failed('payload');
 await writeFile(file,Buffer.from([0xff]));
 await failed('payload');
 await writeFile(file,Buffer.alloc(8*1024*1024+1));
 await failed('source');
 await failed('configuration',{SCHOOL_FEED_FILE:'relative.json'});
 await failed('configuration',{SCHOOL_FEED_URL:'https://school.invalid/data',SCHOOL_FEED_TOKEN:'token'});
 await failed('configuration',{SCHOOL_FEED_FILE:'',SCHOOL_FEED_URL:'http://school.invalid/data',SCHOOL_FEED_TOKEN:'token'});
 assert.equal(events.length,1);
 assert.equal((await status()).failures,7);
 const age=minutes=>pool.query("UPDATE teaching.school_feed SET last_alert_at=clock_timestamp()-$1*interval '1 minute'",[minutes]);
 accepted=true;
 await age(6);
 await writeFile(file,JSON.stringify({...snapshot,iss:'https://other.invalid'}));
 await failed('rejected');
 assert.equal((await status()).alert_state,'sent');
 assert.equal(events.length,2);
 assert.equal((await status()).last_success_at,null);
 await age(6);
 await failed('rejected');
 assert.equal(events.length,2);
 await age(16);
 await failed('rejected');
 assert.equal(events.length,3);
 await writeFile(file,JSON.stringify(snapshot));
 assert.deepEqual(await run(),{status:'applied',revision:2});
 assert.deepEqual(await run(),{status:'unchanged',revision:2});
 assert.deepEqual(events.map(e=>e.event.event),['failure','failure','failure','recovery']);
 assert.ok(events.every(e=>e.target&&e.redirect==='error'&&!e.headers.Authorization));
 const ready=await status();
 assert.equal(ready.last_revision,2);
 assert.equal(ready.failures,0);
 assert.equal(ready.alert_state,'sent');
 assert.ok(ready.last_failure_at&&ready.last_success_at);
 // Simulate a process stopped between recording the attempt and settling it.
 await pool.query('UPDATE teaching.school_feed SET running=true');
 assert.deepEqual(await run(),{status:'unchanged',revision:2});
 assert.equal(events.at(-2).event.reason,'interrupted');
 assert.equal(events.at(-1).event.event,'recovery');
 const recorded=JSON.stringify([events,output,ready]);
 for(const text of [hook,file,'学生甲',snapshot.iss,snapshot.accounts[0].oidcSubject])
  assert.ok(!recorded.includes(text));
});

test('success and failure release the school lock before returning, even if the old connection is still open',async t=>{
 const {snapshot,dir,pool,identity}=await setup(t);
 const file=join(dir,'delayed-disconnect.json');
 const env={...identity,SCHOOL_FEED_FILE:file};
 await writeFile(file,JSON.stringify(snapshot));
 for(const valid of [true,false]){
  const worker=await pool.connect();
  let supplied=false,discarded=false;
  // Simulate pg-pool initiating a close while the server has not yet
  // observed the socket shutdown. All SQL still runs in real PostgreSQL.
  const delayed={options:pool.options,connect:async()=>{
   if(supplied)return pool.connect();
   supplied=true;
   return {query:worker.query.bind(worker),on:worker.on.bind(worker),release:discard=>{discarded=discard}};
  }};
  try{
   if(valid)assert.equal((await runSchoolFeed(delayed,env)).status,'applied');
   else await assert.rejects(runSchoolFeed(delayed,{...env,SCHOOL_FEED_FILE:'invalid'}),/School sync failed/);
   assert.equal(discarded,true);
   assert.equal((await runSchoolFeed(pool,env)).status,'unchanged');
  }finally{worker.release(true)}
 }
});

async function workerDatabase(pool,connectionString){
 const url=new URL(connectionString);
 url.username='directory_worker';
 url.password=randomUUID();
 await pool.query(`CREATE ROLE directory_worker LOGIN PASSWORD '${url.password}';
  GRANT USAGE ON SCHEMA teaching,pilot TO directory_worker;
  GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO directory_worker;
  GRANT SELECT ON teaching.migrations,teaching.schools,teaching.school_sync_policy TO directory_worker;
  GRANT UPDATE(verified_at,last_digest,instance_started,database_oid,relation_oid) ON teaching.school_sync_policy TO directory_worker;
  GRANT UPDATE(revision,source_digest) ON teaching.schools TO directory_worker;
  GRANT SELECT,INSERT,UPDATE ON teaching.school_feed,teaching.accounts,teaching.classes,teaching.courses TO directory_worker;
  GRANT SELECT,INSERT,UPDATE(active,permissions) ON teaching.school_identities TO directory_worker;
  GRANT SELECT,INSERT,DELETE ON teaching.class_members,teaching.course_teachers,teaching.roster_candidates TO directory_worker;
  GRANT SELECT ON teaching.roster_proposals TO directory_worker;
  GRANT SELECT(iss,id,approve) ON teaching.roster_reviews TO directory_worker;
  GRANT SELECT,INSERT ON teaching.roster_observations TO directory_worker;
  GRANT SELECT(iss,account_id,role,permissions),DELETE ON teaching.school_sessions TO directory_worker;
  GRANT INSERT ON teaching.school_audit TO directory_worker;`);
 return url.href;
}

test('the isolated HTTPS timer command serializes workers, alerts and revokes active devices on a delta',async t=>{
 const {snapshot,dir,pool,identity,connectionString,status}=await setup(t,false);
 const cert=await schoolCertificate(dir);
 const db=await workerDatabase(pool,connectionString);
 const {tls}=await schoolTLS(dir);
 const token=randomUUID(),alerts=[],requests=[];
 let body=snapshot,reply=200,received,proceed,large=false;
 const gate=new Promise(resolve=>{proceed=resolve});
 const arrival=new Promise(resolve=>{received=resolve});
 const server=createServer(tls,async(req,res)=>{
  if(req.url==='/alerts'){
   let txt='';
   for await(const chunk of req)txt+=chunk;
   alerts.push({body:JSON.parse(txt),authorization:req.headers.authorization});
   res.writeHead(204);
   res.end();
   return;
  }
  requests.push({url:req.url,authenticated:req.headers.authorization==='Bearer '+token});
  received();
  await gate;
  res.writeHead(reply,{'content-type':'application/json',location:'/elsewhere'});
  if(large){
   res.write(Buffer.alloc(8*1024*1024,0x20)); // No Content-Length. The JSON alone would parse.
  }
  res.end(JSON.stringify(body));
 });
 const site='https://127.0.0.1:'+await listenLoopback(t,server);
 const env={...identity,TEACHING_DATABASE_URL:db,NODE_EXTRA_CA_CERTS:cert,
  SCHOOL_FEED_URL:site+'/directory',SCHOOL_FEED_TOKEN:token,SCHOOL_FEED_WEBHOOK:site+'/alerts'};
 const run=async(command='school-sync',patch={},error=false,...args)=>{
  const result=await promisify(execFile)(process.execPath,['--experimental-strip-types','server/teaching/manage.ts',command,...args],
   {env:{...env,...patch},encoding:'utf8',windowsHide:true,timeout:30000}).catch(e=>e);
  for(const secret of [token,site,db,snapshot.accounts[0].oidcSubject,'学生甲'])
   assert.ok(!(result.stderr+result.stdout).includes(secret));
  if(error){assert.ok(result.code);return}
  assert.equal(result.code,undefined,result.stderr);
  return JSON.parse(result.stdout);
 };
 await run('school-sync',{PILOT_SCHOOL_ID:'south'},true);
 const policyDb=new URL(connectionString);
 policyDb.username='policy_manager';
 policyDb.password=randomUUID();
 await pool.query(`CREATE ROLE policy_manager LOGIN PASSWORD '${policyDb.password}';
  GRANT USAGE ON SCHEMA teaching,pilot TO policy_manager;
  GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO policy_manager;
  GRANT SELECT(iss),UPDATE(revision) ON teaching.schools TO policy_manager;
  GRANT SELECT,INSERT,UPDATE ON teaching.school_sync_policy TO policy_manager;
  GRANT SELECT(iss),DELETE ON teaching.school_sessions TO policy_manager;
  GRANT INSERT ON teaching.school_audit TO policy_manager`);
 const file=join(dir,'policy.json');
 await writeFile(file,JSON.stringify({ticket:'CHG-TEST',maxAgeSeconds:600}));
 await run('school-sync-policy',{},true,file);
 const policyEnv={TEACHING_DATABASE_URL:policyDb.href};
 assert.equal((await run('school-sync-policy',policyEnv,false,file)).changed,true);
 assert.equal((await run('school-sync-policy',policyEnv,false,file)).changed,false);
 assert.equal((await run('school-sync-status')).policy.mode,'pending');
 assert.equal(requests.length,0);
 const first=run();
 try{
  await Promise.race([arrival,first]);
  assert.equal((await status()).running,true);
  assert.deepEqual(await runSchoolFeed(pool,env),{status:'busy'});
 }finally{proceed()}
 assert.equal((await first).revision,2);
 const {iss}=snapshot,student=snapshot.accounts[2];
 const a=await createSchoolSession(pool,iss,student.oidcSubject,600);
 const b=await createSchoolSession(pool,iss,student.oidcSubject,600);
 reply=302;
 await run('school-sync',{},true);
 reply=206;
 await run('school-sync',{},true);
 reply=200;
 large=true;
 await run('school-sync',{},true);
 large=false;
 assert.equal((await status()).last_revision,2);
 assert.equal((await status()).failures,3);
 assert.equal(alerts.length,1);
 assert.equal((await readSchoolSession(pool,iss,a.sessionId)).sub,student.id);
 body={kind:'delta',iss,baseRevision:2,revision:3,issuedAt:new Date().toISOString(),
  accounts:[{...student,enabled:false}],classes:[],courses:[],remove:{accounts:[],classes:[],courses:[]}};
 assert.equal((await run()).revision,3);
 for(const {sessionId} of [a,b])await assert.rejects(readSchoolSession(pool,iss,sessionId),e=>e.status===401);
 const report=await run('school-sync-status');
 assert.equal(report.feed.last_revision,3);
 assert.equal(report.policy.mode,'current');
 assert.equal(requests.length,5);
 assert.ok(requests.every(r=>r.url==='/directory'&&r.authenticated));
 assert.deepEqual(alerts.map(a=>a.body.event),['failure','recovery']);
 assert.ok(alerts.every(a=>!a.authorization));
 assert.equal((await status()).failures,0);
 assert.equal((await pool.query(`SELECT count(*)::int AS n FROM teaching.school_audit
   WHERE actor='directory_worker' AND revision=3 AND account_id=$1`,[student.id])).rows[0].n,1);
});
