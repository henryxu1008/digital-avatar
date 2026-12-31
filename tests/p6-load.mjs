import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {parseArgs} from 'node:util';
import test from 'node:test';
import {migrate} from '../server/teaching/db.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {loadRedis,walletProbe} from './p6-load-redis.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {modelServer,startWeb,workerGroup,publish,command,verifyTurn} from './p6-load-market.mjs';
import {campus,measurements,online} from './p6-load-campus.mjs';
import {modelWaves,streamWaves,mixedLoad,webHandoff,faults,audit} from './p6-load-faults.mjs';
import {httpMetrics} from './p6-load-http.mjs';
import {stageRecorder} from './p6-load-stages.mjs';

const {values:options}=parseArgs({options:{preflight:{type:'boolean'},streams:{type:'boolean'},split:{type:'boolean'},tuned:{type:'boolean'}}});
assert.ok(!(options.preflight&&options.streams),'Choose either --preflight or --streams');
test('P6 isolated capacity and failure recovery', {timeout:900000},async testContext=>{
 // Shutdown web workers before their dependencies even on assertion failures.
 const cleanup=[],t={after:close=>cleanup.unshift(close)};
 testContext.after(async()=>{
  const errors=[];
  for(const close of cleanup)try{await close()}catch(error){errors.push(error)}
  if(errors.length)throw new AggregateError(errors,'P6 isolated teardown failed');
 });
 const [{pool,connectionString},{env:store,redis,image}]=await Promise.all([teachingDatabase(t),loadRedis(t)]);
 await migrate(pool);
 await stageRecorder(pool);
 const roster=experimentSnapshot();
 if(options.streams){
  for(let n=3;n<=8;n++){
   const id='P00'+n;
   roster.accounts.push({id,name:'模型学生 '+id,enabled:true,role:'学生端'});
   roster.classes[0].studentIds.push(id);
  }
 }
 const ids=await replaceRoster(pool,roster);
 const origin='https://p6.invalid';
 const env={...store,SKILL_SESSION_ISSUER:roster.iss,TEACHING_DATABASE_URL:connectionString,
  MARKET_ENABLED:'true',PLATFORM_ORIGIN:origin,SKILL_ALLOWED_ORIGIN:origin,
  ...(options.split?{TEACHING_CONVERSATION_MODE:'external'}:{}),
  ...(options.tuned?{TEACHING_WEB_POOL_MAX:'16'}:{}),
  SKILL_SESSION_SECRET:randomUUID(),SKILL_SESSION_AUDIENCE:'p6',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()};
 const probe=await walletProbe(pool,env,redis);
 console.log('P6_REDIS '+JSON.stringify({image,...probe}));
 const model=await modelServer(t);
 const [courseId,otherCourseId]=roster.courses.map(c=>ids.get(c.externalId));
 const http=httpMetrics();
 const context={model,env,courseId,otherCourseId,http};
 const nodes=await Promise.all(['A','B'].map(node=>startWeb(t,node,context)));
 const workers=options.split?workerGroup(t,context):undefined;
 if(workers)await workers.scale(1,1);
 const buyers=[...roster.classes[0].studentIds];
 const {timed,samples}=measurements(testContext.signal);
 const school=options.preflight||options.streams?undefined:await campus(pool,context,nodes,timed);
 if(school){
  buyers.push(...school.roster.classes[0].studentIds.slice(2,8));
  console.log('P6_CAMPUS '+JSON.stringify(school.stats));
 }
 const ref=await publish(nodes,buyers);
 const turn=command('S001',{action:'invoke',...ref,text:'课堂练习'});
 await verifyTurn(nodes,turn,await nodes[0].market('S001',turn));
 assert.equal(model.calls.length,1);
 if(workers)assert.equal(model.calls[0],workers.members[0].node);
 const setup={t,pool,env,redis,nodes,workers,ref,context,buyers,model,timed,roster:school?.roster};
 console.log('P6_PREFLIGHT '+JSON.stringify(await audit(setup,1,0)));
 if(options.preflight){
  console.log('P6_HTTP '+JSON.stringify(http.summary()));
  return;
 }
 if(options.streams){
  const waves=await streamWaves(setup);
  const handoff=workers?await webHandoff(setup):undefined;
  const accounting=await audit(setup,1+(handoff?.turns??0)+waves.reduce((n,w)=>n+w.turns,0),0);
  console.log('P6_STREAMS '+JSON.stringify({image,waves,handoff,samples,accounting,http:http.summary()}));
  return;
 }
 if(workers)await workers.scale(2,4);
 const waves=await modelWaves(setup);
 const mixed=workers?await mixedLoad(setup,async()=>{
  const mix=httpMetrics(),run=measurements(testContext.signal);
  const sockets=await online(nodes[0],env,school.roster.accounts,run.timed,mix);
  return {...sockets,...mix.summary().singleWeb};
 }):undefined;
 const failures=await faults(setup);
 const accounting=await audit(setup,1+buyers.length*waves.length+(mixed?.turns??0)+2,2);
 console.log('P6_REPORT '+JSON.stringify({image,webPool:Number(env.TEACHING_WEB_POOL_MAX??10),school:school.stats,samples,waves,mixed,failures,accounting,http:http.summary()}));
 if(workers){
  const metrics=http.summary();
  assert.ok(metrics.singleWeb.meetsP95&&mixed.online.meetsP95,'500 online HTTP P95 over budget');
  assert.ok(metrics.market.meetsP95&&metrics.marketExpected200.meetsP95,'market HTTP P95 over budget');
 }
});
