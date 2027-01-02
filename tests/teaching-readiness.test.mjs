import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createPostgresBackend,withBackend,Queue,QueueEvents,Worker} from 'bullmq';
import {migrate} from '../server/teaching/db.ts';
import {teachingHttp} from '../server/teaching/http.ts';
import {prepareSettlement} from '../server/teaching/ai-settlements.ts';
import {aiHealth} from '../server/teaching/studio-report.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {seedTeaching} from './teaching-fixture.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';

const issuer='https://school.test';
const serviceFor=(url,wallet)=>teachingHttp(url,issuer,()=>assert.fail('Readiness must not create a session'),wallet);

test('teaching readiness checks the exact release and school without migrating, seeding or repairing',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const service=serviceFor(connectionString);
 const ready=()=>service.ready(issuer,false);
 try{
  assert.equal(await ready(),false);
  assert.equal((await pool.query("SELECT to_regclass('teaching.migrations') AS name")).rows[0].name,null);
  await installTeachingRelease(t,pool,18);
  await seedTeaching(pool);
  const history=async()=>(await pool.query('SELECT * FROM teaching.migrations ORDER BY version')).rows;
  const previous=await history();
  assert.equal(await ready(),false);
  assert.deepEqual(await history(),previous);
  await migrate(pool);
  assert.equal(await ready(),true);
  assert.equal(await service.ready('https://other-school.test',false),false);
  assert.equal(await service.ready('',false),false);

  const installed=await history();
  const alert=installed.find(m=>m.version===10);
  await pool.query('DELETE FROM teaching.migrations WHERE version=10');
  assert.equal(await ready(),false);
  await pool.query('INSERT INTO teaching.migrations SELECT * FROM json_populate_record(NULL::teaching.migrations,$1)',
   [JSON.stringify(alert)]);
  const restored=await history();
  await pool.query("UPDATE teaching.migrations SET digest='prepin' WHERE version=10");
  assert.equal(await ready(),false);
  assert.equal((await history()).find(m=>m.version===10).digest,'prepin');
  await pool.query('UPDATE teaching.migrations SET digest=$1 WHERE version=10',[alert.digest]);
  for(const unexpected of [7,999]){
   await pool.query("INSERT INTO teaching.migrations(version,filename,digest) VALUES($1,'unexpected.sql','unknown')",[unexpected]);
   const before=await history();
   assert.equal(await ready(),false);
   await assert.rejects(migrate(pool),/Unexpected teaching migration/);
   assert.deepEqual(await history(),before);
   await pool.query('DELETE FROM teaching.migrations WHERE version=$1',[unexpected]);
  }
  assert.deepEqual(await history(),restored);

  // A partial restore can leave the ledger intact but a required table unavailable.
  await pool.query('ALTER TABLE teaching.works RENAME TO missing_works');
  assert.equal(await ready(),false);
  await pool.query('ALTER TABLE teaching.missing_works RENAME TO works');
  assert.equal(await ready(),true);
  assert.deepEqual(await history(),restored);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.events')).rows[0].n,0);
 }finally{await service.close()}
 assert.equal(await ready(),false);
});

