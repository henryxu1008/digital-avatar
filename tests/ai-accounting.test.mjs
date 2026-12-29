import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {GenericContainer,Wait} from 'testcontainers';
import {env,token} from './managed-skill-fixture.mjs';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {migrate} from '../server/teaching/db.ts';
import {setLimit} from '../server/teaching/ai-limits.ts';
import {reconcileSettlements} from '../server/teaching/ai-settlements.ts';
import {providerMeter,reservePrice,studioMeter} from '../server/teaching/studio-cost.ts';
import {aiReport,studioCalls} from '../server/teaching/studio-report.ts';
import {createSkillGateway} from '../server/skill-gateway.mjs';

const iss=env.SKILL_SESSION_ISSUER,school={scope:'school',subject:'*'};
const scope={iss,sub:'S001',courseId:1,batchKey:'b'.repeat(64),step:1,channel:'course',kind:'course'};
const call={provider:'openai',model:'gpt-5.4-mini',phase:'generation',payloadBytes:1600,maxOutputTokens:1000};

test('021 preserves historical Studio receipts and shares the same budget with live teaching calls',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,20);
 const id=randomUUID();
 await pool.query(`INSERT INTO teaching.studio_provider_calls
  (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,
   receipt_confirmed,pricing,cost_nano_usd,price_version,outcome)
  VALUES ($1,$2,$3,$4,1,9,1,'自测题',1,'generation','openai','gpt-5.4-mini',true,'estimated',4321,'old','validated')`,
 [id,randomUUID(),iss,scope.batchKey]);
 await migrate(pool);
 await migrate(pool);
 const [old]=(await studioCalls(pool,iss,scope.batchKey)).rows;
 assert.equal(old.call_id,id);
 assert.equal(old.receipt_confirmed,true);
 assert.equal(old.price_version,'old');
 assert.equal(old.estimated_usd,'0.000004321');

 const hold=reservePrice(call);
 assert.ok(hold>0);
 const first=providerMeter(pool,scope,randomUUID(),1);
 const second=studioMeter(pool,{...scope,step:2,plan:{courseId:1,modelId:9,revision:1,kind:'自测题'}},[]);
 await setLimit(pool,iss,{...school,dailyNanoUSD:hold+4320});
 await assert.rejects(first.start(call),{status:429});
 await setLimit(pool,iss,{...school,dailyNanoUSD:hold+4321});
 await first.start(call);
 await assert.rejects(second.start(call),{status:429});
 await first.observe({outcome:'received',input:100,output:10,cached:0,tier:'default',model:'gpt-5.4-mini-2026-03-17'});
 await setLimit(pool,iss,{...school,dailyNanoUSD:hold+4321+120000});
 await second.start(call);
 await second.observe({outcome:'network'});
 // A timeout consumes its reservation. It does not restore today's budget.
 await assert.rejects(providerMeter(pool,scope,randomUUID(),1).start(call),{status:429});
 await assert.rejects(first.start({...call,provider:'remote-compatible'}),{status:429});
 const report=await aiReport(pool,iss);
 assert.equal(report.blocked,4);
 assert.deepEqual(report.denials,[{reason:'school/daily_budget',count:3},{reason:'school/unknown_cost',count:1}]);
});

