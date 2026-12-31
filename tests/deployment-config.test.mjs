import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {parseExecutionConfig,parseExecutionUrl,parseWebConfig} from '../server/deployment-config.mjs';
import {createExecutionServer} from '../server/skill-execution-service.mjs';
import {secret,web} from './deployment-fixture.mjs';

test('settlement requires the unified backend and cannot be enabled in a restricted delivery',()=>{
 const env={...web,MARKET_SETTLEMENT_ENABLED:'true'};
 assert.throws(()=>parseWebConfig(env),/绩效结算/);
 assert.throws(()=>parseWebConfig({...env,MARKET_SETTLEMENT_ENABLED:'yes'}),/MARKET_SETTLEMENT_ENABLED/);
 const enabled={...env,MARKET_ENABLED:'true'};
 assert.equal(parseWebConfig(enabled).teachingRequired,true);
 assert.throws(()=>parseWebConfig({...enabled,PILOT_DELIVERY_ID:'1'.repeat(64)}),/受限试点禁止绩效结算/);
});

test('shared mode forbids competing SQLite paths and validates the local streaming opt-in',()=>{
 const env={...web,PLATFORM_SHARED_STATE:'postgres',TEACHING_LOCAL_STREAM_MODELS:'17,28'};
 assert.equal(parseWebConfig(env).teachingRequired,true);
 assert.equal(parseWebConfig({...env,PAYMENT_STORE:'postgres',MARKET_ENABLED:'true'}).teachingRequired,true);
 assert.throws(()=>parseWebConfig({...env,PAYMENT_STORE:'postgres'}),/共享支付/);
 assert.throws(()=>parseWebConfig({...web,PAYMENT_STORE:'auto'}),/PAYMENT_STORE/);
 for(const key of ['CONTENT_PUBLICATION_DB','CONTENT_SAFETY_DB','SERVICE_SHARING_DB','MEMORY_DB','VOICE_DB','PAYMENT_DB'])
  assert.throws(()=>parseWebConfig({...env,[key]:'old.sqlite'}),/共享状态/);
 assert.throws(()=>parseWebConfig({...env,PLATFORM_SHARED_STATE:'auto'}),/PLATFORM_SHARED_STATE/);
 for(const models of ['*','0','1,','openai','17, 3'])
  assert.throws(()=>parseWebConfig({...env,TEACHING_LOCAL_STREAM_MODELS:models}),/TEACHING_LOCAL_STREAM_MODELS/);
});

const execution={SKILL_EXECUTION_TOKENS:JSON.stringify({T001:secret,A001:secret+'-admin'}),
 SKILL_EXECUTION_ADMINS:'["A001"]',SKILL_EXECUTION_IMAGES:'{"Python":["python:3.12-alpine"]}'};

test('only a marked demo without teaching or Studio can opt out of the teaching database',()=>{
 const missing={...web,TEACHING_DATABASE_URL:''};
 for(const mode of ['remote','campus','demo',undefined]){
  assert.throws(()=>parseWebConfig(missing,mode),/TEACHING_DATABASE_URL/);
  assert.equal(parseWebConfig(web,mode).teachingRequired,true);
 }
 const demo={...missing,TEACHING_REQUIRED:'false'};
 assert.equal(parseWebConfig(demo,'demo').teachingRequired,false);
 for(const mode of ['campus','remote',undefined])assert.throws(()=>parseWebConfig(demo,mode),/TEACHING_REQUIRED/);
 assert.throws(()=>parseWebConfig({...demo,STUDIO_BATCH_ENABLED:'true'},'demo'),/STUDIO_BATCH_ENABLED/);
 assert.throws(()=>parseWebConfig({...web,TEACHING_REQUIRED:'false'},'demo'),/TEACHING_DATABASE_URL/);
 assert.throws(()=>parseWebConfig({...web,TEACHING_REQUIRED:'0'}),/TEACHING_REQUIRED/);
 for(const db of ['https://school.test/db','postgres://db.test','postgres:missing','postgres://db.test:0/school',
  'postgresql://db.test/school#fragment','postgres://broken%zz@db.test/school']){
  assert.throws(()=>parseWebConfig({...web,TEACHING_DATABASE_URL:db}),/TEACHING_DATABASE_URL/);
 }
});

