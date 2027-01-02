import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {getTokenCosts} from '@tokenlens/helpers/context';
import {isDocumentPlan,isCardDeckPlan,type StudioCard,type StudioQuestion,type StudioPlan} from '../../shared/studio-batch.mjs';
import {screenStudioItem} from '../../shared/studio-quality.mjs';
import {fail,TeachingError} from './context.ts';
import {accountKey,admitCall,LimitExceeded} from './ai-limits.ts';
import {inTransaction,studioDocumentsReady} from './db.ts';
import {studioCardDecksReady} from './studio-upgrade.ts';
export {studioDocumentsReady};

export async function requireDocumentLedger(db:Pool|PoolClient,layered=false){
 if(!await studioDocumentsReady(db,layered))fail(503,'导图和课件后台生成需要先升级教学数据库。');
}

type Call={provider:string;model:string;phase:'generation'|'repair'|'review'|'continuation';
 payloadBytes?:number;maxOutputTokens?:number;timeoutMs?:number;projectId?:string};
type Observation={
 service?:boolean;requestId?:string;
 outcome:'received'|'network'|'http-error'|'invalid-response';
 status?:number;model?:string;tier?:string;input?:number;output?:number;cached?:number;reasoning?:number;
};
type Item=StudioQuestion|StudioCard;
type Scope={iss:string;batchKey:string;plan:StudioPlan;step:number;sub?:string};
type Dispatch={iss:string;batchKey:string;step:number;sub?:string;channel:string;kind:string;
 courseId?:number;modelId?:number;revision?:number;documentCall?:boolean;cardDeckCall?:boolean;layered?:boolean;grounded?:boolean;privateVoicePreview?:boolean};

type Price={
 input:number|null;output:number|null;cached:number|null;reasoning:number|null;
 pricing:'unknown'|'unpriced'|'local'|'estimated';version?:string;nanoUSD?:number;
};

// Pinned standard text rates in USD / million tokens, not student credits.
// https://developers.openai.com/api/docs/models/gpt-5.4-mini
const snapshot='gpt-5.4-mini-2026-03-17';
// https://developers.openai.com/api/docs/models/gpt-5.4
const judge='gpt-5.4-2026-03-05';
// Only this catalog can price standard service. Pin the matching wire
// requests to that tier before computing their size and reserving money.
export function standardTextModel(model:string){
 return model==='gpt-5.4-mini'?snapshot:model===snapshot||model===judge?model:undefined;
}
export function standardTextVersion(snapshot:string){
 return snapshot+'/standard-text-v1';
}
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
 const requested=standardTextModel(call.model);
 const rate=requested===r.model&&(requested!==judge||input<=272000)?requested:null;
 if(call.provider==='openai'&&rate&&r.tier==='default'&&tokens.cached!==null){
  // Chat Completions includes cache hits in input and reasoning in output.
  // TokenLens charges cache reads separately. Never add reasoning twice.
  const cost=getTokenCosts('openai:'+rate,
   {input:input-tokens.cached,output,cacheReads:tokens.cached,total:input+output},catalog);
  if(cost.totalUSD!==undefined){
   const nanoUSD=Math.round(cost.totalUSD*1e9);
   if(count(nanoUSD))return {...tokens,pricing:'estimated',nanoUSD,version:standardTextVersion(rate)};
  }
 }
 return {...tokens,pricing:'unpriced'};
}

// Estimate a conservative dispatch hold from the serialized text request
// (one token per byte plus framing), without cache discounts. The original
// price snapshot is used for both reservation and actual reported usage.
export function reservePrice(call:Call){
 if(['local-compatible','ollama'].includes(call.provider))return 0;
 if(!count(call.payloadBytes)||!count(call.maxOutputTokens)||!call.maxOutputTokens)return;
 return studioPrice(call,{outcome:'received',model:standardTextModel(call.model),
  tier:'default',input:call.payloadBytes+1024,output:call.maxOutputTokens,cached:0}).nanoUSD;
}

// Cheap read-only check for an incoming voice retry, and the same check
// inside the transaction immediately preceding a new recorded dispatch.
export async function requireVoiceDispatchAvailable(db:Pool|PoolClient,iss:string,batchKey:string,privateVoicePreview=false){
 try{
  if((await db.query(`SELECT 1 FROM teaching.studio_provider_calls
   WHERE iss=$1 AND batch_key=$2 AND channel='voice'
    AND (private_voice_preview OR $3::boolean) LIMIT 1`,[iss,batchKey,privateVoicePreview])).rowCount)
   fail(409,'原私人试听调用记录待核对，请勿重复发起。');
 }catch(error){
  if(error instanceof TeachingError)throw error;
  fail(503,'供应商调用记录不可用，本次请求未发出。');
 }
}

