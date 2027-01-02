import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {z} from 'zod';
import {fail} from './teaching/context.ts';
import {restrictedDelivery} from './deployment-config.mjs';
import {providerMeter,requireVoiceDispatchAvailable} from './teaching/studio-cost.ts';
import {prepareSettlement,finishSettlement} from './teaching/ai-settlements.ts';

// The authenticated gateway owns the context. Each HTTP attempt gets its
// own observer, including parallel memory embeddings under one request.
const accounting=new AsyncLocalStorage();
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const schoolProbeKey=(iss,sub,id)=>digest([iss,sub,'probe','school-routing:'+id]);
function channel(action){
 if(action?.startsWith('course-ai-'))return 'course';
 if(action==='provider-chat')return 'provider';
 if(action==='provider-trial'||action==='provider-trial-status')return 'probe';
 if(action==='memory')return 'memory';
 if(action==='managed-qwen-speech')return 'speech';
 if(action==='avatar-voice')return 'voice';
 if(action==='managed-bailian-media')return 'media';
 if(action==='test')return 'probe';
 if(action?.endsWith('-chat'))return 'chat';
 return 'skill';
}
export function currentAIMeter(){
 const context=accounting.getStore();
 if(!context)return;
 const ordinal=context.restricted?0:++context.attempts;
 let meter;
 return {
  async start(call){
   if(context.restricted)fail(403,'受限试点未开放模型调用。');
   const pool=await context.pool();
   meter=providerMeter(pool,context.scope,context.id,ordinal);
   return meter.start(call);
  },
  observe:result=>meter.observe(result)
 };
}

const partialReference=z.strictObject({invocationId:z.uuidv4(),ordinal:z.int32().positive()});

// Only a server-side partial carries this reference. Scope comes from the
// authenticated request, never from the client's continuation parameters.
export function partialAccounting(){
 const context=accounting.getStore();
 return {
  current(){
   if(context?.attempts)return {invocationId:context.id,ordinal:context.attempts};
  },
  retain(reference){
   if(context)context.savedThrough=reference?.ordinal??0;
  },
  async restore(reference){
   // Legacy partials have no ledger. Never synthesize a provider attempt.
   if(reference===undefined)return;
   if(!context||context.attempts||!partialReference.safeParse(reference).success)
    fail(409,'无法核对已保存的回复，请先核对原请求用量。');
   const {iss,batchKey,channel}=context.scope;
   const {invocationId,ordinal}=reference;
   // A failed continuation can occupy an ordinal beyond the last saved
   // text. Continue after that attempt while retaining the original prefix.
   const {rows}=await (await context.pool()).query(`SELECT max(ordinal) AS ordinal
    FROM teaching.studio_provider_calls
    WHERE invocation_id=$1 AND iss=$2 AND batch_key=$3 AND channel=$4
     AND NOT EXISTS (SELECT 1 FROM teaching.ai_settlements
      WHERE iss=$2 AND request_key=$3 AND state IN ('pending','confirmed','mismatch'))
    HAVING bool_or(ordinal=$5 AND outcome='received') AND NOT bool_or(receipt_confirmed)`,
   [invocationId,iss,batchKey,channel,ordinal]);
   if(!rows.length)fail(409,'原回复的用量或结算状态待核对，请勿重复发起。');
   context.id=invocationId;
   context.attempts=rows[0].ordinal;
   context.savedThrough=ordinal;
  }
 };
}

export const mediaJobSeconds=1200;
export function mediaInvocation(){return accounting.getStore()?.id}

// Record the transport result before the media adapter translates errors.
// Only the task status is needed from the poll. Never log the provider body.
function mediaTransport(fetcher,poll=false){
 const observation={outcome:'network'};
 let taskStatus;
 async function request(...args){
  observation.status=undefined;
  observation.outcome='network';
  const response=await fetcher(...args);
  observation.status=response.status;
  observation.outcome=response.ok?'invalid-response':'http-error';
  if(!poll||!response.ok)return response;
  poll=false;
  return {ok:true,status:response.status,async json(){
   const body=await response.json();
   taskStatus=body?.output?.task_status;
   return body;
  }};
 }
 return {request,observation,get taskStatus(){return taskStatus}};
}

