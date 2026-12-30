import assert from 'node:assert/strict';
import {once} from 'node:events';
import {observeWire} from './p6-multi-wire.mjs';

process.on('disconnect',()=>process.exit(1));
const [{env,model,node,consumer}]=await once(process,'message');
assert.equal(consumer,true);
for(const address of [env.SKILL_REDIS_URL,model])assert.match(address,/^http:\/\/127\.0\.0\.1:\d+$/);
const send=globalThis.fetch;
globalThis.fetch=(input,options)=>{
 assert.equal(new URL(input).origin,env.SKILL_REDIS_URL);
 return send(input,{...options,redirect:'error'});
};
const samples=[],pending=[];
const {createConversationWorker}=await import('../server/conversation-worker.mjs');
const worker=await createConversationWorker({env,async fetcher(url,options){
 assert.equal(String(url),model+'/v1/chat/completions');
 const body=JSON.parse(options.body);
 assert.equal(body.model,'qwen-local');
 assert.equal(body.stream,true);
 assert.equal(body.stream_options.include_usage,true);
 const marker=/P6M\d{4}/.exec(body.messages.at(-1).content)?.[0];
 assert.ok(marker);
 const sample={marker,node,start:performance.timeOrigin+performance.now()};
 samples.push(sample);
 const response=await send(url,{...options,redirect:'error'});
 pending.push(observeWire(response.clone(),sample).catch(()=>{sample.failed=true}));
 return response;
}});
process.on('message',async command=>{
 if(command==='stop'){
  await worker.close();
  await Promise.all(pending);
  process.exit(0);
 }
 if(command==='samples'){
  await Promise.all(pending.splice(0));
  process.send({samples:samples.splice(0)});
 }
});
process.send({consumer:true});
