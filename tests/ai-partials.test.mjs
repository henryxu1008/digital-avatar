import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {studioDigestInput} from '../shared/studio-batch.mjs';
import {env,token,memory,request} from './managed-skill-fixture.mjs';

const wallet='wallet:units:S001';
const config={kind:'local-compatible',model:'fixture',revision:1,endpoint:'http://127.0.0.1:9999/v1',
 enabled:true,inputRate:'1',outputRate:'2'};
const course=()=>({id:randomUUID(),action:'course-ai-chat',courseId:1,modelId:9,revision:1,
 input:JSON.stringify({question:'什么是早停？',sources:[{id:'D1',text:'限制训练轮次。'}]})});
const ask=(gateway,body)=>gateway({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],[1])},body});
const answer=JSON.stringify({answer:'限制训练轮次。',citations:['D1'],insufficient:false});
const response=(content,finish_reason)=>Response.json({choices:[{message:{content},finish_reason}],
 usage:{prompt_tokens:100,completion_tokens:50}});

test('legacy completed partials need no synthetic dispatch and never expose extra fields',async()=>{
 const {db,data}=memory(),body=course();
 const gateway=createSkillGateway({env,redis:db,fetcher:()=>assert.fail('unexpected model call')});
 const digest=createHash('sha256').update(studioDigestInput(body)).digest('hex');
 data.set('course-ai:config:9',JSON.stringify(config));
 data.set(wallet,'1000000');
 data.set('course-ai:partial:S001:'+body.id,JSON.stringify({digest,model:config.model,text:answer,
  inputTokens:100,outputTokens:50,finishReason:'stop',privateField:'PRIVATE'}));
 const result=await ask(gateway,body);
 assert.equal(result.status,200);
 assert.equal(result.body.text,answer);
 assert.doesNotMatch(JSON.stringify(result.body),/PRIVATE/);
 assert.equal(data.get(wallet),'998000');
 assert.equal(await db(['LLEN','skill:usage']),1);
});

test('general, provider and skill continuations recover completed text without another inference',async()=>{
 for(const [action,text] of [
  ['general-ai-chat','上文接下文。'],['provider-chat','上文接下文。'],
  ['generate',JSON.stringify({name:'草稿',description:'说明',instruction:'操作步骤'})]
 ]){
  const {db,data}=memory();
  let calls=0,failOnce=true;
  const gateway=createSkillGateway({env,redis:command=>{
   if(failOnce&&(command[0]==='EVAL'&&command[1].includes('-- skill-settle')||
     command[0]==='SET'&&command[1].startsWith('provider-chat:receipt:'))){
    failOnce=false;
    throw Error('test interruption before commit');
   }
   return db(command);
  },fetcher:async()=>++calls===1?response(text.slice(0,3),'length'):response(text.slice(3),'stop')});
  const manager=body=>gateway(request('管理端','A001',body,['models:manage']));
  assert.equal((await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'fixture-secret'})).status,200);
  assert.equal((await manager({action:'platform-model-sync',models:[{id:9,provider:'OpenAI',name:'gpt-test',inputRate:'1',outputRate:'2'}]})).status,200);
  data.set(wallet,'1000000');
  const body={action,id:randomUUID(),modelId:9,revision:1,messages:[{role:'user',content:'问候'}],
   request:'生成草稿',owner:'A001',provider:'OpenAI',model:'gpt-test',input:'问候',system:'简要回答'};
  const run=()=>action==='provider-chat'?manager(body):ask(gateway,body);
  assert.equal((await run()).status,503,action);
  const recovered=await run();
  assert.equal(recovered.status,200,action);
  assert.equal(recovered.body.text,text);
  assert.equal(recovered.body.inputTokens,200);
  assert.equal(calls,2,action);
  assert.equal(data.get(wallet),action==='provider-chat'?'1000000':'996000');
 }
});

test('course retry keeps one SQL invocation across a failed continuation and a declined wallet decision',async t=>{
 const {teachingDatabase}=await import('./teaching-postgres.mjs');
 const {migrate}=await import('../server/teaching/db.ts');
 const {GenericContainer,Wait}=await import('testcontainers');
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const cache=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>cache.stop());
 let calls=0,settles=0;
 async function redis(command){
  if(command[0]==='EVAL'&&command[1].includes('-- skill-settle')&&++settles===1)return [0,'0'];
  const {exitCode,output}=await cache.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 }
 const makeGateway=()=>createSkillGateway({env:{...env,TEACHING_DATABASE_URL:connectionString},teachingPool:()=>pool,
  redis,fetcher:async()=>{
   calls++;
   if(calls===1)return response(answer.slice(0,13),'length');
   if(calls===2)throw Error('continuation failed');
   if(calls===3)return response(answer.slice(13),'stop');
   assert.fail('unexpected model call');
  }});
 const a=makeGateway(),b=makeGateway(),body=course();
 t.after(()=>Promise.all([a.close(),b.close()]));
 const key='course-ai:partial:S001:'+body.id;
 await redis(['SET','course-ai:config:9',JSON.stringify(config)]);
 await redis(['SET',wallet,1000000]);
 assert.equal((await ask(a,body)).status,502);
 const prefix=JSON.parse(await redis(['GET',key]));
 const {invocationId}=prefix.accounting;
 assert.equal(prefix.accounting.ordinal,1);
 const forged={invocationId:randomUUID(),ordinal:1};
 await redis(['SET',key,JSON.stringify({...prefix,accounting:forged})]);
 assert.equal((await ask(b,body)).status,409);
 assert.equal(calls,2);
 await redis(['SET',key,JSON.stringify(prefix)]);
 body.accounting=forged;
 assert.equal((await ask(b,body)).status,402);
 const complete=JSON.parse(await redis(['GET',key]));
 assert.deepEqual(complete.accounting,{invocationId,ordinal:3});
 assert.equal(complete.finishReason,'stop');
 assert.equal(await redis(['GET',wallet]),'1000000');
 const recovered=await ask(a,body);
 assert.equal(recovered.status,200);
 assert.equal(recovered.body.text,answer);
 assert.equal(recovered.body.inputTokens,200);
 assert.deepEqual((await ask(b,body)).body,recovered.body);
 assert.doesNotMatch(JSON.stringify(recovered.body),/accounting|invocationId|ordinal/);
 assert.equal(calls,3);
 assert.equal(settles,2);
 assert.equal(await redis(['GET',wallet]),'996000');
 assert.equal(await redis(['LLEN','skill:usage']),1);
 assert.ok(await redis(['GET','ai:proof:'+invocationId]));
 const result=await pool.query('SELECT invocation_id,ordinal,outcome,receipt_confirmed FROM teaching.studio_provider_calls ORDER BY ordinal');
 assert.deepEqual(result.rows.map(r=>[r.invocation_id,r.ordinal,r.outcome,r.receipt_confirmed]),[
  [invocationId,1,'validated',true],[invocationId,2,'network',false],[invocationId,3,'validated',true]
 ]);
 assert.deepEqual((await pool.query('SELECT invocation_id,state,units FROM teaching.ai_settlements')).rows,
  [{invocation_id:invocationId,state:'confirmed',units:'4000'}]);
});
