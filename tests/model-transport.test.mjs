import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {reviewStudio,studioJudge,reviewDeadline} from '../server/studio-review.mjs';
import {studioRequest} from '../shared/studio-batch.mjs';
import {gatewayProviderTimeoutMs} from '../shared/gateway-limits.mjs';
import {env,config,memory,request} from './managed-skill-fixture.mjs';

const actor={iss:env.SKILL_SESSION_ISSUER,role:'学生端',sub:'S001',courseIds:[1]};
const question={question:'用于最终评估的数据集是什么？',options:['测试集','训练集','验证集','候选集'],correct:0,
 explanation:'测试集独立保留用于最终评估。',source:'D1',evidence:'测试集独立保留用于最终评估。'};
const quiz=JSON.stringify({questions:[question]});
const usage={prompt_tokens:70,completion_tokens:30,total_tokens:100};
const reply=content=>Response.json({choices:[{message:{content}}],usage});
const official='https://api.openai.com/v1';
const wallet='wallet:units:S001',balance='2000000';

function record(){
 const calls=[],observations=[],sent=[];
 const meter={id:randomUUID(),start:async row=>{calls.push(row);return 'call-'+calls.length},
  observe:async row=>{observations.push(row)},decide:async()=>{},verdict:async()=>{}};
 return {meter,calls,observations,sent};
}

async function fixture(respond,{kind='cloud-compatible',endpoint=official}={}){
 const {db,data}=memory(),log=record();
 const gateway=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  log.sent.push(options);
  return respond(log.sent.length);
 }});
 const saved=await gateway(request('管理端','A001',{action:'course-ai-configure',modelId:9,revision:0,enabled:true,
  config:{...config,kind,endpoint},apiKey:'fixture-secret'},['models:manage']));
 assert.equal(saved.status,200);
 data.set(wallet,balance);
 const plan={id:randomUUID(),modelId:9,revision:1,courseId:1,kind:'自测题',count:1,goal:'',avoidQuestion:'',
  sources:[{id:'D1',material:'教材.pdf',section:'第1页',text:question.evidence}]};
 const run=()=>gateway.studioStep(actor,studioRequest(plan,[]),async()=>{},false,{plan,meter:log.meter});
 return {...log,run,data};
}

test('generation and repair each meter their exact outgoing bytes and limits, receipt replay is free',async()=>{
 const {run,calls,observations,sent}=await fixture(n=>reply(n===1?'格式有误':quiz));
 const result=await run();
 assert.equal((await run()).inputTokens,result.inputTokens);
 assert.equal(result.inputTokens,140);
 assert.equal(sent.length,2);
 assert.deepEqual(calls,['generation','repair'].map((phase,i)=>({model:config.model,provider:'openai',phase,
  payloadBytes:Buffer.byteLength(sent[i].body),maxOutputTokens:2048,timeoutMs:i===0?gatewayProviderTimeoutMs:15000})));
 for(const [i,options] of sent.entries()){
  assert.equal(JSON.parse(options.body).max_completion_tokens,2048);
  assert.equal(JSON.parse(options.body).service_tier,undefined,'unknown model keeps its configured tier');
  assert.equal(options.headers['X-Client-Request-Id'],'call-'+(i+1));
 }
 assert.deepEqual(observations.map(r=>[r.outcome,r.input,r.output]),[['received',70,30],['received',70,30]]);
 assert.doesNotMatch(JSON.stringify({calls,observations}),/fixture-secret|测试集|格式有误/);
});

test('rejected admission dispatches nothing, failed calls observe once and release the wallet',async()=>{
 const blocked=await fixture(()=>reply(quiz));
 blocked.meter.start=async()=>{throw Object.assign(Error('busy'),{status:429})};
 await assert.rejects(blocked.run(),{status:429});
 assert.equal(blocked.sent.length,0);
 assert.equal(blocked.observations.length,0);
 assert.equal(blocked.data.get(wallet),balance);
 for(const [respond,outcome,input] of [
  [()=>{throw Error('SECRET')},'network'],
  [()=>new Response('SECRET'),'invalid-response'],
  [()=>new Response('SECRET',{status:429}),'http-error'],
  [()=>Response.json({error:{message:'SECRET'},usage},{status:500}),'http-error',70],
  [()=>Response.json({error:{message:'SECRET'},usage}),'invalid-response',70],
  [()=>Response.json({choices:[],usage:{...usage,total_tokens:999}}),'invalid-response']
 ]){
  const {run,calls,observations,data,sent}=await fixture(respond);
  await assert.rejects(run(),error=>error.status===502&&!error.message.includes('SECRET'));
  assert.equal(sent.length,1);
  assert.equal(calls.length,1);
  assert.equal(observations.length,1);
  assert.equal(observations[0].outcome,outcome);
  assert.equal(observations[0].input,input);
  assert.doesNotMatch(JSON.stringify(observations),/SECRET/);
  assert.equal(data.get(wallet),balance);
  assert.equal(data.has('skill:hold:S001'),false);
 }
});

