import test from 'node:test';
import assert from 'node:assert/strict';
import {serverSafety} from '../server/content-safety.mjs';
import {readOpenAIStream} from '../server/openai-stream.mjs';

const headers={'Content-Type':'text/event-stream; charset=utf-8'};
const response=body=>new Response(body,{headers});
const frame=value=>'data: '+JSON.stringify({id:'chatcmpl-1',model:'gpt-test',service_tier:'default',...value})+'\r\n\r\n';
const choice=(delta,finish_reason=null)=>frame({choices:[{index:0,delta,finish_reason}],usage:null});
const content=text=>choice({content:text});
const usage={prompt_tokens:8,completion_tokens:3,total_tokens:11,completion_tokens_details:{reasoning_tokens:1}};
const stop=choice({},'stop'),bill=frame({choices:[],usage}),done='data: [DONE]\r\n\r\n',end=stop+bill+done;
const invalid=e=>e.status===502&&!e.message.includes('SECRET');

test('stream decodes fragmented SSE and UTF-8, awaits deltas, and returns actual model and usage',async()=>{
 const bytes=new TextEncoder().encode(': ping\r\n\r\n'+choice({role:'assistant',content:''})+content('你')+content('好🌍')+end);
 let i=0;
 const body=new ReadableStream({pull(c){if(i===bytes.length)c.close();else c.enqueue(bytes.subarray(i,++i))}});
 const deltas=[];
 const result=await readOpenAIStream(response(body),{onDelta:async value=>{
  await new Promise(resolve=>setImmediate(resolve));
  deltas.push(value);
 }});
 assert.deepEqual(deltas,['你','好🌍']);
 assert.deepEqual(result,{id:'chatcmpl-1',model:'gpt-test',service_tier:'default',usage,
  choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'你好🌍'}}]});
});

test('course preview exposes only the root answer across JSON escapes and surrogate splits',async()=>{
 const raw='```json\n{"meta":{"answer":"SECRET"},"citations":["SECRET"],"answer":"讲\\n\\\"解\\\"\\ud83d\\ude80完","insufficient":false}\n```';
 const deltas=[];
 const result=await readOpenAIStream(response([...raw].map(content).join('')+end),
  {course:true,onDelta:value=>deltas.push(value)});
 assert.equal(result.choices[0].message.content,raw);
 assert.ok(deltas.length>1);
 assert.ok(deltas.every(v=>v.isWellFormed()));
 assert.equal(deltas.join(''),'讲\n"解"🚀完');
 for(const malformed of ['SECRET','{"answer":"未完','{"answer":["SECRET"]}','{"__proto__":{"answer":"SECRET"}}']){
  const seen=[];
  await assert.rejects(readOpenAIStream(response(content(malformed)+end),{course:true,onDelta:v=>seen.push(v)}),invalid);
  assert.ok(!seen.join('').includes('SECRET'));
 }
});

test('Markdown fences inside an answer survive incremental parsing',async()=>{
 const answer='示例\n```ts\nconsole.log("hi")\n```\n结语';
 const raw=JSON.stringify({answer});
 const deltas=[];
 await readOpenAIStream(response([...raw].map(content).join('')+end),{course:true,onDelta:v=>deltas.push(v)});
 assert.equal(deltas.join(''),answer);
});

test('partial answers require stop, usage and [DONE] before settlement',async()=>{
 const prefix=content('回答');
 for(const tail of [
  '',stop,stop+bill,stop+bill+'data: [DONE]',done,bill+done,stop+done,stop+bill+bill+done,
  stop+content('重放')+bill+done,choice({},'length')+bill+done,choice({},'content_filter')+bill+done,
  choice({refusal:'SECRET'})+end,frame({choices:[{delta:{},index:1}]})+end,
  frame({id:'another',choices:[{delta:{}}]})+end,frame({error:{message:'SECRET'}})+end,
  'event: error\ndata: SECRET\n\n'+end,'data: {SECRET\n\n'+end,
 ])await assert.rejects(readOpenAIStream(response(prefix+tail)),invalid);
 for(const patch of [{prompt_tokens:-1},{completion_tokens:'3'},{total_tokens:999},{prompt_tokens:0,completion_tokens:0,total_tokens:0}]){
  const bad=frame({choices:[],usage:{...usage,...patch}});
  await assert.rejects(readOpenAIStream(response(prefix+stop+bad+done)),invalid);
 }
});

