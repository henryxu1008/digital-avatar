import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {pilotRuntime} from './pilot-runtime.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {web} from './deployment-fixture.mjs';
import {migrate} from '../server/teaching/db.ts';
import {createSchoolSession,endSchoolSession} from '../server/teaching/school-sessions.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {marketRequest} from '../server/teaching/market.ts';
import {workerAccess} from '../server/teaching/market-calls.ts';
import {createMarketVisitors} from '../server/market-visitors.mjs';
import {runNextConversation} from '../server/teaching/conversation-tasks.ts';

test('market with the web role, real school sessions and isolated visitor sessions',async t=>{
 let runtime;
 t.after(()=>runtime?.end());
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot(),issuer=roster.iss;
 await initializePilotDatabase({...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:issuer,
  PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 roster.accounts.push({id:'A001',name:'审核',enabled:true,role:'管理端',oidcPermissions:['products:manage']},
  {id:'A002',name:'运营',enabled:true,role:'管理端',oidcPermissions:['products:operate']});
 for(const a of roster.accounts)a.oidcSubject=a.id;
 await replaceRoster(pool,roster);
 runtime=new Pool({connectionString:await pilotRuntime(pool,connectionString)});
 const login=id=>createSchoolSession(runtime,issuer,id,1200);
 const {actor:seller}=await login('T001'),{actor:admin}=await login('A001'),{actor:ops}=await login('A002');
 const device=await login('S001'),second=await login('S001'),{actor:outside}=await login('S003');
 const {avatarId}=await executeAvatar(runtime,seller,randomUUID(),{kind:'create',
  body:{name:'答疑',identity:'老师',values:'',boundaries:'',intro:'',style:'',expectedRevision:0}});
 const config={issuer,oidc:true,open:false,paused:false,commissionRate:20,commissionVersion:'policy',dispatch:true,
  models:async()=>[{modelId:1,model:'fixture',revision:1,inputRate:'1',outputRate:'2'}],
  copies:{deliver:async()=>{},verify:async()=>true}};
 const send=(a,b)=>marketRequest(runtime,a,{actorId:a?.sub,...b},config);
 const write=(a,b)=>send(a,{requestId:randomUUID(),...b});
 const publish=async more=>{
  const {id,version}=await write(seller,{action:'submit',name:'助教',description:'答疑',expectedRevision:0,
   avatarId,avatarRevision:1,mountRevision:0,inputRate:'1',outputRate:'2',modelId:1,modelRevision:1,allowOpen:false,...more});
  const catalog={action:'state',workspace:true};
  const owner=await send(seller,catalog),review=await send(admin,catalog);
  const current=owner.mine.find(p=>p.id===id);
  assert.equal(current.avatarId,avatarId);assert.equal(current.state,'pending');
  assert.equal(current.updatedAt.getTime()>0,true);
  assert.equal(review.reviews.find(p=>p.id===id).revision,current.revision);
  assert.deepEqual((await send(outside,catalog)).reviews,[]);
  const approval={action:'approve',expectedRevision:1,id,version};
  await assert.rejects(write(ops,approval),{status:403});
  const result=await write(admin,approval);
  assert.equal(result.item.state,'live');
  return {id,version};
 };
 let dispatches=0;
 const worker={issuer,enabled:true,allowed:async()=>true,market:(c,id)=>workerAccess(c,id,config),gateway:{
  async invoke(){dispatches++;throw Error('should not dispatch')}
 }};
 const revoked=async receipt=>{
  assert.ok(await runNextConversation(runtime,worker));
  const {rows:[r]}=await pool.query('SELECT status FROM teaching.conversation_tasks WHERE id=$1',[receipt.taskId]);
  assert.equal(r.status,'revoked');
  assert.equal(dispatches,0);
 };
 const course=await publish({audience:'course',courseId:second.actor.courseIds[0]});
 const ask={action:'invoke',text:'复习',...course};
 await t.test('the course roster intersects with the signed actor and logout cancels the original queued job',async()=>{
  await assert.rejects(write(outside,ask),{status:404});
  await assert.rejects(send(undefined,{action:'detail',...course}),{status:404});
  const accepted=await write(device.actor,ask);
  assert.equal((await send(second.actor,{action:'task',taskId:accepted.taskId})).status,'queued');
  await endSchoolSession(runtime,issuer,device.sessionId);
  await revoked(accepted);
  const resolution={action:'resolve-invoke',...course,requestId:accepted.requestId};
  assert.deepEqual(await send(second.actor,resolution),{...course,requestId:accepted.requestId,cancelled:false,revoked:true});
  await assert.rejects(send(second.actor,{action:'task',taskId:accepted.taskId}),{status:404});
 });
 const ref=await publish({audience:'public'});
 await t.test('visitor browse, invoke grant, pre-dispatch revocation and old session rejection',async()=>{
  const origin='https://school.example',req={method:'POST',headers:{origin},socket:{remoteAddress:'127.0.0.1'}};
  const res={setHeader(k,v){if(k==='Set-Cookie')req.headers.cookie=v.split(';')[0]}};
  const visitors=createMarketVisitors({env:{PLATFORM_ORIGIN:origin,SKILL_SESSION_ISSUER:issuer,
   MARKET_VISITOR_SECRET:randomUUID()},teachingPool:async()=>runtime,verifier:{fetch:async()=>Response.json({verified:true})}});
  await visitors.handle(req,res,{action:'check',contact:'guest@example.org',code:'123456'});
  const visitor=await visitors.actor(req);
  const call={...ask,...ref};
  await assert.rejects(write(visitor,call),{status:403});
  const access=(revision,permissions)=>write(ops,{action:'ops-access',visitorId:visitor.sub,
   expectedRevision:revision,permissions,note:'访客权限核准'});
  await access(1,['browse','invoke']);
  const queued=await write(visitor,call);
  const check={action:'resolve-invoke',...ref,requestId:queued.requestId};
  assert.deepEqual(await send(visitor,check),{...queued,cancelled:false});
  await access(2,['browse']);
  await assert.rejects(send(visitor,check),{status:403});
  await revoked(queued);
  assert.equal(await visitors.actor(req),undefined);
  await assert.rejects(send(visitor,{action:'task',taskId:queued.taskId}),{status:403});
  assert.equal((await runtime.query("SELECT * FROM teaching.accounts WHERE id LIKE 'visitor-%'")).rowCount,0);
 });
 await t.test('a missing projection blocks reads, then the original queued task resumes once after repair',async()=>{
  const submit={action:'invoke',...ref,text:'恢复服务',requestId:randomUUID()};
  const receipt=await send(second.actor,submit);
  const pending=await send(second.actor,{action:'state',workspace:true});
  assert.equal(pending.calls[0].requestId,submit.requestId);
  assert.equal(pending.counts[ref.id+'/'+ref.version],1);
  config.copies.verify=async()=>false;
  await assert.rejects(send(second.actor,{action:'task',taskId:receipt.taskId}),{status:503});
  assert.deepEqual((await send(undefined,{action:'state'})).items,[]);
  assert.ok(await runNextConversation(runtime,worker));
  assert.equal(dispatches,0);
  const {rows:[row]}=await pool.query(`UPDATE teaching.conversation_tasks SET lease_until=now() WHERE id=$1
   RETURNING status,dispatched_at`,[receipt.taskId]);
  assert.deepEqual(row,{status:'queued',dispatched_at:null});
  config.copies.verify=async()=>true;
  assert.deepEqual(await send(second.actor,submit),receipt);
  const resume={...worker,gateway:{ack:async()=>{},invoke:async(a,b,callbacks)=>{
   dispatches++;
   await callbacks.begin('p5-restored');
   return {digest:'p5-restored',points:1,text:JSON.stringify({answer:'完成',citations:[]})};
  }}};
  assert.ok(await runNextConversation(runtime,resume));
  assert.equal(await runNextConversation(runtime,resume),false);
  assert.equal(dispatches,1);
  assert.equal((await send(second.actor,{action:'task',taskId:receipt.taskId})).answer,'完成');
  const other=(await login('S001')).actor;
  const history=await send(other,{action:'state',workspace:true});
  assert.equal(history.calls[0].requestId,submit.requestId);
  assert.equal(history.calls[0].answer,'完成');
  assert.equal(history.calls[0].points,1);
  assert.equal((await send(outside,{action:'state',workspace:true})).calls.length,0);
 });
 await t.test('upstream workspace recovers a lost ACK, fences parallel devices and hides withdrawn text',async()=>{
  const other=(await login('S001')).actor;
  const item=await publish({audience:'public'});
  const start={action:'invoke',text:'首次调用',...item,expectedCallCount:0,requestId:randomUUID()};
  const duplicate={...start,requestId:randomUUID()};
  const attempts=await Promise.allSettled([send(second.actor,start),send(other,duplicate)]);
  const [ok]=attempts.filter(x=>x.status==='fulfilled'),[conflict]=attempts.filter(x=>x.status==='rejected');
  assert.equal(conflict.reason.status,409);
  const saved=ok.value;
  const original=saved.requestId===start.requestId?start:duplicate;
  assert.deepEqual(await send(other,original),saved);
  assert.equal((await send(other,{action:'state',workspace:true})).calls.filter(r=>r.id===item.id).length,1);
  assert.equal((await runtime.query('SELECT count(*)::int AS n FROM teaching.market_calls WHERE product_id=$1',[item.id])).rows[0].n,1);
  await write(admin,{action:'withdraw',...item,expectedRevision:2});
  assert.ok(!(await send(other,{action:'state',workspace:true})).calls.some(r=>r.id===item.id));
  await assert.rejects(send(other,original),{status:404});
  await assert.rejects(send(other,{action:'task',taskId:saved.taskId}),{status:404});
 });
 await t.test('interrupted reservations resolve atomically against delayed invokes and survive a lost resolution reply',async()=>{
  const other=(await login('S001')).actor;
  const item=await publish({audience:'public'});
  const ask={action:'invoke',text:'断网后迟到的原请求',...item,expectedCallCount:0,requestId:randomUUID()};
  const resolve={action:'resolve-invoke',...item,requestId:ask.requestId};
  const cancelled=await send(second.actor,resolve);
  assert.equal(cancelled.cancelled,true);
  assert.deepEqual(await send(other,resolve),cancelled);
  await assert.rejects(send(second.actor,ask),{status:409});
  assert.equal((await send(other,{action:'state',workspace:true})).calls.some(r=>r.id===item.id),false);
  const delivered={...ask,requestId:randomUUID()};
  const receipt=await send(other,delivered);
  assert.deepEqual(await send(second.actor,{...resolve,requestId:delivered.requestId}),{...receipt,cancelled:false});
  const isolated=await send(outside,{...resolve,requestId:delivered.requestId});
  assert.equal(isolated.cancelled,true);
  assert.deepEqual(await send(other,delivered),receipt);
  const race={...ask,requestId:randomUUID(),expectedCallCount:1};
  const [post,probe]=await Promise.allSettled([send(second.actor,race),send(other,{...resolve,requestId:race.requestId})]);
  assert.equal(probe.status,'fulfilled');
  if(probe.value.cancelled)assert.equal(post.reason.status,409);
  else assert.equal(probe.value.taskId,post.value.taskId);
  const count=(await runtime.query('SELECT count(*)::int AS n FROM teaching.market_calls WHERE product_id=$1',[item.id])).rows[0].n;
  assert.equal(count,probe.value.cancelled?1:2);
  await write(admin,{action:'withdraw',...item,expectedRevision:2});
  await assert.rejects(send(second.actor,{...resolve,requestId:delivered.requestId}),{status:404});
 });
 await t.test('a paused rollout closes public reads while withdrawal and audit remain available',async()=>{
  config.paused=true;
  assert.deepEqual((await send(undefined,{action:'state'})).items,[]);
  await assert.rejects(send(undefined,{action:'detail',...ref}),{status:404});
  await assert.rejects(write(second.actor,{...ask,...ref}),{status:404});
  const withdrawal=await write(admin,{action:'withdraw',...ref,expectedRevision:2});
  assert.equal(withdrawal.item.state,'withdrawn');
  assert.equal((await runtime.query('SELECT * FROM teaching.market_decisions WHERE product_id=$1',[ref.id])).rowCount,3);
 });
});
