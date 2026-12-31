import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {setImmediate as next,setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {createProductionServer} from '../server/production.mjs';
import {teachingHttp} from '../server/teaching/http.ts';
import {courseChat} from '../server/teaching/course-chat.ts';
import {experimentRewards} from '../server/teaching/experiment-rewards.ts';
import {captureRecoveryLogs} from './recovery-log-capture.mjs';

const issuer='https://private.invalid',env={TEACHING_DATABASE_URL:'postgres://unused.invalid/synthetic',SKILL_SESSION_ISSUER:issuer};
const lost=code=>Object.assign(Error('private connection details'),{code});
const socket=()=>Error('private HTTP transport',{cause:lost('UND_ERR_SOCKET')});
const reward={id:'private-id',course_id:1,recipient_id:'private-student',payer_id:null,units:10000};
const capture=t=>captureRecoveryLogs(t,/private|unused|wallet:|teaching:/);
async function until(check){
 for(let i=0;i<300;i++){
  if(check())return;
  await delay(20);
 }
 assert.fail('recovery did not progress');
}

test('Node diagnostics during recovery stay visible without entering the structured log',async t=>{
 const logs=capture(t);
 await next();
 console.error('(node:1876) ExperimentalWarning: Type Stripping is an experimental feature');
 console.warn(JSON.stringify({component:'course-chat',event:'unavailable'}));
 assert.deepEqual(logs,[{component:'course-chat',event:'unavailable'}]);
 assert.throws(()=>console.warn('malformed delivery record'),SyntaxError);
 assert.throws(()=>console.info('{"message":"private"}'),assert.AssertionError);
});

test('startup reconnects both delivery scans once before the next minute without repeating successful siblings',async t=>{
 const logs=capture(t),ticks=[];
 const schedule=globalThis.setInterval;
 t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{
  if(ms===60000)ticks.push(fn);
  return schedule(fn,ms,...args);
 });
 let scans=0,queries=0,accounting=0,journal=0,authorizations,meter;
 // The separate wallet automation scheduler also starts on listen. Model
 // another replica holding its advisory lock without opening a real socket.
 t.mock.method(Pool.prototype,'connect',async()=>({
  release(){},
  async query(sql){
   if(sql.includes("pg_try_advisory_xact_lock(hashtext('wallet-automation')"))return {rows:[{held:false}]};
   assert.match(sql,/^(BEGIN|COMMIT|ROLLBACK)/);
   return {rows:[]};
  }
 }));
 t.mock.method(Pool.prototype,'query',async function(sql){
  if(sql.includes('SKIP LOCKED')){
   authorizations=this;
   if(++queries===1)throw Error('Connection terminated unexpectedly');
   return {rows:[]};
  }
  if(sql.includes('experiment_rewards'))return {rows:[{pending:0}]};
  // Both sweeps page by 100. Count the actual stores independently.
  if(sql.includes('FROM teaching.wallet_intents')){
   journal++;
   return {rows:[]};
  }
  if(sql.includes('FROM teaching.ai_settlements')&&sql.includes('LIMIT 100')){
   meter=this;
   accounting++;
   return {rows:[]};
  }
  return {rows:[{active:0,stale:0,pending:0,mismatch:0,unconfirmed:0,unknown:0,unpriced:0,blocked:0}]};
 });
 const server=createProductionServer({env,gateway:{},redis:async ([op])=>{
  if(op==='HSCAN'){
   if(++scans===1)throw socket();
   return ['0',[]];
  }
  assert.equal(op,'HLEN');
  return 0;
 }});
 server.listen(0,'127.0.0.1');
 try{
  await once(server,'listening');
  await until(()=>logs.filter(row=>row.event==='unavailable').length===2);
  assert.deepEqual([accounting,journal],[1,1]);
  assert.ok(meter&&authorizations&&meter!==authorizations);
  for(const tick of ticks){tick();tick()}
  await until(()=>logs.filter(row=>row.event==='recovered').length===2);
  assert.equal(scans,2);
  assert.equal(queries,2);
  assert.deepEqual([accounting,journal],[2,2]); // startup plus the coalesced timer ticks
  for(const [component,dependency,code] of [['course-chat','redis','UND_ERR_SOCKET'],['experiment-rewards','postgres','PG_CONNECTION_LOST']]){
   const entries=logs.filter(row=>row.component===component);
   assert.deepEqual(entries.map(row=>row.event),['unavailable','recovered']);
   assert.equal(entries[0].dependency,dependency);
   assert.equal(entries[0].code,code);
   assert.equal(entries[1].pending,0);
  }
 }finally{
  await new Promise(resolve=>server.close(resolve));
  await server.teachingClosed;
 }
});

test('a retry rechecks the pilot, stops at one reconnect and never replays a wallet operation',async t=>{
 const logs=capture(t);
 const context={signal:new AbortController().signal};
 let checks=0,scans=0,queries=0,writes=0,denied=0,busy=0;
 const chat=courseChat({},issuer,async()=>{scans++;throw socket()},{
  ...context,allowed:async()=>{checks++;return false}
 });
 const rewards=experimentRewards({query:async()=>{queries++;throw lost('ECONNRESET')}},issuer,async()=>assert.fail(),context);
 const policy=experimentRewards({query:async()=>{denied++;throw lost('42501')}},issuer,async()=>assert.fail(),context);
 const saturated=experimentRewards({query:async()=>{busy++;throw Error('timeout exceeded when trying to connect')}},
  issuer,async()=>assert.fail(),context);
 const monitor=experimentRewards({query:async sql=>{
  if(sql.includes('SKIP LOCKED'))return {rows:[reward]};
  if(sql.includes('SET credited_at'))return {rowCount:1};
  throw lost('ECONNRESET');
 }},issuer,async()=>{writes++;return 1},context);
 await Promise.all([chat.drain(),assert.rejects(rewards.drain(),{code:'ECONNRESET'}),assert.rejects(saturated.drain()),
  assert.rejects(policy.drain(),{code:'42501'}),assert.rejects(monitor.drain(),{code:'ECONNRESET'})]);
 assert.deepEqual({checks,scans,queries,writes,denied,busy},{checks:1,scans:1,queries:2,writes:1,denied:1,busy:1});
 assert.ok(logs.some(row=>row.code==='PG_POOL_TIMEOUT'));
 assert.ok(logs.every(row=>row.event==='unavailable'));
});

