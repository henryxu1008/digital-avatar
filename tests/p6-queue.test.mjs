import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {migrate} from '../server/teaching/db.ts';
import {writeRoom,readRoom} from '../server/teaching/conversations.ts';
import {conversationService,readTask,runNextConversation} from '../server/teaching/conversation-tasks.ts';

const issuer=teachingSnapshot().iss;
const student={iss:issuer,sub:'S001',role:'学生端',courseIds:[]};
const generate={modelId:42,revision:1,selection:{}};
const proof={digest:'a'.repeat(64),points:2,text:JSON.stringify({answer:'已处理。',citations:[]})};
const config={issuer,enabled:true,allowed:async()=>true,gateway:{ack:async()=>{}}};
const waitFor=async promise=>Promise.race([promise,wait(30000,null,{ref:false}).then(()=>assert.fail('Worker stalled'))]);

test('Web-only never claims, including recovery. Notifications coalesce without losing a wake during SELECT.',async t=>{
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 const checked=Promise.withResolvers(),started=Promise.withResolvers();
 let claims=0,sweeps=0;
 const pool={async query(sql){
  if(sql.includes('delivery_pending'))sweeps++;
  else if(++claims===1){started.resolve();await checked.promise}
  return {rows:[]};
 }};
 const make=concurrency=>conversationService(pool,{...config,concurrency},undefined,new AbortController().signal);
 for(const n of [-1,1.5,9,NaN])assert.throws(()=>make(n),/concurrency/);
 const producer=make(0);
 producer.kick();await producer.idle();
 assert.equal(await runNextConversation(pool,producer.config),false);
 assert.deepEqual([claims,sweeps],[0,0]);
 const service=make(8);
 service.kick();
 await waitFor(started.promise);
 for(let i=0;i<500;i++)service.kick();
 await wait(0);
 assert.deepEqual([claims,sweeps],[1,1]);
 now+=5000;
 service.kick(); // periodic reconciliation cannot starve during continuous load
 checked.resolve();
 await service.idle();
 assert.deepEqual([claims,sweeps],[2,2]);
});

