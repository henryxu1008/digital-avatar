import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {EventSourceParserStream} from 'eventsource-parser/stream';
import {createSkillGateway,parseSkillGatewayBody} from '../server/skill-gateway.mjs';
import {serveSkillGateway} from '../server/chat-stream.mjs';
import {env,token,memory,request} from './managed-skill-fixture.mjs';

const model={modelId:17,revision:1,id:'chat-stream-12345678'};
const general={...model,action:'general-ai-chat',messages:[{role:'user',content:'你好'}]};
const course={...model,action:'course-ai-chat',courseId:1,input:JSON.stringify({question:'什么是公共品？',sources:[{id:'Q1'}]})};
const review={...general,action:'review-ai-chat',context:'审核中的分身'};
const control=(body,streamControl='resume',streamOffset=0)=>({...body,action:'chat-stream-control',chatAction:body.action,streamControl,streamOffset});
const usage={prompt_tokens:1000,completion_tokens:500,total_tokens:1500};
const wallet='wallet:units:S001';

// Real HTTP and gateway, with two independent execution registries sharing Redis.
// Gate provider frames and Lua calls explicitly so races need no sleeps.
async function gateway(t,{first='前文',before,after,outbox,jsonReply,balance=300000}={}){
 const {data,db}=memory(),calls=[];
 const redis=async command=>{
  await before?.(command);
  const result=await db(command);
  await after?.(command);
  return result;
 };
 let upstream;
 const frame=value=>upstream.enqueue(Buffer.from('data: '+JSON.stringify({id:'chatcmpl-test',model:'gpt-5.4-mini-2026-03-17',...value})+'\n\n'));
 const push=content=>frame({choices:[{index:0,delta:{content},finish_reason:null}]});
 const end=(complete=true)=>{
  frame({choices:[{index:0,delta:{},finish_reason:'stop'}]});
  frame({choices:[],usage});
  if(complete)upstream.enqueue(Buffer.from('data: [DONE]\n\n'));
  upstream.close();
 };
 const fetcher=async(url,options)=>{
  const body=JSON.parse(options.body);
  calls.push({url,body,signal:options.signal});
  if(jsonReply){assert.equal(body.stream,false);return jsonReply(calls.at(-1),calls.length)}
  if(!body.stream)return Response.json({choices:[{message:{content:'兼容回答'}}],usage});
  return new Response(new ReadableStream({start(c){upstream=c;push(first)}}),{headers:{'Content-Type':'text/event-stream'}});
 };
 const primary=createSkillGateway({env,redis,fetcher}),peer=createSkillGateway({env,redis,fetcher});
 const manager=body=>primary(request('管理端','A001',body,['models:manage']));
 const provider=jsonReply?'阿里云百炼（北京）':'OpenAI',name=jsonReply?'qwen-plus':'gpt-5.4-mini-2026-03-17';
 assert.equal((await manager({action:'provider-save',owner:'A001',provider,apiKey:'fixture-secret'})).status,200);
 assert.equal((await manager({action:'platform-model-sync',models:[
  {id:17,provider,name,inputRate:'2',outputRate:'4'},
 ]})).status,200);
 data.set(wallet,String(balance));
 const courseChat=outbox?async()=>({outbox,async open(actor,courseId,id,digest){
  const row=JSON.parse(await db(['HGET',outbox,actor.sub+':'+id]));
  return row?.courseId===courseId&&row.receipt.digest===digest?row.receipt:null;
 }}):undefined;
 const disconnected=Promise.withResolvers();
 const server=createServer(async(req,res)=>{
  res.once('close',()=>{if(!res.writableEnded)disconnected.resolve()});
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const body=parseSkillGatewayBody(Buffer.concat(chunks));
  await serveSkillGateway(req.url==='/peer'?peer:primary,{method:req.method,headers:req.headers,body,courseChat},res);
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>{server.close();server.closeAllConnections()});
 const post=(body,{other=false,stream=true,sub='S001',role='学生端',permissions=[],ids=[1],signal}={})=>
  fetch('http://127.0.0.1:'+server.address().port+(other?'/peer':'/api/skill-gateway'),{
   method:'POST',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000),body:JSON.stringify(body),
   headers:{'Content-Type':'application/json',origin:env.SKILL_ALLOWED_ORIGIN,
    accept:stream?'text/event-stream':'application/json',authorization:'Bearer '+token(role,sub,permissions,ids)},
  });
 async function check(body,paid,{inferences=1,units=40000}={}){
  const prefix=body===course?(outbox||'course-ai'):'general-ai';
  const sub=body===review?'R001':'S001',id=sub+':'+body.id;
  assert.equal(calls.length,inferences);
  if(inferences)assert.equal(calls[0].url,jsonReply?'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions':'https://api.openai.com/v1/chat/completions');
  assert.equal(data.get(wallet),String(balance-(paid&&body!==review?units:0)));
  assert.equal(data.has('skill:hold:'+sub),false);
  assert.equal(data.has(prefix+':lock:'+id),false);
  assert.equal(data.has(prefix+':receipt:'+id),paid);
  if(outbox)assert.equal(!!await db(['HGET',outbox,id]),paid);
  for(const list of ['skill:usage','skill:usage:'+sub])assert.equal(await db(['LLEN',list]),paid?1:0);
  assert.equal(data.has(prefix+':partial:'+id),false);
  if(paid)assert.equal(JSON.parse((await db(['LRANGE','skill:usage:'+sub,0,0]))[0]).units,units);
 }
 return {calls,data,push,end,post,check,disconnected:disconnected.promise};
}