test('two gateway instances and a Studio worker share limits and reconcile a committed Redis debit without replay',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 let fault,calls=0,settles=0;
 const entered=Promise.withResolvers(),resume=Promise.withResolvers();
 async function redis(command){
  const settle=command[0]==='EVAL'&&command[1].includes('-- skill-settle');
  if(settle){
   settles++;
   if(fault==='before')throw Error('Redis unavailable');
  }
  const {exitCode,output}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  const result=JSON.parse(output);
  if(settle&&fault==='after')throw Error('Lost response after commit');
  return result;
 }
 const makeGateway=()=>createSkillGateway({env:{...env,TEACHING_DATABASE_URL:connectionString},teachingPool:()=>pool,redis,
  fetcher:async()=>{
   if(++calls===1){entered.resolve();await resume.promise}
   return Response.json({choices:[{message:{content:JSON.stringify({answer:'限制轮次。',citations:['D1'],insufficient:false})}}],
    usage:{prompt_tokens:100,completion_tokens:50}});
  }});
 const a=makeGateway(),b=makeGateway();
 t.after(()=>Promise.all([a.close(),b.close()]));
 await redis(['SET','course-ai:config:9',JSON.stringify({kind:'local-compatible',model:'fixture',revision:1,
  endpoint:'http://127.0.0.1:9999/v1',enabled:true,inputRate:'1',outputRate:'2'})]);
 for(const sub of ['S001','S002'])await redis(['SET','wallet:units:'+sub,1000000]);
 const ask=(gateway,id,sub='S001')=>gateway({method:'POST',headers:{authorization:'Bearer '+token('学生端',sub,[],[1])},
  body:{id,action:'course-ai-chat',courseId:1,modelId:9,revision:1,
   input:JSON.stringify({question:'什么是早停？',sources:[{id:'D1',text:'限制训练轮次。'}]})}});
 const rows=async()=> (await pool.query('SELECT * FROM teaching.ai_settlements ORDER BY created_at')).rows;
 const age=()=>pool.query("UPDATE teaching.ai_settlements SET updated_at=now()-interval '1 hour' WHERE state='pending'");
 await setLimit(pool,iss,{...school,concurrency:1});
 const id=randomUUID();
 fault='after';
 const pending=ask(a,id);
 await Promise.race([entered.promise,pending.then(r=>assert.fail(JSON.stringify(r.body)))]);
 try{
  assert.equal((await ask(b,randomUUID(),'S002')).status,429);
  assert.equal(await redis(['GET','wallet:units:S002']),'1000000');
  const other=studioMeter(pool,{...scope,plan:{courseId:1,modelId:9,revision:1,kind:'自测题'}},[]);
  await assert.rejects(other.start(call),{status:429});
  assert.equal(calls,1);
 }finally{resume.resolve()}
 assert.ok((await pending).status>=400);
 fault=undefined;
 assert.equal((await rows())[0].state,'pending');
 assert.equal((await ask(b,id)).status,200);
 assert.equal(calls,1);
 await age();
 await reconcileSettlements(pool,'different-school',()=>assert.fail('wrong issuer'));
 await assert.rejects(reconcileSettlements(pool,iss,async()=>[]),/Invalid settlement proof/);
 await Promise.all([reconcileSettlements(pool,iss,redis),reconcileSettlements(pool,iss,redis)]);
 const [confirmed]=await rows();
 assert.equal(confirmed.state,'confirmed');
 assert.equal(confirmed.units,'2000');
 const [entry]=await redis(['LRANGE','skill:usage:S001',0,0]);
 assert.equal(JSON.parse(entry).aiInvocation,confirmed.invocation_id);
 const publicUsage=await b({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],[1])},body:{action:'usage'}});
 assert.equal(publicUsage.status,200);
 assert.equal(publicUsage.body.usage.length,1);
 assert.ok(!JSON.stringify(publicUsage.body).includes(confirmed.invocation_id));
 assert.equal(await redis(['GET','wallet:units:S001']),'998000');
 assert.equal(await redis(['DEL','course-ai:receipt:S001:'+id]),1);
 assert.equal((await ask(b,id)).status,409);
 assert.equal(calls,1);
 assert.equal(settles,1);
 const report=await aiReport(pool,iss);
 assert.equal(report.rows[0].confirmed_units,'2000');
 assert.equal(report.blocked,2);
 assert.deepEqual(report.denials,[{reason:'school/concurrency',count:2}]);
 assert.equal((await pool.query('SELECT receipt_confirmed FROM teaching.studio_provider_calls')).rows[0].receipt_confirmed,true);

 fault='before';
 const lost=randomUUID();
 assert.ok((await ask(b,lost)).status>=400);
 fault=undefined;
 await age();
 await reconcileSettlements(pool,iss,redis);
 const [,unresolved]=await rows();
 assert.equal(unresolved.state,'pending');
 assert.equal((await ask(a,lost)).status,409);
 await redis(['SET','ai:proof:'+unresolved.invocation_id,'not-a-matching-proof']);
 await age();
 await reconcileSettlements(pool,iss,redis);
 assert.equal((await rows())[1].state,'mismatch');
 assert.equal((await ask(b,lost)).status,409);
 assert.equal(calls,2);
 assert.equal(settles,2);
 assert.equal(await redis(['LLEN','skill:usage:S001']),1);
 assert.equal(await redis(['GET','wallet:units:S001']),'998000');
});
