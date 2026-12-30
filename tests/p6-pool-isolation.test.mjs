import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {Pool} from 'pg';
import {meteringPool} from '../server/conversation-runtime.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {walletRuntime} from '../server/wallet-transactions.mjs';
import {initializeScript} from '../server/wallet-scripts.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {inTransaction,lockSchool,migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {loadRedis} from './p6-load-redis.mjs';
import {env as base} from './managed-skill-fixture.mjs';

test('P6 settlement progresses with every teaching connection held and never repeats a debit',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const {redis}=await loadRedis(t);
 const env={...base,TEACHING_DATABASE_URL:connectionString};
 const iss=env.SKILL_SESSION_ISSUER,sub='S001',actor={iss,sub,role:'学生端',courseIds:[]};
 await migrate(pool);
 await replaceRoster(pool,{...teachingSnapshot(),iss});
 const managedIssuer=createHash('sha256').update(iss).digest('hex');
 await redis(['SET','platform-models:v1:'+managedIssuer,JSON.stringify({ids:[9]})]);
 await redis(['SET','course-ai:config:9',JSON.stringify({managedIssuer,kind:'local-compatible',model:'fixture',
  endpoint:'http://127.0.0.1:9999/v1',revision:1,enabled:true,inputRate:'1',outputRate:'2'})]);

 // One holder in a one-slot pool reproduces N holders in an N-slot pool.
 // Both configurations get exactly the same authorization budget.
 const school=new Pool({connectionString,max:1,connectionTimeoutMillis:1000});
 const meter=meteringPool(env),journal=walletRuntime(env,redis);
 const balance='wallet:units:'+sub,usage='skill:usage:'+sub;
 let calls=0,commits=0;
 const gateway=accountingPool=>createSkillGateway({env,redis:journal.client,
  teachingPool:()=>school,accountingPool:()=>accountingPool,fetcher:async()=>{
   calls++;
   return Response.json({choices:[{message:{content:JSON.stringify({
    answer:'完成',citations:[],insufficient:false,basis:'general'})}}],
    usage:{prompt_tokens:1000,completion_tokens:500,total_tokens:1500}});
  }});
 const shared=gateway(school),isolated=gateway(meter);
 const invoke=(api,id)=>api.conversation.invoke(actor,{id,modelId:9,revision:1,
  input:JSON.stringify({mode:'校园会话',question:'练习',sources:[]})},{
  signal:new AbortController().signal,begin:async()=>{},verify:async()=>{},delta:async()=>{},
  commit:settle=>inTransaction(school,async client=>{
   await lockSchool(client,actor);
   assert.equal(school.idleCount,0);
   commits++;
   return settle();
  })
 });
 try{
  const opening=5000000;
  const entry={id:'initialize:'+sub,actor:'A001',accountId:sub,units:opening,kind:'initialize',time:new Date().toISOString()};
  assert.equal(await journal.client(['EVAL',initializeScript,6,balance,'skill:hold:'+sub,usage,
   'voice:usage:'+sub,'payment:ledger:'+sub,'account:ledger:'+sub,opening,JSON.stringify(entry)]),1);
  const failed=randomUUID();
  await assert.rejects(invoke(shared,failed),/timeout exceeded when trying to connect/);
  assert.equal(commits,1);
  assert.equal(await redis(['GET',balance]),String(opening));
  assert.equal(await redis(['LLEN',usage]),0);
  assert.equal(await shared.conversation.lookup(actor,failed),undefined);

  // Never redispatch the failed invocation. A separate purchase exercises
  // independent AI prepare/finish and P4 posting while the same lock is held.
  const id=randomUUID(),reply=await invoke(isolated,id);
  assert.equal(reply.points,2);
  assert.deepEqual(await isolated.conversation.lookup(actor,id),reply);
  assert.deepEqual(await invoke(isolated,id),reply);
  assert.equal(calls,2);
  assert.equal(commits,2);
  assert.equal(await redis(['GET',balance]),String(opening-20000));
  assert.equal(await redis(['LLEN',usage]),1);
  assert.equal(await redis(['GET','skill:hold:'+sub]),null);
  const {aiInvocation}=JSON.parse((await redis(['LRANGE',usage,0,0]))[0]);
  assert.deepEqual((await pool.query(`SELECT s.invocation_id,s.state,s.units::int,c.receipt_confirmed
   FROM teaching.ai_settlements s JOIN teaching.studio_provider_calls c USING (iss,invocation_id)`)).rows,
   [{invocation_id:aiInvocation,state:'confirmed',units:20000,receipt_confirmed:true}]);
  assert.deepEqual((await pool.query(`SELECT e.delta_units::int FROM teaching.wallet_entries e
   JOIN teaching.wallet_intents i USING(iss,attempt) JOIN teaching.wallet_confirmations c USING(iss,attempt)
   WHERE i.kind='charge' AND c.applied`)).rows,[{delta_units:-20000}]);
  assert.deepEqual((await reconcileWallet({pool,env,redis})).issues,[]);
 }finally{
  await Promise.all([shared.close(),isolated.close(),journal.close(),meter.end(),school.end()]);
 }
});
