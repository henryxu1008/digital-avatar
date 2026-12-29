import test from 'node:test';
import assert from 'node:assert/strict';
import {IncomingMessage} from 'node:http';
import {Socket} from 'node:net';
import handler from '../api/skill-gateway.mjs';
import {createSkillGateway,parseSkillGatewayBody} from '../server/skill-gateway.mjs';
import {courseAIGateway,courseAIChat,CourseGatewayError} from '../src/course-ai-gateway.ts';
import {providerCall} from '../src/provider-storage.ts';
import {memoryCall} from '../src/memory-client.ts';
import {gatewayBody,requestBody} from '../shared/request-limits.mjs';
import {defaultGatewayBytes,maxSkillGatewayBytes,gatewayProviderTimeoutMs,gatewayContinuationMs,
 gatewayClientTimeoutMs,memoryGatewayTimeoutMs,memoryClientTimeoutMs,gatewayProxyTimeoutMs} from '../shared/gateway-limits.mjs';
import {config,env,memory,request,token} from './managed-skill-fixture.mjs';
import {fixture as memoryFixture} from './memory-fixture.mjs';

const teaching=mode=>({action:'course-ai-teaching',input:JSON.stringify({mode,question:'课程“题目”中有 "引号" 和换行\n'})});
function padded(body,size){
 const value={...body,pad:'测验'.repeat(1000)};
 value.pad+='x'.repeat(size-Buffer.byteLength(JSON.stringify(value)));
 return value;
}

test('browser and HTTP parser enforce the same inclusive UTF-8 limits on the whole JSON envelope',()=>{
 assert.equal(defaultGatewayBytes,64*1024);
 assert.equal(maxSkillGatewayBytes,256*1024);
 const large=[...['批阅','实验验收','备课','学情分析'].map(teaching),{action:'course-ai-knowledge-graph'}];
 const small=[teaching('出题'),{action:'course-ai-teaching',input:'{'},{action:'course-ai-chat'},
  {action:'course-ai-studio'},{action:'provider-chat'},{action:'memory'},{action:'generate'}];
 for(const [actions,limit] of [[large,maxSkillGatewayBytes],[small,defaultGatewayBytes]]){
  for(const body of actions){
   const at=padded(body,limit),over={...at,pad:at.pad+'x'};
   const json=gatewayBody(at);
   assert.equal(Buffer.byteLength(json),limit);
   assert.deepEqual(parseSkillGatewayBody(Buffer.from(json)),at);
   assert.ok(JSON.stringify(over).length<limit);
   assert.throws(()=>requestBody('/api/skill-gateway?from=web',over),{status:413});
   assert.throws(()=>parseSkillGatewayBody(Buffer.from(JSON.stringify(over))),{status:413});
  }
 }
});

test('API adapter checks parsed requests, raw JSON and original Content-Length before authentication',async()=>{
 async function post(body,length){
  const res={writeHead(status){this.status=status},end(text){this.data=JSON.parse(text)}};
  await handler({method:'POST',body,headers:{'content-length':length}},res);
  return res.status;
 }
 const ordinary=padded({action:'course-ai-chat'},defaultGatewayBytes+1);
 assert.equal(await post(ordinary),413);
 assert.equal(await post(JSON.stringify(ordinary)),413);
 assert.equal(await post(Buffer.from(JSON.stringify(ordinary))),413);
 assert.equal(await post({action:'generate'},String(defaultGatewayBytes+1)),413);
 assert.equal(await post(padded(teaching('批阅'),maxSkillGatewayBytes+1)),413);
 assert.equal(await post('{'),400);
});

test('API adapter reuses the HTTP reader for an unparsed chunked request',async t=>{
 const post=async value=>{
  const socket=new Socket(),req=new IncomingMessage(socket);
  t.after(()=>socket.destroy());
  req.method='POST';
  req.headers={'transfer-encoding':'chunked'};
  const wire=Buffer.from(value);
  req.push(wire.subarray(0,10));
  req.push(wire.subarray(10));
  req.push(null);
  const res={writeHead(status){this.status=status},end(){}};
  await handler(req,res);
  return res.status;
 };
 assert.equal(await post(JSON.stringify(padded({action:'generate'},defaultGatewayBytes+1))),413);
 assert.equal(await post(JSON.stringify(padded(teaching('备课'),maxSkillGatewayBytes+1))),413);
 assert.equal(await post('{"broken":'),400);
});

