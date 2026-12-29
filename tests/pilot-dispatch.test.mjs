import assert from 'node:assert/strict';
import test from 'node:test';
import {gatewayAccounting,currentAIMeter,meterService,partialAccounting} from '../server/ai-accounting.mjs';
import {handleGrsai} from '../server/grsai-proxy.mjs';

const delivery={PILOT_DELIVERY_ID:'b'.repeat(64),TEACHING_DATABASE_URL:'postgresql://db.invalid/classroom'};
const actor={iss:'school',sub:'learner'};
test('restricted delivery never starts a new provider attempt, even if an operator changes the budget',async()=>{
 let queries=0,sent=0;
 const accounting=gatewayAccounting(delivery,async()=>{queries++;throw Error('unexpected database access')});
 const invoke=()=>{sent++;throw Error('unexpected provider access')};
 for(const action of ['course-ai-studio','memory','avatar-voice','provider-chat']){
  const oldAnswer={status:200,body:{replayed:true}};
  const result=await accounting.run(actor,{action,id:'previous'},async()=>oldAnswer,async wallet=>{
   // Receipt lookups and settlement recovery remain available without a new dispatch.
   const previous=await wallet(['GET','receipt']);
   await assert.rejects(currentAIMeter().start({model:'test'}),{status:403});
   await assert.rejects(meterService('test','test',invoke,{fetcher:invoke}),{status:403});
   assert.equal(partialAccounting().current(),undefined);
   return previous;
  });
  assert.equal(result,oldAnswer);
 }
 assert.equal(queries,0);
 assert.equal(sent,0);
 await accounting.close();
});

test('the separate client-funded proxy follows the same pilot policy',async()=>{
 const send=env=>handleGrsai(new Request('https://example.invalid/api/grsai',{method:'POST'}),{
  env,allowedOrigins:[],fetchImpl:()=>assert.fail('unexpected provider access')
 });
 assert.equal((await send(delivery)).status,403);
 assert.equal((await send({})).status,401);
});
