import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {Pool} from 'pg';
import {initializePilotDatabase,initializePilotRedis} from '../server/pilot-isolation.mjs';
import {inSchoolRequest} from '../server/school-request.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {migrate} from '../server/teaching/db.ts';
import {modelOperation} from '../server/teaching/model-ops.ts';
import {processModelOrder} from '../server/teaching/model-worker.ts';
import {web} from './deployment-fixture.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';

async function fixture(t){
 const clients=[];
 t.after(()=>Promise.all(clients.map(db=>db.end())));
 const {pool,connectionString}=await teachingDatabase(t);
 const redis=await teachingTestWallet(t);
 const iss='school';
 const env={...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'school',SKILL_SESSION_ISSUER:iss,
  TEACHING_DATABASE_URL:connectionString,SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),PILOT_BINDING_KEY:randomUUID(),
  SCHOOL_OIDC_ISSUER:'https://idp.invalid',SCHOOL_OIDC_CLIENT_ID:'campus',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};
 await migrate(pool);
 await initializePilotDatabase(env,pool);
 await initializePilotRedis(env,redis);
 await pool.query("INSERT INTO teaching.schools VALUES('school','UTC',1,'test')");
 async function login(name){
  const url=new URL(connectionString);
  url.username=name;url.password=randomUUID();
  await pool.query("CREATE ROLE "+name+" LOGIN PASSWORD '"+url.password+"'; GRANT USAGE ON SCHEMA teaching TO "+name);
  const db=new Pool({connectionString:url.href});
  clients.push(db);
  return db;
 }
 const admin=await login('approver'),operator=await login('duty'),other=await login('second'),worker=await login('worker');
 await pool.query(`
  GRANT EXECUTE ON FUNCTION teaching.model_request(text,text,text,bigint,bigint),teaching.model_result(text,uuid)
   TO duty,second;
  GRANT EXECUTE ON FUNCTION teaching.model_approval(text,text,text,text,integer,uuid) TO approver;
  GRANT SELECT ON teaching.model_duties TO worker;
  GRANT EXECUTE ON FUNCTION teaching.model_permit(uuid) TO worker;
  GRANT INSERT ON teaching.school_audit TO worker;
  GRANT USAGE ON SCHEMA pilot TO worker,duty,second,approver;
  GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO duty,second,approver;
  GRANT SELECT ON pilot.binding,teaching.schools,teaching.school_holds,teaching.model_orders TO worker;
  GRANT UPDATE(revision) ON teaching.schools TO worker;
  GRANT UPDATE(result,completed_at,processed_by) ON teaching.model_orders TO worker;
 `);
 const op=(...args)=>modelOperation(operator,iss,args);
 const grant=(action,name='duty')=>modelOperation(admin,iss,['grant','G-1',name,action,'60']);
 const revoke=({duty})=>modelOperation(admin,iss,['revoke','R-1',duty]);
 const run=(db=redis)=>processModelOrder(worker,env,db);
 const submit=async (...args)=>{
  const {request}=await op(...args);
  assert.equal(await run(),true);
  return op('result',request);
 };
 const gateway=createSkillGateway({env,redis,teachingPool:async()=>pool,fetcher:()=>assert.fail('No external requests')});
 t.after(()=>gateway.close());
 const call=(body,permissions=[],role='管理端')=>inSchoolRequest(env,{sub:'fixture',iss,role,permissions,
  exp:Math.ceil(Date.now()/1000)+3600},()=>gateway({method:'POST',headers:{origin:env.PLATFORM_ORIGIN},body}));
 const available=async()=> (await call({action:'course-ai-available'},[],'教师端')).body.configs;
 const secret=randomUUID();
 const saved=await call({action:'provider-save',owner:'fixture',provider:'OpenAI',apiKey:secret},['models:manage']);
 assert.equal(saved.status,200);
 const models=[{id:9,name:'fixture-model',provider:'OpenAI',inputRate:'1',outputRate:'2'}];
 assert.equal((await call({action:'platform-model-sync',models},['models:manage'])).status,400,'formal school publication requires the original revision');
 const publish={action:'platform-model-sync',models,expectedRevision:0,requestId:randomUUID()};
 const published=await call(publish,['models:manage']);
 assert.deepEqual(published.body,{count:1,revision:1});
 assert.deepEqual((await call(publish,['models:manage'])).body,published.body,'same publication recovers the exact revision');
 assert.equal((await call({...publish,requestId:randomUUID()},['models:manage'])).status,409,'a stale publication cannot replace current models');
 const media={action:'platform-bailian-media-sync',models:[]};
 for(const body of [media,{...media,expectedRevision:1,requestId:randomUUID()}]){
  assert.equal((await call(body,['models:manage'])).status,409,'unversioned media publication is not silently enabled for school users');
 }
 assert.equal((await call(media,['knowledge:manage'])).status,403);
 assert.equal((await call({action:'platform-model-sync',models:[]},['knowledge:manage'])).status,403);
 return {pool,redis,iss,env,admin,operator,other,worker,op,grant,revoke,run,submit,available,secret};
}

