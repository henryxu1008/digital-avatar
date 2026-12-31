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
import {createSchoolSession,taskSession} from '../server/teaching/school-sessions.ts';
import {marketRequest} from '../server/teaching/market.ts';
import {workerAccess} from '../server/teaching/market-calls.ts';
import {runNextConversation} from '../server/teaching/conversation-tasks.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {visitorByReference} from '../server/teaching/market-operations.ts';
import {digest} from '../server/teaching/digest.ts';
import {inTransaction} from '../server/teaching/db.ts';
import {recoverPublications,enqueue,projection} from '../server/teaching/market-publication.ts';
import {service} from '../server/teaching/market-policy.ts';

// Load the frozen schema-046 transaction protocol as a fixture, not by running
// the newer market-category and conversation code against a retired database.
// The original immutable records and publication receipts remain real, as do
// the exact Redis/PG wallet reservation/settlement and open grant stores.
// This is deliberately not a legacy production API or a second migration.
async function historicalPublication(pool,author,reviewer,body,model,config){
 const {iss,sub:owner}=author,id='personal-'+randomUUID(),version=1,revision=2;
 const {name,description,avatarId,avatarRevision,mountRevision,audience,inputRate,outputRate,allowOpen}=body;
 const spec={audience,allowOpen,inputRate,outputRate,model,avatarName:'课程问答',resources:[],
  selection:{avatar:{avatarId,avatarRevision,mountRevision}},commissionRate:config.commissionRate,commissionVersion:config.commissionVersion};
 const hash=digest({id,version,name,description,spec,owner});
 const p={iss,id,version,revision,owner_id:owner,owner_role:author.role,name,description,spec,digest:hash};
 await inTransaction(pool,async c=>{
  await c.query(`INSERT INTO teaching.market_products(iss,id,owner_id,owner_role,version,revision,state)
   VALUES($1,$2,$3,$4,1,2,'publishing')`,[iss,id,owner,author.role]);
  await c.query(`INSERT INTO teaching.market_versions(iss,product_id,version,name,description,spec,digest)
   VALUES($1,$2,1,$3,$4,$5,$6)`,[iss,id,name,description,spec,hash]);
  const propose={...body,requestId:randomUUID()},approve={action:'approve',id,version,expectedRevision:1,requestId:randomUUID()};
  for(const [actor,command,rev] of [[author,propose,1],[reviewer,approve,2]]){
   await c.query(`INSERT INTO teaching.market_decisions(iss,product_id,version,revision,actor_id,action)
    VALUES($1,$2,1,$3,$4,$5)`,[iss,id,rev,actor.sub,command.action]);
   await c.query(`INSERT INTO teaching.market_receipts(iss,actor_id,actor_role,request_id,checksum,receipt)
    VALUES($1,$2,$3,$4,$5,$6)`,[iss,actor.sub,actor.role,command.requestId,digest([command,undefined]),{id,version,revision:rev}]);
  }
  await enqueue(c,p,revision,true);
 });
 await recoverPublications(pool,iss,config.copies,id);
 assert.equal((await pool.query('SELECT state FROM teaching.market_products WHERE iss=$1 AND id=$2',[iss,id])).rows[0].state,'live');
 for(const target of ['pricing','share','open'])assert.equal(await config.copies.verify(target,projection(p)),true);
 return p;
}

async function historicalTask(pool,buyer,p){
 const {iss,role,sub}=buyer,room=randomUUID(),taskId=randomUUID(),requestId=randomUUID(),text='如何复习？';
 const command={action:'invoke',id:p.id,version:p.version,text,requestId};
 await inTransaction(pool,async c=>{
  await c.query(`INSERT INTO teaching.conversations(iss,id,owner_id,owner_role,title,is_group,market,revision)
   VALUES($1,$2,$3,$4,$5,false,true,2)`,[iss,room,sub,role,p.name]);
  await c.query('INSERT INTO teaching.conversation_members(iss,room_id,account_id,role) VALUES($1,$2,$3,$4)',[iss,room,sub,role]);
  await c.query(`INSERT INTO teaching.conversation_tasks(iss,room_id,author_id,author_role,id,plan,message_seq,session_ref,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,2,$7,to_timestamp($8))`,[iss,room,sub,role,taskId,{modelId:p.spec.model.modelId,revision:p.spec.model.revision,selection:p.spec.selection,market:p.digest},taskSession(buyer),buyer.exp]);
  await c.query(`INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id)
   VALUES($1,$2,2,'user',$3,$4,$5)`,[iss,room,sub,text,taskId]);
  await c.query(`INSERT INTO teaching.market_calls(iss,product_id,version,buyer_id,buyer_role,request_id,room_id,task_id,channel)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,'site')`,[iss,p.id,p.version,sub,role,requestId,room,taskId]);
  await c.query(`INSERT INTO teaching.market_receipts(iss,actor_id,actor_role,request_id,checksum,receipt)
   VALUES($1,$2,$3,$4,$5,$6)`,[iss,sub,role,requestId,digest([command,undefined]),{taskId,requestId,conversationId:room,revision:2,id:p.id,version:p.version}]);
 });
 return {room,taskId};
}

