import test from 'node:test';
import assert from 'node:assert/strict';
import {createSign,generateKeyPairSync,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPaymentService,auditPayments} from '../server/payments.mjs';
import {auditWallet} from '../server/wallet-audit.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {reserveScript,releaseScript} from '../server/wallet-scripts.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {migrate} from '../server/teaching/db.ts';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {env as issuer,token} from './managed-skill-fixture.mjs';

test('signed notifications, duplicate payments, restart after Redis commit, and a full manual refund reconcile',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const redis=await teachingTestWallet(t);
 const dir=mkdtempSync(join(tmpdir(),'payment-recovery-'));
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
 const env={...issuer,PLATFORM_ORIGIN:'https://school.example',PAYMENT_PUBLIC_ORIGIN:'https://school.example',
  PAYMENT_DB:join(dir,'orders.sqlite'),SKILL_REDIS_URL:'https://fixture.invalid',SKILL_REDIS_TOKEN:'fixture',PAYMENT_WALLET_READY:'true',
  PAY_ALIPAY_APP_ID:'fixture',PAY_ALIPAY_SELLER_ID:'merchant',PAY_ALIPAY_PRIVATE_KEY:privateKey,PAY_ALIPAY_PUBLIC_KEY:publicKey};
 const owner='visitor:V001',wallet='wallet:units:'+owner;
 const visitor=token('访客端',owner),other=token('访客端','visitor:V002'),finance=token('管理端','A001',['payments:manage','payments:finance']);
 let svc,tx,breakAt='';
 const start=async()=>{
  svc?.close();
  breakAt='';
  tx=walletClient({pool,issuer:env.SKILL_SESSION_ISSUER,
   redis:async cmd=>{
    if(breakAt==='offline')throw Error('Disconnected');
    const result=await redis(cmd);
    if(cmd[0]==='EVAL'&&breakAt==='committed')throw Error('Response lost');
    return result;
   }});
  assert.equal((await tx.recover()).pending,0);
  svc=await createPaymentService({env,redis:tx,
   fetcher:async()=>assert.fail('No external calls'),
   alipayQuery:async()=>assert.fail('Recovery cannot query a payment channel')});
 };
 t.after(()=>{svc?.close();rmSync(dir,{recursive:true,force:true})});
 const api=(auth,body,cookie=false)=>svc.handle({method:'POST',path:'/api/payments',headers:cookie?
  {cookie:'skill_session='+auth,origin:env.PLATFORM_ORIGIN}:{authorization:'Bearer '+auth},raw:JSON.stringify(body)});
 const notify=(id,reference)=>{
  const fields={app_id:'fixture',seller_id:'merchant',trade_status:'TRADE_SUCCESS',trade_no:reference,out_trade_no:id,total_amount:'10.00'};
  const input=Object.keys(fields).sort().map(k=>k+'='+fields[k]).join('&');
  const sign=createSign('RSA-SHA256').update(input).end().sign(privateKey,'base64');
  return svc.handle({method:'POST',path:'/api/payments/notify/alipay',headers:{},raw:new URLSearchParams({...fields,sign_type:'RSA2',sign}).toString()});
 };
 const check=()=>auditPayments({env,redis});
 await start();
 assert.equal((await reconcileWallet({pool,env,redis,record:true})).ok,true);
 const {data:{config,configVersion}}=await api(finance,{op:'admin-state'});
 config.channels.alipay=true;
 assert.equal((await api(finance,{op:'save',version:configVersion,config})).status,200);
 const create={op:'create',channel:'alipay',packageId:'basic',expectedOwner:owner,requestId:randomUUID()};
 assert.equal((await api(other,create)).status,403);
 const {data:{order}}=await api(visitor,create,true);
 assert.equal((await api(visitor,create)).data.order.id,order.id);
 assert.equal((await api(other,{op:'order',id:order.id})).status,404);
 breakAt='offline';
 assert.equal((await notify(order.id,'payment-one')).status,503);
 assert.deepEqual((await check()).issues.map(i=>i.reason),['payment_credit_pending']);
 assert.equal(await redis(['GET',wallet]),null);
 const campus=await createPaymentService({env:{...env,SCHOOL_OIDC_ISSUER:'https://id.example'},
  redis:()=>assert.fail('No visitor mapping for the OIDC campus')});
 try{assert.deepEqual(await campus.recover(),{processed:0,failed:0})}finally{campus.close()}
 const offline=(await api(visitor,{op:'state'})).data;
 assert.equal(offline.balance,null);assert.equal(offline.channels.alipay,false);
 assert.equal(offline.orders[0].status,'paid_pending_credit');
 await start();
 breakAt='committed';
 assert.deepEqual(await svc.recover(),{processed:0,failed:1});
 assert.deepEqual((await check()).issues.map(i=>i.reason),['payment_status_pending']);
 assert.equal(await redis(['GET',wallet]),'10000000');
 await start();
 breakAt='';
 const [first,second]=await Promise.all([notify(order.id,'payment-one'),notify(order.id,'payment-one'),svc.recover()]);
 assert.equal(first.status,200);assert.equal(second.status,200);
 assert.equal((await api(visitor,{op:'order',id:order.id},true)).data.order.status,'credited');
 assert.equal((await notify(order.id,'payment-two')).status,400);
 const next=(await api(visitor,{...create,requestId:randomUUID()})).data.order;
 assert.equal((await notify(next.id,'payment-one')).status,409);
 assert.equal(await redis(['GET',wallet]),'10000000');
 assert.equal(await redis(['LLEN','payment:ledger:'+owner]),1);

 const id=order.id;
 const receipt={op:'refund-receipt',id,reference:'EXTERNAL-001',channel:'alipay',fen:1000,confirmed:true};
 const reverse={op:'reverse-refund',id,points:1000,confirmed:true};
 const record={op:'record-refund',id,reference:'FINANCE-001',note:'人工复核',confirmed:true};
 const requestRefund=async id=>{
  assert.equal((await api(visitor,{op:'refund-request',id,reason:'重复下单'})).status,200);
  assert.equal((await api(finance,{op:'review-refund',id,decision:'forwarded',note:'交财务'})).status,200);
 };
 await requestRefund(id);
 assert.equal((await api(finance,receipt)).status,200);
 // A pending hold or spent balance must not allow an overdraft.
 const hold='skill:hold:'+owner,holdId=randomUUID();
 assert.equal(await tx(['EVAL',reserveScript,2,wallet,hold,Date.now(),9999999,
  JSON.stringify({units:9999999,id:holdId,expires:Date.now()+120000})]),1);
 assert.equal((await api(finance,reverse)).status,409);
 assert.equal(await redis(['GET',wallet]),'1');
 assert.equal(await tx(['EVAL',releaseScript,2,wallet,hold,holdId]),1);
 breakAt='committed';
 assert.equal((await api(finance,reverse)).status,503);
 assert.deepEqual((await check()).issues.map(i=>i.reason),['refund_status_pending']);
 assert.equal(await redis(['GET',wallet]),'0');
 await start();
 breakAt='';
 await Promise.all([svc.recover(),svc.recover()]);
 assert.deepEqual((await check()).issues.map(i=>i.reason),['refund_finance_pending']);
 assert.equal((await api(finance,reverse)).status,200);
 assert.equal((await api(finance,record)).status,200);
 assert.equal((await notify(id,'payment-one')).status,200);
 assert.equal(await redis(['GET',wallet]),'0');
 assert.equal(await redis(['LLEN','payment:ledger:'+owner]),2);
 const report=await check();
 assert.deepEqual(report.issues,[]);
 assert.equal(report.externalRefundFen,report.paidFen);
 assert.equal(report.creditedUnits,report.reversedUnits);
 assert.equal(report.financeRecords,1);
 assert.deepEqual((await auditWallet(redis,{issuer:env.SKILL_SESSION_ISSUER})).issues,[]);
 // Reusing an external receipt or finance record cannot close a different order.
 const responses=await Promise.all(Array.from({length:4},()=>notify(next.id,'payment-two')));
 assert.deepEqual(responses.map(r=>r.status),[200,200,200,200]);
 assert.equal(await redis(['GET',wallet]),'10000000');
 await requestRefund(next.id);
 assert.equal((await api(finance,{...receipt,id:next.id})).status,409);
 assert.equal((await api(finance,{...receipt,id:next.id,reference:'EXTERNAL-002'})).status,200);
 assert.equal((await api(finance,{...reverse,id:next.id})).status,200);
 assert.equal((await api(finance,{...record,id:next.id})).status,409);
 assert.equal((await api(finance,{...record,id:next.id,reference:'FINANCE-002'})).status,200);
 assert.deepEqual((await check()).issues,[]);
 const final=await reconcileWallet({pool,env,redis,record:true});
 assert.deepEqual(final.issues,[]);
 assert.equal(final.ok,true);
 const {rows}=await pool.query("SELECT available_delta FROM teaching.wallet_entries WHERE source='payment' ORDER BY available_delta");
 assert.deepEqual(rows.map(r=>Number(r.available_delta)),[-10000000,-10000000,10000000,10000000]);
 await redis(['INCR',wallet]);
 const discrepancy=await reconcileWallet({pool,env,redis,record:true});
 assert.deepEqual(discrepancy.blockedAccounts,[owner]);
 const state=(await api(visitor,{op:'state'})).data;
 assert.equal(state.balance,null);
 assert.equal(state.channels.alipay,false);
 assert.equal(state.orders.length,2);
});
