import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {buffer} from 'node:stream/consumers';
import test from 'node:test';
import {Pool} from 'pg';
import {GenericContainer,Wait} from 'testcontainers';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {aiBudgets,setLimit} from '../server/teaching/ai-limits.ts';
import {reconcileSettlements} from '../server/teaching/ai-settlements.ts';
import {migrate} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {aiReport} from '../server/teaching/studio-report.ts';
import {env,request,token} from './managed-skill-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';

const iss=env.SKILL_SESSION_ISSUER,sub='S001',wallet='wallet:units:'+sub;
const school={scope:'school',subject:'*'},model='gpt-5.4-mini-2026-03-17';
async function execute(container,command,options){
 const {exitCode,output}=await container.exec(command,options);
 assert.equal(exitCode,0,command[0]+' failed');
 return output.trim();
}

// Keep the RDB and its archive inside disposable containers or in memory.
// Preload the file before Redis starts, so no running instance is overwritten.
async function walletStore(t,archive){
 const image=new GenericContainer('redis:7-alpine')
  .withCommand(['redis-server','--dir','/tmp','--save',''])
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'));
 if(archive)image.withCopyArchivesToContainer([{tar:Readable.from(archive.tar),target:'/tmp'}]);
 const container=await image.start();
 t.after(()=>container.stop());
 const redis=async command=>JSON.parse(await execute(container,['redis-cli','--json',...command.map(String)]));
 const checksum=async()=>{
  await execute(container,['redis-check-rdb','/tmp/dump.rdb']);
  return execute(container,['sha256sum','/tmp/dump.rdb']);
 };
 if(archive)assert.equal(await checksum(),archive.digest);
 return {redis,async backup(){
  assert.equal(await redis(['SAVE']),'OK');
  return {digest:await checksum(),tar:await buffer(await container.copyArchiveFromContainer('/tmp/dump.rdb'))};
 }};
}

const script='/tmp/teaching-archive.sh',directory='/tmp/paired';
async function archive(container,action,name){
 const content=await readFile(new URL('../deploy/teaching-archive.sh',import.meta.url),'utf8');
 await container.copyContentToContainer([{target:script,content}]);
 await execute(container,['sh',script,action,name,directory],{env:{PGUSER:container.getUsername()}});
}

