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
async function gateway(t,{first='前文',before,after,outbox}={}){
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
  if(!body.stream)return Response.json({choices:[{message:{content:'兼容回答'}}],usage});
  return new Response(new ReadableStream({start(c){upstream=c;push(first)}}),{headers:{'Content-Type':'text/event-stream'}});
 };
 const primary=createSkillGateway({env,redis,fetcher}),peer=createSkillGateway({env,redis,fetcher});
 const manager=body=>primary(request('管理端','A001',body,['models:manage']));
 assert.equal((await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'fixture-secret'})).status,200);
 assert.equal((await manager({action:'platform-model-sync',models:[
  {id:17,provider:'OpenAI',name:'gpt-5.4-mini-2026-03-17',inputRate:'2',outputRate:'4'},
 ]})).status,200);
 data.set(wallet,'300000');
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
 const post=(body,{other=false,stream=true,sub='S001',role='学生端',permissions=[],ids=[1]}={})=>
  fetch('http://127.0.0.1:'+server.address().port+(other?'/peer':'/api/skill-gateway'),{
   method:'POST',signal:AbortSignal.timeout(10000),body:JSON.stringify(body),
   headers:{'Content-Type':'application/json',origin:env.SKILL_ALLOWED_ORIGIN,
    accept:stream?'text/event-stream':'application/json',authorization:'Bearer '+token(role,sub,permissions,ids)},
  });
 async function check(body,paid){
  const prefix=body===course?(outbox||'course-ai'):'general-ai';
  const sub=body===review?'R001':'S001',id=sub+':'+body.id;
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.openai.com/v1/chat/completions');
  assert.equal(data.get(wallet),paid?'260000':'300000');
  assert.equal(data.has('skill:hold:'+sub),false);
  assert.equal(data.has(prefix+':lock:'+id),false);
  assert.equal(data.has(prefix+':receipt:'+id),paid);
  if(outbox)assert.equal(!!await db(['HGET',outbox,id]),paid);
  for(const list of ['skill:usage','skill:usage:'+sub])assert.equal(await db(['LLEN',list]),paid?1:0);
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