test('PG conversation worker concurrency, room order and receipt-only handoff',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 await seedTeaching(pool);
 const send=(id,expectedRevision=1,key=randomUUID(),text='问题',model=generate)=>
  writeRoom(pool,student,key,{kind:'send',id,body:{expectedRevision,text,...(model?{generate:model}:{})}},undefined,true);
 const open=async()=>(await writeRoom(pool,student,randomUUID(),{kind:'create',body:{title:'测试',participants:[]}})).conversationId;
 const submit=async()=>send(await open());
 const state=id=>readTask(pool,student,id,0);
 const expire=id=>pool.query('UPDATE teaching.conversation_tasks SET lease_until=now() WHERE id=$1',[id]);
 const service=(gateway,overrides={},controller=new AbortController())=>
  conversationService(pool,{...config,concurrency:2,...overrides,gateway:{...config.gateway,...gateway}},undefined,controller.signal);
 const complete={async invoke(_,request,{begin}){await begin(proof.digest);return proof}};
 await t.test('a committed send notifies consumers without private data; replay cannot enqueue twice',async()=>{
  const connection=await pool.connect();
  try{
   await connection.query('LISTEN digital_avatar_conversations');
   const message=once(connection,'notification',{signal:AbortSignal.timeout(20000)});
   const job=await submit();
   const [event]=await message;
   assert.equal(event.payload,'');
   assert.deepEqual(await send(job.conversationId,1,job.requestId),job);
   assert.equal((await state(job.taskId)).status,'queued');
   const worker=service(complete);
   worker.kick();await worker.idle();
   assert.equal((await state(job.taskId)).status,'completed');
  }finally{
   await connection.query('UNLISTEN digital_avatar_conversations');
   connection.release();
  }
 });
 await t.test('one blocked turn cannot stall another slot; saturated workers refill immediately',async()=>{
  const gates=Array.from({length:5},()=>({entered:Promise.withResolvers(),release:Promise.withResolvers()}));
  const calls=[];
  let active=0,peak=0;
  const workers=Array.from({length:2},()=>service({async invoke(_,request,{begin}){
   await begin(proof.digest);
   const gate=gates[calls.length];
   calls.push(request.id);
   peak=Math.max(peak,++active);
   gate.entered.resolve();
   await gate.release.promise;
   active--;
   return proof;
  }}));
  try{
   await submit();
   workers[0].kick();
   await waitFor(gates[0].entered.promise);
   await submit();
   workers[0].kick();
   await waitFor(gates[1].entered.promise);
   await Promise.all([submit(),submit(),submit()]);
   for(let n=0;n<100;n++)workers[0].kick();
   gates[1].release.resolve();
   await waitFor(gates[2].entered.promise);
   assert.equal(peak,2);
   workers[1].kick();
   await waitFor(gates[4].entered.promise);
   assert.equal(peak,4);
  }finally{
   for(const gate of gates)gate.release.resolve();
   await Promise.all(workers.map(worker=>worker.idle()));
  }
  assert.equal(calls.length,5);
  assert.equal(new Set(calls).size,5);
  for(const id of calls)assert.equal((await state(id)).status,'completed');
 });
 await t.test('scale-in stops new claims and waits for an active delivery without aborting it',async()=>{
  const entered=Promise.withResolvers(),resume=Promise.withResolvers();
  const first=await submit();
  const worker=service({async invoke(_,request,{signal,begin}){
   await begin(proof.digest);
   entered.resolve();
   await resume.promise;
   signal.throwIfAborted();
   return proof;
  }},{concurrency:1});
  worker.kick();
  await waitFor(entered.promise);
  const second=await submit();
  worker.kick();worker.stop();worker.kick();
  let settled=false;
  const closed=worker.idle().then(()=>{settled=true});
  try{
   assert.equal((await state(first.taskId)).status,'running');
   assert.equal(settled,false);
  }finally{resume.resolve();await closed}
  assert.equal((await state(first.taskId)).status,'completed');
  assert.equal((await state(second.taskId)).status,'queued');
  const other=service(complete);
  other.kick();await other.idle();
  assert.equal((await state(second.taskId)).status,'completed');
 });
 await t.test('stop before dispatch releases the original task instead of losing it or dispatching twice',async()=>{
  const {taskId}=await submit();
  const controller=new AbortController();
  let calls=0;
  const gateway={async invoke(_,request,{begin}){
   controller.abort();
   await begin(proof.digest);
   calls++;
   return proof;
  }};
  const worker=service(gateway,{},controller);
  worker.kick();await worker.idle();
  assert.equal((await state(taskId)).status,'queued');
  assert.equal(calls,0);
  const next=service(gateway);
  next.kick();await next.idle();
  assert.equal(calls,1);
  assert.equal((await state(taskId)).status,'completed');
 });
 await t.test('a pool timeout before dispatch backs off and resumes under the original id',async()=>{
  const {taskId}=await submit();
  let attempts=0,dispatched=0,charged=0;
  const worker=service({async invoke(_,request,{begin,commit}){
   assert.equal(request.id,taskId);
   if(!attempts++)throw Error('timeout exceeded when trying to connect');
   await begin(proof.digest);
   dispatched++;
   await commit(async()=>{charged++});
   return proof;
  }});
  worker.kick();await worker.idle();
  assert.equal((await state(taskId)).status,'queued');
  worker.kick();await worker.idle();
  assert.deepEqual([attempts,dispatched,charged],[1,0,0]);
  await expire(taskId);
  worker.kick();await worker.idle();
  assert.deepEqual([attempts,dispatched,charged],[2,1,1]);
  assert.equal((await state(taskId)).status,'completed');
 });
 await t.test('a stale personal conversation cannot make a late debit after a lease transfer',async()=>{
  const {taskId}=await submit();
  let charged=0;
  const worker=service({async invoke(_,request,{begin,commit}){
   await begin(proof.digest);
   await pool.query('UPDATE teaching.conversation_tasks SET lease=gen_random_uuid() WHERE id=$1',[taskId]);
   await commit(async()=>{charged++});
   return proof;
  }});
  worker.kick();await worker.idle();
  assert.equal(charged,0);
  assert.equal((await state(taskId)).status,'running');
  await expire(taskId);
  const recover=service({lookup:async()=>undefined});
  recover.kick();await recover.idle();
  assert.equal((await state(taskId)).status,'uncertain');
 });
 await t.test('expired dispatched lease fences late output; uncertain charge blocks only generation in its own room',async()=>{
  const entered=Promise.withResolvers(),resume=Promise.withResolvers();
  let charges=0,lookups=0,ack=0;
  const gateway={
   async invoke(_,request,{begin,delta}){
    await begin(proof.digest);
    charges++;
    entered.resolve();
    await resume.promise;
    await delta('stale');
    return proof;
   },
   async lookup(){return ++lookups===1?undefined:proof},
   async ack(){ack++}
  };
  const job=await submit(),id=job.taskId;
  const old=service(gateway);
  const recover=async()=>{
   await expire(id);
   const workers=[service(gateway,{enabled:false}),service(gateway,{enabled:false})];
   for(const worker of workers)worker.kick();
   await Promise.all(workers.map(worker=>worker.idle()));
  };
  try{
   old.kick();
   await waitFor(entered.promise);
   await recover();
   assert.equal((await state(id)).status,'uncertain');
   assert.deepEqual(await send(job.conversationId,1,job.requestId),job);
   await assert.rejects(send(job.conversationId,2),e=>e.status===409);
   await send(job.conversationId,2,randomUUID(),'仅保存文本',null);
   await recover();
   assert.equal((await state(id)).status,'completed');
  }finally{resume.resolve();await old.idle()}
  assert.deepEqual([charges,lookups,ack],[1,2,1]);
  const task=await state(id);
  assert.equal(task.points,2);
  assert.ok(task.events.every(e=>e.text!=='stale'));
  assert.equal(task.events.filter(e=>e.kind==='completed').length,1);
  assert.equal((await readRoom(pool,student,job.conversationId)).messages.filter(m=>m.role==='assistant').length,1);
 });
 await t.test('a queued turn from an older release cannot overtake an earlier uncertain turn',async()=>{
  const first=await submit();
  const patch=status=>pool.query(`UPDATE teaching.conversation_tasks SET status=$2,request_digest=$3,
   dispatched_at=now(),references_used=$4,lease_until=now()+interval '1 minute' WHERE id=$1`,
   [first.taskId,status,proof.digest,{citations:[]}]);
  // Simulate a historical row that allowed the next generation into the queue.
  await patch('failed');
  const next=await send(first.conversationId,2);
  await patch('uncertain');
  const worker=service({...complete,lookup:async()=>proof});
  worker.kick();await worker.idle();
  assert.equal((await state(next.taskId)).status,'queued');
  await expire(first.taskId);
  worker.kick();await worker.idle();
  const {rows}=await pool.query(`SELECT task_id FROM teaching.conversation_messages
   WHERE room_id=$1 AND role='assistant' ORDER BY seq`,[first.conversationId]);
  assert.deepEqual(rows.map(r=>r.task_id),[first.taskId,next.taskId]);
 });
});

test('one failed acknowledgement leaves proof pending without starving the rest of the page',async()=>{
 const seen=[],cleared=[];
 const pool={async query(sql,args){
  if(sql.startsWith('SELECT *'))return {rows:[{id:'a'},{id:'b'}]};
  if(sql.startsWith('UPDATE'))cleared.push(args[0]);
  return {rows:[]};
 }};
 const worker=conversationService(pool,{...config,gateway:{async ack(_,id){
  seen.push(id);
  if(id==='a')throw Error('redis offline');
 }}},undefined,new AbortController().signal);
 worker.kick();await worker.idle();
 assert.deepEqual(seen,['a','b']);
 assert.deepEqual(cleared,['b']);
});
