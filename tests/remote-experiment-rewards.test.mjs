import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {GenericContainer,Wait} from 'testcontainers';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';
import {teachingHttp} from '../server/teaching/http.ts';
import {createProductionServer} from '../server/production.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {awardScript} from '../server/wallet-scripts.mjs';
import {createHash} from 'node:crypto';
import {experimentRewards} from '../server/teaching/experiment-rewards.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {contend} from './teaching-postgres.mjs';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';

test('experiment review binds the current submission and pays only committed platform approvals',async t=>{
 let service;
 t.after(()=>service?.close());
 const {pool,courseId,request,env}=await teachingTestServer(t,{browser:false,experiments:true});
 const issuer=env.SKILL_SESSION_ISSUER,base=experimentBase(courseId);
 const container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 async function redis(command){
  const {exitCode,output}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 }
 service=teachingHttp(env.TEACHING_DATABASE_URL,env.PLATFORM_ORIGIN,()=>assert.fail('No model required'));
 const teacher={sub:'T001',iss:issuer,role:'教师端',courseIds:[courseId]};
 const balance=async id=>Number(await redis(['GET','wallet:units:'+id]));
 const db=walletClient({redis,pool,issuer});
 const ledger=async id=>(await redis(['LRANGE','account:ledger:'+id,0,-1])).map(row=>JSON.parse(row));
 const post=(id,kind,body,key)=>request(id,base+experimentPaths[kind],{body,key});
 async function accepted(...args){
  const res=await post(...args);
  assert.equal(res.status,200,JSON.stringify(res.data));
  return res.data;
 }
 async function detail(id,runId){
  const res=await request(id,base+'/runs/'+runId);
  assert.equal(res.status,200);
  return res.data;
 }
 async function schedule(official){
  const template={title:'分组实验',guide:'写出对比结果',acceptance:'两组数据可复核',references:'',
   templateId:randomUUID(),expectedRevision:0,enabled:true,rewardPoints:official?3:12.5001,teacherRewardPoints:official?8:0};
  assert.equal((await post('T001','expTemplate',{...template,rewardPoints:0.00001,teacherRewardPoints:0})).status,400);
  if(!official)assert.equal((await post('T001','expTemplate',{...template,teacherRewardPoints:8})).status,400);
  await accepted(official?'A001':'T001','expTemplate',template);
  const assignment={assignmentId:randomUUID(),templateId:template.templateId,templateVersion:1,rosterVersion:1,
   dueAt:new Date(Date.now()+86400000).toISOString(),...(official?{wholeClass:true}:{studentIds:['S001']})};
  await accepted('T001','expAssign',assignment);
  await accepted(official?'A001':'T001','expTemplate',{...template,expectedRevision:1,acceptance:'改版',rewardPoints:99});
  const {items}= (await request('T001',base)).data;
  return items.filter(run=>run.assignmentId===assignment.assignmentId);
 }
 async function prepare({id:runId,studentId},official){
  await accepted(studentId,'expStart',{runId,expectedRevision:1});
  await accepted(studentId,'expSubmit',{runId,expectedRevision:2,result:'误差为 2 和 5',
   evidence:[{kind:'笔记',title:'个人笔记',content:'不提供给模型'}],
   attachments:[{name:'a.txt',type:'text/plain',base64:'YQ=='}]});
  const target={courseId,runId,submissionVersion:1,expectedRevision:3};
  const read=(actor=teacher,input=target)=>service.experimentReview(actor,input);
  assert.deepEqual(await read(),{acceptance:'两组数据可复核',submission:'误差为 2 和 5',attachmentCount:1});
  await assert.rejects(read(teacher,{...target,submissionVersion:2}),{status:409});
  await assert.rejects(read(teacher,{...target,expectedRevision:2}),{status:409});
  assert.throws(()=>read({...teacher,courseIds:[]}),{status:403});
  const body={runId,submissionVersion:1,expectedRevision:3,passed:true,feedback:'已核对原始记录'};
  if(official){
   await assert.rejects(read({...teacher,sub:'T002'}),{status:404});
   assert.equal((await post('T002','expReview',body)).status,404);
  }
  assert.deepEqual((await detail(studentId,runId)).rewards,[]);
  await accepted('T001','expReview',body);
  await assert.rejects(read(),{status:409});
  assert.deepEqual((await detail(studentId,runId)).rewards,[]);
  return {...body,expectedRevision:4,feedback:'终验通过'};
 }
 const runs=await schedule(true);
 assert.equal(runs.length,2);
 const approvals=await Promise.all(runs.map(run=>prepare(run,true)));
 const keys=approvals.map(()=>randomUUID());
 const finalize=i=>accepted('A001','expFinalize',approvals[i],keys[i]);
 const responses=await contend(pool,{
  text:'SELECT id FROM teaching.experiment_assignments WHERE id=$1 FOR NO KEY UPDATE',values:[runs[0].assignmentId],
 },[()=>finalize(0),()=>finalize(1)]);
 assert.deepEqual(await finalize(0),responses[0]);
 assert.equal((await post('A001','expFinalize',approvals[1])).status,409);
 const pending=async()=>Number((await pool.query('SELECT count(*) AS n FROM teaching.experiment_rewards WHERE credited_at IS NULL')).rows[0].n);
 assert.equal(await pending(),3);
 for(const run of runs){
  const {rewards}=await detail(run.studentId,run.id);
  assert.deepEqual(rewards,[{id:'exp-reward:'+run.id,recipientId:run.studentId,points:3,status:'待入账'}]);
  assert.equal((await detail('T001',run.id)).rewards.length,2);
 }

 await t.test('lost Redis acknowledgement, restart and racing workers credit each ledger exactly once',async()=>{
  await experimentRewards(pool,issuer,async cmd=>{
   assert.equal(await redis(cmd),1);
   throw Error('lost acknowledgement');
  }).drain();
  assert.equal(await pending(),3);
  assert.equal(await balance('T001'),80000);
  // These credits were applied by the previous release before the web
  // worker was upgraded. Adopt its proofs without paying the obligations.
  const legacy=await reconcileWallet({env,redis,pool,record:true});
  assert.deepEqual(legacy.issues,[]);
  assert.equal(legacy.wallet.totals.creditUnits,140000);
  // Start a new production listener with only the isolated wallet injected.
  const server=createProductionServer({env,redis});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
   for(let i=0;i<200&&await pending();i++)await delay(50);
   assert.equal(await pending(),0);
  }finally{
   await new Promise(resolve=>server.close(resolve));
  }
  for(const id of ['S001','S002','T001']){
   assert.equal(await balance(id),id==='T001'?80000:30000);
   const entries=await ledger(id);
   assert.equal(entries.length,1);
   assert.equal(entries[0].courseId,courseId);
   assert.equal(entries[0].units,await balance(id));
  }
  const {rewards}=await detail('A001',runs[1].id);
  assert.ok(rewards.every(item=>item.status==='已到账'&&item.creditedAt));
 });
 await t.test('teacher funding requires current class membership and a sufficient balance',async()=>{
  const [run]=await schedule(false);
  assert.equal((await detail('S001',run.id)).assignment.rewardPoints,12.5001);
  const body=await prepare(run,false);
  const revoked=experimentSnapshot(2);
  revoked.classes[0].teacherIds=['T002'];
  await replaceRoster(pool,revoked);
  assert.equal((await post('A001','expFinalize',body)).status,409);
  assert.equal((await detail('A001',run.id)).status,'待平台终验');
  assert.equal(await pending(),0);
  await replaceRoster(pool,experimentSnapshot(3));
  await accepted('A001','expFinalize',body);
  const drain=()=>experimentRewards(pool,issuer,db).drain();
  await drain();
  assert.equal(await pending(),1);
  assert.equal(await balance('T001'),80000);
  assert.equal(await balance('S001'),30000);
  const id=randomUUID(),actor='A001',units=50000;
  const fingerprint=createHash('sha256').update(JSON.stringify([actor,'grant',['T001'],units,''])).digest('hex');
  await db(['EVAL',awardScript,3,'account:grant:'+actor+':'+id,'wallet:units:T001','account:ledger:T001',
   fingerprint,units,JSON.stringify({id,actor,accountId:'T001',units,kind:'grant',time:new Date().toISOString()})]);
  await Promise.all([drain(),drain()]);
  assert.equal(await pending(),0);
  assert.equal(await balance('T001'),4999);
  assert.equal(await balance('S001'),155001);
  const [debit,credit]=await Promise.all(['T001','S001'].map(ledger));
  assert.equal(debit.length,3);
  assert.equal(credit.length,2);
  assert.equal(debit[0].id,credit[0].id);
  assert.equal(debit[0].units,-125001);
  assert.equal(credit[0].units,125001);
  assert.deepEqual((await reconcileWallet({env,pool,redis,record:true})).issues,[]);
  assert.equal((await detail('S001',run.id)).rewards[0].points,12.5001);
 });
});
