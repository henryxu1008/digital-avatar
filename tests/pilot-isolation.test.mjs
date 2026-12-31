import assert from 'node:assert/strict';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {pilotRelease} from '../server/deployment-config.mjs';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {link,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backup,DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {Pool} from 'pg';
import {parseExecutionConfig,parseWebConfig,pilotIdentity} from '../server/deployment-config.mjs';
import {initializePilotDatabase,initializePilotFiles,initializePilotRedis,pilotStores,readPilotBinding,
 verifyPilotDatabase,verifyPilotFiles,verifyPilotRedis,pilotStudioStep} from '../server/pilot-isolation.mjs';
import {createProductionServer} from '../server/production.mjs';
import {createExecutionServer} from '../server/skill-execution-service.mjs';
import {migrate} from '../server/teaching/db.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {web} from './deployment-fixture.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';
import {checkSchoolDuty} from '../server/teaching/school-operator.ts';

test('Web readiness requires both row-lock grants and no directory editing rights',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const {env}=configuration(await directory(t),connectionString);
 await initializePilotDatabase(env,pool);
 const runtime=new Pool({connectionString:await pilotRuntime(pool,connectionString),max:1});
 try{
  const check=()=>checkSchoolDuty(runtime,'web');
  await check();
  for(const permission of ['UPDATE(course_id) ON teaching.courses','UPDATE(revision) ON teaching.schools']){
   await pool.query('REVOKE '+permission+' FROM campus_runtime');
   await assert.rejects(check(),/row locks/);
   await pool.query('GRANT '+permission+' TO campus_runtime');
   await check();
  }
  await pool.query('GRANT UPDATE ON teaching.courses TO campus_runtime');
  await assert.rejects(check(),/row locks/);
 }finally{await runtime.end()}
});

