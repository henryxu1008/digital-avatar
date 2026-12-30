import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {createPublicationCopies} from '../server/publication-copies.mjs';
import {publicationTargets} from '../server/market.mjs';
import {createMarketGateway} from '../server/market-gateway.mjs';
import {marketEvidence} from '../server/market-accrual.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {initializeScript,reserveScript,settleScript} from '../server/wallet-scripts.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {marketRequest} from '../server/teaching/market.ts';
import {workerAccess} from '../server/teaching/market-calls.ts';
import {runNextConversation} from '../server/teaching/conversation-tasks.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {visitorByReference} from '../server/teaching/market-operations.ts';

// Seed only through the disposable school. The deterministic model response
// never leaves the test process. Redis, PG, and both grant stores are real.
export async function recoveryMarket(pool,env,redis){
 const issuer=env.SKILL_SESSION_ISSUER;
 const login=async id=>(await createSchoolSession(pool,issuer,'sub-'+id,3600)).actor;
 const buyer=await login('S001'),author=await login('T001'),reviewer=await login('A001');
 const visitor='visitor-'+randomUUID(),ref=randomBytes(32).toString('hex');
 await pool.query('INSERT INTO teaching.market_visitors(iss,id,contact_digest) VALUES($1,$2,$3)',[issuer,visitor,randomBytes(32)]);
 await pool.query(`INSERT INTO teaching.market_visitor_sessions(iss,digest,visitor_id,expires_at,database_oid,relation_oid)
  VALUES($1,$2,$3,clock_timestamp()+interval '1 hour',(SELECT oid FROM pg_database WHERE datname=current_database()),
   'teaching.market_visitor_sessions'::regclass::oid)`,[issuer,ref,visitor]);
 assert.equal((await visitorByReference(pool,issuer,ref)).sub,visitor);
 const local=createPublicationCopies(env),copies=publicationTargets(env,redis,local);
 const model={modelId:9,model:'fixture',revision:1,inputRate:'1',outputRate:'2'};
 const config={issuer,oidc:true,models:async()=>[model],copies,open:true,dispatch:true,paused:false,
  commissionRate:20,commissionVersion:'fixture'};
 const market=(actor,body)=>marketRequest(pool,actor,body,config);
 const submit=(actor,body)=>market(actor,{requestId:randomUUID(),actorId:actor.sub,...body});
 const apps=createMarketGateway({env,market,copies:local});
 const wallet=walletClient({pool,issuer,redis});
 const account='wallet:units:S001',hold='skill:hold:S001';
 try{
  const {avatarId}=await executeAvatar(pool,author,randomUUID(),{kind:'create',body:{
   name:'课程问答',intro:'',identity:'课程助教',style:'',values:'',boundaries:'',expectedRevision:0}});
  const {id,version}=await submit(author,{action:'submit',name:'课程服务',description:'复习材料',
   avatarId,avatarRevision:1,mountRevision:0,modelId:9,modelRevision:1,audience:'public',
   inputRate:'3',outputRate:'4',allowOpen:true,expectedRevision:0});
  assert.equal((await submit(reviewer,{action:'approve',id,version,expectedRevision:1})).item.state,'live');
  const {grant}=await apps.manage(buyer,{action:'open-grant',id,version,actorId:buyer.sub,
   requestId:randomUUID(),consent:true,limit:1,name:'测试应用'});
  await apps.manage(buyer,{action:'open-revoke',actorId:buyer.sub,ref:grant.ref});
  const time=new Date().toISOString();
  const entry=JSON.stringify({id:'initialize:S001',actor:reviewer.sub,accountId:'S001',units:51234,kind:'initialize',time});
  assert.equal(await wallet(['EVAL',initializeScript,6,account,hold,'skill:usage:S001','voice:usage:S001',
   'payment:ledger:S001','account:ledger:S001',51234,entry]),1);
  const {taskId}=await submit(buyer,{action:'invoke',text:'如何复习？',id,version});
  const gateway={ack:async()=>{},invoke:async(a,request,callbacks)=>{
   const operation=a.sub+':'+taskId,now=Date.now();
   assert.equal(await wallet(['EVAL',reserveScript,2,account,hold,now,50000,
    JSON.stringify({id:operation,units:50000,expires:now+60000})]),1);
   await callbacks.begin('recovery');
   const receipt={digest:'recovery',points:5,text:JSON.stringify({answer:'课堂讨论。',citations:[]})};
   const usage=JSON.stringify({id:operation,userId:a.sub,marketTaskId:taskId,...marketEvidence(request.service,model),
    kind:'market-ai-chat',account:'个人',model:model.model,inputRate:'3',outputRate:'4',
    inputTokens:1000,outputTokens:500,units:50000,time});
   const result=await callbacks.commit(()=>wallet(['EVAL',settleScript,5,account,
    'campus-conversations:fixture:receipt:'+operation,'skill:usage','skill:usage:S001',hold,
    50000,JSON.stringify(receipt),usage,operation]));
   assert.equal(result[0],1);
   return receipt;
  }};
  await runNextConversation(pool,{issuer,enabled:true,allowed:async()=>true,gateway,market:(c,id)=>workerAccess(c,id,config)});
  assert.equal((await market(buyer,{action:'task',taskId})).status,'completed');
  assert.equal(await redis(['GET',account]),'1234');
  // Schema 046 predates the settlement journal. Check the independent
  // Redis history here, then compare its PG receipt after restoring.
  assert.deepEqual((await reconcileWallet({env,redis})).issues,[]);
  return {id,taskId,grant:grant.ref};
 }finally{apps.close();local.close()}
}

export async function checkRecoveryMarket(root,source,sql,redis){
 const db=new DatabaseSync(join(root,'sqlite','SERVICE_SHARING_DB.sqlite'),{readOnly:true});
 try{
  assert.equal(db.prepare('SELECT count(*) n FROM market_publication_copies WHERE product=? AND active=1').get(source.id).n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM market_open_grants WHERE ref=? AND revoked_at IS NOT NULL').get(source.grant).n,1);
 }finally{db.close()}
 assert.equal(await sql(`SELECT count(*) FROM teaching.market_visitor_sessions`),'1');
 assert.equal(await sql(`SELECT count(*) FROM teaching.market_visitor_sessions WHERE instance_started=pg_postmaster_start_time()`),'0');
 assert.equal(await sql(`SELECT count(*) FROM teaching.school_sessions WHERE instance_started=pg_postmaster_start_time()`),'0');
 assert.equal(await sql(`SELECT t.id,t.status,a.author_units,a.platform_units,e.usage_units
  FROM teaching.market_accruals a JOIN teaching.wallet_entries e USING(iss,attempt)
  JOIN teaching.conversation_tasks t ON t.id=a.task_id`),source.taskId+'|completed|40000|10000|50000');
 const version=await sql(`SELECT version FROM teaching.wallet_heads WHERE account_id='S001' AND available=1234 AND held=0`);
 assert.equal(await redis('GET','wallet:version:S001'),version);
 assert.equal(await redis('LLEN','skill:usage:S001'),'1');
 assert.equal(await sql(`SELECT proof_digest FROM teaching.wallet_confirmations c
  JOIN teaching.wallet_heads h ON c.iss=h.iss AND c.attempt=h.version WHERE h.account_id='S001'`),
  createHash('sha256').update(await redis('GET','wallet:proof:'+version)).digest('hex'));
}
