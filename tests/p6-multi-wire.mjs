import assert from 'node:assert/strict';
import {EventSourceParserStream} from 'eventsource-parser/stream';
import {parse as parsePartial} from 'partial-json';

// Observe a tee of the actual llama-server stream while the gateway reads
// the original stream. Neither the prompt nor the generated text is logged.
export async function observeWire(response,sample,now=()=>performance.timeOrigin+performance.now()){
 assert.equal(response.status,200);
 assert.match(response.headers.get('content-type')??'',/^text\/event-stream\b/i);
 const events=response.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true}))
  .pipeThrough(new EventSourceParserStream({onError:'terminate',maxBufferSize:1024*1024}));
 let reply='';
 for await(const {data} of events){
  const at=now();
  if(data==='[DONE]'){
   sample.done=at;
   assert.ok(sample.first&&sample.answer&&sample.input>0&&sample.output>0,'Incomplete stream');
   return;
  }
  const event=JSON.parse(data),content=event.choices?.[0]?.delta?.content;
  if(typeof content==='string'&&content){
   if(content.trim())sample.first??=at;
   reply+=content;
   if(!sample.answer){
    let partial;
    try{partial=parsePartial(reply)}catch{/* wait for split JSON */}
    if(typeof partial?.answer==='string'&&partial.answer.trim())sample.answer=at;
   }
  }
  // llama.cpp can attach measured prefill/decode times and cache hits to
  // the stop event. Leave unreported counters absent rather than inferring them.
  const timings=event.timings;
  if([timings?.prompt_ms,timings?.predicted_ms].every(ms=>Number.isFinite(ms)&&ms>=0)){
   sample.prefillMs=timings.prompt_ms;
   sample.decodeMs=timings.predicted_ms;
  }
  const cached=timings?.cache_n??event.usage?.prompt_tokens_details?.cached_tokens;
  if(Number.isSafeInteger(cached)&&cached>=0)sample.cached=cached;
  if(event.usage){
   sample.input=event.usage.prompt_tokens;
   sample.output=event.usage.completion_tokens;
  }
 }
 throw Error('Missing [DONE] on local model wire');
}

export function overlap(samples){
 const edges=samples.flatMap(({first,done})=>[[first,1],[done,-1]]).sort(([a,x],[b,y])=>a-b||x-y);
 let active=0,peak=0;
 for(const [,change] of edges){active+=change;peak=Math.max(peak,active)}
 return peak;
}