test('a failed observation never produces a second observation, charge or inference',async()=>{
 const {meter,run,sent,data}=await fixture(()=>reply(quiz));
 let attempts=0;
 meter.observe=async()=>{attempts++;throw Error('unavailable')};
 await assert.rejects(run(),/unavailable/);
 assert.equal(attempts,1);
 assert.equal(sent.length,1);
 assert.equal(data.get(wallet),balance);
 assert.equal(data.has('skill:hold:S001'),false);
});

test('a provider continuation keeps the original system and turns while combining both usages',async()=>{
 const {db}=memory(),outgoing=[];
 const gateway=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  outgoing.push(JSON.parse(options.body));
  const first=outgoing.length===1;
  return Response.json({choices:[{message:{content:first?'上文':'下文'},finish_reason:first?'length':'stop'}],usage});
 }});
 const send=body=>gateway(request('管理端','A001',{owner:'A001',provider:'OpenAI',...body},['models:manage']));
 assert.equal((await send({action:'provider-save',apiKey:'fixture-secret'})).status,200);
 const body={action:'provider-chat',id:randomUUID(),model:'gpt-test',system:'根据资料回答',input:'问题'};
 const result=await send(body);
 assert.equal(result.status,200);
 assert.equal(result.body.text,'上文下文');
 assert.equal(result.body.inputTokens,140);
 assert.equal(result.body.outputTokens,60);
 assert.deepEqual((await send(body)).body,result.body);
 assert.equal(outgoing.length,2);
 const turns=outgoing[1].messages;
 assert.deepEqual(turns.map(m=>m.role),['system','user','assistant','user']);
 assert.ok(turns[0].content.startsWith(body.system));
 assert.equal(turns[1].content,body.input);
 assert.equal(turns[2].content,'上文');
 assert.equal(outgoing[1].max_completion_tokens,4096);
});

test('only loopback Ollama and local-compatible services receive local pricing',async()=>{
 for(const [kind,endpoint,expected] of [
  ['ollama','http://127.0.0.1:11434','ollama'],['ollama','http://10.0.0.1:11434','remote-compatible'],
  ['local-compatible','http://[::1]:1234/v1','local-compatible'],['local-compatible','https://model.example/v1','remote-compatible']
 ]){
  const {run,calls,sent}=await fixture(()=>kind==='ollama'?
   Response.json({message:{content:quiz},prompt_eval_count:70,eval_count:30}):reply(quiz),{kind,endpoint});
  await run();
  assert.equal(calls[0].provider,expected);
  const body=JSON.parse(sent[0].body);
  assert.equal(body.options?.num_predict??body.max_tokens,calls[0].maxOutputTokens);
 }
});

test('the independent judge meters its own request once, even on a provider error',async()=>{
 const {meter,calls,observations,sent}=record();
 const outcome=await reviewStudio({item:{...question,answer:question.options[0]},prior:[],credential:'fixture-secret',
  meter:{reviewer:()=>meter},timeout:60000,fetcher:async(_url,options)=>{
   sent.push(options);
   return Response.json({error:'SECRET',usage:{input_tokens:30,output_tokens:2}},{status:429});
  }});
 assert.equal(outcome,'unavailable');
 assert.equal(sent.length,1);
 assert.equal(JSON.parse(sent[0].body).service_tier,'default');
 assert.deepEqual(calls,[{model:studioJudge,phase:'review',provider:'openai',payloadBytes:Buffer.byteLength(sent[0].body),
  maxOutputTokens:JSON.parse(sent[0].body).max_output_tokens,timeoutMs:reviewDeadline}]);
 assert.deepEqual(observations.map(r=>[r.outcome,r.status,r.input,r.output]),[['http-error',429,30,2]]);
 assert.doesNotMatch(JSON.stringify({calls,observations}),/SECRET|fixture-secret|测试集/);
});
