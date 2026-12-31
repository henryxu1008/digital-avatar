import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot,seedTeaching} from './teaching-fixture.ts';
import {loadRedis} from './p6-load-redis.mjs';
import {migrate} from '../server/teaching/db.ts';
import {writeRoom} from '../server/teaching/conversations.ts';
import {conversationOptions,teachingWebPoolMax} from '../server/deployment-config.mjs';
import {createConversationWorker} from '../server/conversation-worker.mjs';

test('conversation topology defaults to integrated and rejects ambiguous or restricted worker settings',async()=>{
 assert.equal(teachingWebPoolMax({}),10);
 assert.equal(teachingWebPoolMax({TEACHING_WEB_POOL_MAX:'16'}),16);
 for(const value of ['0','-1','1.1','33','16x',''])assert.throws(()=>teachingWebPoolMax({TEACHING_WEB_POOL_MAX:value}),/POOL_MAX/);
 assert.deepEqual(conversationOptions({}),{external:false,concurrency:1});
 const external={TEACHING_CONVERSATION_MODE:'external',TEACHING_DATABASE_URL:'postgres://unused'};
 assert.deepEqual(conversationOptions({...external,TEACHING_CONVERSATION_CONCURRENCY:'8'}),{external:true,concurrency:8});
 for(const slots of ['0','9','2.5','08','2 ','',4]){
  assert.throws(()=>conversationOptions({...external,TEACHING_CONVERSATION_CONCURRENCY:slots}),/CONCURRENCY/);
 }
 for(const values of [{TEACHING_CONVERSATION_MODE:'worker'},{TEACHING_CONVERSATION_DISPATCH:'0'},
  {TEACHING_REQUIRED:'false'},{TEACHING_DATABASE_URL:''},{PILOT_DELIVERY_ID:'test'}]){
  assert.throws(()=>conversationOptions({...external,...values}),/TEACHING_CONVERSATION/);
 }
 await assert.rejects(createConversationWorker({env:{}}),/MODE=external/);
 await assert.rejects(createConversationWorker({env:external}),/store configuration/);
});

test('dedicated worker checks the roster, reconnects its own PG listener, honors pause and releases its connections',async t=>{
 const [{pool,connectionString},store]=await Promise.all([teachingDatabase(t),loadRedis(t)]);
 await migrate(pool);
 const issuer=teachingSnapshot().iss;
 const env={...store.env,SKILL_SESSION_ISSUER:issuer,TEACHING_DATABASE_URL:connectionString,
  SKILL_SESSION_SECRET:randomUUID(),SKILL_SESSION_AUDIENCE:'worker-test',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),
  TEACHING_CONVERSATION_MODE:'external',TEACHING_CONVERSATION_DISPATCH:'false',TEACHING_CONVERSATION_CONCURRENCY:'2'};
 await assert.rejects(createConversationWorker({env}),/not ready/);
 await seedTeaching(pool);
 const actor={iss:issuer,sub:'S001',role:'学生端',courseIds:[]};
 const {conversationId:id}=await writeRoom(pool,actor,randomUUID(),{kind:'create',body:{title:'恢复',participants:[]}});
 const listener=async previous=>{
  for(let attempt=0;attempt<150;attempt++){
   const {rows}=await pool.query(`SELECT pid FROM pg_stat_activity WHERE datname=current_database()
    AND application_name='digital-avatar-wake' AND state='idle' AND query LIKE 'LISTEN %'`);
   if(rows.length===1&&rows[0].pid!==previous)return rows[0].pid;
   await wait(100);
  }
  assert.fail('Dedicated PG listener did not subscribe');
 };
 const worker=await createConversationWorker({env});
 try{
  assert.equal(worker.concurrency,2);
  const pid=await listener();
  // Only this fixture's disposable PostgreSQL session is interrupted.
  const stopped=await pool.query(`SELECT pg_terminate_backend(pid) AS ok FROM pg_stat_activity
   WHERE datname=current_database() AND application_name='digital-avatar-wake' AND pid=$1`,[pid]);
  assert.deepEqual(stopped.rows,[{ok:true}]);
  const {taskId}=await writeRoom(pool,actor,randomUUID(),{kind:'send',id,body:{expectedRevision:1,text:'排队',
   generate:{modelId:42,revision:1,selection:{}}}},undefined,true);
  await listener(pid);
  await pool.query("SELECT pg_notify('digital_avatar_conversations','')");
  await wait(150);
  const state=await pool.query('SELECT status,lease,dispatched_at FROM teaching.conversation_tasks WHERE id=$1',[taskId]);
  assert.deepEqual(state.rows,[{status:'queued',lease:null,dispatched_at:null}]);
 }finally{await Promise.all([worker.close(),worker.close()])}
 const remaining=async()=>(await pool.query(`SELECT pid FROM pg_stat_activity WHERE datname=current_database()
  AND application_name IN ('digital-avatar-wake','digital-avatar-consumer','digital-avatar-meter')`)).rowCount;
 for(let i=0;i<50&&await remaining();i++)await wait(50);
 assert.equal(await remaining(),0);
});
