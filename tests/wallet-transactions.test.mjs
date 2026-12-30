import test from 'node:test';
import assert from 'node:assert/strict';
import {migrate} from '../server/teaching/db.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {createAccountCredits} from '../server/account-credits.mjs';
import {env as base,request,token} from './managed-skill-fixture.mjs';
import {randomUUID} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {reconcileSettlements} from '../server/teaching/ai-settlements.ts';
import {walletClient} from '../server/wallet-transactions.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {reserveScript,releaseScript,extendHoldScript,settleScript,freeRecordScript,recoverScript,rewardScript} from '../server/wallet-scripts.mjs';

const env={...base,PLATFORM_ORIGIN:base.SKILL_ALLOWED_ORIGIN},issuer=env.SKILL_SESSION_ISSUER;
const admin=request('管理端','A001',{},['credits:manage']);
const learner=request('学生端','S001',{});
const time=new Date().toISOString();
const wallet='wallet:units:S001',hold='skill:hold:S001';
const reserve=(id,units=65000,ttl=60000)=>['EVAL',reserveScript,2,wallet,hold,Date.now(),units,
 JSON.stringify({id,units,expires:Date.now()+ttl})];
const usage=(id,units,account='个人')=>JSON.stringify({id:'S001:'+id,userId:'S001',kind:account==='平台'?'review-ai-chat':'general-chat',account,units,time});
const receipt=id=>'general-ai:receipt:S001:'+id;
const settle=(id,units)=>['EVAL',settleScript,5,wallet,receipt(id),'skill:usage','skill:usage:S001',hold,units,
 JSON.stringify({text:'private answer',digest:'same'}),usage(id,units),id];

test('atomic wallet joins durable proofs across workers, duplicate and concurrent spending, free usage and expired holds',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const redis=await teachingTestWallet(t);
 let interrupt='';
 const a=walletClient({pool,issuer,redis:async command=>{
  if(interrupt==='before'&&command[0]==='EVAL')throw Error('offline');
  const result=await redis(command);
  if(interrupt==='after'&&command[0]==='EVAL')throw Error('ack lost');
  return result;
 }});
 const b=walletClient({pool,issuer,redis});
 const credits=db=>createAccountCredits({env,redis:db});
 const check=()=>reconcileWallet({env,pool,redis,record:true});
 await credits(a)(admin,{action:'initialize',actorId:'A001',accountId:'S001',amount:10});
 const job={action:'grant',id:'award',actorId:'A001',ids:['S002','S001'],amount:2};
 interrupt='before';
 await assert.rejects(credits(a)(admin,job),/offline/);
 interrupt='';
 assert.deepEqual(await b.recover(),{checked:1,pending:0});
 const repeated=await Promise.all([credits(a)(admin,job),credits(b)(admin,job)]);
 assert.equal(repeated.filter(r=>r.applied).length,1);
 await assert.rejects(credits(a)(admin,{...job,amount:3}),e=>e.status===409);
 await assert.rejects(credits(a)(admin,{...job,id:'auto:forged'}),e=>e.status===400);
 const bids=await Promise.all([a(reserve('one')),b(reserve('two'))]);
 assert.deepEqual(bids.toSorted(),[-1,1]);
 const id=bids[0]===1?'one':'two';
 assert.equal(await b(['EVAL',extendHoldScript,2,wallet,hold,id,5000,Date.now()]),1);
 assert.equal(await redis(['GET',wallet]),'50000');
 interrupt='after';
 await assert.rejects(a(settle(id,60000)),/ack lost/);
 interrupt='';
 assert.deepEqual(await b.recover(),{checked:1,pending:0});
 assert.equal((await b(settle(id,60000)))[0],2);
 assert.equal(await redis(['GET',wallet]),'60000');
 assert.equal(await redis(['LLEN','skill:usage:S001']),1);
 await redis(['DEL',receipt(id)]);
 await assert.rejects(b(['GET',receipt(id)]),e=>e.status===409);
 await redis(['DEL','wallet:posted:'+receipt(id)]);
 await assert.rejects(b(['GET',receipt(id)]),e=>e.status===409);
 await assert.rejects(b(settle(id,60000)));
 assert.equal(await redis(['GET',wallet]),'60000');
 await b.recover();
 const free=['EVAL',freeRecordScript,3,receipt('demo'),'skill:usage','skill:usage:S001','{}',usage('demo',5300,'平台')];
 assert.deepEqual(await Promise.all([a(free),b(free)]),['{}','{}']);
 assert.equal(await b(reserve('timeout',20000,-1)),1);
 assert.equal(await b(['EVAL',recoverScript,2,wallet,hold,Date.now()]),60000);
 assert.equal(await b(reserve('quit',20000)),1);
 await Promise.all([a,b].map(db=>db(['EVAL',releaseScript,2,wallet,hold,'quit'])));
 assert.equal(await redis(['GET',wallet]),'60000');
 const entries=(await credits(b)(learner,{action:'ledger',actorId:'S001',accountId:'S001'})).entries;
 assert.equal(entries.find(e=>e.id==='S001:demo').amount,0);
 const result=await check();
 assert.deepEqual(result.issues,[]);
 assert.equal(result.wallet.totals.freeUnits,5300);
 const journal=await pool.query(`SELECT i.kind,e.* FROM teaching.wallet_entries e JOIN teaching.wallet_intents i USING(iss,attempt)`);
 assert.equal(journal.rows.filter(r=>r.kind==='charge').length,1);
 assert.equal(journal.rows.filter(r=>r.kind==='free').length,1);
 assert.equal(journal.rows.filter(r=>r.kind==='grant').length,2);
 assert.equal(journal.rows.reduce((s,r)=>s+Number(r.delta_units),0),80000);
 assert.ok(!(await pool.query("SELECT * FROM teaching.wallet_intents WHERE metadata::text LIKE '%private answer%'")).rowCount);
 await redis(['INCR',wallet]);
 const mismatch=await check();
 assert.deepEqual(mismatch.blockedAccounts,['S001']);
 await assert.rejects(a(reserve('locked',2)),e=>e.status===503);
 assert.equal((await credits(b)(admin,{...job,id:'other',ids:['S002']})).applied,true);
 await redis(['DEL','account:grant:A001:other']);
 await assert.rejects(credits(b)(admin,{...job,id:'other',ids:['S002']}),e=>e.status===503);
 assert.equal(await redis(['GET','wallet:units:S002']),'40000');
});