async function json(promise,status){
 const res=await promise;
 assert.equal(res.status,status);
 assert.match(res.headers.get('content-type'),/^application\/json/);
 const body=await res.json();
 if(status>=400)assert.deepEqual(Object.keys(body),['error']);
 return body;
}

async function stream(promise){
 const res=await promise;
 assert.equal(res.status,200);
 assert.match(res.headers.get('content-type'),/^text\/event-stream/);
 assert.equal(res.headers.get('x-accel-buffering'),'no');
 assert.equal(res.headers.get('access-control-allow-origin'),env.SKILL_ALLOWED_ORIGIN);
 const reader=res.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream({onError:'terminate'})).getReader();
 return {
  cancel:()=>reader.cancel(),
  async next(name){
   const {value}=await reader.read();
   assert.equal(value?.event,name);
   if(name!=='delta')assert.equal((await reader.read()).done,true);
   return JSON.parse(value.data);
  }
 };
}

test('a truncated stream after usage emits an error, releases funds and cannot be resumed as a paid turn',async t=>{
 const api=await gateway(t),s=await stream(api.post(general));
 assert.deepEqual(await s.next('delta'),{text:'前文'});
 assert.equal(api.calls[0].body.stream,true);
 assert.deepEqual(api.calls[0].body.stream_options,{include_usage:true});
 api.end(false);
 assert.equal((await s.next('error')).status,502);
 await json(api.post(control(general)),404);
 await api.check(general,false);
});

const compatible=(text,finish_reason,completion_tokens=500,prompt_tokens=1000)=>Response.json({
 choices:[{message:{content:text},finish_reason}],usage:{prompt_tokens,completion_tokens,total_tokens:prompt_tokens+completion_tokens}
});

for(const body of [general,course])for(const stream of [false,true])for(const reason of ['content_filter','stop'])test(
 body.action+' uses the same provider completion criteria for '+(stream?'SSE':'JSON')+' browser transport: '+reason,async t=>{
  const text=body===course?'{"answer":"公共品具有非排他性","citations":["Q1"],"insufficient":false}':'步骤一，接下来是步骤二。';
  const api=await gateway(t,{balance:1000000,outbox:body===course?'teaching:chat:fixture':undefined,jsonReply:()=>compatible(text,reason)});
  if(reason==='stop'){
   const receipt=await json(api.post(body,{stream}),200);
   assert.equal(receipt.text,text);
   assert.deepEqual(await json(api.post(control(body),{other:true}),200),receipt);
  }else{
   const error=await json(api.post(body,{stream}),502);
   assert.match(error.error,/未正常完成/);
   await json(api.post(control(body)),404);
  }
  await api.check(body,reason==='stop');
 });