async function finishHistoricalTask(pool,buyer,room,taskId,receipt){
 await inTransaction(pool,async c=>{
  await c.query('UPDATE teaching.conversations SET revision=3 WHERE iss=$1 AND id=$2',[buyer.iss,room]);
  await c.query(`INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id)
   VALUES($1,$2,3,'assistant',$3,$4,$5)`,[buyer.iss,room,buyer.sub,JSON.parse(receipt.text).answer,taskId]);
  await c.query("UPDATE teaching.conversation_tasks SET status='completed',points=$2,references_used=$3 WHERE id=$1 AND status='running'",[taskId,receipt.points,{citations:[]}]);
  await c.query("INSERT INTO teaching.conversation_events(task_id,seq,kind,body) VALUES($1,2,'completed','回复已保存')",[taskId]);
 });
}

// Seed only through the disposable school. The deterministic model response
// never leaves the test process. Redis, PG, and both grant stores are real.
export async function recoveryMarket(pool,env,redis){
 const issuer=env.SKILL_SESSION_ISSUER;
 const legacy=!(await pool.query('SELECT 1 FROM teaching.migrations WHERE version=62')).rowCount;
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
 const market=async(actor,body)=>{
  if(legacy&&body.action==='detail'){
   const {rows:[item]}=await pool.query(`SELECT p.id,p.version,(v.spec->>'allowOpen')::boolean AS "allowOpen"
    FROM teaching.market_products p JOIN teaching.market_versions v ON (p.iss,p.id,p.version)=(v.iss,v.product_id,v.version)
    WHERE p.iss=$1 AND p.id=$2 AND p.version=$3 AND p.state='live'`,[actor.iss,body.id,body.version]);
   return {item};
  }
  assert.equal(legacy,false,'do not dispatch a modern market command on a frozen schema');
  return marketRequest(pool,actor,body,config);
 };
 const submit=(actor,body)=>market(actor,{requestId:randomUUID(),actorId:actor.sub,...body});
 const apps=createMarketGateway({env,market,copies:local});
 const wallet=walletClient({pool,issuer,redis});
 const account='wallet:units:S001',hold='skill:hold:S001';
 try{
  const {avatarId}=await executeAvatar(pool,author,randomUUID(),{kind:'create',body:{
   name:'课程问答',intro:'',identity:'课程助教',style:'',values:'',boundaries:'',expectedRevision:0}});
  const request={action:'submit',name:'课程服务',description:'复习材料',
   avatarId,avatarRevision:1,mountRevision:0,modelId:9,modelRevision:1,audience:'public',
   inputRate:'3',outputRate:'4',allowOpen:true,expectedRevision:0};
  const published=legacy?await historicalPublication(pool,author,reviewer,request,model,config):await submit(author,request);
  const {id,version}=published;
  if(!legacy)assert.equal((await submit(reviewer,{action:'approve',id,version,expectedRevision:1})).item.state,'live');
  const {grant}=await apps.manage(buyer,{action:'open-grant',id,version,actorId:buyer.sub,
   requestId:randomUUID(),consent:true,limit:1,name:'测试应用'});
  await apps.manage(buyer,{action:'open-revoke',actorId:buyer.sub,ref:grant.ref});
  const time=new Date().toISOString();
  const entry=JSON.stringify({id:'initialize:S001',actor:reviewer.sub,accountId:'S001',units:51234,kind:'initialize',time});
  assert.equal(await wallet(['EVAL',initializeScript,6,account,hold,'skill:usage:S001','voice:usage:S001',
   'payment:ledger:S001','account:ledger:S001',51234,entry]),1);
  const dispatch=legacy?await historicalTask(pool,buyer,published):await submit(buyer,{action:'invoke',text:'如何复习？',id,version});
  const {taskId}=dispatch;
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
  if(legacy){
   const receipt=await gateway.invoke(buyer,{service:service(published)},{
    begin:hash=>inTransaction(pool,async c=>{
     await c.query("UPDATE teaching.conversation_tasks SET status='running',dispatched_at=now(),request_digest=$2,references_used=$3 WHERE id=$1 AND dispatched_at IS NULL",[taskId,hash,{citations:[]}]);
     await c.query("INSERT INTO teaching.conversation_events(task_id,seq,kind,body) VALUES($1,1,'dispatch','已提交模型')",[taskId]);
    }),
    commit:fn=>fn()
   });
   await finishHistoricalTask(pool,buyer,dispatch.room,taskId,receipt);
   assert.equal((await pool.query('SELECT status FROM teaching.conversation_tasks WHERE id=$1',[taskId])).rows[0].status,'completed');
  }else{
   await runNextConversation(pool,{issuer,enabled:true,allowed:async()=>true,gateway,market:(c,id)=>workerAccess(c,id,config)});
   assert.equal((await market(buyer,{action:'task',taskId})).status,'completed');
  }
  assert.equal(await redis(['GET',account]),'1234');
  // Check the independent Redis history here, then compare its exact PG
  // receipt and ledger after restoring the frozen prior release.
  assert.deepEqual((await reconcileWallet({env,redis})).issues,[]);
  return {id,taskId,room:dispatch.room??dispatch.conversationId,grant:grant.ref};
 }finally{apps.close();local.close()}
}

