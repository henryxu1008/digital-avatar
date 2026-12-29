import assert from 'node:assert/strict';
const model='gpt-5.4-mini-2026-03-17';
const count=n=>Number.isSafeInteger(n)&&n>=0;

// Independent check against the pinned standard text price, not TokenLens.
// https://developers.openai.com/api/docs/models/gpt-5.4-mini
export function estimateFromUsage(data){
 const u=data.usage,input=u.prompt_tokens,output=u.completion_tokens;
 const cached=u.prompt_tokens_details?.cached_tokens,reasoning=u.completion_tokens_details?.reasoning_tokens;
 assert.equal(data.model,model);
 assert.equal(data.service_tier,'default');
 assert.ok([input,output,cached,reasoning].every(count)&&input>0&&output>0&&cached<=input&&reasoning<=output);
 assert.equal(input+output,u.total_tokens);
 return {input,output,cached,reasoning,estimatedNanoUSD:(input-cached)*750+cached*75+output*4500};
}