// A poll restores only the server-saved dispatch. A transient transport
// failure says nothing about completion, so leave the original lease intact.
export function mediaPoll(invocation,fetcher){
 const context=accounting.getStore(),transport=mediaTransport(fetcher,true);
 // Legacy jobs without a dispatch keep their original wallet path.
 if(invocation!==undefined&&(!context||!z.uuidv4().safeParse(invocation).success))
  fail(409,'无法核对媒体任务的原始调用记录。');
 async function record(outcome,issue){
  if(invocation===undefined)return;
  const {iss,batchKey}=context.scope;
  let updated;
  try{
   updated=await (await context.pool()).query(`UPDATE teaching.studio_provider_calls SET
    outcome=$4,http_status=$5,issues=$6,
    responded_at=CASE WHEN $4='dispatched' THEN NULL ELSE clock_timestamp() END
    WHERE invocation_id=$1 AND iss=$2 AND batch_key=$3 AND channel='media' AND NOT receipt_confirmed
     AND (outcome='dispatched' OR (outcome='received' AND $4='received'))
     AND NOT EXISTS (SELECT 1 FROM teaching.ai_settlements
      WHERE iss=$2 AND request_key=$3 AND state IN ('pending','confirmed','mismatch'))`,
   [invocation,iss,batchKey,outcome,transport.observation.status,issue?[issue]:[]]);
  }catch{fail(503,'暂时无法记录媒体任务结果，请稍后查询原任务。')}
  if(updated.rowCount!==1)fail(409,'媒体任务记录状态已变化，请核对原回执。');
  context.id=invocation;
  context.resuming=true;
 }
 return {
  fetcher:transport.request,
  async failed(){
   const {taskStatus,observation}=transport;
   const failed=['FAILED','CANCELED','CANCELLED'].includes(taskStatus);
   const invalid=taskStatus==='SUCCEEDED'&&observation.outcome==='invalid-response';
   await record(failed?'rejected':invalid?'invalid-response':'dispatched',
    failed?'media-task-failed':'media-poll-'+observation.outcome);
   return failed||invalid;
  },
  complete:changed=>changed?record('rejected','media-rate-changed'):record('received')
 };
}

export async function meterService(provider,model,run,{fetcher,asyncMedia=false,inputOnly=false,timeoutMs=180000}={}){
 const meter=currentAIMeter();
 if(!meter)return run(fetcher);
 // The Redis job TTL starts after the initial (up to 90 s) submission.
 if(asyncMedia)timeoutMs=90000+mediaJobSeconds*1000;
 await meter.start({provider,model,phase:'generation',timeoutMs});
 const transport=mediaTransport(fetcher);
 let result;
 try{result=await run(transport.request)}
 catch(error){
  await meter.observe(transport.observation);
  throw error;
 }
 if(asyncMedia&&result?.taskId)return result;
 await meter.observe({outcome:result?'received':'invalid-response',status:transport.observation.status,
  input:result?.inputTokens??result?.usage?.prompt_tokens,
  output:result?.outputTokens??result?.usage?.completion_tokens??(inputOnly?0:undefined),service:true});
 return result;
}