for(const body of [general,course])test(body.action+' clears a legacy JSON partial when the continuation ends abnormally',async t=>{
 const api=await gateway(t,{balance:1000000,outbox:body===course?'teaching:chat:fixture':undefined,jsonReply:(_,call)=>{
  if(call===1)return compatible(body===course?'{"answer":"公共品':'步骤一，接下来','length');
  return compatible(body===course?'具有非排他性","citations":["Q1"],"insufficient":false}':'是步骤二。','content_filter');
 }});
 await json(api.post(body,{stream:false}),502);
 await json(api.post(control(body)),404);
 await api.check(body,false,{inferences:2});
});
for(const reason of ['length','max_tokens',undefined])test('JSON provider through an SSE browser request continues '+String(reason)+' and records one complete turn',async t=>{
 const firstOutput=reason===undefined?1004:500;
 const api=await gateway(t,{balance:1000000,jsonReply:({body},call)=>{
  if(call===1)return compatible('步骤一，接下来',reason,firstOutput);
  assert.equal(call,2);assert.equal(body.messages.at(-2).content,'步骤一，接下来');
  return compatible('是步骤二。','stop',100,250);
 }});
 const receipt=await json(api.post(general),200);
 assert.equal(receipt.text,'步骤一，接下来是步骤二。');
 assert.deepEqual([receipt.inputTokens,receipt.outputTokens],[1250,firstOutput+100]);
 assert.deepEqual(await json(api.post(control(general),{other:true}),200),receipt);
 assert.deepEqual(await json(api.post(general),200),receipt);
 await api.check(general,true,{inferences:2,units:1250*20+(firstOutput+100)*40});
});

test('course JSON continuation delivers only the complete validated structured answer, once',async t=>{
 const api=await gateway(t,{balance:1000000,outbox:'teaching:chat:fixture',jsonReply:({body},call)=>{
  if(call===1)return compatible('{"answer":"公共品','length');
  assert.equal(call,2);assert.equal(body.messages.at(-2).content,'{"answer":"公共品');
  return compatible('具有非排他性","citations":["Q1"],"insufficient":false}','stop',100,250);
 }});
 const receipt=await json(api.post(course),200);
 assert.deepEqual(JSON.parse(receipt.text),{answer:'公共品具有非排他性',citations:['Q1'],insufficient:false});
 assert.deepEqual([receipt.inputTokens,receipt.outputTokens],[1250,600]);
 assert.deepEqual(await json(api.post(control(course)),200),receipt);
 await api.check(course,true,{inferences:2,units:49000});
});

for(const failure of ['length-limit','network','usage','inconsistent-usage','abnormal-stop'])test('JSON fallback rejects '+failure+' without partial persistence or success settlement',async t=>{
 const api=await gateway(t,{balance:1000000,jsonReply:(_,call)=>{
  if(call===1)return compatible('步骤一，接下来','length');
  if(failure==='length-limit')return compatible('还有一段','max_tokens');
  if(failure==='network')throw TypeError('fixture network');
  if(failure==='usage')return Response.json({choices:[{message:{content:'步骤二。'},finish_reason:'stop'}]});
  if(failure==='inconsistent-usage')return Response.json({choices:[{message:{content:'步骤二。'},finish_reason:'stop'}],usage:{prompt_tokens:250,completion_tokens:100,total_tokens:1}});
  return compatible('尚未完成','content_filter');
 }});
 await json(api.post(general),502);
 await json(api.post(control(general)),404);
 await api.check(general,false,{inferences:failure==='length-limit'?4:2});
});

test('JSON fallback never dispatches a continuation without extending its wallet reservation',async t=>{
 const api=await gateway(t,{balance:70000,jsonReply:()=>compatible('步骤一，接下来','length')});
 await json(api.post(general),402);
 await json(api.post(control(general)),404);
 await api.check(general,false);
});

test('JSON completion remains in progress across disconnect, then a single receipt is replayable',async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),controller=new AbortController();
 const api=await gateway(t,{balance:1000000,async jsonReply(_,call){
  if(call===1)return compatible('步骤一，接下来','length');
  entered.resolve();await release.promise;
  return compatible('是步骤二。','stop',100,250);
 }});
 const first=api.post(general,{signal:controller.signal});
 const rejected=assert.rejects(first,{name:'AbortError'});
 await entered.promise;controller.abort();await rejected;await api.disconnected;
 assert.equal(api.calls[1].signal.aborted,false);
 assert.equal([...api.data.values()].some(raw=>raw.includes('步骤一')),false);
 assert.deepEqual(await json(api.post(control(general),{other:true}),202),{pending:true});
 const resuming=api.post(control(general));release.resolve();
 const receipt=await json(resuming,200);
 assert.equal(receipt.text,'步骤一，接下来是步骤二。');
 assert.deepEqual(await json(api.post(control(general),{other:true}),200),receipt);
 await api.check(general,true,{inferences:2,units:49000});
});

