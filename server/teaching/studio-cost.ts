import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {getTokenCosts} from '@tokenlens/helpers/context';
import type {StudioCard,StudioQuestion,StudioPlan} from '../../shared/studio-batch.mjs';
import {screenStudioItem} from '../../shared/studio-quality.mjs';
import {fail} from './context.ts';

type Call={provider:string;model:string;phase:'generation'|'repair'|'review'|'continuation'};
type Observation={
 outcome:'received'|'network'|'http-error'|'invalid-response';
 status?:number;model?:string;tier?:string;input?:number;output?:number;cached?:number;reasoning?:number;
};
type Item=StudioQuestion|StudioCard;
type Scope={iss:string;batchKey:string;plan:StudioPlan;step:number};
type Price={
 input:number|null;output:number|null;cached:number|null;reasoning:number|null;
 pricing:'unknown'|'unpriced'|'local'|'estimated';version?:string;nanoUSD?:number;
};

// Pinned standard text rates in USD / million tokens, not student credits.
// https://developers.openai.com/api/docs/models/gpt-5.4-mini
const snapshot='gpt-5.4-mini-2026-03-17';
// https://developers.openai.com/api/docs/models/gpt-5.4
const judge='gpt-5.4-2026-03-05';
const catalog={openai:{id:'openai',models:{
 [snapshot]:{id:snapshot,name:snapshot,cost:{input:0.75,cache_read:0.075,output:4.5}},
 [judge]:{id:judge,name:judge,cost:{input:2.5,cache_read:0.25,output:15}}
}}};
const count=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0;
export function studioPrice(call:Pick<Call,'provider'|'model'>,r:Observation):Price{
 const {input,output,cached,reasoning}=r;
 if(!count(input)||!count(output)||input+output===0)
  return {input:null,output:null,cached:null,reasoning:null,pricing:'unknown'};
 const tokens={input,output,cached:count(cached)&&cached<=input?cached:null,
  reasoning:count(reasoning)&&reasoning<=output?reasoning:null};
 if(['local-compatible','ollama'].includes(call.provider))return {...tokens,pricing:'local'};
 // Never guess the price of a lookalike model on a different endpoint,
 // a different serving tier, an unknown snapshot or a missing cache count.
 const rate=call.model===judge&&r.model===judge&&input<=272000?judge:
  ([snapshot,'gpt-5.4-mini'].includes(call.model)&&r.model===snapshot?snapshot:null);
 if(call.provider==='openai'&&rate&&r.tier==='default'&&tokens.cached!==null){
  // Chat Completions includes cache hits in input and reasoning in output.
  // TokenLens charges cache reads separately. Never add reasoning twice.
  const cost=getTokenCosts('openai:'+rate,
   {input:input-tokens.cached,output,cacheReads:tokens.cached,total:input+output},catalog);
  if(cost.totalUSD!==undefined){
   const nanoUSD=Math.round(cost.totalUSD*1e9);
   if(count(nanoUSD))return {...tokens,pricing:'estimated',nanoUSD,version:rate+'/standard-text-v1'};
  }
 }
 return {...tokens,pricing:'unpriced'};
}

// The same pool can reconnect to a restored database. Check both the
// installed migration and the active constraints before advertising support.
export async function studioDocumentsReady(pool:Pool){
 const result=await pool.query(`SELECT 1 FROM pg_constraint
  WHERE conrelid=to_regclass('teaching.studio_provider_calls') AND contype='c' AND convalidated
   AND conname IN ('studio_provider_calls_document_kind_check','studio_provider_calls_document_phase_check')
   AND EXISTS (SELECT 1 FROM pg_index WHERE indrelid=conrelid AND indisvalid AND indisunique
    AND indexrelid=to_regclass('teaching.studio_provider_calls_single_phase'))
   AND EXISTS (SELECT 1 FROM teaching.migrations WHERE filename='020_studio_documents.sql')`);
 return result.rowCount===2;
}

// Only the in-process queue worker creates a meter. A retry gets a new
// invocation; a receipt lookup, lease check or wallet deferral gets no row.
export function studioMeter(pool:Pool,scope:Scope,previous:Item[],id=randomUUID()){
 const {iss,batchKey,plan,step}=scope;
 let current:(Call&{callId:string})|undefined;
 // Each continuation has its own supplier record. Validation and billing
 // only happen once, for the document assembled from all received parts.
 const awaitingValidation:string[]=[];
 async function start(call:Call){
  const callId=randomUUID();
  try{
   await pool.query(`INSERT INTO teaching.studio_provider_calls
    (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
   [callId,id,iss,batchKey,plan.courseId,plan.modelId,plan.revision,plan.kind,step,call.phase,call.provider,call.model]);
  }catch{
   fail(503,'供应商调用记录不可用，本次请求未发出。');
  }
  current={...call,callId};
  return callId;
 }
 async function observe(r:Observation){
  if(!current)throw Error('Missing Studio dispatch');
  const price=studioPrice(current,r);
  const outcome=r.outcome==='received'&&price.pricing==='unknown'?'invalid-response':r.outcome;
  const result=await pool.query(`UPDATE teaching.studio_provider_calls SET
   responded_at=clock_timestamp(),outcome=$2,http_status=$3,input_tokens=$4,output_tokens=$5,
   cached_tokens=$6,reasoning_tokens=$7,pricing=$8,price_version=$9,cost_nano_usd=$10
   WHERE call_id=$1 AND outcome='dispatched'`,
  [current.callId,outcome,r.status,price.input,price.output,price.cached,price.reasoning,price.pricing,price.version,price.nanoUSD]);
  if(result.rowCount!==1)throw Error('Studio observation missing');
  if(outcome==='received')awaitingValidation.push(current.callId);
 }
 async function verdict(passed:boolean,issues:string[]){
  if(!awaitingValidation.length)return;
  // A storage failure must leave the observation pending, not fall into
  // the gateway's error path and report a fabricated quality rejection.
  const ids=awaitingValidation.splice(0);
  const result=await pool.query(`UPDATE teaching.studio_provider_calls SET outcome=$2,issues=$3
   WHERE call_id=ANY($1::uuid[]) AND outcome='received'`,[ids,passed?'validated':'rejected',issues]);
  if(result.rowCount!==ids.length)throw Error('Studio verdict missing');
 }
 async function decide(item?:Item,reason='content',review?:string){
  const issues=item?screenStudioItem(item,previous,plan.sources).issues as string[]:[reason];
  if(item&&review&&review!=='pass')issues.push(review);
  await verdict(!!item,issues);
 }
 // Independent lifecycle: observing the judge must not overwrite the
 // generation's pending verdict, even on malformed or missing responses.
 function reviewer():{start:typeof start;observe:typeof observe;verdict:typeof verdict}{
  const other=studioMeter(pool,scope,previous,id);
  return {start:other.start,observe:other.observe,verdict:other.verdict};
 }
 return {id,start,observe,decide,verdict,reviewer};
}

// A Redis response can be lost after commit. The private marker in the
// recovered receipt binds both generation and repair to that exact charge.
export async function confirmStudioCalls(pool:Pool,scope:Scope,id:string){
 await pool.query(`UPDATE teaching.studio_provider_calls SET receipt_confirmed=true
  WHERE iss=$1 AND batch_key=$2 AND step=$3 AND invocation_id=$4 AND NOT receipt_confirmed
   AND outcome IN ('validated','rejected')`,[scope.iss,scope.batchKey,scope.step,id]);
}
