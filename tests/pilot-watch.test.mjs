import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Pool} from 'pg';
import {checks,observe,emitMetrics} from '../deploy/pilot-watch.mjs';
import {operatorDatabase} from '../server/teaching/operator-files.ts';
import {schoolOperator} from '../server/teaching/school-operator.ts';
import {schoolGrants} from '../server/teaching/school-grants.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {configureSchoolSync} from '../server/teaching/school-directory.ts';
import {runSchoolFeed} from '../server/teaching/school-feed.ts';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {web} from './deployment-fixture.mjs';
import {pilotRelease} from '../server/deployment-config.mjs';

const config={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:'school',PLATFORM_ORIGIN:'https://school.test',
 PILOT_TARGET:'test',PILOT_ENVIRONMENT:'simulation',PILOT_RELEASE:'a'.repeat(40),PILOT_CONFIG_VERSION:'v1',
 PILOT_ALERTS:'external',PILOT_MAX_SYNC_GAP_SECONDS:'180',PILOT_MAX_REVOCATION_SECONDS:'600',PILOT_MAX_AUDIT_AGE_SECONDS:'300'};
const response=env=>Response.json({status:'ok'},{headers:{'x-pilot-release':pilotRelease(env).tag}});
const ok=()=>response(config);

test('independent observer publishes failures even without teaching, file or web access',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pilot-watch-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'sample.prom');
 const pool={connect:async()=>{throw Error('synthetic-private-connection')}};
 const transport=async(url,init)=>{
  assert.equal(init.redirect,'error');
  if(url.pathname==='/healthz')return ok();
  throw Error('synthetic-private-web');
 };
 const report=await observe(config,{pool,transport});
 const wrong=await observe({...config,PILOT_SCHOOL_ID:'other'},{pool,transport:ok});
 const rollout={...config,PILOT_DELIVERY_ID:'e'.repeat(64),PILOT_ENDS_AT:new Date(Date.now()+3600000).toISOString()};
 const stale=await observe(rollout,{pool,transport:ok});
 assert.equal(stale.status.ready,false);
 assert.equal(stale.status.live,false);
 const current=await observe(rollout,{pool,transport:()=>Response.json({status:'ok'},{headers:{
  'x-pilot-release':pilotRelease(config).tag,'x-pilot-delivery':rollout.PILOT_DELIVERY_ID,'x-pilot-ends-at':rollout.PILOT_ENDS_AT}})});
 assert.equal(current.status.ready,true);
 assert.equal(current.deliveryId,rollout.PILOT_DELIVERY_ID);
 assert.equal(wrong.status.live,false);
 assert.equal(wrong.status.ready,false);
 assert.equal(report.status.live,true);
 for(const key of checks.filter(k=>k!=='live'))assert.equal(report.status[key],false,key);
 await emitMetrics(file,report);
 const metrics=await readFile(file,'utf8');
 assert.match(metrics,/digital_avatar_watch_ok\{check="database"\} 0/);
 assert.match(metrics,/digital_avatar_watch_timestamp_seconds \d+/);
 assert.doesNotMatch(metrics,/check="(budget|ledger|studio|source)"/);
 assert.doesNotMatch(JSON.stringify(report)+metrics,/synthetic-private|https:|token/);
 await assert.rejects(observe({...config,TEACHING_DATABASE_URL:'inherited'},{pool,transport}));
 await assert.rejects(observe({...config,PILOT_MAX_SYNC_GAP_SECONDS:'600'},{pool,transport}));
 for(const args of ['','?sslmode=require','?sslmode=verify-full&sslmode=disable','?sslmode=verify-full&user=other'])
  assert.throws(()=>operatorDatabase('postgres://fixture:fixture@school.test/db'+args));
});