for(const other of [false,true])test('cancellation before JSON continuation prevents its dispatch ('+(other?'peer':'owner')+')',async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const api=await gateway(t,{balance:1000000,jsonReply:()=>compatible('步骤一，接下来','length'),
  async before([op,script]){if(op==='EVAL'&&script.includes('-- skill-extend-hold')){entered.resolve();await release.promise}}
 });
 const generation=api.post(general);await entered.promise;
 assert.deepEqual(await json(api.post(control(general,'cancel'),{other,stream:false}),200),{cancelRequested:true});
 release.resolve();await json(generation,409);
 await json(api.post(control(general)),404);
 await api.check(general,false);
});

test('cancel aborts an in-flight JSON continuation and releases every hold',async t=>{
 const entered=Promise.withResolvers();
 const api=await gateway(t,{balance:1000000,jsonReply:({signal},call)=>{
  if(call===1)return compatible('步骤一，接下来','length');
  entered.resolve();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 }});
 const generation=api.post(general);await entered.promise;
 await json(api.post(control(general,'cancel'),{stream:false}),200);
 assert.equal(api.calls[1].signal.aborted,true);
 await json(generation,409);await api.check(general,false,{inferences:2});
});

test('preflight wallet busy never dispatches or creates a receipt and the same ID can start after release',async t=>{
 const api=await gateway(t,{jsonReply:()=>compatible('完整回答','stop')});
 api.data.set('skill:hold:S001',JSON.stringify({id:'other',units:1,expires:Date.now()+60000}));
 await json(api.post(general),423);assert.equal(api.calls.length,0);
 await json(api.post(control(general)),404);
 api.data.delete('skill:hold:S001');
 const receipt=await json(api.post(general),200);
 assert.equal(receipt.text,'完整回答');await api.check(general,true);
});

test('disconnect and resume replay only unseen text to the original principal and settle once',{timeout:15000},async t=>{
 const api=await gateway(t),s=await stream(api.post(general));
 assert.deepEqual(await s.next('delta'),{text:'前文'});
 await s.cancel();
 await api.disconnected;
 assert.equal(api.calls[0].signal.aborted,false);
 assert.equal([...api.data.values()].some(raw=>raw.includes('前文')),false);
 const changed={...general,messages:[{role:'user',content:'另一个问题'}]};
 await Promise.all([
  json(api.post(general),409),json(api.post(general,{stream:false,other:true}),409),
  json(api.post(control(general),{sub:'S002'}),404),json(api.post(control(general),{role:'管理端'}),403),
  json(api.post(control(changed)),409),json(api.post(control(changed,'cancel')),409),
  json(api.post(control(general,'resume',3)),409),json(api.post(control(general,'resume',-1)),400),
 ]);
 assert.deepEqual(await json(api.post(control(general),{other:true}),202),{pending:true});
 const resumed=await stream(api.post(control(general,'resume',1)));
 assert.deepEqual(await resumed.next('delta'),{text:'文'});
 api.push('后文');
 api.end();
 assert.deepEqual(await resumed.next('delta'),{text:'后文'});
 const receipt=await resumed.next('done');
 assert.equal(receipt.text,'前文后文');
 assert.equal(receipt.points,4);
 assert.deepEqual(await json(api.post(general),200),receipt);
 assert.deepEqual(await json(api.post(control(general),{other:true}),200),receipt);
 await json(api.post(control(changed)),409);
 await json(api.post(control(general),{sub:'S002'}),404);
 await api.check(general,true);
});

test('the atomic lease returns a receipt written between preflight and acquisition',{timeout:15000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 let blocked=false;
 const api=await gateway(t,{async before([op,script]){
  if(!blocked&&op==='EVAL'&&script.includes('-- course-teaching-acquire')){
   blocked=true;entered.resolve();await release.promise;
  }
 }});
 const delayed=api.post(general);
 await entered.promise;
 const winner=await stream(api.post(general,{other:true}));
 await winner.next('delta');
 api.end();
 const receipt=await winner.next('done');
 release.resolve();
 assert.deepEqual(await json(delayed,200),receipt);
 await api.check(general,true);
});