export function meteredWallet(redis,getBilling,settle,free){
 return async(command,...args)=>{
  const script=command[1];
  if(command[0]!=='EVAL'||script!==settle&&script!==free)return redis(command,...args);
  const billing=await getBilling();
  if(!billing)return redis(command,...args);
  const {pool,...reference}=billing;
  const end=3+Number(command[2]),units=script===free?0:Number(command[end]);
  const intent={...reference,units};
  // Keep a private join key in the existing wallet ledger, even after the
  // short-lived receipt and proof expire. Never add it to public replies.
  const argv=command.slice(end),entry=script===free?1:2;
  argv[entry]=JSON.stringify({...JSON.parse(argv[entry]),aiInvocation:intent.id});
  const {marker,proof}=await prepareSettlement(pool,intent);
  const guarded=['EVAL',script,Number(command[2])+1,...command.slice(3,end),marker,...argv,proof];
  // A transport error may mean a committed debit. Leave the intent pending
  // for the read-only proof lookup instead of retrying the wallet operation.
  const result=await redis(guarded,...args);
  const code=Array.isArray(result)?result[0]:undefined;
  const state=script===free?(result===command[end]?'confirmed':typeof result==='string'?'declined':'pending'):
   [1,'1'].includes(code)?'confirmed':[0,'0',2,'2'].includes(code)?'declined':'pending';
  try{await finishSettlement(pool,intent,state)}
  catch{console.warn('AI wallet confirmation pending')}
  return result;
 };
}

export function gatewayAccounting(env,sharedPool,settle,free){
 const restricted=restrictedDelivery(env);
 let owned;
 async function pool(){
  if(sharedPool)return sharedPool();
  if(!owned){
   owned=new Pool({connectionString:env.TEACHING_DATABASE_URL,max:4,connectionTimeoutMillis:5000,
    statement_timeout:15000,allowExitOnIdle:true});
   owned.on('error',()=>console.error('AI accounting database unavailable'));
  }
  return owned;
 }
 async function run(actor,request,redis,handle){
  if(!env.TEACHING_DATABASE_URL&&!restricted)return handle(redis);
  const {iss,sub}=actor,{action,id,courseId,modelId,revision}=request??{};
  const route=channel(typeof action==='string'?action:'');
  // Match the wallet's receipt namespace. Changing an action within the
  // same namespace cannot turn a lost receipt into a second purchase.
  const batchKey=action==='provider-trial'||action==='provider-trial-status'?schoolProbeKey(iss,sub,id):digest([iss,sub,route,typeof id==='string'?id:randomUUID()]);
  const scope={iss,sub,channel:route,kind:route,batchKey,step:1,
   privateVoicePreview:route==='voice'&&request?.privateVoicePreview===true,
   courseId:route==='course'&&actor.courseIds?.includes(courseId)?courseId:undefined,
   modelId:Number.isSafeInteger(modelId)?modelId:undefined,revision:Number.isSafeInteger(revision)?revision:undefined};
  // Completed Redis receipts have already been handled by avatarVoice.
  // Don't reserve or count another request when the original private call
  // can only be reconciled. The meter repeats this check under its lock.
  if(route==='voice'&&!restricted)await requireVoiceDispatchAvailable(await pool(),iss,batchKey,scope.privateVoicePreview);
  const context={scope,id:randomUUID(),pool,attempts:0,restricted};
  const wallet=meteredWallet(redis,async()=>context.attempts||context.resuming?
   {pool:await pool(),iss,id:context.id,requestKey:batchKey}:undefined,settle,free);
  return accounting.run(context,async()=>{
   let completed=false;
   try{
    const response=await handle(wallet);
    completed=response.status<400;
    return response;
   }finally{
    if(context.attempts){
     try{
      // Keep resumable calls pending validation. A newer worker may have
      // already dispatched another continuation after this lease ended.
      await (await pool()).query(`UPDATE teaching.studio_provider_calls SET outcome=$3
       WHERE invocation_id=$1 AND iss=$2 AND outcome='received' AND ordinal>$4 AND ordinal<=$5
        AND NOT EXISTS (SELECT 1 FROM teaching.ai_settlements WHERE invocation_id=$1 AND state='pending')`,
      [context.id,iss,completed?'validated':'rejected',completed?0:context.savedThrough??0,context.attempts]);
     }catch{console.warn('AI call validation pending')}
    }
   }
  });
 }
 return {run,close:()=>owned?.end()};
}