test('legacy funds require reconciliation first, stale restores and expired legacy receipts fail closed',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const redis=await teachingTestWallet(t);
 const db=walletClient({redis,pool,issuer});
 await redis(['SET',wallet,'50000']);
 for(const key of ['skill:usage','skill:usage:S001'])await redis(['LPUSH',key,usage('old',50000)]);
 await assert.rejects(db(reserve('S001:preflight',700)),e=>e.status===503);
 const audit=()=>reconcileWallet({env,pool,redis,record:true,openingUnits:{S001:100000}});
 assert.deepEqual((await audit()).issues,[]);
 await assert.rejects(db(['GET',receipt('old')]),e=>e.status===409);
 assert.equal(await db(reserve('S001:approved',700)),1);
 assert.deepEqual((await audit()).issues,[]);
 await redis(['SET','wallet:version:S002','unknown']);
 assert.deepEqual((await audit()).blockedAccounts,['S002']);
 // A crash followed by a partial Redis restore must not be inferred to be
 // a decline, and must not permit a second operation against stale state.
 const lost=walletClient({pool,issuer,redis:async cmd=>{
  const value=await redis(cmd);
  if(cmd[0]==='EVAL')throw Error('ack lost');
  return value;
 }});
 await assert.rejects(lost(['EVAL',releaseScript,2,wallet,hold,'S001:approved']),/ack lost/);
 const attempt=await redis(['GET','wallet:version:S001']);
 await redis(['DEL','wallet:proof:'+attempt]);
 assert.deepEqual(await db.recover(),{checked:1,pending:1});
 await assert.rejects(db(reserve('S001:stale',500)),e=>e.status===503);
 assert.equal(await redis(['GET',wallet]),'50000');
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_confirmations WHERE attempt=$1',[attempt])).rowCount,0);
});