test('a committed receipt survives a disconnect before the final HTTP reply',{timeout:15000},async t=>{
 const settled=Promise.withResolvers(),release=Promise.withResolvers(),unlocked=Promise.withResolvers();
 const api=await gateway(t,{async after([op,script]){
  if(op!=='EVAL')return;
  if(script.includes('-- skill-settle')){settled.resolve();await release.promise}
  if(script.includes('-- course-teaching-unlock'))unlocked.resolve();
 }});
 const s=await stream(api.post(general));
 await s.next('delta');
 api.end();
 await settled.promise;
 await s.cancel();
 await api.disconnected;
 const recovered=await json(api.post(control(general),{other:true}),200);
 assert.equal(recovered.text,'前文');
 release.resolve();
 await unlocked.promise;
 assert.deepEqual(await json(api.post(control(general,'cancel')),200),recovered);
 await api.check(general,true);
});

for(const other of [false,true])test('explicit cancellation prevents settlement via '+(other?'another worker':'the owning worker'),async t=>{
 const api=await gateway(t),s=await stream(api.post(general));
 await s.next('delta');
 await json(api.post(control(general,'cancel'),{sub:'S002'}),404);
 assert.deepEqual(await json(api.post(control(general,'cancel'),{other,stream:false}),200),{cancelRequested:true});
 if(other)api.end();
 else assert.equal(api.calls[0].signal.aborted,true);
 assert.equal((await s.next('error')).status,409);
 await json(api.post(control(general)),404);
 await api.check(general,false);
});

for(const body of [general,course,review])test('cancel wins immediately before atomic recording for '+body.action,{timeout:15000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const options=body===review?{role:'管理端',sub:'R001',permissions:['products:manage']}:{};
 const api=await gateway(t,{
  first:body===course?'{"answer":"有效答案","citations":["Q1"],"insufficient":false}':'答复',
  outbox:body===course?'teaching:chat:fixture':undefined,
  async before([op,script]){
   if(op==='EVAL'&&/-- skill-(settle|free-record)/.test(script)){entered.resolve();await release.promise}
  },
 });
 const s=await stream(api.post(body,options));
 await s.next('delta');
 api.end();
 await entered.promise;
 const cancelled=await json(api.post(control(body,'cancel'),{...options,other:body===course,stream:false}),200);
 release.resolve();
 assert.deepEqual(cancelled,{cancelRequested:true});
 assert.equal((await s.next('error')).status,409);
 await api.check(body,false);
});

for(const valid of [false,true])test('course previews keep citations private and '+(valid?'settle the validated answer':'reject unknown references'),async t=>{
 const api=await gateway(t,{first:'{"answer":"公共品',outbox:valid?'teaching:chat:fixture':undefined}),s=await stream(api.post(course));
 assert.deepEqual(await s.next('delta'),{text:'公共品'});
 const format=api.calls[0].body.response_format;
 assert.equal(format.type,'json_schema');
 assert.deepEqual(format.json_schema.schema.properties.citations.items.enum,['Q1']);
 await json(api.post(control(course),{ids:[]}),403);
 await json(api.post(control({...course,input:JSON.stringify({question:'其他问题',sources:[]})})),409);
 await json(api.post(course),409);
 api.push('具有非排他性","citations":["'+(valid?'Q1':'BAD')+'"],"insufficient":false}');
 api.end();
 assert.deepEqual(await s.next('delta'),{text:'具有非排他性'});
 if(valid){
  const receipt=await s.next('done');
  assert.deepEqual(JSON.parse(receipt.text),{answer:'公共品具有非排他性',citations:['Q1'],insufficient:false});
  assert.deepEqual(await json(api.post(control(course)),200),receipt);
  await json(api.post(control(course),{ids:[]}),403);
 }else{
  assert.equal((await s.next('error')).status,502);
  await json(api.post(control(course)),404);
 }
 await api.check(course,valid);
});

test('legacy JSON requests keep the original contract and their receipt can be reused by streaming clients',async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const api=await gateway(t,{async before([op,script]){
  if(op==='EVAL'&&script.includes('-- skill-settle')){entered.resolve();await release.promise}
 }});
 const original=api.post(general,{stream:false});
 await entered.promise;
 try{await json(api.post(control(general,'cancel')),409)}finally{release.resolve()}
 const receipt=await json(original,200);
 assert.equal(receipt.text,'兼容回答');
 assert.equal(api.calls[0].body.stream,false);
 assert.equal(api.calls[0].body.stream_options,undefined);
 assert.deepEqual(await json(api.post(general),200),receipt);
 assert.deepEqual(await json(api.post(control(general)),200),receipt);
 await api.check(general,true);
});