test('a valid usage trailer is reported once even when the answer cannot settle',async()=>{
 for(const [suffix,complete] of [[done,true],['',false],[bill+done,false],['data: {SECRET\n\n',false]]){
  const observations=[];
  const read=readOpenAIStream(response(content('SECRET')+stop+bill+suffix),{onUsage:row=>observations.push(row)});
  if(complete)await read;
  else await assert.rejects(read,invalid);
  assert.deepEqual(observations,[{model:'gpt-test',service_tier:'default',usage}]);
 }
 const observations=[];
 for(const trailer of [bill+done,stop+frame({choices:[],usage:{...usage,total_tokens:999}})+done]){
  await assert.rejects(readOpenAIStream(response(content('SECRET')+trailer),{onUsage:row=>observations.push(row)}),invalid);
 }
 assert.deepEqual(observations,[]);
});

test('cancellation after the usage trailer retains the usage and prevents completion',async()=>{
 const ac=new AbortController(),observations=[];
 const read=readOpenAIStream(response(content('回答')+end),{
  signal:ac.signal,onUsage:row=>{observations.push(row);ac.abort()},
 });
 await assert.rejects(read,{name:'AbortError'});
 assert.deepEqual(observations,[{model:'gpt-test',service_tier:'default',usage}]);
});

test('malformed UTF-8, unexpected MIME and oversized content or pending SSE are rejected',async()=>{
 for(const res of [
  response(Uint8Array.of(0xfd)),new Response(content('答')+end),
  response(content('a'.repeat(100001))+end),response('data: '+'a'.repeat(1024*1024+1)),
  response(content('\ud800')+end),
 ])await assert.rejects(readOpenAIStream(res),invalid);
});

test('aborting an open stream after a preview cancels the upstream body',async()=>{
 const ac=new AbortController(),deltas=[];
 let cancelled=false;
 const body=new ReadableStream({
  start(c){c.enqueue(new TextEncoder().encode(content('片段')))},
  cancel(){cancelled=true},
 });
 await assert.rejects(readOpenAIStream(response(body),{
  signal:ac.signal,onDelta:v=>{deltas.push(v);ac.abort()},
 }),{name:'AbortError'});
 assert.deepEqual(deltas,['片段']);
 assert.equal(cancelled,true);
});

test('key fragments and filtered output are withheld even across escaped course deltas',async()=>{
 const env={CONTENT_SAFETY_DB:':memory:'},safety=serverSafety(env),deltas=[];
 const onDelta=v=>deltas.push(v);
 try{
  await assert.rejects(readOpenAIStream(response(content('sk-')+content('SECRET')+end),{onDelta,key:'sk-SECRET'}),invalid);
  const initial=safety.read();
  safety.save({sub:'admin'},{expectedVersion:initial.version,policies:initial.policies,
   rules:[{id:'r1',term:'禁止',scope:'对话输出',level:'高',enabled:true,updatedAt:new Date().toISOString()}]});
  await assert.rejects(readOpenAIStream(response(content('前半禁')+content('止')+end),{env,onDelta}),{status:422});
  await assert.rejects(readOpenAIStream(response(content('{"answer":"前半禁')+content('\\u6b62"}')+end),
   {env,course:true,onDelta}),{status:422});
  assert.deepEqual(deltas,[]);
  await readOpenAIStream(response(content('允')+content('许')+end),{env,onDelta});
  assert.deepEqual(deltas,['允许']);
 }finally{safety.close()}
});