test('read-only monitor checks scheduled freshness, SLA, audit progress, effective grants and school holds',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const dir=await mkdtemp(join(tmpdir(),'pilot-watch-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const roster=teachingSnapshot(),{iss,accounts,classes}=roster;
 const env={...config,SKILL_SESSION_ISSUER:iss,AUDIT_STATUS_FILE:join(dir,'verified.json')};
 await migrate(pool);
 await initializePilotDatabase({...web,...env,SKILL_SESSION_SECRET:randomUUID(),PILOT_BINDING_KEY:randomUUID(),
  SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 for(const account of accounts)account.oidcSubject=randomUUID();
 await replaceRoster(pool,roster);
 await configureSchoolSync(pool,iss,{maxAgeSeconds:600,ticket:'TEST'});
 const db=new URL(connectionString);
 db.username='school_monitor';db.password=randomUUID();
 const grants=execFileSync(process.execPath,['--experimental-strip-types','deploy/pilot-watch.mjs','--grants'],
  {encoding:'utf8',windowsHide:true}).trim();
 assert.equal(grants,schoolGrants('monitor',db.username).sql);
 await pool.query("CREATE ROLE school_monitor LOGIN PASSWORD '"+db.password+"';"+grants);
 const reader=new Pool({connectionString:db.href,max:1});
 try{await schoolOperator(reader,env,'monitor')}finally{await reader.end()}
 const read=async()=>observe({...env,PILOT_MONITOR_DATABASE_URL:db.href},{transport:()=>response(env)});
 const pending=await read();
 assert.equal(pending.status.database,true);
 assert.equal(pending.status.source,false);
 assert.equal(pending.status.archive,false);
 assert.equal(pending.status.budget,false);
 await pool.query("INSERT INTO teaching.ai_limits(iss,scope,subject,concurrency) VALUES ($1,'school','*',0)",[iss]);
 assert.equal((await read()).status.budget,false);
 await pool.query("UPDATE teaching.ai_limits SET daily_calls=0,daily_nano_usd=0 WHERE iss=$1",[iss]);
 const file=join(dir,'delivery.json');
 const issuedAt=new Date(Date.now()-3000).toISOString();
 const snapshot={kind:'snapshot',iss,revision:2,issuedAt,accounts,classes,
  courses:roster.courses.map(({questions,materials,resources,faqs,...section})=>section)};
 await writeFile(file,JSON.stringify(snapshot));
 await runSchoolFeed(pool,{...env,SCHOOL_FEED_FILE:file});
 const {rows:[stats]}=await pool.query('SELECT count(*)::int AS count,max(event_id) AS "highWater" FROM teaching.school_audit');
 const verified={...stats,schoolId:env.PILOT_SCHOOL_ID,issuer:iss,verifiedAt:new Date().toISOString(),digest:'e'.repeat(64)};
 const receipt=async patch=>writeFile(env.AUDIT_STATUS_FILE,JSON.stringify({...verified,...patch}));
 await receipt({});
 const healthy=await read();
 for(const key of checks)assert.equal(healthy.status[key],true,key);
 assert.ok(healthy.metrics.source_age_ms>=3000);
 assert.equal(healthy.latestRevocation,null);
 assert.equal(healthy.metrics.audit_current,1);
 assert.equal(healthy.metrics.roster_revision,2);
 assert.equal(healthy.metrics.dispatch_stopped,1);
 await pool.query(`INSERT INTO teaching.studio_batches(batch_key,iss,owner_id,owner_role,course_id,task_id,materials,data,state,attempt,updated_at)
  SELECT repeat('c',64),iss,'T001','教师端',course_id,'private-task','{}','{}','waiting',0,now()-interval '16 minutes'
  FROM teaching.courses WHERE iss=$1 LIMIT 1`,[iss]);
 await pool.query("INSERT INTO teaching.ai_settlements(invocation_id,iss,request_key,units) VALUES(gen_random_uuid(),$1,repeat('b',64),3)",[iss]);
 const stuck=await read();
 assert.equal(stuck.status.studio,false);
 assert.equal(stuck.status.ledger,false);
 assert.equal(stuck.metrics.studio_overdue,1);
 assert.equal(stuck.metrics.studio_waiting,1);
 assert.equal(stuck.metrics.ai_pending,1);
 assert.equal(stuck.metrics.ai_unconfirmed,1);
 assert.doesNotMatch(JSON.stringify(stuck),/private-task|T001|bbbbbbbb/);
 await pool.query("UPDATE teaching.studio_batches SET state='failed'");
 await pool.query("UPDATE teaching.ai_settlements SET state='mismatch'");
 assert.equal((await read()).metrics.ai_mismatch,1);
 await pool.query("UPDATE teaching.ai_settlements SET state='declined'");
 const cleared=await read();
 assert.equal(cleared.status.studio,true);
 assert.equal(cleared.status.ledger,true);
 assert.equal(cleared.metrics.studio_failed,1);
 await pool.query(`INSERT INTO teaching.school_audit(iss,occurred_at,actor,action,revision,affected_count,changes)
  VALUES($1,clock_timestamp(),current_user,'sync.revoked',3,2,$2)`,[iss,['issued.'+Date.parse(issuedAt)]]);
 const observed=await read();
 assert.equal(observed.latestRevocation.issuedAt,issuedAt);
 assert.equal(observed.latestRevocation.revision,3);
 assert.equal(observed.latestRevocation.sessions,2);
 assert.equal(observed.status.archive,true);
 assert.equal(observed.metrics.audit_current,0);
 const {rows:[proof]}=await pool.query('SELECT count(*)::int AS count,max(event_id) AS "highWater",clock_timestamp() AS "verifiedAt" FROM teaching.school_audit');
 await receipt(proof);
 assert.equal((await read()).metrics.audit_current,1);
 const strict=await observe({...env,PILOT_ALERTS:'external-and-webhook',PILOT_MONITOR_DATABASE_URL:db.href},{transport:()=>response(env)});
 assert.equal(strict.status.notification,false);
 assert.ok(!JSON.stringify(healthy).includes(accounts[0].oidcSubject));
 await receipt({verifiedAt:new Date(Date.now()-301000).toISOString()});
 assert.equal((await read()).status.archive,false);
 await receipt({count:stats.count+2});
 assert.equal((await read()).status.archive,false);
 await receipt({issuer:'another'});
 assert.equal((await read()).status.archive,false);
 await pool.query("UPDATE teaching.school_feed SET last_success_at=clock_timestamp()-interval '181 seconds',alert_state='failed'");
 const late=await read();
 assert.equal(late.status.scheduler,false);
 assert.equal(late.status.notification,false);
 await pool.query("UPDATE teaching.school_sync_policy SET max_age_seconds=720");
 assert.equal((await read()).status.source,false);
 await pool.query("INSERT INTO teaching.school_holds (iss,target,active,ticket) VALUES ($1,'',true,'INC-01')",[iss]);
 assert.equal((await read()).status.school,false);
 for(const grant of ['SELECT(account_id) ON teaching.school_audit','UPDATE(enabled) ON teaching.accounts',
  'SELECT(data) ON teaching.studio_batches','SELECT(units) ON teaching.ai_settlements',
  'EXECUTE ON FUNCTION teaching.control_school(text,text,boolean,text,text)']){
  await pool.query('GRANT '+grant+' TO school_monitor');
  assert.equal((await read()).status.database,false,grant);
  await pool.query('REVOKE '+grant+' FROM school_monitor');
 }
 assert.equal((await read()).status.database,true);
});
