import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {Worker,QueueEvents,Queue,createPostgresBackend,withBackend} from 'bullmq';
import {Pool} from 'pg';
import {studioPlanInput} from '../shared/studio-batch.mjs';
import {createProductionServer} from '../server/production.mjs';
import {migrate} from '../server/teaching/db.ts';
import {teachingHttp} from '../server/teaching/http.ts';
import {recoveryLog} from '../server/teaching/recovery-log.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {seedTeaching} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

const issuer='https://school.test';
const unused=()=>assert.fail('No task or authentication expected');
async function database(t){
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await migrateStudio(pool);
 await seedTeaching(pool);
 return connectionString;
}
function capture(t){
 const rows=[];
 for(const level of ['error','warn','info'])t.mock.method(console,level,line=>{
  assert.doesNotMatch(line,/personal|postgres:|school\.test|secret/);
  const record=JSON.parse(line);
  if(record.component==='studio')rows.push(record);
 });
 return rows;
}
async function until(check){
 for(let i=0;i<200;i++){
  if(check())return;
  await delay(50);
 }
 assert.fail('Studio did not make progress');
}

test('recovery telemetry redacts driver errors and reports transitions without flooding',t=>{
 const rows=capture(t);
 t.mock.timers.enable({apis:['Date'],now:1000});
 const status=recoveryLog('studio');
 const error=Object.assign(Error('personal'),{code:'ECONNRESET'});
 status.failure('worker',error);
 status.failure('worker',error);
 status.failure('events',Object.assign(Error('personal'),{code:'secret'}));
 status.failure('worker',error);
 status.success({pending:3,personal:42});
 status.success({pending:3});
 status.success({pending:0});
 status.success({pending:0});
 t.mock.timers.tick(300000);
 status.success({pending:0});
 assert.deepEqual(rows.map(r=>r.event),['unavailable','unavailable','backlog','recovered','snapshot']);
 assert.equal(rows[0].code,'ECONNRESET');
 assert.equal(rows[1].code,'unknown');
 assert.equal(rows[0].pending,undefined);
 assert.equal(rows[2].pending,3);
});

test('a failed events loop is retired once, never by readiness, and pause or a reconnect is respected',async t=>{
 const url=await database(t);
 const logs=capture(t);
 const service=teachingHttp(url,issuer,unused);
 const start=()=>service.studio(issuer,unused);
 const ready=()=>service.ready(issuer,true);
 const loops=t.mock.method(Worker.prototype,'run');
 const events=Promise.withResolvers();
 const listener=t.mock.method(QueueEvents.prototype,'run',()=>events.promise,{times:1});
 try{
  const first=await start();
  assert.equal(await ready(),true);
  const worker=loops.mock.calls[0].this;
  worker.emit('error',Error('personal'));
  assert.equal(await start(),first);
  await first.monitor();
  assert.equal(logs.at(-1).event,'recovered');
  assert.equal(logs.at(-1).pending,0);
  events.reject(Error('personal'));
  assert.equal(await ready(),false);
  assert.equal(logs.at(-1).dependency,'events');
  assert.equal(loops.mock.callCount(),1);
  const hold=Promise.withResolvers();
  const close=worker.close.bind(worker);
  const retiring=t.mock.method(worker,'close',async()=>{await hold.promise;await close()});
  const replacement=start();
  try{
   assert.equal(start(),replacement);
   assert.equal(await ready(),false);
   assert.equal(retiring.mock.callCount(),1);
   assert.equal(loops.mock.callCount(),1);
   await assert.rejects(first.handle({},{}),e=>e.status===503);
  }finally{hold.resolve()}
  const next=await replacement;
  assert.notEqual(first,next);
  assert.equal(loops.mock.callCount(),2);
  assert.equal(listener.mock.callCount(),1);
  assert.equal(await ready(),true);
  await next.monitor();
  assert.equal(logs.at(-1).event,'recovered');
  const running=loops.mock.calls[1].this;
  await running.pause();
  assert.equal(await ready(),false);
  assert.equal(await start(),next);
  await next.monitor();
  assert.equal(logs.at(-1).event,'paused');
  await running.resume();
  assert.equal(await ready(),true);
  await next.monitor();
  assert.equal(logs.at(-1).event,'recovered');
 }finally{await service.close()}
 await assert.rejects(start(),/closed/);
});

test('the production timer replaces an exited worker without waiting for any browser or health probe',async t=>{
 const url=await database(t);
 const logs=capture(t);
 const loops=t.mock.method(Worker.prototype,'run');
 const set=globalThis.setInterval,minute=[];
 t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{
  if(ms===60000)minute.push(fn);
  return set(fn,ms,...args);
 });
 const server=createProductionServer({env:{TEACHING_DATABASE_URL:url,SKILL_SESSION_ISSUER:issuer,STUDIO_BATCH_ENABLED:'true'},
  redis:async ([op])=>op==='HSCAN'?['0',[]]:0,gateway:{studioStep:unused}});
 server.listen(0,'127.0.0.1');
 try{
  await once(server,'listening');
  await until(()=>logs.some(line=>line.event==='snapshot'));
  assert.equal(loops.mock.callCount(),1);
  await loops.mock.calls[0].this.close();
  await until(()=>logs.some(line=>line.event==='unavailable'&&line.dependency==='worker'&&line.code==='LOOP_EXIT'));
  for(const tick of minute){tick();tick()}
  await until(()=>logs.at(-1)?.event==='recovered');
  assert.equal(loops.mock.callCount(),2);
  assert.equal(loops.mock.calls[1].this.isRunning(),true);
 }finally{
  await new Promise(resolve=>server.close(resolve));
  await server.teachingClosed;
 }
 assert.equal(loops.mock.calls.at(-1).this.isRunning(),false);
});

