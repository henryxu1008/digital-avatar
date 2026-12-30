// Closed-loop 500 signed users + real local inference and accounting.
// No operator credentials, external host or school database accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {initializeShared} from '../server/shared-import.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {loadRedis} from './p6-load-redis.mjs';
import {httpMetrics,series} from './p6-load-http.mjs';
import {startWeb,workerGroup,publish} from './p6-load-market.mjs';
import {campus,measurements,studentConnections} from './p6-load-campus.mjs';
import {stageRecorder,distribution,postgresStages} from './p6-load-stages.mjs';
import {launchLocalModel} from './p6-live.mjs';
import {wave,audit} from './p6-real-flow.mjs';

const [executable,weights,windowSeconds='1800',backend='cpu',...extra]=process.argv.slice(2);
const seconds=Number(windowSeconds);
assert.ok(executable&&weights&&Number.isSafeInteger(seconds)&&seconds>=15&&seconds<=3000&&!extra.length,
 'Supply llama-server, a local GGUF and 15–3000 seconds within the fixture login lifetime');
const elapsed=start=>Math.round(performance.now()-start);
const everyMs=2000;
async function onlineLoad(web,env,accounts,start,until,signal){
 let replacements=0,rounds=0,overruns=0,minConnected=500;
 const all=series(),windows=[];
 const {agents,read,close}=studentConnections(web,env,accounts,()=>replacements++);
 let next=start,period=series(),checkpoint=start+60000;
 try{
  await web.reply('reset');
  while(!signal.aborted&&performance.now()<until){
   await Promise.all(agents.map(async session=>{
    const began=process.hrtime.bigint();
    let status;
    try{await read(session);status=200}
    catch{status=0}
    const took=process.hrtime.bigint()-began;
    all.add(took,status,200);
    period.add(took,status,200);
   }));
   rounds++;
   const connected=new Set(agents.map(s=>s.socket).filter(s=>s&&!s.destroyed)).size;
   minConnected=Math.min(minConnected,connected);
   next+=everyMs;
   const now=performance.now();
   if(now>next){overruns++;next=now}
   if(next>=checkpoint||next>=until){
    const sample={observedMs:elapsed(start),rounds,minConnected,replacements,...period.read()};
    windows.push(sample);
    console.log('P6_SOAK_MINUTE '+JSON.stringify(sample));
    period=series();
    checkpoint+=60000;
   }
   await wait(Math.max(0,Math.min(next,until)-performance.now()));
  }
  if(period.read())windows.push({observedMs:elapsed(start),rounds,minConnected,replacements,...period.read()});
  const {peak}=await web.reply('peak');
  return {observedMs:elapsed(start),everyMs,rounds,overruns,minConnected,peak,replacements,...all.read(),windows};
 }finally{close()}
}
async function realLoad(ctx,until,signal){
 const turns=[],waves=[],buyers=ctx.buyers.slice();
 let n=0;
 while(!signal.aborted&&performance.now()<until){
  const started=performance.now();
  // Start with each concurrency, then run a four-way burst every fifth
  // interval and an eight-way burst every tenth. Never overlap batches.
  const size=[1,4,8][n]??(n%10===9?8:n%5===4?4:1);
  waves.push(await wave({...ctx,buyers},size,turns,1));
  buyers.push(...buyers.splice(0,size));
  n++;
  await wait(Math.max(0,Math.min(until,started+12000)-performance.now()));
 }
 return {waves,turns};
}