test('shutdown lets an admitted acknowledgement finish, skips new work and cancels delayed scans',async t=>{
 const logs=capture(t);
 const release=Promise.withResolvers();
 let scans=0,writes=0,ack=0;
 const redis=async ([op])=>{
  if(op==='HSCAN'){scans++;throw socket()}
  assert.equal(op,'EVAL');
  writes++;
  await release.promise;
  return 1;
 };
 const service=teachingHttp(env.TEACHING_DATABASE_URL,issuer,()=>assert.fail(),{issuer,redis});
 const pool=service.accountingPool();
 t.mock.method(pool,'query',async sql=>{
  if(sql.includes('SKIP LOCKED'))return {rows:Array(9).fill(reward)};
  if(sql.includes('SET credited_at')){assert.equal(pool.ending,false);ack++;return {rowCount:1}}
  assert.fail('no more queries expected');
 });
 const chat=service.chat(issuer,redis);
 assert.equal(chat,service.chat());
 assert.throws(()=>service.chat('other',redis),{status:503});
 assert.throws(()=>service.chat(issuer,async()=>{}),{status:503});
 const run=chat.drain();
 assert.equal(run,chat.drain());
 const paying=service.recoverRewards();
 await next();
 assert.equal(writes,8);
 const stopped=service.close();
 try{
  await next();
  assert.equal(pool.ending,false);
  assert.equal(service.recoverRewards(),undefined);
  await chat.drain();
 }finally{release.resolve()}
 await Promise.all([run,paying,stopped]);
 assert.equal(pool.ending,true);
 assert.deepEqual({scans,writes,ack},{scans:1,writes:8,ack:8});
 assert.deepEqual(logs.map(row=>row.event),['unavailable']);
});

test('shutdown waits for the active course receipt and leaves the next turn pending',async t=>{
 capture(t);
 const time=new Date().toISOString(),studentId='private-student';
 const page=['one','two'].flatMap(requestId=>[studentId+':'+requestId,JSON.stringify({
  iss:issuer,studentId,requestId,courseId:1,askedAt:time,time,
  question:'private-question',answer:'private-answer',receipt:{digest:'private-digest',text:'private-answer'}
 })]);
 const release=Promise.withResolvers(),steps=[];
 const service=teachingHttp(env.TEACHING_DATABASE_URL,issuer,()=>assert.fail(),{issuer,redis:async ([op,,field])=>{
  steps.push(op);
  if(op==='HSCAN')return ['0',page];
  assert.equal(op,'HDEL');
  assert.equal(field,page[0]);
  return 1;
 }});
 const pool=service.accountingPool();
 t.mock.method(pool,'connect',async()=>({query:async sql=>{
  if(sql.includes('INSERT INTO teaching.discussions'))return {rows:[{id:'private'}]};
  if(sql==='COMMIT'){
   steps.push('commit');
   await release.promise;
   assert.equal(pool.ending,false);
  }
 },release(){}}));
 const running=service.chat().drain();
 await next();
 const closed=service.close();
 try{
  await next();
  assert.equal(pool.ending,false);
  assert.deepEqual(steps,['HSCAN','commit']);
 }finally{release.resolve()}
 await Promise.all([closed,running]);
 assert.deepEqual(steps,['HSCAN','commit','HDEL']);
 assert.equal(pool.ending,true);
});

test('an expired pilot reports the blocked scheduler without opening a delivery or accounting connection',async t=>{
 const logs=capture(t);
 const query=t.mock.method(Pool.prototype,'query',async()=>assert.fail());
 const wallet=t.mock.fn(async()=>assert.fail());
 const server=createProductionServer({env:{...env,PLATFORM_ORIGIN:issuer,PILOT_ISOLATION:'true',
  PILOT_SCHOOL_ID:'sample',PILOT_BINDING_KEY:'b'.repeat(32),PILOT_ENVIRONMENT:'simulation',
  PILOT_TARGET:'lab',PILOT_RELEASE:'a'.repeat(40),PILOT_CONFIG_VERSION:'one',
  PILOT_DELIVERY_ID:'c'.repeat(64),PILOT_ENDS_AT:'2020-01-01T00:00:00.000Z'},gateway:{},redis:wallet});
 server.listen(0,'127.0.0.1');
 try{
  await once(server,'listening');
  await next();
  assert.deepEqual(logs.map(({time,...row})=>row),[
   {component:'pilot',event:'unavailable',dependency:'isolation',code:'PILOT_ENDED'}
  ]);
  assert.equal(query.mock.callCount(),0);
  assert.equal(wallet.mock.callCount(),0);
 }finally{
  await new Promise(resolve=>server.close(resolve));
  await server.teachingClosed;
 }
});
