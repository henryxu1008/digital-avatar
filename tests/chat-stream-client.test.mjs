import test from 'node:test';
import assert from 'node:assert/strict';
import {courseAIChat,courseAIGateway,pendingChatRequest} from '../src/course-ai-gateway.ts';
import {courseAnswerFormat} from '../server/openai-stream.mjs';
import {defaultGatewayBytes,maxChatStreamOffset} from '../shared/gateway-limits.mjs';

const action='general-ai-chat';
const body={id:'test-request-0000001',messages:[{role:'user',content:'学习资料'}],revision:1,modelId:1};
const result={text:'示例回答',model:'test',inputTokens:10,outputTokens:4,points:0.01};
function client(t,respond){
 const requests=[];
 const old=Object.getOwnPropertyDescriptor(globalThis,'location');
 Object.defineProperty(globalThis,'location',{value:{href:'https://school.test/'},configurable:true});
 t.after(()=>{if(old)Object.defineProperty(globalThis,'location',old);else delete globalThis.location});
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(url.href,'https://school.test/api/skill-gateway');
  const request=JSON.parse(options.body);
  requests.push(request);
  return respond(request,requests.length);
 });
 return requests;
}
const stream=events=>new Response(events.map(([event,data])=>'event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n').join(''),
 {headers:{'Content-Type':'text/event-stream; charset=utf-8'}});

for(const mode of ['resume','cancel'])test('chat reserves the complete '+mode+' envelope before paid dispatch',async t=>{
 const command={...body,pad:'课程'.repeat(1000)};
 const largest={...command,action:'chat-stream-control',chatAction:action,streamControl:mode,streamOffset:maxChatStreamOffset};
 command.pad+='x'.repeat(defaultGatewayBytes-Buffer.byteLength(JSON.stringify(largest)));
 const controller=new AbortController();
 const calls=client(t,(_,i)=>i===1?stream([['delta',{text:'文'.repeat(maxChatStreamOffset)}]]):Response.json(result));
 const over={...command,pad:command.pad+'x'};
 assert.ok(Buffer.byteLength(JSON.stringify({...over,action}))<defaultGatewayBytes);
 await assert.rejects(courseAIChat(action,over),{status:413});
 assert.equal(calls.length,0);
 const run=courseAIChat(action,command,controller.signal,()=>{
  command.pad+='changed after dispatch';
  if(mode==='cancel')controller.abort();
 });
 if(mode==='cancel')await assert.rejects(run,{name:'AbortError'});
 else assert.deepEqual(await run,result);
 assert.equal(calls.length,2);
 assert.equal(calls[1].streamControl,mode);
 assert.equal(calls[1].streamOffset,maxChatStreamOffset);
 assert.equal(Buffer.byteLength(JSON.stringify(calls[1])),defaultGatewayBytes);
});

test('lost HTTP response recovers a settled JSON receipt without another generation',async t=>{
 const calls=client(t,(_,i)=>{
  if(i===1)throw TypeError('lost headers');
  if(i===2)return Response.json({pending:true},{status:202});
  return Response.json(result);
 });
 assert.deepEqual(await courseAIChat(action,body),result);
 assert.deepEqual(calls.map(c=>c.action),[action,'chat-stream-control','chat-stream-control']);
 for(const c of calls.slice(1))assert.deepEqual(c,{...body,action:'chat-stream-control',chatAction:action,streamControl:'resume',streamOffset:0});
});

for(const chatAction of [action,'course-ai-chat'])test('known pre-execution wallet busy retries the same dispatch ID for '+chatAction,async t=>{
 const calls=client(t,(_,i)=>i===1?Response.json({error:'当前账户已有模型任务，请稍后重试。'},{status:423}):Response.json(result));
 assert.deepEqual(await courseAIChat(chatAction,body),result);
 assert.deepEqual(calls,[{...body,action:chatAction},{...body,action:chatAction}]);
});

for(const action of ['course-ai-chat','course-ai-knowledge-graph'])test('revocation while waiting on 423 prevents a second generation for '+action,async t=>{
 let authorized=true,checks=0;
 const denied=Error('资料授权已撤回');
 const calls=client(t,(_,i)=>{
  assert.equal(i,1);
  authorized=false;
  return Response.json({error:'当前账户已有模型任务，请稍后重试。'},{status:423});
 });
 const beforeSend=async()=>{checks++;if(!authorized)throw denied};
 const run=()=>action==='course-ai-chat'?courseAIChat(action,body,undefined,undefined,beforeSend):
  courseAIGateway(action,body,undefined,{beforeSend});
 await assert.rejects(run(),error=>error===denied);
 assert.equal(checks,2);assert.equal(calls.length,1);
});

test('receipt recovery after a lost dispatch does not reauthorize or regenerate',async t=>{
 let authorized=true,checks=0;
 const calls=client(t,(_,i)=>{if(i===1){authorized=false;throw TypeError('lost headers')}return Response.json(result)});
 const beforeSend=async()=>{checks++;if(!authorized)throw Error('permission revoked after dispatch')};
 assert.deepEqual(await courseAIChat(action,body,undefined,undefined,beforeSend),result);
 assert.equal(checks,1);assert.deepEqual(calls.map(c=>c.action),[action,'chat-stream-control']);
});

