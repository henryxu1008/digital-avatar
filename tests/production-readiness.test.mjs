import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {buildProfile} from '../server/build-profile.mjs';
import {createProductionServer} from '../server/production.mjs';
import {webReadiness} from '../server/readiness.mjs';
import {createExecutionServer} from '../server/skill-execution-service.mjs';
import {migrate} from '../server/teaching/db.ts';
import {secret,web} from './deployment-fixture.mjs';
import {seedTeaching} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

async function listen(server){
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 return 'http://127.0.0.1:'+server.address().port;
}
async function stop(server){
 if(server.listening)await new Promise(resolve=>server.close(resolve));
 await server.teachingClosed;
}
async function fixture(t,connectionString){
 const dist=await mkdtemp(join(tmpdir(),'avatar-ready-'));
 const execution=createExecutionServer({tokens:{T001:secret},runner:()=>assert.fail('unexpected job')});
 t.after(async()=>{await stop(execution);await rm(dist,{recursive:true,force:true})});
 const env={...web,SKILL_SESSION_ISSUER:'https://school.test',SKILL_EXECUTION_URL:await listen(execution),
  TEACHING_DATABASE_URL:connectionString,TEACHING_REQUIRED:String(!!connectionString)};
 async function profile(mode,preview=false,base='/'){
  const plugin=buildProfile();
  plugin.configResolved({base,env:{VITE_TEACHING_MODE:mode,VITE_STATIC_PREVIEW:String(preview)}});
  let file;
  plugin.generateBundle.call({emitFile:asset=>{file=asset}},{},
   {main:{type:'chunk',fileName:'assets/index.js',isEntry:true}});
  await writeFile(join(dist,file.fileName),file.source);
 }
 await profile(connectionString?'campus':'demo');
 await mkdir(join(dist,'assets'));
 await writeFile(join(dist,'assets/index.js'),'export {}');
 await writeFile(join(dist,'index.html'),'<script type="module" src="/assets/index.js"></script>');
 return {env,dist,execution,profile};
}

test('a campus bundle without a teaching URL cannot pass readiness even when the process responds',async t=>{
 const {dist,env,profile}=await fixture(t);
 await profile('campus');
 delete env.TEACHING_REQUIRED;
 env.VITE_TEACHING_MODE='demo';
 const server=createProductionServer({env,dist,redis:async()=>'PONG'});
 const base=await listen(server);
 try{
  assert.equal((await fetch(base+'/healthz')).status,200);
  assert.equal((await fetch(base+'/api/teaching/v1/me')).status,503);
  assert.equal((await fetch(base+'/readyz')).status,503);
 }finally{await stop(server)}
 assert.throws(()=>createProductionServer({env:{...env,SKILL_EXECUTION_URL:env.SKILL_EXECUTION_URL+'/?q=1'}}),
  /SKILL_EXECUTION_URL/);
});

test('campus stays live while its empty database, roster, Redis or executor is unavailable',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const {env,dist,execution}=await fixture(t,connectionString);
 let pings=0,online=true;
 const server=createProductionServer({env,dist,redis:async([cmd])=>{
  if(cmd==='HSCAN')return ['0',[]];
  if(cmd==='HLEN')return 0;
  assert.equal(cmd,'PING');
  pings++;
  if(!online)throw Error(secret);
  return 'PONG';
 }});
 const base=await listen(server);
 try{
  const check=async(path,status,method='GET')=>{
   const response=await fetch(base+path,{method});
   assert.equal(response.status,status);
   assert.equal(response.headers.get('cache-control'),'no-store');
   if(method==='GET')assert.deepEqual(await response.json(),{status:status===200?'ok':'unavailable'});
   if(method==='HEAD')assert.equal(await response.text(),'');
  };
  await check('/readyz',405,'POST');
  await check('/healthz',200);
  assert.equal(pings,0);
  await check('/readyz',503);
  assert.equal((await pool.query("SELECT to_regclass('teaching.migrations') AS name")).rows[0].name,null);
  await migrate(pool);
  await check('/readyz',503,'HEAD');
  await seedTeaching(pool);
  await check('/readyz',200);
  online=false;
  await check('/readyz',503);
  await check('/healthz',200,'HEAD');
  online=true;
  await check('/readyz',200,'HEAD');
  await stop(execution);
  await check('/readyz',503);
  await check('/healthz',200);
 }finally{await stop(server)}
});

test('readiness coalesces probes, requires a usable build and respects the actual demo opt-out',async t=>{
 const {dist,env,profile}=await fixture(t);
 const pending=Promise.withResolvers();
 let pings=0;
 const ready=webReadiness({dist,env,teachingService:()=>assert.fail('no database for demo'),
  redis:async()=>++pings===1?pending.promise:'PONG'});
 const first=ready();
 assert.equal(ready(),first);
 pending.resolve('PONG');
 assert.equal(await first,true);
 assert.equal(pings,1);
 await profile('campus');
 assert.equal(await ready(),false);
 await profile('demo',true);
 assert.equal(await ready(),false);
 await profile('demo',false,'/demo/');
 assert.equal(await ready(),false);
 await profile('demo');
 await rm(join(dist,'assets/index.js'));
 assert.equal(await ready(),false);
 await writeFile(join(dist,'index.html'),'');
 assert.equal(await ready(),false);
 assert.equal(pings,1);
});

test('a stuck database fails within the web deadline and cannot accumulate pending probes',async t=>{
 const {dist,env}=await fixture(t,web.TEACHING_DATABASE_URL);
 const pending=Promise.withResolvers();
 let calls=0;
 const ready=webReadiness({dist,env,redis:async()=>'PONG',
  teachingService:async()=>({ready:()=>++calls===1?pending.promise:true})});
 assert.equal(await ready(),false);
 assert.equal(await ready(),false);
 assert.equal(calls,1);
 pending.resolve(true);
 assert.equal(await ready(),true);
 assert.equal(calls,2);
});