function configuration(dir,connectionString='postgresql://pilot:dummy@db.test/pilot'){
 const identity={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'north',PILOT_BINDING_KEY:randomUUID(),
  SKILL_SESSION_ISSUER:teachingSnapshot().iss,PLATFORM_ORIGIN:web.PLATFORM_ORIGIN};
 const token=randomUUID();
 return {env:{...web,...identity,SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),
  SKILL_REDIS_TOKEN:randomUUID(),TEACHING_DATABASE_URL:connectionString,PILOT_OPENAI_PROJECT_ID:'proj_north',
  MEMORY_DB:join(dir,'memory.sqlite')},token,
  execution:{...identity,SKILL_EXECUTION_DB:join(dir,'execution.sqlite'),SKILL_EXECUTION_TOKENS:JSON.stringify({S001:token})}};
}
async function directory(t){
 const dir=await mkdtemp(join(tmpdir(),'pilot-isolation-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return dir;
}

test('execution and storage checks still load without a TypeScript loader',()=>{
 const result=spawnSync(process.execPath,['--no-experimental-strip-types','--input-type=module','-e',
  "await import('./server/skill-execution-service.mjs');await import('./server/pilot-isolation.mjs')"],
  {encoding:'utf8',timeout:10000});
 assert.equal(result.status,0,result.stderr);
});

test('pilot is explicit and rejects ambiguous origins, reused credentials and administrator keys',async t=>{
 const {env,execution,token}=configuration(await directory(t));
 assert.equal(pilotIdentity(web),null);
 assert.equal(parseWebConfig({...web,PILOT_ISOLATION:'false'}).teachingRequired,true);
 for(const changes of [{PILOT_ISOLATION:'yes'},{PILOT_ISOLATION:undefined},{PILOT_SCHOOL_ID:''},{PILOT_BINDING_KEY:''},
  {SKILL_SESSION_ISSUER:' '},{PLATFORM_ORIGIN:'https://school.test/'},{OPENAI_ADMIN_KEY:randomUUID()}]){
  assert.throws(()=>parseWebConfig({...env,...changes},'campus'));
  assert.throws(()=>parseExecutionConfig({...execution,...changes}));
 }
 for(const mode of [undefined,'demo'])assert.throws(()=>parseWebConfig(env,mode));
 for(const changes of [{SKILL_SESSION_SECRET:env.SKILL_REDIS_TOKEN},{SKILL_CONFIG_ENCRYPTION_KEY:env.PILOT_BINDING_KEY},
  {TEACHING_DATABASE_URL:web.TEACHING_DATABASE_URL},{TEACHING_DATABASE_URL:env.TEACHING_DATABASE_URL+'?host=elsewhere'},
  {UPSTASH_REDIS_REST_URL:'https://south.test'},{OTP_ALLOWED_ORIGINS:'https://south.test'},
  {GRSAI_ALLOWED_ORIGINS:'https://south.test'},{SKILL_REDIS_URL:env.SKILL_REDIS_URL+'?credential=demo'},
  {PILOT_OPENAI_PROJECT_ID:'org_other'},{PILOT_OPENAI_PROJECT_ID:'proj_'},{PILOT_OPENAI_PROJECT_ID:'proj_a/b'},
  {MEMORY_DB:':memory:'},{VOICE_DB:env.MEMORY_DB}])assert.throws(()=>parseWebConfig({...env,...changes},'campus'));
 assert.doesNotThrow(()=>parseWebConfig({...env,PILOT_OPENAI_PROJECT_ID:''},'campus'));
 assert.throws(()=>parseExecutionConfig({...execution,PILOT_BINDING_KEY:token}));
 assert.throws(()=>createProductionServer({env:{...env,OPENAI_ADMIN_KEY:randomUUID()}}),/OPENAI_ADMIN_KEY/);
 assert.throws(()=>parseExecutionConfig({...execution,SKILL_EXECUTION_DB:'relative'}));
});

test('restored sharing and payment stores require their own original encryption keys',async t=>{
 const dir=await directory(t);
 const {env}=configuration(dir);
 const paymentKey=()=>randomBytes(32).toString('base64');
 const cases=[
  ['SERVICE_SHARING_DB','SERVICE_SHARING_ENCRYPTION_KEY',randomUUID],
  ['PAYMENT_DB','PAYMENT_CONFIG_KEY',paymentKey],
 ];
 for(const [store,key,generate] of cases){
  env[store]=join(dir,store+'.sqlite');
  env[key]=generate();
 }
 initializePilotFiles(env);
 for(const [store,key,generate] of cases){
  const target=join(dir,'copy-'+store+'.sqlite');
  const source=new DatabaseSync(env[store],{readOnly:true});
  try{await backup(source,target)}finally{source.close()}
  const original=await readFile(target);
  assert.equal(original.includes(env[key]),false);
  const restored={...env,[store]:target};
  verifyPilotFiles(restored);
  for(const replacement of [undefined,'invalid',generate()]){
   const wrong={...restored,[key]:replacement};
   assert.throws(()=>verifyPilotFiles(wrong),new RegExp(store));
   assert.throws(()=>initializePilotFiles(wrong),new RegExp(store));
   verifyPilotFiles({...wrong,[store]:undefined});
  }
  assert.deepEqual(await readFile(target),original);
 }
 // Environment-only payments can run without saving merchant credentials.
 const plain={...env,PAYMENT_DB:join(dir,'plain.sqlite'),PAYMENT_CONFIG_KEY:''};
 initializePilotFiles(plain);
 verifyPilotFiles(plain);
 const db=new DatabaseSync(plain.PAYMENT_DB);
 try{db.exec("CREATE TABLE merchant_secrets(id INTEGER PRIMARY KEY,value TEXT);INSERT INTO merchant_secrets VALUES (1,'synthetic')")}
 finally{db.close()}
 assert.throws(()=>verifyPilotFiles(plain),/PAYMENT_DB/);
});

test('execution preflight and startup reject unowned or aliased files before opening business tables',async t=>{
 const dir=await directory(t),{env,execution}=configuration(dir);
 const check=(options,status)=>{
  const r=spawnSync(process.execPath,['deploy/check-config.mjs','execution'],{env:options,encoding:'utf8',timeout:10000});
  assert.equal(r.status,status,r.stderr);
  for(const secret of [options.PILOT_BINDING_KEY,options.SKILL_EXECUTION_TOKENS])assert.ok(!(r.stdout+r.stderr).includes(secret));
 };
 const active=options=>createExecutionServer({...parseExecutionConfig(options).options,runner:()=>assert.fail()});
 check(execution,1);
 assert.throws(()=>active(execution));
 await assert.rejects(readFile(execution.SKILL_EXECUTION_DB),{code:'ENOENT'});
 const legacy=join(dir,'legacy.sqlite');
 const db=new DatabaseSync(legacy);
 db.exec("CREATE TABLE old(content TEXT); INSERT INTO old VALUES('preserve')");
 db.close();
 const snapshot=await readFile(legacy);
 const old={...execution,SKILL_EXECUTION_DB:legacy};
 assert.throws(()=>initializePilotFiles(old,'execution'));
 assert.throws(()=>active(old));
 assert.deepEqual(await readFile(legacy),snapshot);
 const result=spawnSync(process.execPath,['deploy/initialize-pilot.mjs','execution'],{env:execution,encoding:'utf8',timeout:10000});
 assert.equal(result.status,0,result.stderr);
 check(execution,0);
 initializePilotFiles(env);
 verifyPilotFiles(env);
 assert.throws(()=>verifyPilotFiles({...env,VOICE_DB:env.MEMORY_DB}));
 for(const changes of [{PILOT_SCHOOL_ID:'south'},{SKILL_EXECUTION_DB:env.MEMORY_DB},
  {SKILL_EXECUTION_TOKENS:JSON.stringify({S001:randomUUID()})}]){
  const wrong={...execution,...changes};
  check(wrong,1);
  assert.throws(()=>active(wrong));
  assert.throws(()=>initializePilotFiles(wrong,'execution'));
 }
 const alias=join(dir,'alias.sqlite');
 await link(execution.SKILL_EXECUTION_DB,alias);
 assert.throws(()=>active({...execution,SKILL_EXECUTION_DB:alias}));
});

test('enrollment never adopts a pre-existing roster, wallet or unrelated database row',async t=>{
 const {pool,connectionString}=await teachingDatabase(t),redis=await teachingTestWallet(t);
 const {env}=configuration(await directory(t),connectionString);
 await migrate(pool);
 await pool.query("CREATE TABLE retained(id int); INSERT INTO retained VALUES(1)");
 await assert.rejects(initializePilotDatabase(env,pool),/PostgreSQL/);
 await pool.query('DROP TABLE retained');
 await seedTeaching(pool);
 await assert.rejects(initializePilotDatabase(env,pool),/PostgreSQL/);
 assert.equal((await pool.query("SELECT to_regclass('pilot.binding') AS binding")).rows[0].binding,null);
 await redis(['SET','wallet:units:S001',120000]);
 await assert.rejects(initializePilotRedis(env,redis),/Redis/);
 assert.equal(await redis(['DBSIZE']),1);
 assert.equal(await redis(['GET','wallet:units:S001']),'120000');
});

test('wallet enrollment and live checks require exclusive Redis DB0, including aliases',async t=>{
 const redis=await teachingTestWallet(t);
 const alternate=command=>redis(['-n','1',...command]);
 const {env}=configuration(await directory(t),'postgres://example:example@localhost/test');
 await assert.rejects(initializePilotRedis(env,alternate),/Redis/);
 assert.equal(await alternate(['DBSIZE']),0);
 await alternate(['SET','other-school','preserved']);
 await assert.rejects(initializePilotRedis(env,redis),/Redis/);
 assert.equal(await redis(['DBSIZE']),0);
 assert.equal(await alternate(['GET','other-school']),'preserved');
 await alternate(['DEL','other-school']);
 await initializePilotRedis(env,redis);
 await verifyPilotRedis(env,redis);
 await alternate(['SET','other-school','retained']);
 await assert.rejects(verifyPilotRedis(env,redis),/Redis/);
 assert.equal(await alternate(['GET','other-school']),'retained');
});

async function listen(servers,server){
 servers.unshift(server);
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 return 'http://127.0.0.1:'+server.address().port;
}
function status(base,path,headers={}){
 return new Promise((resolve,reject)=>{
  const req=request(base+path,{headers},res=>{res.resume();resolve(res.statusCode)});
  req.on('error',reject);req.end();
 });
}

test('a pilot report must match the actual running site and release and never exposes binding secrets',async t=>{
 const servers=[];
 t.after(async()=>{
  for(const server of servers){
   await new Promise(resolve=>server.close(resolve));
   await server.teachingClosed;
  }
 });
 const dir=await directory(t);
 const {env,execution}=configuration(dir);
 const profile={PILOT_RELEASE:'a'.repeat(40),PILOT_TARGET:'isolated',PILOT_ENVIRONMENT:'simulation',PILOT_DELIVERY_ID:'e'.repeat(64),
  PILOT_ENDS_AT:new Date(Date.now()+3600000).toISOString(),
  PILOT_CONFIG_VERSION:'trial-1',PILOT_OPENAI_PROJECT_ID:env.PILOT_OPENAI_PROJECT_ID};
 const site={...env,...profile,SCHOOL_OIDC_ISSUER:'https://id.test',SCHOOL_OIDC_CLIENT_ID:'test',
  SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};
 assert.throws(()=>parseWebConfig({...env,...profile},'campus'),/OIDC/);
 assert.throws(()=>parseWebConfig(site,'campus'),/PostgreSQL/);
 assert.throws(()=>parseWebConfig({...site,TEACHING_DATABASE_URL:site.TEACHING_DATABASE_URL+'?sslmode=verify-full&sslmode=verify-full'},'campus'));
 assert.doesNotThrow(()=>parseWebConfig({...site,TEACHING_DATABASE_URL:site.TEACHING_DATABASE_URL+'?sslmode=verify-full'},'campus'));
 const options={...execution,...profile};
 initializePilotFiles(options,'execution');
 const executor=createExecutionServer({...parseExecutionConfig(options).options,runner:()=>assert.fail()});
 const endpoint=await listen(servers,executor);
 const port=new URL(endpoint).port;
 const launch=overrides=>promisify(execFile)(process.execPath,['--no-experimental-strip-types','deploy/check-config.mjs','execution','--pilot-report'],
  {env:{...options,PORT:port,...overrides},windowsHide:true});
 const {stdout}=await launch({});
 assert.equal(JSON.parse(stdout).port,Number(port));
 assert.equal(JSON.parse(stdout).deliveryId,profile.PILOT_DELIVERY_ID);
 await assert.rejects(launch({PILOT_DELIVERY_ID:'a'.repeat(64)}));
 await assert.rejects(launch({PILOT_DELIVERY_ID:undefined}));
 await assert.rejects(launch({PILOT_ENDS_AT:new Date(Date.now()+7200000).toISOString()}));
 assert.ok(!stdout.includes(execution.PILOT_BINDING_KEY));
 await assert.rejects(launch({PILOT_RELEASE:'b'.repeat(40)}));
 await assert.rejects(launch({PILOT_TARGET:''}));
 // No teaching service or external dependencies run during liveness.
 const front=await listen(servers,createProductionServer({env:{...site,TEACHING_DATABASE_URL:undefined}}));
 assert.equal((await fetch(front+'/healthz')).headers.get('x-pilot-release'),pilotRelease(options).tag);
 assert.equal((await fetch(front+'/healthz')).headers.get('x-pilot-delivery'),profile.PILOT_DELIVERY_ID);
 const expired={PILOT_ENDS_AT:new Date(Date.now()-60000).toISOString()};
 const closed=await listen(servers,createProductionServer({env:{...site,...expired,TEACHING_DATABASE_URL:undefined}}));
 assert.equal(await status(closed,'/healthz'),200);
 assert.equal(await status(closed,'/readyz'),503);
 assert.equal(await status(closed,'/api/school/login',{host:'school.test'}),503);
 const stopped=createExecutionServer({...parseExecutionConfig({...options,...expired}).options,runner:()=>assert.fail()});
 const old=await listen(servers,stopped);
 assert.equal(await status(old,'/healthz'),200);
 assert.equal(await status(old,'/readyz'),503);
});

test('same physical pilot stores cannot serve a second site, even through aliases or after startup',async t=>{
 const servers=[];
 let other;
 t.after(async()=>{
  for(const server of servers){
   await new Promise(resolve=>server.close(resolve));
   await server.teachingClosed;
  }
  await other?.end();
 });
 const dist=await directory(t),{pool,connectionString}=await teachingDatabase(t),redis=await teachingTestWallet(t);
 const {env,execution,token}=configuration(dist,connectionString);
 await migrate(pool);
 await migrateStudio(pool);
 await assert.rejects(verifyPilotDatabase(env,pool),/PostgreSQL/);
 await assert.rejects(verifyPilotRedis(env,redis),/Redis/);
 assert.equal(await redis(['DBSIZE']),0);
 await pilotStores(env,{pool,redis,initialize:true});
 await seedTeaching(pool);
 await pilotStores(env,{pool,redis,initialize:true});
 const limitsFile=join(dist,'rule.json');
 await writeFile(limitsFile,JSON.stringify({scope:'school',subject:'*',dailyCalls:30}));
 for(const command of ['ai-limit','roster']){
  const wrong={...env,PILOT_SCHOOL_ID:'south'};
  const target=command==='ai-limit'?limitsFile:join(dist,'school.json');
  if(command==='roster')await writeFile(target,JSON.stringify(teachingSnapshot(2)));
  const result=spawnSync(process.execPath,['--experimental-strip-types','server/teaching/manage.ts',command,target],
   {env:wrong,encoding:'utf8',timeout:20000});
  assert.equal(result.status,1);
  assert.match(result.stderr,/PostgreSQL/);
  assert.ok(!result.stderr.includes(env.PILOT_BINDING_KEY));
 }
 assert.equal((await pool.query('SELECT count(*)::int n FROM teaching.ai_limits')).rows[0].n,0);
 assert.equal((await pool.query('SELECT revision FROM teaching.schools')).rows[0].revision,1);
 assert.deepEqual(await readPilotBinding(pool),pilotIdentity(env));
 const alias=new URL(connectionString);
 alias.hostname=alias.hostname==='localhost'?'127.0.0.1':'localhost';
 other=new Pool({connectionString:alias.href,connectionTimeoutMillis:3000});
 assert.deepEqual(await readPilotBinding(other),pilotIdentity(env));
 const south={...env,TEACHING_DATABASE_URL:alias.href,SKILL_REDIS_URL:'https://alias.test',
  PLATFORM_ORIGIN:'https://south.test',SKILL_ALLOWED_ORIGIN:'https://south.test',
  PILOT_SCHOOL_ID:'south',SKILL_SESSION_ISSUER:'https://south.test'};
 await assert.rejects(initializePilotDatabase(south,other),/PostgreSQL/);
 await assert.rejects(initializePilotRedis(south,command=>redis(command)),/Redis/);
 for(const change of [south,{PILOT_SCHOOL_ID:'south'},{SKILL_SESSION_ISSUER:'south'},{PILOT_BINDING_KEY:randomUUID()},
  {SKILL_SESSION_SECRET:randomUUID()},{PILOT_OPENAI_PROJECT_ID:'proj_south'},{PLATFORM_ORIGIN:'https://south.test'}]){
  const changed={...env,...change};
  await assert.rejects(verifyPilotDatabase(changed,pool),/PostgreSQL/);
  await assert.rejects(verifyPilotRedis(changed,redis),/Redis/);
  assert.throws(()=>verifyPilotFiles(changed));
 }
 await mkdir(join(dist,'assets'));
 await writeFile(join(dist,'assets/index.js'),'export {}');
 await writeFile(join(dist,'index.html'),'<script src="/assets/index.js"></script>');
 await writeFile(join(dist,'deployment-profile.json'),JSON.stringify({
  mode:'campus',staticPreview:false,base:'/',entries:['assets/index.js'],
 }));
 initializePilotFiles(execution,'execution');
 const executor=createExecutionServer({...parseExecutionConfig(execution).options,runner:()=>assert.fail()});
 env.SKILL_EXECUTION_URL=await listen(servers,executor);
 parseWebConfig(env,'campus');
 await pilotStores(env,{redis});
 const server=createProductionServer({env,dist,redis});
 const base=await listen(servers,server);
 const headers={host:'school.test',origin:web.PLATFORM_ORIGIN,authorization:'Bearer '+token};
 const snapshot='/api/learning-execution/snapshot';
 assert.equal(await status(base,'/readyz'),200);
 assert.equal(await status(base,snapshot,headers),403); // pilot users must use campus authority
 assert.equal(await status(base,snapshot,{...headers,host:'south.test'}),403);
 assert.equal(await status(base,snapshot,{...headers,origin:'https://south.test'}),403);
 assert.equal(await status(env.SKILL_EXECUTION_URL,snapshot,headers),403);
 await assert.rejects(pilotStores({...env,SKILL_EXECUTION_URL:base},{pool,redis}),/SKILL_EXECUTION_URL/);

 const key=(await redis(['KEYS','digital-avatar:pilot:*']))[0];
 let workerEntries=0,checks=0;
 const job=pilotStudioStep(async()=>verifyPilotRedis(env,redis).then(()=>true,()=>false),
  async (actor,request,verify,lookup)=>{
   workerEntries++;
   if(!lookup){
    await verify();
    await redis(['RENAME',key,'detached']);
    await verify();
   }
  });
 await assert.rejects(job({}, {},()=>{checks++},false),/Studio/);
 await assert.rejects(job({}, {},()=>{checks++},true),/Studio/);
 assert.deepEqual([workerEntries,checks],[1,1]);
 assert.equal(await status(base,'/healthz'),200);
 assert.equal(await status(base,'/readyz'),503);
 assert.equal(await status(base,snapshot,headers),503);
 await redis(['RENAME','detached',key]);
 assert.equal(await status(base,'/readyz'),200);
 await pool.query("UPDATE pilot.binding SET origin='https://south.test'");
 assert.equal(await status(base,'/readyz'),503);
 assert.equal(await status(base,snapshot,headers),503);
 await pool.query('UPDATE pilot.binding SET origin=$1',[env.PLATFORM_ORIGIN]);
 assert.equal(await status(base,'/readyz'),200);
 const db=new DatabaseSync(execution.SKILL_EXECUTION_DB);
 db.exec('DELETE FROM pilot_binding');
 db.close();
 assert.equal(await status(env.SKILL_EXECUTION_URL,'/healthz'),200);
 assert.equal(await status(env.SKILL_EXECUTION_URL,'/readyz'),503);
 assert.equal(await status(base,'/readyz'),503);
 assert.equal(await status(base,snapshot,headers),503);
});
