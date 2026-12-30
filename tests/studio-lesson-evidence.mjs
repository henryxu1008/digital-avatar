import assert from 'node:assert/strict';
import {courseUsageUnits,studioRequest} from '../shared/studio-batch.mjs';
import {studioOutputTokens} from '../shared/studio-format.mjs';
import {hash} from './studio-document-replay.mjs';
import {estimateFromUsage} from './studio-usage-fixture.mjs';
import {config} from './studio-revision-cases.mjs';

// Verify the exact bytes dispatched by the metered gateway independently
// of the model's JSON and the user-visible teaching artifact.
export function lessonDispatch(plan,decode){
 const {model}=config;
 const messages=[{role:'system',content:decode.system},{role:'user',content:decode.input}];
 const body=JSON.stringify({model,messages,stream:false,service_tier:'default',
  max_completion_tokens:studioOutputTokens(plan.kind),response_format:decode.responseFormat});
 return {model,schema:'studio_lesson_deck',inputHash:hash(studioRequest(plan,[]).input),
  systemHash:hash(decode.system),promptHash:hash(body)};
}

export function lessonEvidence(events,plan,decode){
 assert.deepEqual(events.map(e=>e.stage),['dispatch','response','archive']);
 const [sent,received,archive]=events;
 assert.ok(events.every(e=>e.id==='teaching-deck'));
 const dispatch=lessonDispatch(plan,decode);
 for(const [k,v] of Object.entries(dispatch))assert.equal(sent[k],v,'Mismatched lesson '+k);
 assert.equal(received.model,sent.model);
 assert.equal(received.status,200);
 assert.equal(received.responseKind,'content');
 assert.ok(['stop','length'].includes(received.finish),'Unexpected completion reason');
 assert.ok(typeof received.text==='string'&&received.text.trim());
 assert.equal(received.hasUsage,true);
 const {usage,nanoUSD}=received;
 const {prompt_tokens:input,completion_tokens:output,total_tokens:total}=usage;
 assert.ok([input,output,total].every(n=>Number.isSafeInteger(n)&&n>0)&&input+output===total,'Invalid provider usage');
 // The fetcher records nanoUSD only for the confirmed, priced service tier.
 // Missing pricing metadata is unknown, never a zero-cost model call.
 let estimatedUSD=null;
 if(nanoUSD!==undefined){
  const cost=estimateFromUsage({model:received.model,usage,service_tier:'default'});
  assert.equal(nanoUSD,cost.estimatedNanoUSD);
  estimatedUSD=(nanoUSD/1e9).toFixed(9);
  assert.equal(archive.estimatedUSD,estimatedUSD,'The provider estimate differs from the archive');
 }
 const {state,attempts,confirmed,units}=archive;
 assert.ok(state==='completed'||state==='failed','Unresolved settlement');
 assert.equal(attempts,1);
 assert.equal(confirmed,state==='completed'?1:0);
 assert.equal(units,confirmed?courseUsageUnits(config,input,output):0,'Wallet mismatch');
 return {...dispatch,finish:received.finish,responseHash:hash(received.text),usage:structuredClone(usage),estimatedUSD,
  gateway:{state,attempts,confirmed,...(archive.error?{error:archive.error}:{})},
  testWallet:{units,points:units/10000,inputRate:config.inputRate,outputRate:config.outputRate}};
}
