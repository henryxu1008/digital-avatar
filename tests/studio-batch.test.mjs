import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {GenericContainer,Wait} from 'testcontainers';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {documentOutput,studioPlanInput,studioRequest,studioDigestInput} from '../shared/studio-batch.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingDatabase,fixturePoolClose} from './teaching-postgres.mjs';
import {Pool} from 'pg';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {makeSkillPackage,exportSkillPackage} from '../src/skill-package.ts';
import {studioReport,studioCalls} from '../server/teaching/studio-report.ts';
import {live,passages,savedOutput} from './studio-live-cases.mjs';
import {reviewFixture} from './studio-review-fixture.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
test('disposable PostgreSQL teardown waits for every connected socket and any checked-out client',async t=>{
 const {pool,connectionString,closePool}=await teachingDatabase(t);
 const clients=await Promise.all(Array.from({length:4},()=>pool.connect()));
 let ended=0;
 for(const client of clients)client.once('end',()=>ended++);
 for(const client of clients)client.release();
 await closePool();
 // The old direct pool.end() can return with zero of these sockets ended.
 assert.equal(ended,clients.length);
 assert.equal(await closePool(),undefined); // idempotent fixture hooks
 // A checked-out connection whose statement failed still belongs to the
 // fixture. Drain only after it is returned, and observe its real end.
 const busy=new Pool({connectionString,connectionTimeoutMillis:2000});
 const endBusy=fixturePoolClose(busy);
 let current;
 try{
  current=await busy.connect();
  let returned=false,closed=false;
  current.once('end',()=>{returned=true});
  await assert.rejects(current.query('SELECT fixture_column_that_does_not_exist'),{code:'42703'});
  const closing=endBusy().then(()=>{closed=true});
  await Promise.resolve();
  assert.equal(closed,false);
  current.release();current=undefined;
  await closing;assert.equal(returned,true);
 }finally{current?.release();await endBusy()}
 // A refused connection should also drain without waiting on a socket that
 // was never connected. No extra container or externally supplied endpoint.
 const invalid=new URL(connectionString);invalid.password=randomUUID();
 const refused=new Pool({connectionString:invalid.href,connectionTimeoutMillis:2000});
 const endRefused=fixturePoolClose(refused);
 try{
  await assert.rejects(refused.connect(),{code:'28P01'});
 }finally{await endRefused()}
});
test('Studio background batches use PostgreSQL jobs and real Redis settlement',async t=>{
 let server,gateway;
 async function close(){
  try{
   if(server?.listening){
    const closed=once(server,'close');server.close();await closed;await server.teachingClosed;
   }
  }finally{await gateway?.close();gateway=undefined}
 }
 t.after(close);
 const {pool,env,courseId,otherCourseId,authorization,request:teaching}=await teachingTestServer(t,{browser:false});
 env.STUDIO_BATCH_ENABLED='true';
 env.STUDIO_BATCH_SCHEMA_MODEL_IDS='7, 9';
 await migrateStudio(pool);
 const container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 let drop=false;
 const dispatchCounts=new Map();
 async function redis(command){
  if(command[0]==='INCR'&&command[1].startsWith('course-ai:minute:')){
   const user=command[1].split(':')[2];
   dispatchCounts.set(user,(dispatchCounts.get(user)??0)+1);
  }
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
  gateway=createSkillGateway({env,redis,fetcher:infer,teachingPool:async()=>pool});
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
 await t.test('a pre-document ledger keeps legacy batches available and declines document admission',async()=>{
  // Temporarily hide the migration marker in this disposable database.
  await pool.query('ALTER TABLE teaching.studio_provider_calls RENAME CONSTRAINT studio_provider_calls_channel_kind_check TO prior_kind_check');
  try{
   const available=(await api({action:'course-ai-available'})).data;
   assert.equal(available.studioBatch,true);
   assert.notEqual(available.studioOutlineBatch,true);
   const map=make('思维导图',{count:1}),{material,section}=map.sources[0];
   const context={batchId:map.id,mode:'课堂答疑',difficulty:'基础'};
   map.document={version:2,mode:context.mode,difficulty:context.difficulty,
    coverage:{totalChunks:1,sentChunks:1,sectionCount:1,files:[{material,totalChunks:1,sentChunks:1,sections:[section]}]}};
   assert.equal((await api(request(map,'submit',{context}))).status,503);
   assert.equal(inputs.length,0);
  }finally{
   await pool.query('ALTER TABLE teaching.studio_provider_calls RENAME CONSTRAINT prior_kind_check TO studio_provider_calls_channel_kind_check');
  }
 });
 await t.test('membership and inputs are checked before enqueue',async()=>{
  const available=(await api({action:'course-ai-available'})).data;
  assert.equal(available.studioBatch,true);
  assert.equal(available.studioOutlineBatch,true);
  assert.equal((await api(request(make('自测题',{courseId:otherCourseId}),'submit'))).status,404);
  assert.equal((await api(request(make('自测题',{count:21}),'submit'))).status,400);
  // A podcast is not a text generation job. No dispatch, debit or recoverable job.
  const podcast=make('音频播客'),balance=await redis(['GET',wallet]);
  assert.equal((await api(request(podcast,'submit'))).status,400);
  assert.equal((await pool.query('SELECT 1 FROM teaching.studio_batches WHERE task_id=$1',[podcast.id])).rowCount,0);
  assert.equal(await redis(['GET',wallet]),balance);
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
  const change={requestId:randomUUID(),expectedRevision:0,mastered:[0,2]};
  const study=entry=>api(request(cards,'study',{change:entry}));
  assert.equal((await study({...change,mastered:[0,3]})).status,400);
  assert.equal((await study({...change,mastered:[0,0]})).status,400);
  const saved=await study(change);
  assert.equal(saved.status,200);
  assert.deepEqual(saved.data.studyProgress.mastered,[0,2]);
  assert.deepEqual((await study(change)).data,saved.data);
  assert.equal((await study({...change,requestId:randomUUID()})).status,409);
  const cleared=await study({requestId:randomUUID(),expectedRevision:1,mastered:[]});
  assert.equal(cleared.data.studyProgress.revision,2);
  assert.deepEqual((await study()).data.studyProgress.mastered,[]);
  assert.equal(inputs.length,7);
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
 await t.test('Studio pins mount, knowledge and package through queue recovery, archives and withdrawal',async()=>{
  // The student scenarios above already consume almost the entire per-minute
  // quota. Use a separate authorized teacher with a real, independent wallet
  // so the outcome cannot depend on crossing a wall-clock minute.
  const sub='T001',wallet='wallet:units:'+sub;
  await redis(['SET',wallet,1000000]);
  const send=message=>api({...message,ownerId:sub},sub);
  const actor={iss:env.SKILL_SESSION_ISSUER,sub,role:'教师端',courseIds:[courseId]};
  const root='/courses/'+courseId+'/studio';
  async function store(name,purpose,bytes){
   const sha256=hash(bytes);
   const {fileId}=await beginResourceFile(pool,actor,randomUUID(),{name,purpose,size:bytes.length,sha256});
   await putResourcePart(pool,actor,fileId,0,sha256,bytes);
   await completeResourceFile(pool,actor,fileId);
   return fileId;
  }
  async function post(url,body){
   const response=await teaching(sub,url,{body});
   assert.equal(response.status,200,JSON.stringify(response.data));return response.data;
  }
  const {libraryId}=await post('/library-graphs',{scope:'personal',name:'温习资料',intro:'',enabled:true,
   visibility:'internal',entries:[],entities:[],relations:[],expectedRevision:0});
  const shared={text:'',indexed:false,published:false,links:[],expectedRevision:0};
  const original=await post('/resources',{...shared,kind:'knowledge',title:'自选原件',library:{libraryId,revision:1},
   fileId:await store('lesson.txt','knowledge',Buffer.from('模型评估应当比较训练误差与验证误差。')),indexed:true});
  const zip=exportSkillPackage(makeSkillPackage('exercise','复习提示','坚持先复述再举例。'));
  const skill=await post('/resources',{...shared,kind:'skill',title:'复习策略',fileId:await store('example.zip','skill',Buffer.from(zip))});
  const {avatarId}=await post('/avatars',{name:'分身自测',intro:'',identity:'',values:'',style:'清晰简洁',boundaries:'',expectedRevision:0});
  const pin=({resourceId,revision})=>({resourceId,revision});
  await post('/avatars/'+avatarId+'/resources',{expectedRevision:0,avatarRevision:1,links:[original,skill].map(pin)});
  const generation={id:randomUUID(),modelId:9,revision:1,goal:'模型评估',kind:'自测题',count:1,
   agent:{avatar:{avatarId,avatarRevision:1,mountRevision:1}}};
  const body={action:'course-ai-studio-batch',courseId,ownerId:sub,op:'grounded',generation};
  const balance=Number(await redis(['GET',wallet])),before=inputs.length;
  const strictChatOnly=await send({...body,generation:{...generation,id:randomUUID(),agent:{...generation.agent,knowledgeOnly:true}}});
  assert.equal(strictChatOnly.status,400,'Studio must reject chat-only knowledge scope before snapshot/queue');
  assert.equal(inputs.length,before);assert.equal(Number(await redis(['GET',wallet])),balance);
  drop=true;
  const [first,second]=await Promise.all([send(body),send(body)]);
  assert.equal(first.status,200,JSON.stringify(first.data));
  assert.equal(second.status,200,JSON.stringify(second.data));
  const read={action:body.action,op:'read',ownerId:sub,courseId,id:generation.id,digest:first.data.digest};
  let current;
  for(let i=0;i<160;i++){
   current=await send(read);
   if(current.data.state==='completed'||current.data.state==='failed')break;
   await delay(100);
  }
  assert.equal(current.data.state,'completed',JSON.stringify(current));
  assert.match(inputs.at(-1).agentContext,/清晰简洁/);
  assert.match(inputs.at(-1).agentContext,/先复述再举例/);
  assert.equal(inputs.at(-1).sources[0].material,'自选原件');
  assert.equal(current.data.events.filter(e=>e.type==='recovered').length,1);
  const path=root+'/entry/batch/'+generation.id;
  const data=await teaching(sub,path);
  assert.equal(data.status,200,JSON.stringify(data.data));
  assert.equal(data.data.citations[0].resourceId,original.resourceId);
  assert.ok(data.data.tools.some(e=>e.tool.includes('SKILL.md')));
  const listed=await teaching(sub,root+'?tab=batch');
  assert.equal(listed.status,200,JSON.stringify(listed.data));
  const summary=listed.data.items.find(item=>item.id===generation.id);
  assert.equal(summary.progress.state,'completed');
  assert.equal(summary.progress.saved,1);
  assert.doesNotMatch(JSON.stringify(listed.data),/SKILL.md|先复述再举例|清晰简洁/);
  assert.equal((await teaching('S002',path)).status,404);
  const copy=await post(root,{kind:'manual',title:'自测复核',template:'课堂笔记',body:'模型评估',
   expectedRevision:0,batchId:generation.id});
  const edited=root+'/entry/work/'+copy.workId;
  assert.equal((await teaching(sub,edited)).data.citations[0].resourceId,original.resourceId);
  await close();await start();
  assert.equal((await send(body)).data.state,'completed');
  assert.equal((await send({...body,generation:{...generation,goal:'变更'}})).status,409);
  const forged=make('自测题',{count:1,grounding:'forged'});
  assert.equal((await send(request(forged,'submit'))).status,400);
  // A provider accepted the request, then the connection disappeared before
  // a response. A new worker must inspect the existing attempt, not buy it again.
  const interrupted={...generation,id:randomUUID()};
  const interruptedKey=hash(JSON.stringify([actor.iss,sub,actor.role,interrupted.id]));
  const attempts=async()=> (await pool.query('SELECT outcome FROM teaching.studio_provider_calls WHERE batch_key=$1',
   [interruptedKey])).rows.map(r=>r.outcome);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  block=async()=>{started.resolve();await release.promise;throw Error('Lost provider response')};
  const dispatched=await send({...body,generation:interrupted});
  assert.equal(dispatched.status,200,JSON.stringify(dispatched.data));
  try{
   await Promise.race([started.promise,delay(15000,null,{ref:false}).then(()=>assert.fail('missing provider attempt'))]);
   assert.deepEqual(await attempts(),['dispatched']);
  }finally{release.resolve();block=undefined}
  const inspect={...read,id:interrupted.id,digest:dispatched.data.digest};
  async function failure(after){
   for(let i=0;i<140;i++){
    const view=await send(inspect);
    if(view.data.state==='failed'&&view.data.attempt>after)return view.data;
    await delay(100);
   }
   assert.fail('Expected interrupted Studio step');
  }
  const halted=await failure(0);
  assert.deepEqual(await attempts(),['network']);
  await close();await start();
  const dispatches=dispatchCounts.get(sub);
  assert.equal(dispatches,2);
  assert.equal((await send({...inspect,op:'resume',attempt:halted.attempt})).status,200);
  assert.match((await failure(halted.attempt)).error,/尚未核清/);
  assert.equal(dispatchCounts.get(sub),dispatches);
  assert.deepEqual(await attempts(),['network']);
  const entering=Promise.withResolvers(),complete=Promise.withResolvers();
  const revoked={...generation,id:randomUUID(),count:2};
  block=async()=>{entering.resolve();await complete.promise};
  try{
   assert.equal((await send({...body,generation:revoked})).status,200);
   await Promise.race([entering.promise,delay(15000,null,{ref:false}).then(()=>assert.fail('missing provider dispatch'))]);
   await post('/resources/'+skill.resourceId+'/archive',{expectedRevision:1});
  }finally{complete.resolve();block=undefined}
  const state=async()=> (await pool.query(`SELECT state,jsonb_array_length(data->'steps') AS paid
   FROM teaching.studio_batches WHERE task_id=$1`,[revoked.id])).rows[0];
  for(let i=0;i<100&&(await state()).state!=='failed';i++)await delay(100);
  assert.deepEqual(await state(),{state:'failed',paid:0});
  for(const query of [path,edited,root+'/receipts/'+copy.requestId])
   assert.ok([404,409].includes((await teaching(sub,query)).status));
  assert.equal((await teaching(sub,root+'?tab=batch')).data.items.some(item=>item.id===generation.id),false);
  for(const command of [read,body])assert.ok([404,409].includes((await send(command)).status));
  assert.equal(inputs.length,before+3);
  assert.equal(Number(await redis(['GET',wallet])),balance-2000);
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

test('Studio documents finish offline, recover one receipt and reuse a saved outline across devices',async t=>{
 const source={id:'D1',material:'第一章.pdf',section:'模型评估',text:'比较训练误差与验证误差，记录评估指标。验证误差为 12%。'};
 const appendix={id:'D2',material:'附录.pdf',section:'补充阅读',text:'评估指标应当结合学习目标选择。'};
 const coverage={totalChunks:2,sentChunks:1,sectionCount:2,files:[
  {material:source.material,totalChunks:1,sentChunks:1,sections:[source.section]},
  {material:appendix.material,totalChunks:1,sentChunks:0,sections:[]}
 ]};
 const outline=[
  [null,'评估目标','比较两类误差'],
  ['K1','误差比较','观察训练误差与验证误差'],
  ['K2','验证误差','将验证误差与训练误差对照'],
  ['K1','记录指标','保存评估指标']
 ].map(([parent,heading,text],i)=>({id:'K'+(i+1),parent,heading,text,source:source.id,evidence:source.text}));
 const nodes=outline.map(({id,heading,text})=>({topic:id,heading,text}));
 const slides=outline.map(({id,heading,text},i)=>({
  topic:id,type:['objective','concept','example','summary'][i],heading,bullets:[text]
 }));
 const mapResponse=JSON.stringify({outline,nodes});
 function splitResponse(text){
  const cut=text.indexOf('验证误差')+2;
  assert.ok(cut>2);
  return [text.slice(0,cut),text.slice(cut)];
 }
 const calls=[];
 let reply;
 async function fetcher(url,options){
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  const body=JSON.parse(options.body);
  calls.push(JSON.parse(body.messages.find(m=>m.role==='user').content));
  const prefix=body.messages.find(m=>m.role==='assistant')?.content;
  const index=prefix?1:0,parts=await reply(index);
  if(prefix)assert.equal(prefix,parts[0]);
  const finish_reason=index===parts.length-1?'stop':'length';
  return Response.json({model:live.openai.model,service_tier:'default',choices:[{message:{content:parts[index]},finish_reason}],
   usage:{prompt_tokens:100,completion_tokens:50,prompt_tokens_details:{cached_tokens:0}}});
 }
 const f=await reviewFixture(t,{course:'模型评估',sources:[source,appendix],credential:'fixture-only',fetcher});
 const peer=await f.peer();
 const doc=(kind,extra={})=>f.plan({kind,goal:'比较误差',sources:[source],
  document:{version:2,mode:'课堂答疑',difficulty:'基础',coverage,...extra}});
 const context=task=>({batchId:task.id,mode:task.document.mode,difficulty:task.document.difficulty});
 async function send(post,task,op,options={},status=200){
  const fields=op==='submit'?{context:context(task)}:{};
  const res=await post(task,{op,fields,signal:AbortSignal.timeout(30000),...options});
  const result=await res.json();
  assert.equal(res.status,status,JSON.stringify(result));
  return result;
 }
 async function stored(task,expected){
  // No API reads while the tab is closed. Only the worker can write the result.
  for(let i=0;i<300;i++){
   const {rows}=await f.pool.query('SELECT state,data,output FROM teaching.studio_batches WHERE task_id=$1',[task.id]);
   assert.equal(rows.length,1);
   const [row]=rows;
   if(['completed','failed'].includes(row.state)){
    assert.equal(row.state,expected,row.data.error);
    return row;
   }
   await delay(100);
  }
  assert.fail('No terminal document checkpoint for '+task.id);
 }
 async function disconnect(task,action,answer,beforeRelease){
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  reply=async index=>{
   if(index===answer.length-1){started.resolve();await release.promise}
   return answer;
  };
  try{
   await Promise.all([action(f.post),action(peer)]);
   await Promise.race([started.promise,delay(30000,null,{ref:false}).then(()=>assert.fail('No document inference'))]);
   const tab=await f.post(task,{headers:{Accept:'text/event-stream'},signal:AbortSignal.timeout(30000)});
   assert.match(tab.headers.get('content-type'),/^text\/event-stream/);
   await tab.body.cancel();
   await beforeRelease();
  }finally{release.resolve()}
 }
 async function restore(task){
  const row=await stored(task,'completed');
  const list=await send(peer,null,'list');
  const found=list.rows.filter(r=>r.id===task.id);
  assert.deepEqual(found.map(r=>[r.kind,r.count,r.saved,r.state]),[[task.kind,1,1,'completed']]);
  const record=await send(peer,{id:task.id},'restore');
  assert.deepEqual(record.plan,task);
  assert.deepEqual(record.context,context(task));
  assert.equal(record.steps.length,1);
  for(const type of ['recovered','saved'])assert.deepEqual(record.events.filter(e=>e.type===type).map(e=>e.step),[1]);
  const request=studioRequest(task,[]);
  assert.equal(request.id,task.id+'-step-1');
  assert.equal(record.steps[0].digest,hash(studioDigestInput(request)));
  assert.deepEqual(calls.at(-1),JSON.parse(request.input));
  assert.deepEqual(row.output,documentOutput(task,record.steps[0].text));
  assert.deepEqual(row.output.coverage,coverage);
  assert.deepEqual(row.output.outline,outline);
  assert.deepEqual(record.artifact.output,row.output);
  assert.equal(record.artifact.id,task.id);
  assert.doesNotMatch(JSON.stringify(record),/studioInvocation|fixture-only|batch_key/);
  await send(peer,{id:task.id},'restore',{user:'S002'},404);
  // A device may return after the short-lived billing receipt has expired.
  assert.equal(await f.redis(['DEL','course-ai:receipt:S001:'+request.id]),1);
  assert.deepEqual(await send(f.post,{id:task.id},'restore'),record);
  assert.equal((await send(peer,task,'submit')).state,'completed');
  await send(f.post,{...task,goal:'变更学习目标'},'submit',{},409);
  return record.artifact.output;
 }
 async function charges(attempts,paid,units){
  assert.equal(calls.length,attempts);
  assert.equal(await f.redis(['GET','wallet:units:S001']),String(1000000-units));
  assert.equal(await f.redis(['LLEN','skill:usage:S001']),paid);
  assert.equal(await f.redis(['EXISTS','skill:hold:S001']),0);
  const [counts]=await f.report();
  assert.deepEqual([counts.attempts,counts.confirmed_items,counts.reviews],[attempts,paid,0]);
 }

 const map=doc('思维导图');
 await send(f.post,{...map,count:2},'submit',{},400);
 await send(f.post,map,'submit',{fields:{context:{...context(map),difficulty:'综合'}}},400);
 await send(f.post,doc('思维导图',{coverage:{...coverage,sentChunks:2}}),'submit',{},400);
 assert.deepEqual((await send(peer,null,'list')).rows,[]);
 assert.equal(calls.length,0);

 await disconnect(map,post=>send(post,map,'submit'),[mapResponse],f.drop);
 const saved=await restore(map);
 assert.deepEqual(saved.nodes,nodes);
 assert.deepEqual(saved.cards.map(card=>card.parent),[null,0,1,0]);
 assert.equal(calls[0].outline,undefined);
 assert.equal(calls[0].coverage,undefined);
 assert.deepEqual(calls[0].sources,[source]);
 await charges(1,1,200);

 const deck=doc('课件PPT',{outline:saved.outline});
 const stale=structuredClone(deck);
 stale.document.outline[0].evidence=appendix.text;
 await send(f.post,stale,'submit',{},400);
 // A well-formed but ungrounded slide must fail before settlement. Re-delivery
 // alone cannot authorize another purchase. Only explicit retry can.
 reply=()=>[JSON.stringify({slides:slides.map((s,i)=>i===2?{...s,bullets:['验证误差为 5%。']}:s)})];
 await send(f.post,deck,'submit');
 const failed=await stored(deck,'failed');
 assert.match(failed.data.error,/数值|单位/);
 assert.deepEqual(failed.data.steps,[]);
 assert.equal(failed.output,null);
 assert.equal((await send(peer,deck,'restore')).artifact,undefined);
 const again=await send(peer,deck,'submit');
 assert.equal(again.state,'failed');
 assert.equal(await f.redis(['EXISTS','course-ai:receipt:S001:'+deck.id+'-step-1']),0);
 await charges(2,1,200);
 // A migrated document can have only a continuation left as evidence.
 // Explicit resume must not redispatch even if the Redis receipt is gone.
 const prior=await f.pool.query(`UPDATE teaching.studio_provider_calls
   SET phase='continuation',ordinal=2,outcome='validated' WHERE kind='课件PPT' RETURNING call_id`);
 assert.equal(prior.rowCount,1);
 const uncertain=await f.run(deck,'S001',again.attempt);
 assert.equal(uncertain.state,'failed');
 assert.match(uncertain.error,/无法排除已结算/);
 await charges(2,1,200);
 await f.pool.query(`UPDATE teaching.studio_provider_calls SET phase='generation',ordinal=1,outcome='rejected'
   WHERE call_id=$1`,[prior.rows[0].call_id]);
 // A restored database may lose a guard while the job is already queued.
 await f.pool.query('ALTER INDEX teaching.studio_provider_calls_single_phase RENAME TO offline_guard');
 const offline=await f.run(deck,'S001',uncertain.attempt);
 assert.equal(offline.state,'failed');
 assert.match(offline.error,/升级教学数据库/);
 await charges(2,1,200);
 await f.pool.query('ALTER INDEX teaching.offline_guard RENAME TO studio_provider_calls_single_phase');
 // The provider stops for length midway through a slide. Both pieces of
 // the resumed invocation must share a single receipt and wallet entry.
 await disconnect(deck,post=>send(post,deck,'resume',{attempt:offline.attempt}),splitResponse(JSON.stringify({slides})),f.drop);
 const result=await restore(deck);
 assert.deepEqual(result.slides,slides);
 assert.deepEqual(result.outline,saved.outline);
 assert.deepEqual(calls[1].outline,saved.outline);
 assert.deepEqual(calls[2],calls[1]);
 assert.deepEqual(calls[3],calls[1]);
 const bill=(await f.report(true)).find(row=>row.kind===deck.kind);
 const details=await f.details(bill.batch_key);
 const paid=details.filter(row=>row.receipt_confirmed);
 assert.deepEqual(paid.map(row=>[row.phase,row.outcome]),[['generation','validated'],['continuation','validated']]);
 assert.equal(paid[0].invocation_id,paid[1].invocation_id);
 assert.equal(bill.rejected,1);
 await charges(4,2,600);

 // Keep membership and the quoted source intact. Revoke only the selected
 // appendix that did not fit into the prompt, while a third job is active.
 const pending=doc('思维导图');
 const roster=teachingSnapshot(3);
 Object.assign(roster.courses[0],{name:'模型评估',materials:[source.material],questions:[],faqs:[],
  resources:[{id:'s0',version:1,enabled:true,title:source.material,content:source.text}]});
 await disconnect(pending,post=>send(post,pending,'submit'),splitResponse(mapResponse),()=>replaceRoster(f.pool,roster));
 const revoked=await stored(pending,'failed');
 assert.equal(revoked.output,null);
 assert.deepEqual(revoked.data.steps,[]);
 assert.deepEqual((await send(peer,null,'list')).rows,[]);
 for(const task of [map,deck,pending])await send(peer,{id:task.id},'restore',{},404);
 await send(f.post,pending,'read',{},404);
 await send(f.post,doc('课件PPT',{outline}),'submit',{},404);
 await charges(6,2,600);
 // The report counts the unfinished document once, even though both
 // provider calls were validated before the final authorization check.
 const unpaid=(await f.report(true)).find(row=>row.kind===pending.kind&&row.confirmed_items===0);
 assert.deepEqual([unpaid.attempts,unpaid.validated,unpaid.unconfirmed_items],[2,2,1]);
});
