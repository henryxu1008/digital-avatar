import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {parseArgs} from 'node:util';
import test from 'node:test';
import {migrate} from '../server/teaching/db.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {loadRedis,walletProbe} from './p6-load-redis.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {modelServer,startWeb,publish,command,verifyTurn} from './p6-load-market.mjs';
import {campus,measurements} from './p6-load-campus.mjs';
import {modelWaves,streamWaves,faults,audit} from './p6-load-faults.mjs';
import {httpMetrics} from './p6-load-http.mjs';

const {values:options}=parseArgs({options:{preflight:{type:'boolean'},streams:{type:'boolean'}}});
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
  SKILL_SESSION_SECRET:randomUUID(),SKILL_SESSION_AUDIENCE:'p6',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()};
 const probe=await walletProbe(pool,env,redis);
 console.log('P6_REDIS '+JSON.stringify({image,...probe}));
 const model=await modelServer(t);
 const [courseId,otherCourseId]=roster.courses.map(c=>ids.get(c.externalId));
 const http=httpMetrics();
 const context={model,env,courseId,otherCourseId,http};
 const nodes=await Promise.all(['A','B'].map(node=>startWeb(t,node,context)));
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
 const setup={t,pool,env,redis,nodes,ref,context,buyers,model,timed,roster:school?.roster};
 console.log('P6_PREFLIGHT '+JSON.stringify(await audit(setup,1,0)));
 if(options.preflight){
  console.log('P6_HTTP '+JSON.stringify(http.summary()));
  return;
 }
 if(options.streams){
  const waves=await streamWaves(setup);
  const accounting=await audit(setup,1+waves.reduce((n,w)=>n+w.turns,0),0);
  console.log('P6_STREAMS '+JSON.stringify({image,waves,samples,accounting,http:http.summary()}));
  return;
 }
 const waves=await modelWaves(setup);
 const failures=await faults(setup);
 const accounting=await audit(setup,1+buyers.length*waves.length+2,2);
 console.log('P6_REPORT '+JSON.stringify({image,school:school.stats,samples,waves,failures,accounting,http:http.summary()}));
});