test('slow gateway requests outlive the provider window and fail oversized payloads before dispatch',async t=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'location');
 Object.defineProperty(globalThis,'location',{value:{href:'https://school.test/'},configurable:true});
 t.after(()=>{if(old)Object.defineProperty(globalThis,'location',old);else delete globalThis.location});
 const sent=[],timeouts=new Map();
 t.mock.method(AbortSignal,'timeout',ms=>{
  const {signal}=new AbortController();timeouts.set(signal,ms);return signal;
 });
 t.mock.method(globalThis,'fetch',async(url,{body,signal})=>{
  const parsed=parseSkillGatewayBody(Buffer.from(body));
  sent.push([parsed.action,timeouts.get(signal)]);
  return Response.json({text:'完成'});
 });
 const review=teaching('批阅'),actor={id:'T001',role:'教师端'};
 await courseAIGateway(review.action,padded(review,maxSkillGatewayBytes),undefined,{sameOrigin:true});
 await courseAIChat('course-ai-chat',{id:'course-1'});
 await providerCall(actor.id,'chat',{});
 await memoryCall(actor,'check');
 assert.deepEqual(sent,[[review.action,170000],['course-ai-chat',170000],['provider-chat',170000],['memory',240000]]);
 assert.deepEqual([gatewayProviderTimeoutMs,gatewayContinuationMs,gatewayClientTimeoutMs],[150000,165000,170000]);
 assert.ok(gatewayProxyTimeoutMs>Math.max(gatewayClientTimeoutMs,memoryClientTimeoutMs));
 const beforeSend=async()=>assert.fail('oversized generation reached the dispatch checkpoint');
 const over={input:'测'.repeat(100000)};
 const tooLarge=error=>error instanceof CourseGatewayError&&error.status===413;
 await assert.rejects(courseAIGateway(review.action,padded(review,maxSkillGatewayBytes+1),undefined,{beforeSend}),tooLarge);
 await assert.rejects(courseAIChat('course-ai-chat',over,undefined,undefined,beforeSend),tooLarge);
 await assert.rejects(providerCall(actor.id,'chat',over),{status:413});
 await assert.rejects(memoryCall(actor,'check',over),{status:413});
 assert.equal(sent.length,4);
});

test('only confirmed wallet contention grants a new chat timeout, receipt recovery keeps the dispatch deadline',async t=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'location');
 Object.defineProperty(globalThis,'location',{value:{href:'https://school.test/'},configurable:true});
 t.after(()=>{if(old)Object.defineProperty(globalThis,'location',old);else delete globalThis.location});
 const calls=[];
 t.mock.method(globalThis,'fetch',async(_url,{body,signal})=>{
  calls.push({action:JSON.parse(body).action,signal});
  if(calls.length===1)return Response.json({error:'当前账户已有模型任务，请稍后重试。'},{status:423});
  if(calls.length===2)throw TypeError('lost response');
  return Response.json({text:'已完成'});
 });
 await courseAIChat('course-ai-chat',{id:'course-request-12345678'});
 assert.deepEqual(calls.map(call=>call.action),['course-ai-chat','course-ai-chat','chat-stream-control']);
 assert.notEqual(calls[0].signal,calls[1].signal);
 assert.equal(calls[1].signal,calls[2].signal);
});

test('memory route verification subtracts every slow credential lookup before dispatching the next model',async t=>{
 const timeouts=[],delays=[24000,24000,89000,1000];
 let clock=Date.now(),lookups=0;
 t.mock.method(Date,'now',()=>clock);
 t.mock.method(AbortSignal,'timeout',ms=>{timeouts.push(ms);return new AbortController().signal});
 const fixture=memoryFixture(':memory:',()=>{clock+=delays.shift()},()=>{lookups++;clock+=9000});
 t.after(()=>fixture.close());
 await fixture.configure();
 assert.equal(lookups,4);
 assert.deepEqual(timeouts,[25000,25000,90000,memoryGatewayTimeoutMs-4*9000-24000-24000-89000]);
 assert.equal(memoryClientTimeoutMs-memoryGatewayTimeoutMs,5000);
});

for(const expired of [false,true])test('a slow lesson, continuation and integrity repair share one deadline, '+(expired?'exhausted':'with time left'),async t=>{
 const {db,data}=memory(),timeouts=[];
 let clock=Date.now();
 t.mock.method(Date,'now',()=>clock);
 t.mock.method(AbortSignal,'timeout',ms=>{timeouts.push(ms);return new AbortController().signal});
 const lesson='学生先阅读所选课程资料，核对每笔费用的计算依据。'.repeat(5)+'净收益为11';
 const draft=JSON.stringify({answer:'复习资料',review:'已核对',lesson,sources:[1]});
 const outputs=[draft.slice(0,20),draft.slice(20),JSON.stringify({replacements:[{original:'净收益为11',replacement:'净收益为11元。'}]})];
 const delays=[149000,expired?15500:13000,1000];
 const handle=createSkillGateway({env,redis:db,fetcher:async()=>{
  clock+=delays.shift();
  const content=outputs.shift();
  return Response.json({choices:[{message:{content},finish_reason:outputs.length===2?'length':'stop'}],
   usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const setup={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'platform-secret'};
 assert.equal((await handle(request('管理端','A001',setup,['models:manage']))).status,200);
 data.set('wallet:units:T001','10000000');
 const body={action:'course-ai-teaching',modelId:9,revision:1,courseId:1,id:'lesson-window-12345678',
  input:JSON.stringify({mode:'备课',question:'生成学生学习资料',sources:[{id:'D1',material:'资料1',section:'1',text:'净收益为11元。'}]})};
 const result=await handle({method:'POST',headers:{authorization:'Bearer '+token('教师端','T001',[],[1])},body});
 if(expired){
  assert.equal(result.status,502);
  assert.equal(data.get('wallet:units:T001'),'10000000');
  assert.deepEqual(timeouts,[150000,16000]);
 }else{
  assert.equal(result.status,200,result.body.error);
  assert.match(result.body.text,/净收益为11元。/);
  assert.deepEqual(timeouts,[150000,16000,3000]);
 }
});
