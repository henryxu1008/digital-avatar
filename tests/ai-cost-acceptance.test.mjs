import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyCost,estimateFromUsage,singleDispatch} from './ai-cost-fixture.mjs';
import {studioPrice,reservePrice} from '../server/teaching/studio-cost.ts';

const sample={model:'gpt-5.4-mini-2026-03-17',service_tier:'default',
 choices:[{message:{content:JSON.stringify({answer:'采用早停。',citations:['D1'],insufficient:false})},finish_reason:'stop'}],
 usage:{prompt_tokens:400,prompt_tokens_details:{cached_tokens:100},completion_tokens:50,
  completion_tokens_details:{reasoning_tokens:20},total_tokens:450}};

test('cost check reconciles an interrupted settlement and releases the difference on all three limits',async t=>{
 const proof=[];
 let outgoing;
 await verifyCost(t,async(url,{method,redirect,body,headers})=>{
  outgoing={url,options:{method,redirect,body,headers}};
  return Response.json(sample);
 },event=>proof.push(event));
 assert.deepEqual(proof.map(x=>x.stage),['reserved','response','lost','confirmed']);
 assert.equal(proof.at(-1).estimatedNanoUSD,457500);
 assert.equal(proof.at(-1).points,1);
 assert.equal(proof.at(-1).invoiceNanoUSD,null);
 const {url,options}=outgoing,body=JSON.parse(options.body);
 let sent=0;
 const send=singleDispatch(async()=>{sent++;throw Error('transport interrupted')});
 for(const change of [{max_completion_tokens:4097},{service_tier:'priority'},{model:'other'},{n:2},
  {messages:[{...body.messages[0],content:'x'.repeat(8192)},body.messages[1]]}]){
  await assert.rejects(send(url,{...options,body:JSON.stringify({...body,...change})},async()=>{}));
 }
 assert.equal(sent,0);
 await assert.rejects(send(url,options,async()=>{}),/transport interrupted/);
 await assert.rejects(send(url,options,async()=>{}),/Second supplier dispatch/);
 assert.equal(sent,1);
});

test('the measured standard text sample reconciles independently without replaying the paid request',()=>{
 // Aggregate counters only. No prompt, response content or external identifiers.
 const call={model:sample.model,provider:'openai',payloadBytes:1702,maxOutputTokens:4096};
 const usage=estimateFromUsage({...sample,usage:{prompt_tokens:369,completion_tokens:40,total_tokens:409,
  prompt_tokens_details:{cached_tokens:0},completion_tokens_details:{reasoning_tokens:0}}});
 assert.equal(usage.estimatedNanoUSD,456750);
 assert.equal(reservePrice(call),20476500);
 const observed={...usage,model:call.model,tier:'default',outcome:'received'};
 assert.equal(studioPrice(call,observed).nanoUSD,usage.estimatedNanoUSD);
 assert.equal(studioPrice(call,{...observed,tier:'priority'}).pricing,'unpriced');
 assert.equal(reservePrice(call)-usage.estimatedNanoUSD,20019750);
});

test('acceptance refuses tier drift, missing cache counts and unapproved transports without spending',async()=>{
 for(const changed of [{service_tier:'priority'},{model:'other'},{usage:{...sample.usage,total_tokens:449}},
  {usage:{...sample.usage,prompt_tokens_details:{}}}])assert.throws(()=>estimateFromUsage({...sample,...changed}));
 const endpoint='https://api.openai.com/v1/chat/completions';
 let sent=0;
 const send=singleDispatch(async()=>sent++);
 const options={method:'POST',redirect:'error',body:JSON.stringify({model:sample.model,service_tier:'auto',
  max_completion_tokens:4096,messages:[],stream:false})};
 await assert.rejects(send(endpoint,options));
 await assert.rejects(send('https://example.invalid',options));
 await assert.rejects(send(endpoint,{...options,redirect:'follow'}));
 assert.equal(sent,0);
});