test('separate named model duties never confer roster, provider or general management access',async t=>{
 const {pool,iss,env,admin,operator,other,worker,op,grant,revoke,run,secret}=await fixture(t);
 await assert.rejects(admin.query('UPDATE teaching.model_duties SET revoked_at=NULL,revoked_by=NULL'));
 await assert.rejects(admin.query('INSERT INTO teaching.model_duties DEFAULT VALUES'));
 await assert.rejects(op('view','Ticket'));
 await assert.rejects(grant('view','worker'));
 await assert.rejects(grant('view','teaching_test'));
 await assert.rejects(modelOperation(worker,iss,['view','Ticket']));
 await assert.rejects(op('grant','Ticket','duty','view','2'));
 await assert.rejects(operator.query('SELECT * FROM teaching.accounts'));
 await assert.rejects(operator.query('SELECT * FROM teaching.model_orders'));
 await assert.rejects(operator.query('INSERT INTO teaching.model_orders DEFAULT VALUES'));
 const duty=await grant('view');
 await assert.rejects(modelOperation(operator,'other-school',['view','Ticket']));
 await assert.rejects(op('pause','Ticket','9','1'));
 const {request}=await op('view','Read');
 assert.deepEqual(await op('result',request),{status:'queued'});
 await assert.rejects(processModelOrder(worker,{...env,PILOT_ISOLATION:'false'},async()=>assert.fail()));
 await assert.rejects(processModelOrder(worker,{...env,PILOT_SCHOOL_ID:'other'},async()=>assert.fail()));
 assert.equal(await run(),true);
 assert.equal(await run(),false);
 const result=await op('result',request);
 assert.deepEqual(result,{status:'ok',models:[{modelId:9,revision:1,model:'fixture-model',enabled:true}]});
 await grant('view','second');
 await assert.rejects(modelOperation(other,iss,['result',request]));
 const cli=(...args)=>spawnSync(process.execPath,['--experimental-strip-types','server/teaching/model-ops.ts',...args],
  {env:{SystemRoot:process.env.SystemRoot,MODEL_OPS_DATABASE_URL:operator.options.connectionString,SKILL_SESSION_ISSUER:iss,
   PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:env.PILOT_SCHOOL_ID,PLATFORM_ORIGIN:env.PLATFORM_ORIGIN},encoding:'utf8'});
 const receipt=cli('result',request);
 assert.equal(receipt.status,0,receipt.stderr);
 assert.deepEqual(JSON.parse(receipt.stdout),result);
 assert.equal((receipt.stdout+receipt.stderr).includes(secret),false);
 await revoke(duty);
 await assert.rejects(op('result',request));
 assert.equal(cli('result',request).status,1);
 const {rows}=await pool.query("SELECT action,actor,changes FROM teaching.school_audit WHERE action LIKE 'models.%' ORDER BY event_id");
 assert.deepEqual(rows.map(r=>r.actor),['approver','worker','approver','approver']);
 assert.ok(rows[1].changes.includes('order:'+request));
 assert.ok(rows[1].changes.includes('duty:'+duty.duty));
 assert.equal(JSON.stringify(rows).includes(secret),false);
 // A restored grant must not survive under another database incarnation.
 const restored=await grant('view');
 await pool.query("UPDATE teaching.model_duties SET instance_started='2000-01-01' WHERE duty=$1",[restored.duty]);
 await assert.rejects(op('view','After-Restore'));
});

