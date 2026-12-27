import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {GenericContainer,Wait} from 'testcontainers';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {studioPlanInput,studioRequest,studioDigestInput} from '../shared/studio-batch.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {studioReport,studioCalls} from '../server/teaching/studio-report.ts';
import {live,passages,savedOutput} from './studio-live-cases.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
test('Studio background batches use PostgreSQL jobs and real Redis settlement',async t=>{
 let server;
 async function close(){
  if(!server?.listening)return;
  const closed=once(server,'close');server.close();await closed;await server.teachingClosed;
 }
 t.after(close);
 const {pool,env,courseId,otherCourseId,authorization}=await teachingTestServer(t,{browser:false});
 env.STUDIO_BATCH_ENABLED='true';
 env.STUDIO_BATCH_SCHEMA_MODEL_IDS='7, 9';
 await migrateStudio(pool);
 const container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 let drop=false;
 async function redis(command){
  const {output,exitCode}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  const result=JSON.parse(output);
  if(drop&&command[0]==='EVAL'&&command[1].includes('-- skill-settle')){
   drop=false;
   throw Error('Lost reply after settlement');
  }
  return result;
 }
 const config={kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1',model:'fixture',
  revision:1,enabled:true,inputRate:'1',outputRate:'2'};
 const sub='S001',wallet='wallet:units:'+sub;
 await redis(['SET','course-ai:config:9',JSON.stringify(config)]);
 await redis(['SET',wallet,1000000]);
 const inputs=[],formats=[],instructions=[];
 let invalidAt=-1,block,invented=false;
 const upstream=[],clientIds=[];
 async function infer(url,opts){
  if(url==='https://api.openai.com/v1/chat/completions'){
   clientIds.push(opts.headers['X-Client-Request-Id']);
   const respond=upstream.shift();
   assert.ok(respond,'unexpected OpenAI attempt');
   return respond(JSON.parse(opts.body));
  }
  assert.equal(url,config.endpoint+'/chat/completions');
  assert.equal(opts.headers['X-Client-Request-Id'],undefined);
  const body=JSON.parse(opts.body),input=JSON.parse(body.messages.at(-1).content);
  formats.push(body.response_format);
  instructions.push(body.messages[0].content);
  inputs.push(input);
  if(block)await block();
  const index=input.previous.length+1;
  const attrs=body.response_format?{ref:input.sources[0].excerpts[0].ref}:
   {source:'D1',evidence:input.sources[0].text.slice(0,8)};
  const data=input.kind==='记忆闪卡'?{cards:[{...attrs,heading:'回忆问题 '+'甲乙丙'[index===invalidAt?0:index-1],text:'模型评估'}]}:
   {questions:[{...attrs,question:'应用题 '+'甲乙丙'[index-1],...(body.response_format?
    {answer:'模型评估',distractors:['模型部署','模型压缩','模型融合']}:
    {options:['模型评估','模型部署','模型压缩','模型融合'],correct:0}),explanation:'原文说明题意。'}]};
  if(invented)data.questions[0].question='误差为 0.15 时是否过拟合？';
  return Response.json({choices:[{message:{content:JSON.stringify(data)}}],usage:{prompt_tokens:100,completion_tokens:50}});
 }
 async function start(){
  const gateway=createSkillGateway({env,redis,fetcher:infer});
  server=createProductionServer({env,redis,gateway});
  server.listen(0,'127.0.0.1');await once(server,'listening');
 }
 await start();
 const report=async()=> (await studioReport(pool,env.SKILL_SESSION_ISSUER)).rows;
 async function api(body,user=sub){
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/skill-gateway',{
   method:'POST',headers:{authorization:authorization(user),'content-type':'application/json'},body:JSON.stringify(body)
  });
  return {status:response.status,data:await response.json()};
 }
 function make(kind='自测题',overrides={}){
  return {id:randomUUID(),modelId:9,revision:1,courseId,kind,count:3,goal:'',avoidQuestion:'',
   sources:[{id:'D1',material:'第一章.pdf',section:'第1页',text:'模型评估应当比较训练误差与验证误差。'}],...overrides};
 }
 function request(plan,op='read',extra={}){
  return {action:'course-ai-studio-batch',op,id:plan.id,courseId:plan.courseId,ownerId:sub,
   digest:hash(studioPlanInput(plan)),...(op==='submit'?{plan}:{}),...extra};
 }
 async function wait(plan,expected='completed'){
  for(let i=0;i<300;i++){
   const {status,data}=await api(request(plan));
   assert.equal(status,200,JSON.stringify(data));
   if(data.state===expected)return data;
   if(data.state==='failed')assert.fail(JSON.stringify(data));
   await delay(100);
  }
  assert.fail('Studio worker did not reach '+expected);
 }
 const plan=make();
 await t.test('membership and inputs are checked before enqueue',async()=>{
  assert.equal((await api({action:'course-ai-available'})).data.studioBatch,true);
  assert.equal((await api(request(make('自测题',{courseId:otherCourseId}),'submit'))).status,404);
  assert.equal((await api(request(make('自测题',{count:21}),'submit'))).status,400);
  assert.equal((await api(request(plan,'submit',{digest:'0'.repeat(64)}))).status,400);
  assert.equal((await api(request(plan,'submit'),'S002')).status,403);
  assert.equal(inputs.length,0);
 });
 await t.test('concurrent delivery, disconnect and lost settlement reply produce one result per item',async()=>{
  drop=true;
  const submitted=await Promise.all([api(request(plan,'submit')),api(request(plan,'submit'))]);
  for(const response of submitted)assert.equal(response.status,200,JSON.stringify(response.data));
  assert.equal((await api(request({...plan,count:2},'submit'))).status,409);
  const data=await wait(plan);
  assert.equal(data.steps.length,3);
  assert.deepEqual(data.events.filter(e=>e.type==='saved').map(e=>e.step),[1,2,3]);
  assert.equal(data.events.filter(e=>e.type==='recovered').length,1);
  assert.equal(data.events.at(-1).type,'completed');
  assert.equal(inputs.length,3);
  assert.deepEqual(inputs[2].previous,['应用题 甲','应用题 乙']);
  assert.equal(formats[0].type,'json_schema');
  assert.equal(formats[0].json_schema.name,'studio_quiz');
  assert.equal(formats[0].json_schema.schema.properties.questions.items.properties.distractors.minItems,3);
  for(const step of data.steps){
   const q=JSON.parse(step.text).questions[0];
   assert.equal(q.options[q.correct],'模型评估');
  }
  assert.equal(await redis(['GET',wallet]),'994000');
  assert.equal(await redis(['LLEN','skill:usage:'+sub]),3);
  assert.doesNotMatch(JSON.stringify(data),/studioInvocation|price_version|nanoUSD|batch_key/);
  const [counts]=await report();
  assert.deepEqual([counts.attempts,counts.local_calls,counts.confirmed_items,counts.unconfirmed_items],[3,3,3,0]);
  assert.equal((await api(request(plan,'read',{from:2}))).data.steps.length,1);
  assert.equal((await api(request(plan,'read',{ownerId:'S002'}),'S002')).status,404);
  assert.equal((await api(request(plan,'read',{ownerId:'T001'}),'T001')).status,404);
 });
 await t.test('restarting and evicting a billing cache entry do not re-execute a saved step',async()=>{
  await close();
  await redis(['DEL','course-ai:receipt:'+sub+':'+plan.id+'-step-1']);
  await start();
  assert.equal((await api(request(plan,'submit'))).data.state,'completed');
  assert.equal((await wait(plan)).steps.length,3);
  assert.equal(inputs.length,3);
 });
 await t.test('a duplicate flashcard is rejected before settlement, explicit retry continues from the checkpoint',async()=>{
  const cards=make('记忆闪卡');
  invalidAt=2;
  assert.equal((await api(request(cards,'submit'))).status,200);
  const failed=await wait(cards,'failed');
  assert.equal(failed.steps.length,1);
  assert.match(failed.error,/重复/);
  assert.equal(await redis(['GET',wallet]),'992000');
  assert.equal((await api(request(cards,'submit'))).data.state,'failed');
  invalidAt=-1;
  assert.equal((await api(request(cards,'resume',{attempt:failed.attempt}))).status,200);
  const data=await wait(cards);
  assert.equal(data.steps.length,3);
  assert.equal(inputs.length,7);
  const [counts]=await report();
  assert.deepEqual([counts.attempts,counts.confirmed_items,counts.rejected],[7,6,1]);
  assert.equal(formats[6].json_schema.name,'studio_flashcard');
  assert.doesNotMatch(instructions[4],/正在重试/);
  assert.match(instructions[5],/正在重试/);
  assert.doesNotMatch(instructions[6],/正在重试/,'later steps start with ordinary instructions');
  assert.equal(await redis(['GET',wallet]),'988000');
 });
 await t.test('direct step receipt is scoped, query-only and valid after retiring a model',async()=>{
  const step=studioRequest(make(),[]);
  assert.equal((await api({...step,ownerId:sub})).status,200);
  const body={action:'course-ai-studio-receipt',ownerId:sub,operation:step.action,courseId,modelId:9,revision:1,id:step.id,
   digest:hash(studioDigestInput(step))};
  await redis(['DEL','course-ai:config:9']);
  assert.equal((await api(body)).data.state,'complete');
  assert.equal((await api({...body,courseId:otherCourseId})).status,409);
  assert.equal((await api({...body,digest:'1'.repeat(64)})).status,409);
  assert.equal((await api(body,'S002')).status,403);
  assert.equal((await api({...body,id:randomUUID()})).data.state,'unknown');
  assert.equal(inputs.length,8);
  assert.equal(formats[7],undefined,'unrelated direct calls keep their existing protocol');
  await redis(['SET','course-ai:config:9',JSON.stringify(config)]);
 });
 await t.test('a wallet occupied before inference defers the job, then charges only the completed item',async()=>{
  const user='S002',hold='skill:hold:'+user,task=make('记忆闪卡',{count:1});
  const send=op=>api(request(task,op,{ownerId:user}),user);
  await redis(['SET','wallet:units:'+user,1000000]);
  await redis(['SET',hold,JSON.stringify({id:'another-task',units:100,expires:Date.now()+60000})]);
  assert.equal((await send('submit')).status,200);
  async function observe(type){
   for(let n=0;n<130;n++){
    const {data}=await send('read');
    assert.notEqual(data.state,'failed',data.error);
    if(data.events.some(e=>e.type===type))return;
    await delay(100);
   }
   assert.fail('missing '+type);
  }
  await observe('deferred');
  assert.equal(inputs.length,8);
  assert.equal(JSON.parse(await redis(['GET',hold])).id,'another-task');
  await redis(['DEL',hold]);
  await observe('completed');
  assert.equal(await redis(['GET','wallet:units:'+user]),'998000');
  assert.equal(inputs.length,9);
 });
 await t.test('a valid paragraph ID with invented measurements cannot settle or trigger a second call',async()=>{
  const task=make('自测题',{count:1}),before=inputs.length;
  invented=true;
  try{
   assert.equal((await api(request(task,'submit'))).status,200);
   const failed=await wait(task,'failed');
   assert.match(failed.error,/数值/);
   assert.equal(failed.steps.length,0);
   assert.equal(await redis(['GET',wallet]),'986000');
   assert.equal(await redis(['GET','skill:hold:'+sub]),null);
   assert.equal(inputs.length,before+1);
  }finally{invented=false}
 });
 await t.test('a repeated explicit retry narrows the same step without repeating an already charged call',async()=>{
  const task=make('自测题',{count:1}),before=inputs.length,balance=Number(await redis(['GET',wallet]));
  task.sources[0].text=['模型评估通过比较不同模型在验证集中的表现来选择候选方案。',
   '交叉验证是一种模型评估方法，使用不同子集轮流训练和验证。'].join('\n');
  invented=true;
  try{
   assert.equal((await api(request(task,'submit'))).status,200);
   const first=await wait(task,'failed');
   assert.equal((await api(request(task,'resume',{attempt:first.attempt}))).status,200);
   const second=await wait(task,'failed');
   assert.equal(second.attempt,first.attempt+1);
   assert.equal(inputs.length,before+2);
   assert.deepEqual(inputs[before].sources,inputs[before+1].sources);
   assert.equal(Number(await redis(['GET',wallet])),balance);
   invented=false;
   assert.equal((await api(request(task,'resume',{attempt:second.attempt}))).status,200);
   const completed=await wait(task);
   assert.equal(completed.steps.length,1);
   assert.equal(inputs[before+2].sources[0].excerpts.length,1);
   assert.equal(inputs[before].sources[0].excerpts.length,2);
   assert.equal(Number(await redis(['GET',wallet])),balance-2000);
   assert.equal((await api(request(task,'submit'))).data.state,'completed');
   assert.equal(inputs.length,before+3);
  }finally{invented=false}
 });
 await t.test('request, repair, receipt replay, missing usage and network failure are metered at the HTTP boundary',async()=>{
  const snapshot=live.openai.model;
  await redis(['SET','course-ai:config:11',JSON.stringify({...config,kind:'cloud-compatible',
   model:snapshot,endpoint:'https://api.openai.com/v1'})]);
  const [original]=await report();
  // One direct call outside the queue and the delayed wallet check produced no queued provider entry.
  assert.equal(original.attempts,inputs.length-1);
  const saved=live.openai.calls[0],raw=savedOutput(saved),source=passages[saved.item.ref];
  const task=()=>make('自测题',{modelId:11,count:1,sources:[{id:'D1',material:'第一章.pdf',section:'页',text:source}]});
  const status=async()=> (await report()).find(r=>r.provider==='openai');
  const reply=(text,usage)=>Response.json({model:snapshot,service_tier:'default',
   choices:[{message:{content:text}}],usage});
  const usage={prompt_tokens:saved.usage.input,completion_tokens:saved.usage.output,prompt_tokens_details:{cached_tokens:0}};
  const balance=Number(await redis(['GET',wallet])),record=task();
  upstream.push(body=>{
   assert.equal(body.model,snapshot);assert.ok(body.max_completion_tokens);
   return reply('unparseable',{prompt_tokens:100,completion_tokens:50,prompt_tokens_details:{cached_tokens:20}});
  },body=>{
   assert.match(body.messages[0].content,/修复/);
   return reply(JSON.stringify(raw),usage);
  });
  assert.equal((await api(request(record,'submit'))).status,200);
  const accepted=await wait(record);
  assert.equal(accepted.steps[0].inputTokens,939);
  assert.equal(accepted.steps[0].outputTokens,158);
  const paid=Number(await redis(['GET',wallet]));
  assert.equal(balance-paid,12550);
  assert.equal((await api(request(record,'submit'))).data.state,'completed');
  const first=await status();
  assert.deepEqual([first.attempts,first.repairs,first.confirmed_items,first.rejected,first.review_suggested],[2,1,1,1,1]);
  assert.equal(first.estimated_usd,'0.001401750');
  assert.equal(first.rejected_usd,'0.000286500');
  assert.equal(first.unconfirmed_usd,'0.000000000');
  for(const respond of [
   ()=>{throw new DOMException('transport fixture','TimeoutError')},
   ()=>new Response('no usage',{status:429}),
   ()=>new Response('bad envelope',{status:200}),
   ()=>reply(JSON.stringify(raw),undefined),
   ()=>reply(JSON.stringify({questions:[]}),usage)
  ]){
   const failed=task();
   upstream.push(respond);
   assert.equal((await api(request(failed,'submit'))).status,200);
   assert.equal((await wait(failed,'failed')).steps.length,0);
  }
  const final=await status();
  assert.equal(upstream.length,0);
  assert.deepEqual([final.attempts,final.priced,final.unknown_usage,final.transport_errors,final.invalid_responses,final.rejected,final.confirmed_items],
   [7,3,4,2,2,2,1]);
  assert.equal(final.unconfirmed_usd,'0.001115250');
  const all=(await studioReport(pool,env.SKILL_SESSION_ISSUER,{byBatch:true})).rows.filter(r=>r.provider==='openai');
  const calls=(await Promise.all(all.map(r=>studioCalls(pool,env.SKILL_SESSION_ISSUER,r.batch_key)))).flatMap(r=>r.rows);
  assert.equal(new Set(clientIds).size,7);
  assert.deepEqual(calls.map(c=>c.call_id).sort(),[...clientIds].sort());
  assert.deepEqual(calls.filter(c=>c.outcome==='rejected').flatMap(c=>c.issues).sort(),['format','question-count']);
  assert.equal(calls.find(c=>c.outcome==='network').call_id,clientIds[2]);
  assert.equal(calls.find(c=>c.phase==='repair').invocation_id,calls.find(c=>c.call_id===clientIds[0]).invocation_id);
  assert.equal(await redis(['GET',wallet]),String(paid));
 });
 await t.test('revocation during inference prevents settlement, continuation and reading history',async()=>{
  const current=make(),before=inputs.length,balance=await redis(['GET',wallet]);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  block=async()=>{started.resolve();await release.promise};
  assert.equal((await api(request(current,'submit'))).status,200);
  try{
   await Promise.race([started.promise,delay(15000,null,{ref:false}).then(()=>assert.fail('no model request'))]);
   const roster=teachingSnapshot(2);
   roster.classes[0].studentIds=['S002'];
   await replaceRoster(pool,roster);
  }finally{release.resolve();block=undefined}
  assert.equal((await api(request(plan))).status,404);
  const step=studioRequest(plan,['应用题 甲']);
  assert.equal((await api({action:'course-ai-studio-receipt',ownerId:sub,operation:step.action,
   courseId,modelId:9,revision:1,id:step.id,digest:hash(studioDigestInput(step))})).status,409);
  for(let n=0;n<60&&await redis(['GET','skill:hold:'+sub]);n++)await delay(100);
  assert.equal(await redis(['GET',wallet]),balance);
  assert.equal(inputs.length,before+1);
 });
 await t.test('a worker that loses its lease during inference cannot settle or overwrite the checkpoint',async()=>{
  const user='S002',task=make('记忆闪卡',{count:1});
  const lost=Promise.withResolvers();
  // In this disposable database only, hand the active job lock to another
  // token while the original worker is still awaiting the model.
  block=async()=>{
   const result=await pool.query(
    "UPDATE bullmq.job SET lock_token=$1 WHERE data->'plan'->>'id'=$2 AND state='active'",[randomUUID(),task.id]);
   lost.resolve(result.rowCount);
  };
  try{
   assert.equal((await api(request(task,'submit',{ownerId:user}),user)).status,200);
   assert.equal(await Promise.race([lost.promise,delay(15000,0,{ref:false})]),1);
   for(let n=0;n<60&&await redis(['GET','skill:hold:'+user]);n++)await delay(100);
   assert.equal(await redis(['GET','skill:hold:'+user]),null);
   assert.equal(await redis(['GET','wallet:units:'+user]),'998000');
   assert.equal(await redis(['LLEN','skill:usage:'+user]),1);
   const view=await api(request(task,'read',{ownerId:user}),user);
   assert.deepEqual(view.data.steps,[]);
   assert.equal(view.data.events.at(-1).type,'dispatched');
  }finally{block=undefined}
 });
});