test('production URL, port, identity, and Studio options agree with the services that consume them',()=>{
 const valid=parseWebConfig(web);
 assert.equal(valid.publicOrigin,web.PLATFORM_ORIGIN);
 assert.equal(valid.port,4310);
 assert.equal(valid.host,'127.0.0.1');
 assert.equal(valid.execution.port,'4315');
 for(const origin of ['https://school.test/path','https://school.test/','https://school.test:443','http://school.test']){
  assert.throws(()=>parseWebConfig({...web,PLATFORM_ORIGIN:origin,SKILL_ALLOWED_ORIGIN:origin}),/PLATFORM_ORIGIN/);
 }
 for(const key of ['SKILL_ALLOWED_ORIGIN','SKILL_REDIS_URL','SKILL_REDIS_TOKEN','SKILL_SESSION_SECRET',
  'SKILL_SESSION_ISSUER','SKILL_SESSION_AUDIENCE','SKILL_CONFIG_ENCRYPTION_KEY'])
  assert.throws(()=>parseWebConfig({...web,[key]:' '}),new RegExp(key));
 for(const port of ['0','-1','4310.5','65536','NaN']){
  assert.throws(()=>parseWebConfig({...web,PORT:port}),/PORT/);
  assert.throws(()=>parseExecutionConfig({...execution,PORT:port}),/PORT/);
 }
 for(const suffix of ['?mode=test','#test','?','#','/path','/?mode=test']){
  const target=web.SKILL_EXECUTION_URL+suffix;
  assert.throws(()=>parseExecutionUrl(target),/SKILL_EXECUTION_URL/);
  assert.throws(()=>parseWebConfig({...web,SKILL_EXECUTION_URL:target}),/SKILL_EXECUTION_URL/);
 }
 for(const target of ['https://localhost','http://example.test','http://user@127.0.0.1','http://localhost:0'])
  assert.throws(()=>parseExecutionUrl(target),/SKILL_EXECUTION_URL/);
 assert.equal(parseExecutionUrl('http://[::1]:4315/').hostname,'[::1]');
 const studio={...web,STUDIO_BATCH_ENABLED:'true',STUDIO_BATCH_SCHEMA_MODEL_IDS:'7, 9',STUDIO_BATCH_REVIEW_MODEL_IDS:'9'};
 assert.doesNotThrow(()=>parseWebConfig(studio));
 assert.doesNotThrow(()=>parseWebConfig({...studio,STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'7,9'}));
 assert.throws(()=>parseWebConfig({...studio,STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'7,0'}),/STUDIO_DOCUMENT_SCHEMA_MODEL_IDS/);
 assert.throws(()=>parseWebConfig({...web,STUDIO_BATCH_ENABLED:'false',STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'}),/STUDIO_DOCUMENT_SCHEMA_MODEL_IDS/);
 assert.throws(()=>parseWebConfig({...studio,STUDIO_BATCH_ENABLED:'false'}),/REVIEW_MODEL_IDS/);
 assert.throws(()=>parseWebConfig({...studio,STUDIO_BATCH_REVIEW_MODEL_IDS:'8'}),/REVIEW_MODEL_IDS/);
 assert.throws(()=>parseWebConfig({...studio,STUDIO_BATCH_SCHEMA_MODEL_IDS:'7,,9'}),/SCHEMA_MODEL_IDS/);
 assert.throws(()=>parseWebConfig({...web,CREDIT_AUTOMATION_TOKEN:secret}),/CREDIT_AUTOMATION_STATE/);
 assert.throws(()=>parseWebConfig({...web,CREDIT_AUTOMATION_STATE:join(tmpdir(),'history')}),/CREDIT_AUTOMATION_TOKEN/);
 assert.throws(()=>parseWebConfig({...web,CREDIT_AUTOMATION_TOKEN:secret,CREDIT_AUTOMATION_STATE:'relative'}),/CREDIT_AUTOMATION_STATE/);
});

test('execution preflight uses the same principal and backend rules without opening SQLite',()=>{
 const {options,port}=parseExecutionConfig(execution);
 assert.equal(port,4315);
 assert.deepEqual(options.admins,['A001']);
 assert.deepEqual(options.images.Python,['python:3.12-alpine']);
 for(const tokens of ['{}','null','[]',JSON.stringify({T001:secret,A001:secret}),
  JSON.stringify({T001:secret,A001:'short'}),JSON.stringify({T001:secret,A001:' '+secret})])
  assert.throws(()=>parseExecutionConfig({...execution,SKILL_EXECUTION_TOKENS:tokens}),/SKILL_EXECUTION_TOKENS/);
 for(const admins of ['null','{}','["missing"]'])assert.throws(
  ()=>parseExecutionConfig({...execution,SKILL_EXECUTION_ADMINS:admins}),/SKILL_EXECUTION_ADMINS/);
 for(const images of ['null','[]','{"bogus":[]}','{"Python":"invalid"}','{"Node.js":[""]}'])assert.throws(
  ()=>parseExecutionConfig({...execution,SKILL_EXECUTION_IMAGES:images}),/SKILL_EXECUTION_IMAGES/);
});

test('CLI checks the deployed profile, not a runtime VITE override, without echoing sensitive input',async t=>{
 const cwd=await mkdtemp(join(tmpdir(),'avatar-config-'));
 t.after(()=>rm(cwd,{recursive:true,force:true}));
 for(const dir of ['server','deploy','dist'])await mkdir(join(cwd,dir));
 for(const file of ['deploy/check-config.mjs','server/deployment-config.mjs','server/build-profile.mjs'])
  await copyFile(new URL('../'+file,import.meta.url),join(cwd,file));
 function check(mode,env,status,key){
  const result=spawnSync(process.execPath,['deploy/check-config.mjs',mode],{cwd,env,encoding:'utf8',timeout:10000});
  assert.equal(result.status,status);
  assert.ok(!(result.stdout+result.stderr).includes(secret));
  if(key)assert.ok(result.stderr.includes(key));
 }
 const profile=(mode,staticPreview=false)=>writeFile(join(cwd,'dist','deployment-profile.json'),
  JSON.stringify({mode,staticPreview,base:'/',entries:['assets/index.js']}));
 const demo={...web,TEACHING_DATABASE_URL:'',TEACHING_REQUIRED:'false',VITE_TEACHING_MODE:'demo'};
 check('web',demo,1,'TEACHING_REQUIRED');
 await profile('demo');
 check('web',demo,0);
 await profile('campus');
 check('web',demo,1,'TEACHING_REQUIRED');
 check('web',web,0);
 check('web',{...web,CREDIT_AUTOMATION_TOKEN:secret},1,'CREDIT_AUTOMATION_STATE');
 check('web',{...web,TEACHING_DATABASE_URL:''},1,'TEACHING_DATABASE_URL');
 check('web',{...web,SKILL_EXECUTION_URL:web.SKILL_EXECUTION_URL+'/?mode='+secret},1,'SKILL_EXECUTION_URL');
 await profile('campus',true);
 check('web',web,1,'静态');
 check('execution',execution,0);
 check('execution',{...execution,SKILL_EXECUTION_TOKENS:'{"T001":"'+secret},1,'SKILL_EXECUTION_TOKENS');
});

test('execution liveness is separate from a shared daemon probe and does not grant API access',async t=>{
 let probes=0;
 const pending=Promise.withResolvers();
 const server=createExecutionServer({tokens:{T001:secret}},async()=>++probes===1?pending.promise:{stdout:'sha256:py\nsha256:node\n'});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{pending.resolve(false);return new Promise(resolve=>server.close(resolve))});
 const get=(path,method='GET')=>fetch('http://127.0.0.1:'+server.address().port+path,{method});
 assert.equal((await get('/api/learning-execution/snapshot')).status,401);
 assert.equal((await get('/readyz','POST')).status,405);
 assert.equal((await get('/healthz')).status,200);
 assert.equal(probes,0);
 const requests=[];
 for(let i=0;i<2;i++){
  const arrived=once(server,'request');
  requests.push(get('/readyz'));await arrived;
 }
 assert.equal(probes,1);
 pending.reject(Error(secret));
 for(const response of await Promise.all(requests)){
  assert.equal(response.status,503);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{status:'unavailable'});
 }
 assert.equal((await get('/healthz')).status,200);
 assert.equal(probes,1);
 assert.deepEqual(await (await get('/readyz')).json(),{status:'ok'});
 assert.equal(probes,2);
});

test('one bounded Docker inspect covers only the enabled images selected for execution',async t=>{
 const pending=Promise.withResolvers(),started=Promise.withResolvers(),calls=[];
 const python='school/python:1',alternate='school/python:2',node='node:22-alpine',browser='school/browser:local';
 const installed=new Set([python,node,browser]);
 const server=createExecutionServer({tokens:{A001:secret},admins:['A001'],images:{Python:[python,alternate]},browserImage:browser},
  async(command,args,options)=>{
   calls.push({command,args,options});
   if(calls.length===1){started.resolve();await pending.promise}
   const images=args.slice(4);
   if(images.some(image=>!installed.has(image)))throw Error('Missing local image '+alternate);
   return {stdout:images.map((_,i)=>'sha256:'+i+'\n').join('')};
  });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{pending.resolve();return new Promise(resolve=>server.close(resolve))});
 const base='http://127.0.0.1:'+server.address().port;
 async function configure(name,image,enabled){
  const result=await fetch(base+'/api/learning-execution/admin/config',{method:'POST',
   headers:{authorization:'Bearer '+secret,'x-execution-owner':'A001','content-type':'application/json'},
   body:JSON.stringify({name,image,enabled,cpu:0.5,memory:128,timeout:60,parallel:2})});
  assert.equal(result.status,200);
 }
 const status=async code=>{
  const response=await fetch(base+'/readyz');
  assert.equal(response.status,code);
  assert.deepEqual(await response.json(),{status:code===200?'ok':'unavailable'});
 };
 const first=status(503);
 await started.promise;
 assert.equal(calls[0].command,'docker');
 assert.deepEqual(calls[0].args,['image','inspect','--format','{{.Id}}',python,node,browser]);
 assert.ok(calls[0].options.timeout>0&&calls[0].options.timeout<5000);
 await configure('Python',alternate,true);
 pending.resolve();
 await first; // An old selection cannot report success after a switch.
 await status(503);
 assert.deepEqual(calls[1].args.slice(4),[alternate,node,browser]);
 installed.add(alternate);
 await status(200);
 await configure('无头浏览器',browser,false);
 installed.delete(browser);
 await status(200);
 assert.deepEqual(calls[3].args.slice(4),[alternate,node]);
 for(const [name,image] of [['Python',alternate],['Node.js',node],['JavaScript',node]])await configure(name,image,false);
 await status(503);
 assert.equal(calls.length,4);
});

test('a missing execution table fails readiness without repair or starting the injected runner',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'avatar-store-ready-'));
 const filename=join(dir,'fixture.sqlite');
 const server=createExecutionServer({filename,tokens:{T001:secret},runner:()=>assert.fail('unexpected job')},
  ()=>assert.fail('injected runners need no Docker daemon'));
 const db=new DatabaseSync(filename);
 t.after(async()=>{
  db.close();
  await new Promise(resolve=>server.close(resolve));
  await rm(dir,{recursive:true,force:true});
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const status=async path=>(await fetch('http://127.0.0.1:'+server.address().port+path,{method:'HEAD'})).status;
 assert.equal(await status('/readyz'),200);
 db.exec('ALTER TABLE tasks RENAME TO temporarily_offline');
 assert.equal(await status('/readyz'),503);
 assert.equal(await status('/healthz'),200);
 db.exec('ALTER TABLE temporarily_offline RENAME TO tasks');
 assert.equal(await status('/readyz'),200);
 assert.equal(db.prepare('SELECT COUNT(*) AS total FROM tasks').get().total,0);
});