test('the published catalog pauses atomically, survives a lost worker response and only resumes the confirmed revision',async t=>{
 const {pool,redis,op,grant,revoke,run,submit,available}=await fixture(t);
 const read=async key=>JSON.parse(await redis(['GET',key]));
 const version=async()=> (await read('course-ai:config:9')).revision;
 const skill=()=>read('skill:config');
 const {secret}=await read('course-ai:config:9');
 assert.equal((await available())[0].revision,1);
 const first=await grant('pause');
 const {request:denied}=await op('pause','P-1','9','1');
 await run(async command=>{
  const result=await redis(command);
  if(command[0]==='GET'&&command[1]==='skill:config'){
   // Withdraw while the worker loads the route. Re-granting the same
   // permission must not make a request under the old approval eligible.
   await revoke(first);
   await grant('pause');
  }
  return result;
 });
 const status=async id=>(await pool.query("SELECT result->>'status' AS status FROM teaching.model_orders WHERE id=$1",[id])).rows[0].status;
 assert.equal(await status(denied),'denied');
 assert.equal(await version(),1);
 const {request:concurrent}=await op('pause','P-1b','9','1');
 await run(async command=>{
  if(command[0]==='EVAL'&&command[2]===5){
   const value=await skill();
   await redis(['SET','skill:config',JSON.stringify({...value,revision:value.revision+1})]);
  }
  return redis(command);
 });
 assert.equal(await status(concurrent),'conflict');
 assert.equal(await version(),1);
 assert.equal((await skill()).policy.enabled,true);
 const {request}=await op('pause','P-2','9','1');
 await assert.rejects(run(async command=>{
  const result=await redis(command);
  if(command[0]==='EVAL'&&command[2]===5)throw Error('lost reply');
  return result;
 }),/lost reply/);
 assert.equal(await version(),2);
 assert.equal(await status(request),null);
 assert.equal(await run(),true);
 assert.deepEqual(await op('result',request),{status:'applied',modelId:9,revision:2,enabled:false});
 assert.deepEqual(await available(),[]);
 assert.equal((await skill()).policy.enabled,false);
 assert.deepEqual(await submit('pause','P-3','9','1'),{status:'conflict'});
 await assert.rejects(op('resume','R-1','9','2'));
 await grant('resume');
 await pool.query("SELECT teaching.control_school('school',NULL,true,'HOLD',NULL)");
 assert.deepEqual(await submit('resume','R-2','9','2'),{status:'held'});
 await pool.query("SELECT teaching.control_school('school',NULL,false,'END','HOLD')");
 assert.deepEqual(await submit('resume','R-3','9','2'),{status:'applied',modelId:9,revision:3,enabled:true});
 assert.equal((await skill()).policy.enabled,true);
 assert.equal((await available())[0].revision,3);
 assert.deepEqual((await read('course-ai:config:9')).secret,secret);
 const {request:stale}=await op('pause','P-4','9','3');
 await pool.query("UPDATE teaching.model_orders SET created_at=now()-interval '6 minutes' WHERE id=$1",[stale]);
 await run();
 assert.equal(await status(stale),'denied');
 await pool.query("GRANT SELECT ON teaching.accounts TO duty");
 await assert.rejects(op('pause','P-5','9','3'));
 assert.equal(await version(),3);
});