test('redemption scopes each user and experiments post matching debit and credit only once',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const redis=await teachingTestWallet(t);
 const db=walletClient({redis,pool,issuer});
 const handle=createAccountCredits({env,redis:db});
 const code='CAMPUS-2027';
 await handle(admin,{action:'code-create',actorId:'A001',amount:2,limit:2,code,expiresAt:new Date(Date.now()+60000).toISOString()});
 const redeem=actorId=>handle(request('学生端',actorId,{}),{action:'code-redeem',actorId,code});
 const outcomes=await Promise.allSettled([redeem('S001'),redeem('S001'),redeem('S002')]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,2);
 const id='exp-reward:fixture',courseId=17;
 const {createHash}=await import('node:crypto');
 const marker='teaching:reward:'+createHash('sha256').update(issuer).digest('hex')+':'+id;
 const entry=(accountId,units,kind)=>JSON.stringify({accountId,id,units,kind,time,courseId});
 const cmd=['EVAL',rewardScript,5,marker,'wallet:units:S002','account:ledger:S002',wallet,'account:ledger:S001',
  JSON.stringify([courseId,'S002','S001',12500]),12500,entry('S002',12500,'transfer-in'),entry('S001',-12500,'transfer-out')];
 assert.deepEqual(await Promise.all([db(cmd),db(cmd)]),[1,1]);
 assert.deepEqual(await redis(['MGET',wallet,'wallet:units:S002']),['7500','32500']);
 const result=await reconcileWallet({env,redis,pool,record:true});
 assert.deepEqual(result.issues,[]);
 assert.equal(result.wallet.totals.differenceUnits,0);
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_entries')).rowCount,4);
});

test('P3 metered call survives lost debit acknowledgement and expiry of both Redis response and AI proof',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const redis=await teachingTestWallet(t);
 let calls=0;
 const journal=walletClient({pool,issuer,redis:async cmd=>{
  const value=await redis(cmd);
  if(cmd[0]==='EVAL'&&cmd[1].includes('-- skill-settle'))throw Error('lost acknowledgement');
  return value;
 }});
 const credits=createAccountCredits({env,redis:journal});
 await credits(admin,{action:'initialize',actorId:'A001',accountId:'S001',amount:100});
 await redis(['SET','course-ai:config:9',JSON.stringify({kind:'local-compatible',model:'fixture',revision:1,
  endpoint:'http://127.0.0.1:9999/v1',enabled:true,inputRate:'1',outputRate:'2'})]);
 const gateway=createSkillGateway({redis:journal,env:{...env,TEACHING_DATABASE_URL:connectionString},teachingPool:()=>pool,
  fetcher:async()=>{
   calls++;
   return Response.json({choices:[{message:{content:JSON.stringify({answer:'限制轮次。',citations:['D1'],insufficient:false})}}],
    usage:{prompt_tokens:100,completion_tokens:50}});
  }});
 t.after(()=>gateway.close());
 const id=randomUUID();
 const ask=()=>gateway({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],[1])},
  body:{id,action:'course-ai-chat',courseId:1,modelId:9,revision:1,
   input:JSON.stringify({question:'什么是早停？',sources:[{id:'D1',text:'限制训练轮次。'}]})}});
 assert.equal((await ask()).status,503);
 assert.equal(calls,1);
 await journal.recover();
 const {rows:[{invocation_id}]}=await pool.query("UPDATE teaching.ai_settlements SET updated_at=now()-interval '1 hour' WHERE state='pending' RETURNING invocation_id");
 assert.equal((await ask()).status,200);
 const key='course-ai:receipt:S001:'+id;
 await redis(['DEL',key,'ai:proof:'+invocation_id,'wallet:posted:'+key]);
 await reconcileSettlements(pool,issuer,journal);
 assert.equal((await pool.query('SELECT state FROM teaching.ai_settlements')).rows[0].state,'confirmed');
 assert.equal((await ask()).status,409);
 assert.equal(calls,1);
 assert.equal(await redis(['LLEN','skill:usage:S001']),1);
 assert.deepEqual((await reconcileWallet({pool,env,redis})).issues,[]);
});
