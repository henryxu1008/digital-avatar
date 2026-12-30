import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {serverSafety} from '../server/content-safety.mjs';
import {readOpenAIStream} from '../server/openai-stream.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {env as base,memory} from './managed-skill-fixture.mjs';
import {verifyOffload} from './p6-gpu.mjs';
import {observeWire,overlap} from './p6-multi-wire.mjs';

const usage={prompt_tokens:1000,completion_tokens:500,total_tokens:1500};
const text=JSON.stringify({answer:'水由氢和氧组成。',citations:[],insufficient:false,basis:'general'});
const headers={'content-type':'text/event-stream'};
const frame=chunk=>'data: '+JSON.stringify({model:'qwen-local',id:'local-1',...chunk})+'\n\n';
const choice=(delta,finish_reason=null)=>frame({choices:[{delta,index:0,finish_reason}]});
const delta=content=>choice({content});
const start=choice({role:'assistant',content:''})+delta(' ')+delta('{"answer":"');
const stop=choice({},'stop'),bill=frame({choices:[],usage}),end='data: [DONE]\n\n';
const full=start+delta('水')+delta(text.slice(12))+stop;

test('GPU evidence requires positive full offload and matching device, never CPU fallback',()=>{
 const selected={id:'Vulkan0',name:'NVIDIA GeForce RTX 3060'};
 const line='llama_model_load_from_file_impl: using device Vulkan0 (NVIDIA GeForce RTX 3060)';
 const layers='load_tensors: offloaded 25/25 layers to GPU';
 const good=line+'\n'+layers;
 assert.deepEqual(verifyOffload(good,selected),{...selected,offloaded:25,layers:25});
 for(const log of [line,layers,good.replace('25/25','0/25'),good.replace('25/25','1/25'),
  good.replace('Vulkan0','CUDA0'),good.replace('3060','9999')]){
  assert.throws(()=>verifyOffload(log,selected));
 }
});

test('wire timing excludes headers, role and blank tokens, separates JSON from readable text and requires DONE',async()=>{
 const sample={};
 let time=0;
 await observeWire(new Response(full+bill+end,{headers}),sample,()=>++time);
 assert.deepEqual(sample,{first:3,answer:4,input:1000,output:500,done:8});
 await assert.rejects(observeWire(new Response(full+bill,{headers}),{}),/Missing/);
 await assert.rejects(observeWire(new Response(full+end,{headers}),{}),/Incomplete/);
 assert.equal(overlap([{first:1,done:3},{first:2,done:4},{first:3,done:5}]),2);
});

test('first readable fragment is immediate, the tail is merged and authorization still applies at DONE',async t=>{
 t.mock.method(performance,'now',()=>1);
 const stream=()=>new Response(start+delta('水')+delta('由氢')+delta('和氧')+delta(text.slice(16))+stop+bill+end,{headers});
 const chunks=[];
 const result=await readOpenAIStream(stream(),{course:true,coalesce:true,onDelta:d=>chunks.push(d)});
 assert.deepEqual(chunks,['水','由氢和氧组成。']);
 assert.equal(JSON.parse(result.choices[0].message.content).answer,chunks.join(''));
 const env={CONTENT_SAFETY_DB:':memory:'},safety=serverSafety(env),published=[];
 t.after(()=>safety.close());
 await assert.rejects(readOpenAIStream(stream(),{course:true,coalesce:true,env,onDelta:d=>{
  published.push(d);
  const current=safety.read();
  safety.save({sub:'admin'},{expectedVersion:current.version,policies:current.policies,
   rules:[{id:'r1',term:'和氧',scope:'对话输出',level:'高',enabled:true,updatedAt:new Date().toISOString()}]});
 }}),{status:422});
 assert.deepEqual(published,['水']);
 const sent=[];
 await assert.rejects(readOpenAIStream(stream(),{course:true,coalesce:true,onDelta:d=>{
  if(sent.length)throw Object.assign(Error('Access revoked'),{status:403});
  sent.push(d);
 }}),{status:403});
 assert.deepEqual(sent,['水']);
});

test('managed local conversation SSE is opt-in, bills once on replay, and never charges a stream missing its usage',async t=>{
 const env={...base},iss=env.SKILL_SESSION_ISSUER;
 const {db,data}=memory(),managedIssuer=createHash('sha256').update(iss).digest('hex');
 const sub='S001',actor={sub,iss,role:'学生端',courseIds:[]};
 data.set('platform-models:v1:'+managedIssuer,JSON.stringify({ids:[17]}));
 data.set('course-ai:config:17',JSON.stringify({managedIssuer,enabled:true,revision:1,
  endpoint:'http://127.0.0.1:9999/v1',kind:'local-compatible',model:'qwen-local',inputRate:'1',outputRate:'2'}));
 data.set('wallet:units:'+sub,'5000000');
 const requests=[];
 let deltas='',broken=false;
 const gateway=createSkillGateway({env,redis:db,fetcher:async(url,options)=>{
  assert.equal(url,'http://127.0.0.1:9999/v1/chat/completions');
  const payload=JSON.parse(options.body);
  requests.push(payload.stream);
  if(!payload.stream)return Response.json({choices:[{message:{content:text}}],usage});
  assert.deepEqual(payload.stream_options,{include_usage:true});
  return new Response(full+(broken?'':bill)+end,{headers});
 }});
 t.after(()=>gateway.close());
 const invoke=id=>gateway.conversation.invoke(actor,{id,modelId:17,revision:1,
  input:JSON.stringify({question:'什么是水？',mode:'校园会话',sources:[]})},{
  begin:async()=>{},verify:async()=>{},signal:AbortSignal.timeout(5000),delta:async part=>{deltas+=part}
 });
 await invoke(randomUUID());
 env.TEACHING_LOCAL_STREAM_MODELS='7,117';
 await invoke(randomUUID());
 assert.deepEqual(requests,[false,false]);
 env.TEACHING_LOCAL_STREAM_MODELS='7,17';
 const id=randomUUID();
 deltas='';
 const reply=await invoke(id);
 assert.deepEqual(await invoke(id),reply);
 assert.equal(deltas,JSON.parse(text).answer);
 assert.deepEqual(requests,[false,false,true]);
 const balance=data.get('wallet:units:'+sub);
 assert.equal(balance,'4940000');
 broken=true;
 await assert.rejects(invoke(randomUUID()),e=>e.status===502);
 assert.deepEqual(requests,[false,false,true,true]);
 assert.equal(data.get('wallet:units:'+sub),balance);
 assert.equal(await db(['LLEN','skill:usage:'+sub]),3);
 assert.equal(data.has('skill:hold:'+sub),false);
});