test('a lost re-dispatch after preflight busy is unknown and must only recover its receipt',async t=>{
 const calls=client(t,(_,i)=>{
  if(i===1)return Response.json({error:'当前账户已有对话任务，请稍后重试。'},{status:423});
  if(i===2)throw TypeError('lost headers');
  if(i===3)return Response.json({error:'未找到可恢复的对话，请核对积分用量后重试。'},{status:404});
  return Response.json(result);
 });
 assert.deepEqual(await courseAIChat(action,body),result);
 assert.deepEqual(calls.map(c=>c.action),[action,action,'chat-stream-control','chat-stream-control']);
 assert.ok(calls.slice(2).every(c=>c.streamControl==='resume'&&c.id===body.id));
});

test('unrelated 423 failures are not dispatched again',async t=>{
 const calls=client(t,(_,i)=>i===1?Response.json({error:'另一个操作被锁定'},{status:423}):Response.json(result));
 await assert.rejects(courseAIChat(action,body),{status:423});assert.equal(calls.length,1);
});

test('a resumed 423 cannot authorize a new dispatch',async t=>{
 const calls=client(t,(_,i)=>{
  if(i===1)throw TypeError('lost headers');
  if(i===2)return Response.json({error:'当前账户已有模型任务，请稍后重试。'},{status:423});
  return Response.json(result);
 });
 assert.deepEqual(await courseAIChat(action,body),result);
 assert.deepEqual(calls.map(c=>c.action),[action,'chat-stream-control','chat-stream-control']);
});

test('cancellation while waiting on known busy sends neither another dispatch nor a cancellation for a nonexistent turn',async t=>{
 const controller=new AbortController();let timer;
 t.after(()=>clearTimeout(timer));
 const calls=client(t,()=>{
  timer=setTimeout(()=>controller.abort(),30);
  return Response.json({error:'当前账户已有模型任务，请稍后重试。'},{status:423});
 });
 await assert.rejects(courseAIChat(action,body,controller.signal),{name:'AbortError'});
 assert.deepEqual(calls,[{...body,action}]);
});

test('repeated EOFs reconnect at the UTF-16 offset without duplicating preview text',async t=>{
 const calls=client(t,(_,i)=>i===1?stream([['delta',{text:'课🌍'}]]):
  i===2?stream([['delta',{text:'堂'}]]):stream([['done',{...result,text:'课🌍堂'}]]));
 let draft='';
 const receipt=await courseAIChat(action,body,undefined,text=>{draft+=text});
 assert.equal(draft,'课🌍堂');
 assert.equal(draft,receipt.text);
 assert.deepEqual(calls.map(c=>c.streamOffset),[undefined,3,4]);
 assert.ok(calls.slice(1).every(c=>c.streamControl==='resume'&&c.id===body.id));
});

test('provider error is terminal, and a pre-aborted question never starts',async t=>{
 const calls=client(t,()=>stream([['delta',{text:'临时'}],['error',{status:502,error:'响应中断'}]]));
 await assert.rejects(courseAIChat(action,body),{status:502,message:'响应中断'});
 await assert.rejects(courseAIChat(action,body,AbortSignal.abort()),{name:'AbortError'});
 assert.equal(calls.length,1);
});

test('refresh retains opaque request IDs scoped to user and inputs until commit',async t=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 const storage=new Map();
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
  getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)
 }});
 t.after(()=>{if(old)Object.defineProperty(globalThis,'sessionStorage',old);else delete globalThis.sessionStorage});
 const pending=(owner,id,revision=1)=>pendingChatRequest(owner,action,{messages:body.messages,revision},id);
 const a=await pending('S001','first');
 assert.equal((await pending('S001','retry')).id,a.id);
 assert.equal((await pending('S002','other')).id,'other');
 assert.equal((await pending('S001','changed',2)).id,'changed');
 assert.doesNotMatch(JSON.stringify([...storage]),/学习资料|S001|S002/);
 a.complete();
 assert.equal((await pending('S001','new')).id,'new');
 a.complete();
 assert.equal((await pending('S001','retry')).id,'new');
 sessionStorage.setItem=()=>{throw Error('full')};
 await assert.rejects(pendingChatRequest('S001',action,body,'no-retry-token',true),/无法保留原请求编号/);
});

test('course stream constrains citation identifiers and the complete answer shape',()=>{
 const {json_schema:format}=courseAnswerFormat(new Set(['D1','Q2']));
 assert.equal(format.strict,true);
 assert.deepEqual(format.schema.required,['answer','citations','evidence','insufficient','basis']);
 assert.deepEqual(format.schema.properties.citations.items.enum,['D1','Q2']);
 assert.deepEqual(format.schema.properties.evidence.items.properties.source.enum,['D1','Q2']);
 assert.equal(courseAnswerFormat([]).json_schema.schema.properties.evidence.maxItems,0);
 assert.equal(format.schema.properties.insufficient.type,'boolean');
 assert.equal(format.schema.additionalProperties,false);
 assert.equal(courseAnswerFormat([]).json_schema.schema.properties.citations.maxItems,0);
});