// Read the original market room through current authorization after upgrading a
// restored clone and obtaining a fresh school session. The old browser session
// is not reused; reading receipts never calls the model or changes its wallet.
export async function readRestoredMarket(pool,env,redis,source){
 const issuer=env.SKILL_SESSION_ISSUER,local=createPublicationCopies(env);
 const copies=publicationTargets(env,redis,local);
 const model={modelId:9,model:'fixture',revision:1,inputRate:'1',outputRate:'2'};
 const config={issuer,oidc:true,models:async()=>[model],copies,open:true,dispatch:false,paused:false,
  commissionRate:20,commissionVersion:'fixture'};
 const buyer=(await createSchoolSession(pool,issuer,'sub-S001',600)).actor;
 const call=body=>marketRequest(pool,buyer,{actorId:buyer.sub,...body},config);
 try{
  const result=await call({action:'room-history',id:source.id,version:1,conversationId:source.room,revision:3,start:0,size:2});
  assert.deepEqual(result.messages.map(({role,text})=>[role,text]),[['用户','如何复习？'],['分身','课堂讨论。']]);
  assert.equal(result.messages[1].id,source.taskId);
  const task=await call({action:'task',taskId:source.taskId});
  assert.equal(task.status,'completed');assert.equal(task.answer,'课堂讨论。');
  assert.deepEqual(task.events.map(({kind})=>kind),['dispatch','completed']);
  assert.equal(await redis(['GET','wallet:units:S001']),'1234');
  assert.equal(Number(await redis(['LLEN','skill:usage:S001'])),1);
 }finally{local.close()}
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
 assert.equal(await sql(`SELECT count(*) FROM teaching.market_receipts WHERE receipt->>'id'='${source.id}'`),'3');
 assert.equal(await sql(`SELECT count(*) FROM teaching.conversation_tasks t JOIN teaching.school_sessions s ON s.iss=t.iss AND s.session_digest=t.session_ref
  WHERE t.id='${source.taskId}' AND s.account_id=t.author_id AND s.instance_started<>pg_postmaster_start_time()`),'1');
 assert.equal(await sql(`SELECT t.id,t.status,a.author_units,a.platform_units,e.usage_units
  FROM teaching.market_accruals a JOIN teaching.wallet_entries e USING(iss,attempt)
  JOIN teaching.conversation_tasks t ON t.id=a.task_id`),source.taskId+'|completed|40000|10000|50000');
 assert.equal(await sql(`SELECT references_used='{"citations":[]}'::jsonb FROM teaching.conversation_tasks WHERE id='${source.taskId}'`),'t');
 assert.equal(await sql(`SELECT string_agg(kind,',' ORDER BY seq) FROM teaching.conversation_events WHERE task_id='${source.taskId}'`),'dispatch,completed');
 const version=await sql(`SELECT version FROM teaching.wallet_heads WHERE account_id='S001' AND available=1234 AND held=0`);
 assert.equal(await redis('GET','wallet:version:S001'),version);
 assert.equal(await redis('LLEN','skill:usage:S001'),'1');
 assert.equal(await sql(`SELECT proof_digest FROM teaching.wallet_confirmations c
  JOIN teaching.wallet_heads h ON c.iss=h.iss AND c.attempt=h.version WHERE h.account_id='S001'`),
  createHash('sha256').update(await redis('GET','wallet:proof:'+version)).digest('hex'));
}