test('a read-only primary or account cannot accept grades; no elevated permissions are needed to probe',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await seedTeaching(pool);
 const connect=(option,wallet)=>{
  const url=new URL(connectionString);
  url.searchParams.set('options','-c '+option);
  return serviceFor(url.href,wallet);
 };
 const replica=connect('default_transaction_read_only=on');
 try{assert.equal(await replica.ready(issuer,false),false)}finally{await replica.close()}
 await pool.query(`CREATE ROLE grade_reader NOLOGIN;
  GRANT USAGE ON SCHEMA teaching TO grade_reader;
  GRANT SELECT ON ALL TABLES IN SCHEMA teaching TO grade_reader`);
 const limited=connect('role=grade_reader');
 try{
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT UPDATE ON teaching.works TO grade_reader;
   GRANT INSERT,UPDATE ON teaching.receipts TO grade_reader;
   GRANT INSERT ON teaching.events TO grade_reader`);
  // Upgrading the schema without granting the new graph writes leaves
  // this role able to grade, but unable to serve the complete teaching API.
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.graph_proposals,teaching.graph_decisions,
    teaching.graph_publications,teaching.graph_pending TO grade_reader;
   GRANT DELETE,UPDATE(proposal_id) ON teaching.graph_pending TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.avatars,teaching.avatar_revisions,teaching.avatar_receipts TO grade_reader;
   GRANT UPDATE(revision,archived) ON teaching.avatars TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.resource_files,teaching.resource_file_parts,teaching.asset_heads,
    teaching.asset_versions,teaching.asset_fragments,teaching.avatar_mounts,teaching.resource_receipts,teaching.resource_reviews TO grade_reader;
   GRANT UPDATE(status,expires_at) ON teaching.resource_files TO grade_reader;
   GRANT UPDATE(revision) ON teaching.asset_heads TO grade_reader;
   GRANT DELETE ON teaching.resource_file_parts,teaching.asset_fragments TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.conversations,teaching.conversation_members,teaching.conversation_messages,
    teaching.conversation_tasks,teaching.conversation_events,teaching.conversation_receipts,teaching.studio_templates,
    teaching.studio_editions,teaching.studio_citations,teaching.studio_reviews,teaching.studio_receipts TO grade_reader;
   GRANT UPDATE(revision,updated_at,title) ON teaching.conversations TO grade_reader;
   GRANT UPDATE(removed_at,preference_revision) ON teaching.conversation_members TO grade_reader;
   GRANT UPDATE(lease,lease_until,dispatched_at,request_digest,status,points,references_used,delivery_pending) ON teaching.conversation_tasks TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.wallet_heads,teaching.wallet_intents,teaching.wallet_confirmations,
    teaching.wallet_entries,teaching.wallet_automation,teaching.wallet_automation_awards TO grade_reader;
   GRANT UPDATE(available,held,version) ON teaching.wallet_heads TO grade_reader;
   GRANT UPDATE ON teaching.wallet_automation TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.school_announcement_versions,teaching.school_announcement_reads,teaching.school_announcement_files TO grade_reader;
  GRANT INSERT,UPDATE(revision,language,request_id) ON teaching.personal_language TO grade_reader;
  GRANT INSERT ON teaching.market_products,teaching.market_versions,teaching.market_decisions,teaching.market_receipts,teaching.market_deliveries,teaching.market_calls,teaching.market_accruals,teaching.market_visitors,teaching.market_visitor_sessions,teaching.market_cases,teaching.market_events,teaching.market_health TO grade_reader;
   GRANT UPDATE(revision,version,state,reason,updated_at) ON teaching.market_products TO grade_reader;
   GRANT UPDATE(delivered_at,attempts,due_at) ON teaching.market_deliveries TO grade_reader;
   GRANT UPDATE(permissions,revision,updated_at) ON teaching.market_visitors TO grade_reader;
   GRANT UPDATE(expires_at) ON teaching.market_visitor_sessions TO grade_reader;
   GRANT UPDATE(status,revision,updated_at,assignee,task_id,lab,form) ON teaching.market_cases TO grade_reader;
   GRANT DELETE ON teaching.market_visitor_sessions TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.market_settlements,teaching.market_settlement_lines,
   teaching.market_settlement_decisions,teaching.market_settlement_claims,teaching.market_settlement_payments TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT,UPDATE(task_id,receipt,retryable) ON teaching.school_execution_requests TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.teacher_task_refs,teaching.teacher_task_settlements,
    teaching.teacher_task_quiz_refs,teaching.teacher_task_dispatches,teaching.teacher_task_quiz_counts,
    teaching.teacher_task_qa,teaching.teacher_task_business_refs TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.roster_proposals,teaching.roster_reviews,teaching.roster_proposal_receipts TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT INSERT ON teaching.flashcard_publications,teaching.personal_flashcard_drafts TO grade_reader;
   GRANT UPDATE(revision,draft,saved_at) ON teaching.personal_flashcard_drafts TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),true);
  await pool.query('REVOKE UPDATE(form) ON teaching.market_cases FROM grade_reader');
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query('GRANT UPDATE(form) ON teaching.market_cases TO grade_reader');
  assert.equal(await limited.ready(issuer,false),true);
  const gateway=connect('role=grade_reader',{issuer,redis:async()=>assert.fail('Readiness must not access a wallet')});
  try{
   assert.equal(await gateway.ready(issuer,false),false);
   await pool.query(`GRANT INSERT,UPDATE ON teaching.studio_provider_calls,teaching.ai_settlements TO grade_reader;
    GRANT INSERT ON teaching.ai_denials TO grade_reader`);
   assert.equal(await gateway.ready(issuer,false),true);
   await pool.query('REVOKE UPDATE ON teaching.ai_settlements FROM grade_reader');
   assert.equal(await gateway.ready(issuer,false),false);
   await pool.query(`GRANT UPDATE ON teaching.ai_settlements TO grade_reader;
    ALTER TABLE teaching.ai_limits RENAME COLUMN daily_calls TO missing_daily_calls`);
   assert.equal(await gateway.ready(issuer,false),false);
   assert.equal(await limited.ready(issuer,false),true);
   assert.equal(limited.recoverAccounting(),undefined);
   assert.equal((await pool.query('SELECT 1 FROM teaching.studio_provider_calls')).rowCount,0);
  }finally{await gateway.close()}
 }finally{await limited.close()}
});

test('accounting recovery reads proofs once and keeps old unresolved work visible outside the 24h report',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const proofs=new Map(),lookups=[];
 const service=serviceFor(connectionString,{issuer,redis:async command=>{
  lookups.push(command[0]);
  return command.slice(1).map(k=>proofs.get(k)??null);
 }});
 try{
  const shared=service.accountingPool();
  assert.equal(service.accountingPool(),shared);
  for(const which of ['valid','missing','mismatch','legacy','stale','foreign']){
   const id=randomUUID(),requestKey=createHash('sha256').update(id).digest('hex');
   const iss=which==='foreign'?'another-school':issuer;
   await pool.query(`INSERT INTO teaching.studio_provider_calls
    (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,started_at,outcome)
    VALUES (gen_random_uuid(),$1,$2,$3,1,1,1,'自测题',1,'generation','openai','test',
     now()-interval '2 days',$4)`,[id,iss,requestKey,which==='stale'?'dispatched':'validated']);
   if(which==='legacy'||which==='stale')continue;
   const {marker,proof}=await prepareSettlement(pool,{id,iss,requestKey,units:123});
   if(which==='valid'||which==='mismatch')proofs.set(marker,which==='valid'?proof:'wrong');
  }
  await pool.query(`UPDATE teaching.ai_settlements SET created_at=now()-interval '2 days',
   updated_at=now()-interval '2 days'`);
  const run=service.recoverAccounting();
  assert.equal(service.recoverAccounting(),run);
  await run;
  assert.deepEqual(lookups,['MGET']);
  assert.deepEqual(await aiHealth(shared,issuer),{active:0,stale:0,unconfirmed:0,unknown:0,unpriced:0,blocked:0});
  assert.deepEqual(await aiHealth(shared,issuer,true),{
   active:0,stale:1,pending:1,mismatch:1,unconfirmed:3,unknown:0,unpriced:0,blocked:0
  });
  const confirmed=await pool.query(`SELECT 1 FROM teaching.studio_provider_calls WHERE receipt_confirmed`);
  assert.equal(confirmed.rowCount,1);
 }finally{await service.close()}
 assert.equal(service.recoverAccounting(),undefined);
});

test('Studio readiness observes the existing worker and queue pause without starting a worker or adding jobs',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const service=serviceFor(connectionString);
 const ready=()=>service.ready(issuer,true);
 const invoke=async()=>assert.fail('A readiness check cannot bill a Studio step');
 const {Queue}=withBackend(createPostgresBackend);
 let queue;
 try{
  await assert.rejects(service.studio(issuer,invoke),e=>e.code==='42P01');
  await migrate(pool);
  await seedTeaching(pool);
  assert.equal(await ready(),false);
  await migrateStudio(pool);
  assert.equal(await ready(),false);
  assert.equal(await service.ready(issuer,false),true);
  await service.studio(issuer,invoke);
  assert.equal(await ready(),true);
  const name='studio-v1-'+createHash('sha256').update(issuer).digest('hex').slice(0,24);
  queue=new Queue(name,{connection:{connectionString}});
  await queue.pause();
  assert.equal(await ready(),false);
  await queue.resume();
  assert.equal(await ready(),true);
  assert.equal(await queue.count(),0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.studio_batches')).rows[0].n,0);
 }finally{await queue?.close();await service.close()}
 assert.equal(await ready(),false);
});

test('Studio retries failed consumer startup with fresh connections and a single worker',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await seedTeaching(pool);
 await migrateStudio(pool);
 const service=serviceFor(connectionString);
 const start=()=>service.studio(issuer,async()=>assert.fail('No Studio task was submitted'));
 const ready=()=>service.ready(issuer,true);
 const workerRun=t.mock.method(Worker.prototype,'run');
 const eventsRun=t.mock.method(QueueEvents.prototype,'run');
 const queueClose=t.mock.method(Queue.prototype,'close');
 const workerClose=t.mock.method(Worker.prototype,'close');
 const eventsClose=t.mock.method(QueueEvents.prototype,'close');
 try{
  for(const Consumer of [Worker,QueueEvents]){
   // Fail just this consumer after it has opened real PostgreSQL connections.
   const wait=Consumer.prototype.waitUntilReady;
   const failure=new Error('Temporary Studio connection failure');
   const startup=t.mock.method(Consumer.prototype,'waitUntilReady',async function(){
    await wait.call(this);
    throw failure;
   });
   const first=start();
   assert.equal(start(),first);
   await assert.rejects(first,error=>error===failure);
   startup.mock.restore();
   assert.equal(await ready(),false);
   assert.equal(workerRun.mock.callCount(),0);
   assert.equal(eventsRun.mock.callCount(),0);
  }
  assert.equal(queueClose.mock.callCount(),2);
  assert.equal(workerClose.mock.callCount(),2);
  assert.equal(eventsClose.mock.callCount(),1);
  const [a,b]=await Promise.all([start(),start()]);
  assert.equal(a,b);
  assert.equal(await ready(),true);
  assert.equal(workerRun.mock.callCount(),1);
  assert.equal(eventsRun.mock.callCount(),1);
 }finally{await service.close()}
 assert.equal(queueClose.mock.callCount(),3);
 assert.equal(workerClose.mock.callCount(),3);
 assert.equal(eventsClose.mock.callCount(),2);
});
