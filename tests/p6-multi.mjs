// Real local inference with the application's Web/worker/wallet stack.
// Only the synthetic roster, disposable databases and loopback model are used.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {initializeShared} from '../server/shared-import.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {loadRedis} from './p6-load-redis.mjs';
import {launchLocalModel} from './p6-live.mjs';
import {stageRecorder} from './p6-load-stages.mjs';
import {publish,startWeb,workerGroup} from './p6-load-market.mjs';
import {audit,wave,pollMs} from './p6-real-flow.mjs';

const [executable,weights,count='20',threads='6',backend='cpu',...extra]=process.argv.slice(2);
assert.ok(['cpu','vulkan','cuda'].includes(backend));
assert.ok(executable&&weights,'Pass local llama-server and GGUF paths');
assert.match(count,/^(?:[1-9]|1[0-9]|20)$/);
assert.deepEqual(extra,[]);
// Round each stratum up to a whole batch. The 20-sample acceptance
// run exercises 20 single, 20 four-way and 24 eight-way requests.
const minSamples=Number(count);

test('Real loopback model, two Webs, two workers, P3 events and P4 debits',{timeout:3600000},async tc=>{
 const cleanup=[],t={after:f=>cleanup.unshift(f)};
 tc.after(async()=>{
  const errors=[];
  for(const f of cleanup)try{await f()}catch(e){errors.push(e)}
  if(errors.length)throw new AggregateError(errors,'P6 multi teardown failed');
 });
 const dir=await mkdtemp(join(tmpdir(),'p6-multi-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const [{pool,connectionString},{env:store,redis}]=await Promise.all([teachingDatabase(t),loadRedis(t)]);
 await migrate(pool);
 const roster=experimentSnapshot(),buyers=roster.classes[0].studentIds;
 for(let i=3;i<=8;i++){
  const id='M00'+i;
  buyers.push(id);roster.accounts.push({id,name:'联调学生 '+i,enabled:true,role:'学生端'});
 }
 const ids=await replaceRoster(pool,roster);
 await initializeShared(pool,roster.iss);
 await stageRecorder(pool);
 const origin='https://p6.invalid',model={url:await launchLocalModel(t,dir,redis,roster.iss,executable,weights,threads,8,backend)};
 const env={...store,PLATFORM_SHARED_STATE:'postgres',MARKET_ENABLED:'true',SKILL_SESSION_ISSUER:roster.iss,
  TEACHING_DATABASE_URL:connectionString,TEACHING_CONVERSATION_MODE:'external',TEACHING_LOCAL_STREAM_MODELS:'17',
  PLATFORM_ORIGIN:origin,SKILL_ALLOWED_ORIGIN:origin,SKILL_SESSION_SECRET:randomUUID(),SKILL_SESSION_AUDIENCE:'p6',
  SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),SERVICE_SHARING_ENCRYPTION_KEY:randomUUID()};
 const [courseId,otherCourseId]=roster.courses.map(c=>ids.get(c.externalId));
 const context={env,model,courseId,otherCourseId};
 const nodes=await Promise.all(['A','B'].map(n=>startWeb(t,n,context)));
 const workers=workerGroup(t,{...context,worker:new URL('./p6-multi-worker.mjs',import.meta.url)});
 await workers.scale(2,4);
 const ref=await publish(nodes,buyers,{configured:true});
 const ctx={env,pool,redis,buyers,workers,nodes,ref},turns=[],waves=[];
 for(const n of [1,4,8])waves.push(await wave(ctx,n,turns,minSamples));
 const accounting=await audit(ctx,turns);
 const meetsLimits=waves.every(w=>w.sampleSufficient&&w.fullConcurrency&&w.visibleBeforeComplete===w.samples&&
  !w.firstTokenBreaches&&w.withinLocalP95);
 console.log('P6_MULTI_REPORT '+JSON.stringify({model:'qwen-local',engine:'llama.cpp '+backend.toUpperCase(),slots:8,continuousBatching:true,cachePrompt:true,
  threads:Number(threads),webs:2,workers:workers.topology(),pollMs,waves,accounting,meetsLimits}));
 if(minSamples===20)assert.ok(meetsLimits,'The inference/first-token release limits were not all met');
});