test('recover metered calls from paired PostgreSQL and Redis archives without a second charge',async t=>{
 const source=await teachingDatabase(t),original=await walletStore(t);
 await migrate(source.pool);
 await setLimit(source.pool,iss,{...school,dailyNanoUSD:100000000});
 let calls=0,settles=0;
 function gateway(t,pool,db){
  const app=createSkillGateway({
   env:{...env,TEACHING_DATABASE_URL:pool.options.connectionString},teachingPool:()=>pool,
   redis:async command=>{
    const value=await db(command);
    if(command[0]==='EVAL'&&command[1].includes('-- skill-settle')&&++settles===2)
     throw Error('Reply lost after the second debit');
    return value;
   },
   fetcher:async()=>{
    calls++;
    return Response.json({model,service_tier:'default',choices:[{message:{content:JSON.stringify({
     answer:'早停。',citations:['D1'],insufficient:false})},finish_reason:'stop'}],
     usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:20},completion_tokens:50,
      completion_tokens_details:{reasoning_tokens:0},total_tokens:150}});
   }
  });
  t.after(()=>app.close());
  return app;
 }
 const app=gateway(t,source.pool,original.redis);
 const admin=body=>app(request('管理端','A001',body,['models:manage','skills:manage']));
 assert.equal((await admin({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:randomUUID()})).status,200);
 const models=[{id:9,provider:'OpenAI',name:model,inputRate:'1',outputRate:'2'}];
 assert.equal((await admin({action:'platform-model-sync',models})).body.count,1);
 await original.redis(['SET',wallet,1000000]);
 const ask=(service,id)=>service({method:'POST',headers:{authorization:'Bearer '+token('学生端',sub,[],[1])},
  body:{action:'course-ai-chat',id,modelId:9,revision:1,courseId:1,
   input:JSON.stringify({question:'如何防止过拟合？',sources:[{id:'D1',text:'早停可以防止过拟合。'}]})}});
 const first=randomUUID(),second=randomUUID();
 assert.equal((await ask(app,first)).status,200);
 const old=await original.backup();
 assert.equal((await ask(app,second)).status,503);
 await app.close();
 const age=pool=>pool.query("UPDATE teaching.ai_settlements SET updated_at=now()-interval '1 minute' WHERE state='pending'");
 const decisions=async pool=>(await pool.query('SELECT invocation_id,state FROM teaching.ai_settlements ORDER BY created_at')).rows;
 await age(source.pool);
 const pending=await decisions(source.pool);
 assert.deepEqual(pending.map(row=>row.state),['confirmed','pending']);
 const [paid,lost]=pending.map(row=>'ai:proof:'+row.invocation_id);

 // No writes between the two backups. A PostgreSQL checkpoint alone
 // cannot establish that the restored wallet is from the same generation.
 const checkpoint=await databaseCheckpoint(source.pool);
 await archive(source.container,'backup',source.container.getDatabase());
 const current=await original.backup();
 assert.notEqual(current.digest,old.digest);
 const destination=await teachingDatabase(t);
 await destination.container.copyArchiveToContainer(await source.container.copyArchiveFromContainer(directory),'/tmp');
 async function restore(t,db,rdb){
  await archive(destination.container,'restore',db);
  const url=new URL(destination.connectionString);
  url.pathname='/'+db;
  const pool=new Pool({connectionString:url.href,connectionTimeoutMillis:5000});
  t.after(()=>pool.end());
  await verifyCheckpoint(pool,checkpoint);
  assert.deepEqual(await decisions(pool),pending);
  const {redis}=await walletStore(t,rdb);
  return {pool,redis,service:gateway(t,pool,redis)};
 }

 await t.test('an earlier RDB leaves the debit unresolved and a foreign proof is quarantined',async t=>{
  const {pool,redis,service}=await restore(t,'stale_wallet',old);
  assert.equal(await redis(['GET',lost]),null);
  await reconcileSettlements(pool,iss,redis);
  assert.deepEqual(await decisions(pool),pending);
  assert.equal((await ask(service,second)).status,409);
  await redis(['SET',lost,await redis(['GET',paid])]);
  await age(pool);
  await reconcileSettlements(pool,iss,redis);
  assert.deepEqual((await decisions(pool)).map(d=>d.state),['confirmed','mismatch']);
  assert.equal((await ask(service,second)).status,409);
  assert.equal(await redis(['GET',wallet]),'998000');
  assert.equal(await redis(['LLEN','skill:usage:'+sub]),1);
 });

 await t.test('matched RDB recovers one pending debit, preserves the budget and blocks repurchase',async t=>{
  const {pool,redis,service}=await restore(t,'paired_wallet',current);
  assert.ok(await redis(['TTL',lost])>0);
  for(let n=0;n<2;n++)await reconcileSettlements(pool,iss,redis);
  assert.deepEqual((await decisions(pool)).map(d=>d.state),['confirmed','confirmed']);
  await assert.rejects(verifyCheckpoint(pool,checkpoint),/checkpoint mismatch/);
  const {rows:[totals]}=await aiReport(pool,iss);
  assert.equal(totals.confirmed_units,'4000');
  assert.equal(totals.estimated_usd,'0.000573000');
  assert.equal(totals.unconfirmed,0);
  assert.deepEqual((await aiBudgets(pool,iss)).rows,(await aiBudgets(source.pool,iss)).rows);
  for(const id of [first,second]){
   assert.equal((await ask(service,id)).body.points,0.2);
   assert.equal(await redis(['DEL','course-ai:receipt:'+sub+':'+id]),1);
   assert.equal((await ask(service,id)).status,409);
  }
  await setLimit(pool,iss,{...school,dailyNanoUSD:0});
  assert.equal((await ask(service,randomUUID())).status,429);
  assert.equal(await redis(['GET',wallet]),'996000');
  assert.equal(await redis(['LLEN','skill:usage:'+sub]),2);
  assert.equal(await redis(['GET','skill:hold:'+sub]),null);
 });
 await verifyCheckpoint(source.pool,checkpoint);
 assert.deepEqual([calls,settles],[2,2]);
});
