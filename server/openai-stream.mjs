import {EventSourceParserStream} from 'eventsource-parser/stream';
import {z} from 'zod';
import {parse as parsePartial} from 'partial-json';
import {sharedState} from './shared-state.mjs';
import {matchSafety} from '../src/safety-engine.mjs';
import {serverSafety} from './content-safety.mjs';

// Constrain references to the actual source IDs, while retaining the gateway's
// independent course validation before any debit or history write.
export function courseAnswerFormat(sourceIds){
 const ids=[...sourceIds];
 const source=ids.length?z.enum(ids):z.string();
 const evidence=z.array(z.strictObject({source,quote:z.string()}));
 const answer=z.strictObject({answer:z.string(),citations:ids.length?z.array(source):z.array(source).max(0),
  evidence:ids.length?evidence:evidence.max(0),
  insufficient:z.boolean(),basis:z.enum(['materials','general','mixed','out'])});
 const {$schema,...schema}=z.toJSONSchema(answer,{target:'draft-7'});
 return {type:'json_schema',json_schema:{name:'course_answer',strict:true,schema}};
}

const invalid=()=>Object.assign(Error('模型流式响应中断或数据不完整，本次不扣平台积分。'),{status:502});
const scope='对话输出';

// Keep wire errors (including parser errors containing raw provider data) private.
async function* events(response,signal){
 try{
  if(!response.ok||!/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type')||'')||!response.body){
   await response.body?.cancel();
   throw invalid();
  }
  let bytes=0;
  const limit=new TransformStream({transform(chunk,controller){
   bytes+=chunk.byteLength;
   if(bytes>32*1024*1024)throw invalid();
   controller.enqueue(chunk);
  }});
  const stream=response.body.pipeThrough(limit,{signal})
   .pipeThrough(new TextDecoderStream('utf-8',{fatal:true}))
   .pipeThrough(new EventSourceParserStream({onError:'terminate',maxBufferSize:1024*1024}));
  for await(const message of stream){
   signal?.throwIfAborted();
   if(message.event&&message.event!=='message')throw invalid();
   yield message.data;
  }
 }catch{
  signal?.throwIfAborted();
  throw invalid();
 }
}

function courseAnswer(text,final){
 const json=text.trim().replace(/^```(?:json)?\s*/i,'');
 if(json.startsWith('{')){
  try{
   // A partial answer can end with its own Markdown code fence.
   const value=final?JSON.parse(json.replace(/```$/,'')):parsePartial(json);
   if(Object.hasOwn(value,'answer')&&typeof value.answer==='string')return value.answer;
  }catch{/* A partial string or escape may not be readable yet. */}
 }
 if(final)throw invalid();
}

function preview({onDelta,course,env,key,coalesce}){
 // Output policies match normalized substrings across chunk boundaries. With
 // active filters, wait for the entire response before revealing anything.
 const safety=(sharedState(env)||env.CONTENT_SAFETY_DB)&&serverSafety(env);
 let defer=false;
 let sent='',next=0,resumeAt=0;
 return async (text,final=false)=>{
  // One conversation delta requires a new authorization transaction.
  // Forward the first readable fragment immediately. While storage catches
  // up, let the next frame carry the accumulated suffix. [DONE] always
  // revalidates the entire response, even when there is no suffix to emit.
  if(!final&&(!onDelta||defer||text.length<next||resumeAt&&performance.now()<resumeAt))return;
  // Bound repeated partial parsing on long replies, retaining first-token latency.
  next=text.length+1+Math.floor(text.length/1024);
  let visible=course?courseAnswer(text,final):text;
  if(visible===undefined||coalesce&&!final&&visible===sent)return;
  if(!final){
   // JSON escapes and UTF-16 surrogate pairs can span multiple content deltas.
   visible=visible.replace(/[\ud800-\udbff]$/,'');
  }
  if(!visible.startsWith(sent)||/[\u0000\ud800-\udfff]/u.test(visible))throw invalid();
  if(key&&(text.includes(key)||visible.includes(key)))throw invalid();
  if(safety){
   // Read at each potential emission. A new rule on another host must
   // immediately stop previews, including text split across stream frames.
   const {rules,policies}=await safety.read();
   if(!final&&policies[scope].enabled&&rules.some(r=>r.enabled&&r.scope===scope)){
    defer=true;
    return;
   }
   if(matchSafety(rules,policies,text,scope).blocked||course&&matchSafety(rules,policies,visible,scope).blocked)
    throw Object.assign(Error('内容未通过安全规则。'),{status:422});
  }
  if(key&&!final){
   // Hold back a possible credential prefix even if the next delta never arrives.
   for(let n=Math.min(visible.length,key.length-1);n>0;n--){
    if(visible.endsWith(key.slice(0,n))){visible=visible.slice(0,-n);break}
   }
  }
  if(visible.length>sent.length){
   await onDelta?.(visible.slice(sent.length));
   sent=visible;
   if(coalesce&&!final&&sent.trim())resumeAt=performance.now()+100;
  }
 };
}

function validUsage(usage){
 const {prompt_tokens:input,completion_tokens:output,total_tokens:total}=usage||{};
 return [input,output,input+output].every(n=>Number.isSafeInteger(n)&&n>=0)
  &&input+output>0&&(total===undefined||total===input+output);
}

// Only [DONE] after a normal stop and the include_usage trailer is billable.
// Network EOF, truncated JSON and provider errors never return a completion.
export async function readOpenAIStream(response,{onDelta,onUsage,course=false,env=process.env,key,signal,coalesce=false}={}){
 const emit=preview({onDelta,course,env,key,coalesce});
 let text='',stopped=false,usage,id,model,service_tier;
 for await(const data of events(response,signal)){
  if(data==='[DONE]'){
   if(!stopped||!usage||!text.trim())throw invalid();
   await emit(text,true);
   signal?.throwIfAborted();
   return {id,model,service_tier,usage,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:text}}]};
  }
  let chunk;
  try{chunk=JSON.parse(data)}catch{throw invalid()}
  if(usage||chunk?.error||!Array.isArray(chunk?.choices))throw invalid();
  id??=chunk.id;
  model??=chunk.model;
  service_tier??=chunk.service_tier;
  if((chunk.id!=null&&id!==chunk.id)||(chunk.model!=null&&model!==chunk.model))throw invalid();
  if(!chunk.choices.length){
   if(!stopped||!validUsage(chunk.usage))throw invalid();
   usage=chunk.usage;
   // Keep the supplier usage even if the terminal frame never arrives.
   // Only the return above authorizes settlement of this answer.
   onUsage?.({model,service_tier,usage});
   continue;
  }
  const choice=chunk.choices[0],delta=choice?.delta;
  if(stopped||chunk.usage!=null||chunk.choices.length!==1||!delta||typeof delta!=='object'||Array.isArray(delta)||
   (choice.index??0)!==0||delta.refusal||delta.tool_calls||delta.function_call||
   (delta.role!=null&&delta.role!=='assistant')||(choice.finish_reason!=null&&choice.finish_reason!=='stop'))throw invalid();
  if(delta.content!=null){
   if(typeof delta.content!=='string'||text.length+delta.content.length>100000)throw invalid();
   text+=delta.content;
   await emit(text);
  }
  stopped=choice.finish_reason==='stop';
 }
 throw invalid();
}
