import test from 'node:test';
import assert from 'node:assert/strict';
import {courseAIGateway} from '../src/course-ai-gateway.ts';
globalThis.location={href:'http://127.0.0.1:5175/'};
test('studio retries only a pre-execution account lock',async()=>{
 let calls=0;const original=globalThis.fetch;
 globalThis.fetch=async()=>++calls===1?Response.json({error:'当前账户已有对话任务，请稍后重试。'},{status:423}):Response.json({text:'完成'});
 try{assert.deepEqual(await courseAIGateway('course-ai-studio',{id:'test'}),{text:'完成'});assert.equal(calls,2)}
 finally{globalThis.fetch=original}
});
test('model failures are not retried',async()=>{
 let calls=0;const original=globalThis.fetch;
 globalThis.fetch=async()=>{calls++;return Response.json({error:'模型响应超时'},{status:502})};
 try{await assert.rejects(()=>courseAIGateway('course-ai-quiz',{id:'test'}),/模型响应超时/);assert.equal(calls,1)}
 finally{globalThis.fetch=original}
});


test('a 423 retry must recheck the Studio checkpoint and stop if it has changed',async()=>{
 let calls=0,checked=0;
 const original=globalThis.fetch;
 globalThis.fetch=async()=>{
  calls++;
  return calls===1?Response.json({error:'当前账户已有模型任务，请稍后重试。'},{status:423}):Response.json({text:'完成'});
 };
 try{
  const beforeSend=async()=>{
   assert.equal(calls,checked);
   if(++checked===2)throw Error('checkpoint changed');
  };
  await assert.rejects(courseAIGateway('course-ai-quiz',{id:'step'},undefined,{beforeSend}),/checkpoint changed/);
  assert.equal(calls,1);
  assert.equal(checked,2);
 }finally{globalThis.fetch=original}
});