test('P6 sustained 500-user and real-model workload',{timeout:(seconds+900)*1000},async tc=>{
 const cleanup=[],t={after:f=>cleanup.unshift(f)};
 tc.after(async()=>{
  const errors=[];
  for(const end of cleanup)try{await end()}catch(error){errors.push(error)}
  if(errors.length)throw new AggregateError(errors,'Soak teardown failed');
 });
 const dir=await mkdtemp(join(tmpdir(),'p6-soak-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const [{pool,connectionString},{env:store,redis}]=await Promise.all([teachingDatabase(t),loadRedis(t)]);
 await migrate(pool);
 const roster=experimentSnapshot(),ids=await replaceRoster(pool,roster);
 await initializeShared(pool,roster.iss);
 await stageRecorder(pool);
 const origin='https://p6.invalid';
 const env={...store,SKILL_SESSION_ISSUER:roster.iss,TEACHING_DATABASE_URL:connectionString,
  MARKET_ENABLED:'true',PLATFORM_SHARED_STATE:'postgres',PLATFORM_ORIGIN:origin,SKILL_ALLOWED_ORIGIN:origin,
  TEACHING_CONVERSATION_MODE:'external',TEACHING_LOCAL_STREAM_MODELS:'17',
  SKILL_SESSION_SECRET:randomUUID(),SKILL_SESSION_AUDIENCE:'p6',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),
  SERVICE_SHARING_ENCRYPTION_KEY:randomUUID()};
 const model={url:await launchLocalModel(t,dir,redis,roster.iss,executable,weights,'6',8,backend)};
 const [courseId,otherCourseId]=roster.courses.map(c=>ids.get(c.externalId));
 const context={env,model,courseId,otherCourseId,http:httpMetrics()};
 const nodes=await Promise.all(['A','B'].map(n=>startWeb(t,n,context)));
 const {timed,samples}=measurements(tc.signal);
 const school=await campus(pool,context,nodes,timed);
 const buyers=school.roster.classes[0].studentIds.slice(0,8);
 assert.equal(buyers.length,8);
 const workers=workerGroup(t,{...context,worker:new URL('./p6-multi-worker.mjs',import.meta.url)});
 await workers.scale(2,4);
 const ref=await publish(nodes,buyers,{configured:true,allowOpen:true});
 const ctx={env,pool,redis,buyers,workers,nodes,ref};
 const start=performance.now(),until=start+seconds*1000;
 console.log('P6_SOAK_START '+JSON.stringify({seconds,at:new Date().toISOString(),campus:school.stats}));
 const stop=new AbortController();
 const supervise=async work=>{
  try{return await work}catch(error){stop.abort();throw error}
 };
 const [online,modelRun]=await Promise.allSettled([
  supervise(onlineLoad(nodes[0],env,school.roster.accounts,start,until,stop.signal)),
  supervise(realLoad(ctx,until,stop.signal))
 ]);
 if(online.status==='rejected')throw online.reason;
 console.log('P6_SOAK_HTTP '+JSON.stringify(online.value));
 if(modelRun.status==='rejected')throw modelRun.reason;
 const {waves,turns}=modelRun.value;
 const accounting=await audit(ctx,turns);
 const first=t=>t.wire.first-t.wire.start;
 const real={waves:waves.length,turns:turns.length,peakStreams:Math.max(...waves.flatMap(w=>w.peakStreamsPerBatch)),
  perConcurrency:[1,4,8].map(n=>({concurrency:n,samples:waves.filter(w=>w.concurrency===n).length*n})),
  postgres:await postgresStages(pool,turns.map(t=>t.taskId)),providerFirst:distribution(turns.map(first)),
  providerComplete:distribution(turns.map(t=>t.wire.done-t.wire.start)),
  clientFirst:distribution(turns.map(t=>t.firstVisibleMs)),clientComplete:distribution(turns.map(t=>t.completeMs)),
  visibleBeforeComplete:turns.filter(t=>t.priorToCompletion).length,
  late:turns.filter(t=>first(t)>3000||t.firstVisibleMs>3000).length};
 const report={scope:'local-docker',backend,seconds,campus:school.stats,samples,online:online.value,
  http:context.http.summary(),real,accounting};
 const o=online.value;
 const httpPass=o.meetsP95&&o.minConnected===500&&!o.replacements&&o.observedMs>=seconds*1000
  &&report.http.market.meetsP95&&report.http.singleWeb.meetsP95;
 const modelPass=real.peakStreams===8&&real.late===0&&real.providerComplete.p95Ms<=2000&&real.visibleBeforeComplete===turns.length;
 console.log('P6_SOAK_REPORT '+JSON.stringify({...report,httpPass,modelPass}));
 assert.equal(o.requests,o.rounds*500);
 if(seconds>=1800)assert.ok(httpPass&&modelPass,'Sustained release targets not all met');
});