export function providerMeter(pool:Pool,scope:Dispatch,id:string,ordinal:number){
 const {iss,batchKey,step,channel,courseId}=scope;
 const account=scope.sub?accountKey(iss,scope.sub):undefined;
 let current:(Call&{callId:string})|undefined;
 async function start(call:Call){
  const callId=randomUUID(),reserve=reservePrice(call);
  const lease=(count(call.timeoutMs)?call.timeoutMs:90000)+15000;
  try{
   await inTransaction(pool,async client=>{
    if(scope.grounded){
     // A disconnected supplier can have accepted a paid request even when
     // no Redis receipt exists. Fence the outbound attempt itself, including
     // a replacement worker racing a process whose BullMQ lease just expired.
     await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [JSON.stringify(['studio-dispatch',iss,batchKey,step])]);
     const uncertain=await client.query(`SELECT 1 FROM teaching.studio_provider_calls
      WHERE iss=$1 AND batch_key=$2 AND step=$3 AND channel='studio' AND phase<>'review'
       AND invocation_id<>$4 AND (receipt_confirmed OR outcome<>'rejected') LIMIT 1`,[iss,batchKey,step,id]);
     if(uncertain.rowCount)fail(409,'原供应商请求尚未核清，请核对原回执和用量，不能再次派发。');
    }
    if(channel==='voice'){
     // All avatar voice actions share a wallet receipt namespace. Persist
     // private intent on the original dispatch before contacting the provider;
     // a retry cannot drop the guard by changing its action or opt-in flag.
     await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [JSON.stringify(['avatar-voice-dispatch',iss,batchKey])]);
     await requireVoiceDispatchAvailable(client,iss,batchKey,scope.privateVoicePreview);
    }
    // A queued job may outlive a restore. Recheck each paid attempt, including
    // continuations, without blocking read-only receipt recovery.
    if(scope.cardDeckCall&&(call.phase!=='generation'||!await studioCardDecksReady(client)))fail(503,'知识卡片结算服务未就绪。');
    if(scope.documentCall){
     if(call.phase==='repair'&&!scope.layered)fail(503,'只有分层讲解步骤可以自动修复。');
     await requireDocumentLedger(client,scope.layered);
    }
    await admitCall(client,{iss,accountKey:account,courseId,provider:call.provider,model:call.model,
     reserveNanoUSD:reserve,projectId:call.projectId});
    if((await client.query(`SELECT 1 FROM teaching.ai_settlements
     WHERE iss=$1 AND request_key=$2 AND step=$3 AND state<>'declined' LIMIT 1`,[iss,batchKey,step])).rowCount)
     fail(409,'原请求已有结算记录，请核对回执。');
    await client.query(`INSERT INTO teaching.studio_provider_calls
     (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,
      channel,account_key,ordinal,reserve_nano_usd,lease_until,provider_project_id${channel==='voice'?',private_voice_preview':''})
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,clock_timestamp()+$17*interval '1 millisecond',$18${channel==='voice'?',$19':''})`,
    [callId,id,iss,batchKey,courseId,scope.modelId,scope.revision,scope.kind,step,call.phase,call.provider,
     call.model,channel,account,ordinal,reserve,lease,call.projectId,...(channel==='voice'?[scope.privateVoicePreview===true]:[])]);
   });
  }catch(error){
   if(error instanceof TeachingError){
    if(error instanceof LimitExceeded)await pool.query('INSERT INTO teaching.ai_denials(iss,reason) VALUES ($1,$2)',[iss,error.reason])
     .catch(()=>console.error('AI admission audit unavailable'));
    throw error;
   }
   fail(503,'供应商调用记录不可用，本次请求未发出。');
  }
  current={...call,callId};
  return callId;
 }
 async function observe(r:Observation){
  if(!current)throw Error('Missing Studio dispatch');
  const price=studioPrice(current,r);
  const outcome=r.outcome==='received'&&!r.service&&price.pricing==='unknown'?'invalid-response':r.outcome;
  const result=await pool.query(`UPDATE teaching.studio_provider_calls SET
   responded_at=clock_timestamp(),outcome=$2,http_status=$3,input_tokens=$4,output_tokens=$5,
   cached_tokens=$6,reasoning_tokens=$7,pricing=$8,price_version=$9,cost_nano_usd=$10,provider_request_id=$11
   WHERE call_id=$1 AND outcome='dispatched'`,
  [current.callId,outcome,r.status,price.input,price.output,price.cached,price.reasoning,price.pricing,price.version,price.nanoUSD,r.requestId]);
  if(result.rowCount!==1)throw Error('Studio observation missing');
  return outcome;
 }
 return {start,observe,get callId(){return current?.callId}};
}

// Studio additionally records item-level validation and reviewer findings.
export function studioMeter(pool:Pool,scope:Scope,previous:Item[],id=randomUUID()){
 const {plan}=scope;
 const dispatch={...scope,channel:'studio',kind:plan.kind,documentCall:isDocumentPlan(plan),cardDeckCall:isCardDeckPlan(plan),courseId:plan.courseId,
  modelId:plan.modelId,revision:plan.revision,layered:plan.document?.layered===1,grounded:!!plan.grounding||isCardDeckPlan(plan)};
 let ordinal=1,meter=providerMeter(pool,dispatch,id,ordinal);
 const awaitingValidation:string[]=[];
 // Continuations are separate supplier calls. Only the assembled document
 // can be validated, and the entire invocation still has one wallet receipt.
 function start(call:Call){
  if(call.phase==='continuation')meter=providerMeter(pool,dispatch,id,++ordinal);
  return meter.start(call);
 }
 async function observe(r:Observation){
  if(await meter.observe(r)==='received'&&meter.callId)awaitingValidation.push(meter.callId);
 }
 // Only the transport wrapper knows whether its send() was ever entered.
 // Releasing an undispatched reservation never invents supplier usage.
 async function notSent(){
  const result=await pool.query(`UPDATE teaching.studio_provider_calls SET outcome='rejected',responded_at=clock_timestamp(),
   pricing='estimated',price_version='not-dispatched-v1',cost_nano_usd=0,issues=ARRAY['not-dispatched']
   WHERE call_id=$1 AND outcome='dispatched'`,[meter.callId]);
  if(result.rowCount!==1)throw Error('Studio preflight journal missing');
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
 return {id,start,observe,notSent,decide,verdict,reviewer,billing:{pool,iss:scope.iss,requestKey:scope.batchKey,step:scope.step,id}};
}

export {confirmStudioCalls} from './ai-settlements.ts';