test('shutdown during startup cannot publish an extra worker or leave a cached consumer',{timeout:60000},async t=>{
 const url=await database(t);
 const service=teachingHttp(url,issuer,unused);
 const entered=Promise.withResolvers(),resume=Promise.withResolvers();
 const wait=Queue.prototype.waitUntilReady;
 t.mock.method(Queue.prototype,'waitUntilReady',async function(){
  entered.resolve();
  await resume.promise;
  return wait.call(this);
 });
 const run=t.mock.method(Worker.prototype,'run');
 const start=service.studio(issuer,unused);
 await entered.promise;
 const close=service.close();
 resume.resolve();
 await assert.rejects(start,/closed/);
 await close;
 assert.equal(run.mock.callCount(),0);
 assert.equal(await service.ready(issuer,true),false);
});

test('an interrupted admission drains before replacement and a lost failed event is reconciled without buying again',{timeout:60000},async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await migrateStudio(pool);
 const {courseId}=await seedTeaching(pool);
 const service=teachingHttp(connectionString,issuer,unused);
 const logs=capture(t);
 const loops=t.mock.method(Worker.prototype,'run');
 const actor={iss:issuer,sub:'S001',role:'学生端',courseIds:[courseId]};
 const plan={id:randomUUID(),courseId,kind:'记忆闪卡',count:1,goal:'',avoidQuestion:'',modelId:9,revision:1,
  sources:[{id:'D1',material:'第一章.pdf',section:'第1页',text:'比较训练误差与验证误差。'}]};
 const body={action:'course-ai-studio-batch',id:plan.id,courseId,op:'submit',ownerId:actor.sub,plan,
  digest:createHash('sha256').update(studioPlanInput(plan)).digest('hex')};
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const add=Queue.prototype.add;
 t.mock.method(Queue.prototype,'add',async function(...args){
  await this.pause();
  entered.resolve(this);
  await release.promise;
  return add.apply(this,args);
 });
 let calls=0;
 const start=()=>service.studio(issuer,()=>{calls++;throw Error('No dispatch expected')});
 try{
  const old=await start();
  const admission=old.handle(actor,body);
  const producer=await entered.promise;
  const close=t.mock.method(producer,'close');
  const stop=QueueEvents.prototype.close;
  t.mock.method(QueueEvents.prototype,'close',async function(){
   await stop.call(this);
   throw Error('personal cleanup failure');
  },{times:1});
  await loops.mock.calls[0].this.close();
  const replacement=start();
  try{
   await assert.rejects(old.handle(actor,body),e=>e.status===503);
   assert.equal(close.mock.callCount(),0);
   assert.equal(loops.mock.callCount(),1);
  }finally{release.resolve()}
  assert.equal((await admission).state,'waiting');
  const next=await replacement;
  assert.equal(close.mock.callCount(),1);
  assert.equal(loops.mock.callCount(),2);
  await next.monitor();
  assert.equal(logs.at(-1).event,'paused');
  assert.equal(logs.at(-1).pending,1);
  // Fail the teaching checkpoint and terminal notification while the
  // independent BullMQ pool can still persist the failed execution.
  const query=Pool.prototype.query;
  const broken=t.mock.method(Pool.prototype,'query',function(sql,...params){
   if(typeof sql==='string'&&sql.includes('UPDATE teaching.studio_batches'))
    return Promise.reject(Object.assign(Error('personal'),{code:'ECONNRESET'}));
   return query.call(this,sql,...params);
  });
  const control=loops.mock.calls[1].this;
  const {Queue:ControlQueue}=withBackend(createPostgresBackend);
  const resume=new ControlQueue(producer.name,{connection:{connectionString}});
  try{
   await resume.resume();
   await until(()=>logs.some(r=>r.dependency==='postgres'&&r.code==='ECONNRESET'));
   assert.equal(await resume.getFailedCount(),1);
   await next.monitor();
   assert.equal(logs.at(-1).event,'unavailable');
   broken.mock.restore();
   await next.monitor();
   assert.equal(logs.at(-1).event,'recovered');
   assert.equal(logs.at(-1).retainedFailed,1);
   assert.equal((await next.handle(actor,body)).state,'failed');
   assert.equal(control.isRunning(),true);
   assert.equal(calls,0);
  }finally{await resume.close()}
 }finally{release.resolve();await service.close()}
});
