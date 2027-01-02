import {teacherStudioId,teacherStudioKinds,teacherCardCountParts,teacherStudioContinuation,teacherContinuationPayload} from '../../shared/teacher-studio.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createPostgresBackend,withBackend,runMigrations,DelayedError,type Job} from 'bullmq';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {verifyDocumentStep,documentPlanIssue,isDocumentPlan,isCardDeckPlan,hasStudioSourceRefs,cardDeckOutput,studioBatchOutput,studioDigestInput,studioItem,studioMaterials,studioPlanInput,studioRequest,
 type StudioBatchOutput,type StudioBatchView,type StudioDocument,type StudioProgress,type StudioEvent,type StudioPlan,
 type StudioReceipt,type StudioStepRequest} from '../../shared/studio-batch.mjs';
import {fail,type Actor} from './context.ts';
import {authorizeCourse,inTransaction,lockCourseActivity,lockSchool,snapshot} from './db.ts';
import {requireTeacherStudioRecord,saveTeacherStudioDraft} from './teacher-studio-record.ts';
import {studioCardDecksReady} from './studio-upgrade.ts';
import {requireStudioCardSources} from './studio-card-sources.ts';
import {assertBatchAccess,batchRecord,batchView,findBatch,insertBatch,listBatches,publicReceipt,type Task} from './studio-records.ts';
import {checkPublicationPlan,isPublicationPlan,previousDocument} from './studio-previous.ts';
import {confirmStudioCalls,requireDocumentLedger,studioMeter} from './studio-cost.ts';
import {recoveryLog} from './recovery-log.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {digest as requestDigest} from './digest.ts';
import {authorizeAgent,runAgent} from './agent-runtime.ts';
import {studioStudy,studyChange} from './studio-study.ts';
import {studioGroundedSchema} from '../../shared/studio-archive.ts';

type Watch={signal:AbortSignal;check:()=>void;progress:(view:StudioProgress)=>void};
const {Queue,Worker,QueueEvents}=withBackend(createPostgresBackend);
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const number=z.number().int().positive();
const courseNumber=number.max(2147483647);
const source=z.strictObject({
 id:z.string().regex(/^D(?:[1-9]|1[0-2])$/),material:z.string().min(1).max(250),
 section:z.string().max(150),text:z.string().min(1).max(800).refine(v=>!!v.trim())
});
const teacherEditCard=z.strictObject({heading:z.string().trim().min(1).max(160),text:z.string().trim().min(1).max(6000)});
const teacherContinuation=z.strictObject({id:z.uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/),instructions:z.string().max(500),cards:z.array(z.strictObject({heading:z.string().min(1).max(100),text:z.string().min(1).max(1800),source:z.string().min(1).max(250),label:z.string().max(150),evidence:z.string().max(500).optional(),parent:z.int().min(0).max(9).nullable().optional()})).min(1).max(20)});
const batch=z.strictObject({
 id:z.uuid(),courseId:courseNumber,modelId:number,revision:number,kind:z.enum(['自测题','记忆闪卡','思维导图','课件PPT','知识信息图','知识卡片与学习笔记']),
 quizType:z.enum(['单选题','多选题','判断题']).optional(),
 count:number.max(20),goal:z.string().max(300),avoidQuestion:z.string().max(500),
 sources:z.array(source).min(1).max(12),
 teacherConversation:z.strictObject({instructions:z.string().trim().max(500),cardCount:z.int().min(1).max(20).optional(),continuation:teacherContinuation.optional()}).optional(),
 sourceRefs:z.array(z.strictObject({material:z.string().min(1).max(250),edition:z.string().min(1).max(160),revision:number,fileId:z.uuid()})).min(1).max(12).optional(),
 deckMode:z.enum(['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺']).optional(),
 // The shared v2 validator checks the complete nested schema and its correspondence to sources.
 document:z.custom<StudioDocument>(value=>!!value&&typeof value==='object'&&!Array.isArray(value)).optional()
}).refine(p=>p.quizType===undefined||p.kind==='自测题')
 .refine(p=>!p.teacherConversation||teacherStudioKinds.includes(p.kind))
 .refine(p=>p.teacherConversation?.cardCount===undefined||p.kind==='记忆闪卡')
 .refine(p=>p.sources.every((s,i)=>s.id==='D'+(i+1)))
 .refine(p=>isDocumentPlan(p)?!documentPlanIssue(p):p.document===undefined)
 .refine(p=>isCardDeckPlan(p)?!!p.sourceRefs&&!!p.deckMode&&p.count===1&&!p.goal&&!p.avoidQuestion&&p.sources.every((s,i)=>s.section==='片段'+(i+1)):
  (p.kind==='记忆闪卡'||p.sourceRefs===undefined)&&p.deckMode===undefined);
const scopeFields={action:z.literal('course-ai-studio-batch'),ownerId:z.string(),courseId:courseNumber};
const command=z.strictObject({
 ...scopeFields,op:z.enum(['submit','read','resume']),id:z.uuid(),
 digest:z.string().regex(/^[a-f0-9]{64}$/),plan:batch.optional(),attempt:number.optional(),
 context:z.strictObject({batchId:z.string().min(1).max(200),mode:z.string().min(1).max(100),
  difficulty:z.enum(['基础','进阶','综合'])}).optional(),
 from:z.number().int().min(0).max(20).default(0)
});
const operation=z.union([command,
 z.strictObject({...scopeFields,op:z.literal('teacher-list'),saved:z.boolean().default(false),before:z.uuid().optional()}),
 z.strictObject({...scopeFields,op:z.literal('teacher-save'),id:z.uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/),expectedRevision:z.int().min(0).max(2147483646),draft:z.strictObject({title:z.string().trim().min(1).max(120),cards:z.array(teacherEditCard).min(1).max(20)})}),z.strictObject({...scopeFields,op:z.literal('grounded'),generation:studioGroundedSchema}),
 z.strictObject({...scopeFields,op:z.literal('list'),before:z.uuid().optional()}),
 z.strictObject({...scopeFields,op:z.literal('previous'),kind:z.enum(['思维导图','课件PPT']),
  revision:courseNumber,part:z.int().min(0).max(84)}),
 z.strictObject({...scopeFields,op:z.literal('study'),id:z.uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/),change:studyChange.optional()}),
 z.strictObject({...scopeFields,op:z.literal('restore'),id:z.uuid()})]);
type PrivateReceipt=StudioReceipt&{studioInvocation?:string};
type Lookup={state:'pending'|'unknown'}|{state:'complete';result:PrivateReceipt};
export type StudioGateway={
 (actor:Actor,request:StudioStepRequest,verify:()=>Promise<void>,lookup:true):Promise<Lookup>;
 (actor:Actor,request:StudioStepRequest,verify:()=>Promise<void>,lookup:false,context:{
  plan:StudioPlan;retrying:boolean;previousFailures:number;meter:ReturnType<typeof studioMeter>;
  deckAuthority?:<T>(run:()=>Promise<T>)=>Promise<T>
 }):Promise<PrivateReceipt>;
};
const day=86400000;
const leaseMs=30000;
function event(data:Task,type:StudioEvent['type'],step:number){
 data.events.push({type,step,at:Date.now()});
 // Bound retained history even when a user repeatedly retries an invalid model.
 if(data.events.length>128)data.events.splice(1,data.events.length-128);
}
function verifiedItem(plan:StudioPlan,previous:string[],receipt:StudioReceipt){
 const request=studioRequest(plan,previous);
 const item=studioItem(JSON.parse(request.input),receipt.text);
 if(!item||receipt.digest!==hash(studioDigestInput(request)))fail(409,'已结算内容与当前步骤不匹配，请核对积分用量。');
 return receipt.review?{...item,review:receipt.review}:item;
}
function verifiedSteps({steps,plan,digest}:Task){
 const titles:string[]=[],items:ReturnType<typeof verifiedItem>[]=[];
 let document:StudioBatchOutput|undefined;
 if(isDocumentPlan(plan)&&(documentPlanIssue(plan)||hash(studioPlanInput(plan))!==digest)||hasStudioSourceRefs(plan)&&hash(studioPlanInput(plan))!==digest)
  fail(409,'生成任务与请求摘要不匹配。');
 function append(receipt:StudioReceipt){
  if(isCardDeckPlan(plan)){
   if(document||receipt.digest!==hash(studioDigestInput(studioRequest(plan,titles))))fail(409,'原知识卡片回执不匹配。');
   document=cardDeckOutput(plan,receipt.text);if(!document)fail(409,'原知识卡片证据校验失败。');
   titles.push(receipt.text);return;
  }
  if(isDocumentPlan(plan)){
   if(document||receipt.digest!==hash(studioDigestInput(studioRequest(plan,titles))))
    fail(409,'已结算内容与当前步骤不匹配，请核对积分用量。');
   const part=verifyDocumentStep(plan,titles,receipt.text);
   if(part.issue)fail(409,'已结算的导图或课件与原始资料不匹配，请核对积分用量。');
   document=part.output;
   if(plan.document.layered)titles.push(receipt.text);
   return;
  }
  const item=verifiedItem(plan,titles,receipt);
  items.push(item);
  titles.push('question' in item?item.question:item.heading);
 }
 for(const receipt of steps)append(receipt);
 function output(){
  if(!isDocumentPlan(plan)&&!isCardDeckPlan(plan))return studioBatchOutput(plan,items);
  if(!document)fail(409,'生成记录缺少整份导图或课件。');
  return document;
 }
 return {items,titles,append,output};
}
const verifiedOutput=(data:Task)=>verifiedSteps(data).output();

export async function migrateStudio(pool:Pool){
 const client=await pool.connect();
 try{await runMigrations(client)}finally{client.release()}
}

// PostgreSQL owns the task. BullMQ owns execution leases, stall recovery
// and notifications. Its seven-day retention never determines idempotency.
export async function studioBatches(pool:Pool,connectionString:string,issuer:string,invoke:StudioGateway,review=false,
 log=recoveryLog('studio'),lifetime?:AbortSignal,policy?:PublicationPolicy){
 // An old queue schema alone cannot support supplier accounting. Refuse
 // admission before reserving credits or consuming pending jobs.
 await pool.query('SELECT call_id,account_key,lease_until,provider_project_id,provider_request_id FROM teaching.studio_provider_calls LIMIT 0');
 await pool.query('SELECT batch_key FROM teaching.studio_batches LIMIT 0');
 if(review&&!(await pool.query("SELECT 1 FROM teaching.migrations WHERE filename='012_studio_review.sql'")).rowCount)
  throw Error('Studio review requires the provider review migration');
 const name='studio-v1-'+hash(issuer).slice(0,24);
 // BullMQ sets search_path for its own SQL functions on new connections.
 // Never change the teaching pool's search_path or reserve its slots for LISTEN.
 const connection={connectionString,max:4,connectionTimeoutMillis:5000,statement_timeout:15000,keepAlive:true};
 const queue=new Queue<Task>(name,{connection});
 const key=(actor:Actor,id:string)=>hash(JSON.stringify([actor.iss,actor.sub,actor.role,id]));
 async function authorize(actor:Actor,plan:StudioPlan,agent?:Task['agent']){
  if(actor.iss!==issuer||!['学生端','教师端'].includes(actor.role)||
   !Array.isArray(actor.courseIds)||!actor.courseIds.includes(plan.courseId))fail(403,'请使用原账号和课程查看任务。');
  const course=await snapshot(pool,async client=>{
   const current=await authorizeCourse(client,{...actor,courseIds:[plan.courseId]},plan.courseId,false);
   if(!!plan.grounding!==!!agent)fail(409,'任务缺少已确认的分身授权。');
   if(agent)await authorizeAgent(client,actor,agent.input,policy,false);
   if(hasStudioSourceRefs(plan))await requireStudioCardSources(client,actor,current,plan);
   return current;
  });
  if(!studioMaterials(plan).every(name=>course.materials.includes(name)))fail(404,'任务来源不可用。');
  if(course.phase!=='进行中')fail(409,'仅进行中的课程可以生成学习资源。');
 }
 const execution=(id:string,base=0)=>base?id+'-'+base:id;
 // An explicit retry gets a stable execution ID even after BullMQ has
 // purged the failed job. A delayed/stalled lease keeps the same base.
 async function run(job:Job<Task>){
  const seed=job.data,id=key(seed.owner,seed.plan.id),base=seed.attemptBase??0;
  if(seed.owner.iss!==issuer||job.id!==execution(id,base))throw Error('Invalid Studio job');
  const attempt=base+job.attemptsStarted;
  const data=await inTransaction(pool,async client=>{
   // add() uses a separate BullMQ connection. This insert waits for an
   // in-flight admission, and adopts the job if its producer died at COMMIT.
   await insertBatch(client,id,seed,'waiting',base,undefined,job.timestamp);
   const row=await findBatch(client,id,true);
   if(!row||row.data.digest!==seed.digest)throw Error('Invalid Studio checkpoint');
   if(row.state==='completed'||row.attempt>attempt)return;
   if(row.state==='failed'){
    if(row.attempt!==base)return;
    row.data.attemptBase=base;
    await client.query("UPDATE teaching.studio_batches SET state='waiting',data=$2 WHERE batch_key=$1",[id,row.data]);
   }
   if((row.data.attemptBase??0)!==base)return;
   return row.data;
  });
  if(!data)return;
  const {owner,plan,steps}=data;
  // A process that lost its BullMQ lock may still receive a slow model
  // response. Fence both settlement and writes to the task checkpoint.
  const checkLease=async()=>{
   if(!job.token||!await job.extendLock(job.token,leaseMs))throw Error('Worker no longer owns the task');
  };
  const verify=async()=>{
   await checkLease();
   await authorize(owner,plan,data.agent);
  };
  const verifyDispatch=async()=>{
   await verify();
   // A chapter, a repair and settlement may run in different graph
   // revisions. Never carry authorization forward from the planning call.
   if(plan.document?.layered)await inTransaction(pool,async client=>{
    const course=await authorizeCourse(client,owner,plan.courseId);
    if(course.phase!=='进行中')fail(409,'仅进行中的课程可以生成学习资源。');
    await checkPublicationPlan(client,owner,course,plan,verifiedOutput);
   });
  };
  // The supplier call journal is durable before transport. Start the
  // actual HTTP dispatch under the same school/course locks as source and
  // roster changes, but return its promise without holding the network wait.
  const deckAuthority=isCardDeckPlan(plan)?async <T>(action:()=>Promise<T>)=>{
   await checkLease();
   return inTransaction(pool,async client=>{
    await lockSchool(client,owner);
    await lockCourseActivity(client,[plan.courseId]);
    const course=await authorizeCourse(client,owner,plan.courseId,false);
    if(course.phase!=='进行中')fail(409,'仅进行中的课程可以生成学习资源。');
    await requireStudioCardSources(client,owner,course,plan);
    await checkLease();
    return action();
   });
  }:undefined;
  const save=async(type:StudioEvent['type'],step:number,output?:StudioBatchOutput)=>{
   await checkLease();
   event(data,type,step);
   const state=type==='completed'||type==='failed'?type:type==='deferred'?'waiting':'running';
   const saved=await pool.query(`UPDATE teaching.studio_batches
    SET data=$2,state=$3,attempt=$4,output=$5,updated_at=clock_timestamp()
    WHERE batch_key=$1 AND state IN ('waiting','running') AND attempt<=$4
     AND coalesce((data->>'attemptBase')::int,0)=$6`,
   [id,data,state,attempt,output,base]);
   if(!saved.rowCount)throw Error('Studio checkpoint superseded');
   // Notifications are hints. Every reader loads a committed, authorized
   // snapshot, even if the connection drops between these two operations.
   await job.updateProgress({event:type,step,done:steps.length,total:plan.count}).catch(unavailable('queue'));
  };
  try{
   const {titles,items,append,output}=verifiedSteps(data);
   // A crash between saved and completed leaves a full document with no step left to dispatch.
   if(isDocumentPlan(plan)&&steps.length||data.agent||hasStudioSourceRefs(plan))await verify();
   // Only failed jobs can be explicitly resumed. A stalled worker may
   // reconcile a settled call but cannot silently repeat an unknown one.
   const resumed=data.failedAttempt===attempt-1;
   delete data.failedAttempt;
   delete data.error;
   await save('started',Math.min(steps.length+1,plan.count));
   while(steps.length<plan.count){
    await verify();
    const request=studioRequest(plan,titles),index=steps.length+1;
    const lookup=()=>invoke(owner,request,verify,true);
    const scope={iss:issuer,batchKey:id,plan,step:index,sub:owner.sub};
    let result:PrivateReceipt|undefined,recovered=false;
    if(data.pendingSince){
     const saved=await lookup();
     if(saved.state==='complete'){result=saved.result;recovered=true}
     else if(saved.state==='pending')fail(409,'上次生成仍在处理，请稍后核对。');
     // Never guess that an unconfirmed, expired settlement did not happen.
     else if(Date.now()-data.pendingSince>=day||Date.now()<data.pendingSince)
      fail(409,'已超出生成回执保留时间，请核对积分用量。');
     else if(!resumed)
      fail(409,'上次生成状态未知，请核对用量后重试。');
     // A worker may die after Redis debits the wallet but before it marks
     // the supplier call confirmed. Even an explicit retry cannot distinguish
     // that from an unpaid validated result if Redis has evicted the receipt.
     // Unknown grounded dispatches also stop here, before acquiring another
     // wallet hold or incrementing the user's model dispatch counter. The
     // metering transaction repeats the check to fence late worker races.
     else if((await pool.query(`SELECT 1 FROM teaching.studio_provider_calls
      WHERE iss=$1 AND channel='studio' AND batch_key=$2 AND step=$3 AND phase<>'review'
       AND (receipt_confirmed OR outcome='validated' OR ($4 AND outcome<>'rejected')) LIMIT 1`,[issuer,id,index,!!data.agent||isCardDeckPlan(plan)])).rowCount)
      fail(409,data.agent||isCardDeckPlan(plan)?'原供应商请求尚未核清，请核对原回执和用量，不能再次派发。':
       '原回执不可用，无法排除已结算，请先核对积分用量。');
    }
    if(!result){
     // The graph can advance while a job waits in BullMQ. Only a fresh
     // dispatch needs this check. A settled receipt still belongs to the
     // original immutable request, even after another edition is published.
     if(isPublicationPlan(plan))await inTransaction(pool,async client=>{
      const course=await authorizeCourse(client,owner,plan.courseId);
      if(course.phase!=='进行中')fail(409,'仅进行中的课程可以生成学习资源。');
      await checkPublicationPlan(client,owner,course,plan,verifiedOutput);
     });
     const firstDispatch=!data.pendingSince;
     data.pendingSince??=Date.now();
     await save('dispatched',index);
     const retrying=resumed&&!firstDispatch;
     const previousFailures=retrying?data.events.filter(e=>e.step===index&&e.type==='failed').length:0;
     const meter=studioMeter(pool,scope,items);
     try{result=await invoke(owner,request,verifyDispatch,false,{plan,retrying,previousFailures,meter,deckAuthority})}
     catch(e){
      // A busy wallet rejects the step before inference. Let BullMQ delay
      // it without holding a worker slot or retrying uncertain payments.
      if(firstDispatch&&e instanceof Error&&'status' in e&&e.status===423){
       data.busyUntil??=Date.now()+180000;
       if(Date.now()<data.busyUntil){
        delete data.pendingSince;
        await save('deferred',index);
        await job.moveToDelayed(Date.now()+5000,job.token);
        throw new DelayedError();
       }
      }
      // Redis may have committed before its connection dropped. Reading
      // the receipt is side-effect free even if the model has since changed.
      const saved=await lookup();
      if(saved.state!=='complete')throw e;
      result=saved.result;recovered=true;
     }
    }
    if(isCardDeckPlan(plan))await verify();
    const {studioInvocation}=result,receipt=publicReceipt(result);
    append(receipt);
    if(studioInvocation)await confirmStudioCalls(pool,scope,studioInvocation,receipt.points);
    if(recovered)event(data,'recovered',index);
    steps.push(receipt);
    delete data.pendingSince;
    delete data.busyUntil;
    await save('saved',index);
   }
   if(data.agent||isCardDeckPlan(plan))await verify();
   await save('completed',steps.length,output());
  }catch(e){
   if(e instanceof DelayedError)throw e;
   delete data.busyUntil;
   data.failedAttempt=attempt;
   data.error=e instanceof Error&&'status' in e?e.message.slice(0,300):'生成服务暂时不可用，请稍后核对原任务。';
   await save('failed',Math.min(steps.length+1,plan.count));
   throw Error(data.error);
  }
 }
 const closing=new AbortController();
 let missedFailures=false;
 const unavailable=(dependency:'worker'|'events'|'queue'|'postgres')=>(error:unknown)=>{
  if(closing.signal.aborted)return;
  if(dependency==='events'||dependency==='postgres')missedFailures=true;
  log.failure(dependency,error);
 };
 queue.on('error',unavailable('queue'));
 // Adopt pre-upgrade jobs through BullMQ's public API. Do not depend on its
 // schema or write any of its tables. A retained job never replaces a newer
 // worker checkpoint, including during parallel service starts.
 async function importJob(client:PoolClient,jobId:string){
  const job=await queue.getJob(jobId);
  if(!job)return;
  const {owner,plan,digest,steps}=job.data;
  if(owner.iss!==issuer||key(owner,plan.id)!==jobId||hash(studioPlanInput(plan))!==digest)
   throw Error('Invalid Studio queue record');
  const status=await job.getState();
  const state=status==='completed'||status==='failed'?status:status==='active'?'running':'waiting';
  const output=state==='completed'?verifiedSteps(job.data).output():undefined;
  if(output&&steps.length!==plan.count)throw Error('Incomplete Studio result');
  await insertBatch(client,jobId,job.data,state,job.attemptsStarted,output,job.timestamp,job.finishedOn);
 }
 // BullMQ can exhaust its stalled-job allowance without ever re-entering
 // run(). Expose that failure for explicit recovery, never auto-repurchase.
 // The execution ID also fences late failures from an earlier attempt.
 async function markInterrupted(ids:string[]){
  if(!ids.length)return;
  await pool.query(`UPDATE teaching.studio_batches
   SET state='failed',updated_at=clock_timestamp(),
    attempt=greatest(attempt,coalesce((data->>'attemptBase')::int,0)+1)
   WHERE batch_key=ANY($1::text[]) AND state IN ('running','waiting')
    AND batch_key||coalesce('-'||(data->>'attemptBase'),'')=ANY($2::text[])`,
  [ids.map(id=>id.split('-')[0]),ids]);
 }
 async function reconcileFailed(start:number){
  const failed=await queue.getRanges(['failed'],start,start+99,true);
  await markInterrupted(failed);
  return failed;
 }
 async function importRetained(){
  for(let start=0;;start+=100){
   lifetime?.throwIfAborted();
   const failed=await reconcileFailed(start);
   const ids=[...failed,...await queue.getRanges(['completed','active','wait','delayed'],start,start+99,true)];
   if(!ids.length)return;
   const {rows}=await pool.query<{id:string}>(`SELECT id FROM unnest($1::text[]) AS id
    WHERE length(id)=64 AND NOT EXISTS (SELECT 1 FROM teaching.studio_batches WHERE batch_key=id)`,[ids]);
   for(const {id} of rows)await inTransaction(pool,client=>importJob(client,id));
   if(ids.length<100)return;
  }
 }
 let worker:InstanceType<typeof Worker<Task>>,events:InstanceType<typeof QueueEvents>;
 let ended=false,shutdown:Promise<void>|undefined;
 // A transient connection error is retried by BullMQ. A settled run loop
 // (including a clean unexpected exit) has no such retry. QueueEvents has
 // no public isRunning(), so observe both loop promises directly.
 function stopped(){
  return ended||closing.signal.aborted||!!worker.closing||!!events.closing||!!queue.closing||
   (!worker.isRunning()&&!worker.isPaused());
 }
 function supervise(kind:'worker'|'events',loop:Promise<void>){
  const exit=(error?:unknown)=>{
   if(closing.signal.aborted||kind==='worker'&&worker.isPaused())return;
   ended=true;
   log.failure(kind,error??Object.assign(Error(),{code:'LOOP_EXIT'}));
  };
  void loop.then(()=>exit(),exit);
 }
 // BullMQ's PostgreSQL backend parks calls made after disconnect. Fence
 // new operations and drain admissions before closing their producer, so
 // no in-flight teaching transaction gets stranded on getJob/add.
 const operations=new Set<Promise<unknown>>();
 async function tracked<T>(operation:()=>Promise<T>){
  if(stopped())fail(503,'生成服务正在恢复，请稍后查询原任务。');
  const promise=operation();
  operations.add(promise);
  try{return await promise}finally{operations.delete(promise)}
 }
 function close(){
  return shutdown??=(async()=>{
   closing.abort();
   const [consumer,listener,producer]=await Promise.allSettled([worker?.close(),events?.close(),
    Promise.allSettled(operations).then(()=>queue.close())]);
   // Producer/listener cleanup failures must not permanently poison the
   // cache. A consumer whose shutdown is unconfirmed still fences restart.
   if(listener.status==='rejected')log.failure('events',listener.reason);
   if(producer.status==='rejected')log.failure('queue',producer.reason);
   if(consumer.status==='rejected')throw consumer.reason;
  })();
 }
 // BullMQ memoizes a failed connection bootstrap. Discard all partially
 // initialized connections so the next recovery attempt gets fresh ones.
 // Neither consumer may take work before both have connected.
 try{
  await queue.waitUntilReady();
  lifetime?.throwIfAborted();
  await importRetained();
  lifetime?.throwIfAborted();
  worker=new Worker<Task>(name,run,{connection,concurrency:3,lockDuration:leaseMs,autorun:false});
  worker.on('error',unavailable('worker'));
  await worker.waitUntilReady();
  lifetime?.throwIfAborted();
  events=new QueueEvents(name,{connection,blockingTimeout:2000,autorun:false});
  events.on('error',unavailable('events'));
  await events.waitUntilReady();
  lifetime?.throwIfAborted();
 }catch(error){await close();throw error}
 // Share one QueueEvents connection across browsers. Events only wake the
 // matching readers. Never forward their payloads.
 const readers=new Map<string,Set<()=>void>>();
 function notify({jobId}:{jobId:string}){
  for(const wake of readers.get(jobId.split('-')[0])??[])wake();
 }
 events.on('progress',notify);
 events.on('completed',notify);
 events.on('failed',event=>{
  void markInterrupted([event.jobId]).catch(unavailable('postgres')).finally(()=>notify(event));
 });
 supervise('events',events.run());
 supervise('worker',worker.run());

 async function observe(actor:Actor,request:z.infer<typeof command>,jobId:string,watch:Watch){
  const listeners=readers.get(jobId)??new Set<()=>void>();
  readers.set(jobId,listeners);
  let change=new AbortController();
  const wake=()=>change.abort();
  listeners.add(wake);
  let {from}=request;
  try{
   for(;;){
    // Arm before reading so a concurrent checkpoint cannot be missed.
    change=new AbortController();
    const signal=AbortSignal.any([watch.signal,closing.signal,change.signal]);
    watch.signal.throwIfAborted();
    closing.signal.throwIfAborted();
    watch.check();
    const view=await snapshotFor(actor,{...request,from},jobId);
    watch.signal.throwIfAborted();
    watch.check();
    const frame={...view,from};
    if(view.state==='completed'||view.state==='failed')return frame;
    watch.progress(frame);
    from+=view.steps.length;
    // Recheck permissions and recover a missed notification on idle connections.
    try{await delay(15000,undefined,{signal})}catch(error){if(!signal.aborted)throw error}
   }
  }finally{
   listeners.delete(wake);
   if(!listeners.size)readers.delete(jobId);
  }
 }
 async function handle(actor:Actor,body:unknown,watch?:Watch){
  const parsed=operation.safeParse(body);
  if(!parsed.success)fail(400,'批量生成请求格式无效。');
  const request=parsed.data,{ownerId,courseId}=request;
  if(actor.sub!==ownerId||actor.iss!==issuer||!['学生端','教师端'].includes(actor.role)||
   !Array.isArray(actor.courseIds)||!actor.courseIds.includes(courseId))fail(403,'请使用原账号和课程查看任务。');
  if(request.op==='teacher-list'||request.op==='teacher-save'){
   if(actor.role!=='教师端')fail(403,'需要本课程的教师授权。');
   return inTransaction(pool,async client=>{
    await lockSchool(client,actor);await lockCourseActivity(client,[courseId]);
    const course=await authorizeCourse(client,actor,courseId,false);
    if(request.op==='teacher-list')return listBatches(client,actor,course,request.before,request.saved?'saved-teacher':'teacher');
    const {key:jobId,row}=await requireTeacherStudioRecord(client,actor,course,request.id,request.digest);
    const draft=await saveTeacherStudioDraft(client,jobId,row,request.expectedRevision,request.draft);
    return {id:request.id,saved:true,draft};
   });
  }
  if(request.op==='grounded'){
   const {generation}=request;
   const {id,agent:input,goal,kind,modelId,revision,count}=generation;
   const batchKey=key(actor,id),intent=requestDigest(request);
   // Resolve an already accepted task by its original intent, even if the
   // retrieval model or ranking has since changed. Never regenerate it.
   const existing=await snapshot(pool,async client=>{
    const course=await authorizeCourse(client,actor,courseId,false);
    const row=await findBatch(client,batchKey);
    if(!row)return;
    assertBatchAccess(row,actor,course);
    if(row.data.agent?.intent!==intent)fail(409,'任务编号已用于其他生成请求。');
    await authorizeAgent(client,actor,row.data.agent.input,policy,false);
    return batchView(row);
   });
   if(existing)return existing;
   const events:NonNullable<Task['agent']>['events']=[];
   const context=await runAgent(pool,actor,input,goal,{policy,emit:async event=>{events.push(event)}});
   const citations=context.citations.slice(0,12);
   if(!citations.length)fail(409,'未找到可引用的知识片段，请核对资源授权、索引及学习目标。');
   const sources=citations.map((r,i)=>({id:'D'+(i+1),material:r.title.slice(0,250),
    section:r.location.slice(0,150),text:r.text.slice(0,800)}));
   const plan:StudioPlan={id,courseId,modelId,revision,kind,count,goal,avoidQuestion:'',sources,
    grounding:'仅将分身和技能用于表达与教学方法。事实依据限于本步 sources。\n'+context.context};
   return snapshotFor(actor,{action:request.action,op:'submit',ownerId,courseId,id,plan,from:0,
    digest:hash(studioPlanInput(plan))},batchKey,{input,events,citations,intent});
  }
  if(request.op==='list')return snapshot(pool,async client=>
   listBatches(client,actor,await authorizeCourse(client,actor,courseId,false),request.before));
  if(request.op==='previous')return snapshot(pool,async client=>{
   const course=await authorizeCourse(client,actor,courseId,false);
   const previous=await previousDocument(client,actor,course,request,verifiedOutput);
   if(!previous)fail(404,'未找到该生成任务。');
   return {record:previous.record,chapters:previous.chapters};
  });
  const id=key(actor,request.id);
  if(request.op==='restore'||request.op==='study'){
   const change=request.op==='study'?request.change:undefined;
   const transaction=change?inTransaction:snapshot;
   return transaction(pool,async client=>{
    const course=await authorizeCourse(client,actor,courseId,!!change);
    if(change)await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
    const row=await findBatch(client,id);
    if(!row)fail(404,'未找到该生成任务。');
    assertBatchAccess(row,actor,course,request.op==='study'?request.digest:undefined);
    if(row.data.agent)fail(404,'请在校园 Studio 查看分身生成记录。');
    const output=row.output;
    if(!output||!['自测题','记忆闪卡'].includes(output.kind)){
     if(request.op==='study')fail(409,'请选择已完成的自测题或记忆闪卡。');
     return batchRecord(row);
    }
    const studyProgress=await studioStudy(client,id,output,change);
    if(request.op==='study')return {id:request.id,digest:request.digest,studyProgress,requestId:change?.requestId};
    return studyProgress.revision?{...batchRecord(row),studyProgress}:batchRecord(row);
   });
  }
  if(request.op==='resume'&&!request.attempt||request.op!=='submit'&&request.context)
   fail(400,'批量生成请求格式无效。');
  if(watch&&request.op==='read')return observe(actor,request,id,watch);
  return snapshotFor(actor,request,id);
 }
 async function snapshotFor(actor:Actor,request:z.infer<typeof command>,jobId:string,agent?:Task['agent']):Promise<StudioBatchView>{
  const {op,id,courseId,digest,plan,attempt,from,context}=request;
  if(op==='submit'&&(!plan||plan.id!==id||plan.courseId!==courseId||hash(studioPlanInput(plan))!==digest))
   fail(400,'生成任务与请求摘要不匹配。');
  if(op==='submit'&&plan?.teacherConversation){
   if(actor.role!=='教师端'||context||agent)fail(403,'需要本课程的教师会话。');
   if(id!==await teacherStudioId(actor,plan))fail(409,'教师创作的原件版本、说明或会话不匹配。');
  }
  if(context&&plan&&isCardDeckPlan(plan)&&context.mode!==plan.deckMode)fail(400,'知识卡片任务与课程场景不匹配。');
  if(context&&plan&&isDocumentPlan(plan)&&(context.mode!==plan.document.mode||context.difficulty!==plan.document.difficulty))
   fail(400,'生成任务的模式或难度与导图、课件计划不匹配。');
  if(op==='submit'&&plan&&isDocumentPlan(plan))await requireDocumentLedger(pool,!!plan.document.layered);
  if(op==='submit'&&plan&&isCardDeckPlan(plan)&&!await studioCardDecksReady(pool))fail(503,'知识卡片后台生成需要先升级教学数据库。');
  const transaction=op==='read'?snapshot:inTransaction;
  return transaction(pool,async client=>{
   const course=await authorizeCourse(client,actor,courseId,op!=='read');
   if(op!=='read'){
    // Serialize admission even when the row does not exist yet. A retry of a
    // request with a lost HTTP response sees either the row or the winning job.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[jobId]);
   }
   let row=await findBatch(client,jobId,op!=='read');
   if(!row&&op==='submit'&&plan){
    await importJob(client,jobId);
    row=await findBatch(client,jobId,true);
    if(!row){
     if(!studioMaterials(plan).every(name=>course.materials.includes(name)))fail(404,'任务来源不可用。');
     if(course.phase!=='进行中')fail(409,'仅进行中的课程可以生成学习资源。');
     await checkPublicationPlan(client,actor,course,plan,verifiedOutput);
     let deckBusinessDigest:string|undefined;
     // A current or withdrawn registered original cannot be downgraded to
     // the old name-only wire format by creating a fresh ordinary flashcard.
     // Existing IDs are reconciled above; legacy roster-only materials are
     // still readable through the original protocol, never PDF-exportable.
     if(plan.kind==='记忆闪卡'&&!agent&&!hasStudioSourceRefs(plan)){
      await lockCourseActivity(client,[courseId]);
      if((await client.query(`SELECT 1 FROM teaching.course_editions WHERE course_id=$1 AND kind='material'
       AND content->>'name'=ANY($2::text[]) LIMIT 1`,[courseId,studioMaterials(plan)])).rowCount)
       fail(409,'课程闪卡需要绑定原件版本，请刷新课程资料后重新创作。');
     }
     if(hasStudioSourceRefs(plan)){
      await lockCourseActivity(client,[courseId]);
      await requireStudioCardSources(client,actor,course,plan);
     }
     if(isCardDeckPlan(plan)){
      const continuation=plan.teacherConversation?.continuation;
      if(continuation){
       const parent=await findBatch(client,key(actor,continuation.id));
       if(!parent?.data.plan.teacherConversation||!parent.output||parent.state!=='completed'||parent.data.plan.kind!==plan.kind)
        fail(404,'未找到原教师成果。');
       assertBatchAccess(parent,actor,course,continuation.digest);
       await requireStudioCardSources(client,actor,course,parent.data.plan,false);
       if(!parent.data.plan.sourceRefs?.every(ref=>plan.sourceRefs.some(r=>r.material===ref.material&&r.edition===ref.edition&&r.revision===ref.revision&&r.fileId===ref.fileId)))
        fail(409,'原成果的全部资料版本必须继续纳入本次处理。');
       if(teacherContinuationPayload(continuation)!==teacherContinuationPayload(teacherStudioContinuation(parent.data.plan,parent.data.digest,parent.output)))
        fail(409,'续作上下文与原教师成果不一致。');
      }
      // A second device cannot buy the same pending or uncertain work under
      // a fresh UUID. A deliberately new task after completion is allowed.
      deckBusinessDigest=hash(JSON.stringify([...(plan.teacherConversation?[['teacher-conversation',plan.teacherConversation.instructions,...teacherCardCountParts(plan),...(plan.teacherConversation.continuation?[plan.teacherConversation.continuation.id,plan.teacherConversation.continuation.digest]:[])]]:[]),plan.kind,plan.deckMode,plan.modelId,plan.revision,
       plan.sourceRefs.map(r=>[r.edition,r.revision,r.fileId]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]));
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['studio-deck',actor.iss,actor.sub,actor.role,courseId,deckBusinessDigest])]);
      if((await client.query(`SELECT 1 FROM teaching.studio_batches
       WHERE iss=$1 AND owner_id=$2 AND owner_role=$3 AND course_id=$4 AND state<>'completed'
        AND data->>'deckBusinessDigest'=$5 LIMIT 1`,[issuer,actor.sub,actor.role,courseId,deckBusinessDigest])).rowCount)
       fail(409,'相同知识卡片任务已有原生成记录，请先在后台生成记录核对。');
     }
     // A job already purged before this upgrade cannot be reconstructed.
     // Existing supplier calls still prohibit a second purchase under its ID.
     if((await client.query("SELECT 1 FROM teaching.studio_provider_calls WHERE channel='studio' AND iss=$1 AND batch_key=$2 LIMIT 1",
      [issuer,jobId])).rowCount)fail(409,'原任务已过期，请先核对积分用量。');
     const owner={iss:issuer,sub:actor.sub,role:actor.role,courseIds:[courseId]};
     if(agent)await authorizeAgent(client,actor,agent.input,policy);
     const data:Task={owner,plan,digest,context,steps:[],events:[],...(agent?{agent}:{}),...(deckBusinessDigest?{deckBusinessDigest}:{})};
     if(isPublicationPlan(plan)){
      // Same school lock as admission. A material-only import advances
      // the school revision even when course membership does not change.
      const {rows:[school]}=await client.query('SELECT revision FROM teaching.schools WHERE iss=$1',[issuer]);
      data.publicationRoster=school.revision;
     }
     event(data,'queued',0);
     const inserted=await insertBatch(client,jobId,data);
     row=await findBatch(client,jobId,true);
     if(row&&inserted){
      const view=batchView(row,from);
      await enqueue(jobId,row.data);
      return view;
     }
    }
   }
   if(!row)fail(404,'未找到该生成任务。');
   assertBatchAccess(row,actor,course,agent?undefined:digest);
   if(agent&&row.data.agent?.intent!==agent.intent)fail(409,'任务编号已用于其他生成请求。');
   if(row.data.agent)await authorizeAgent(client,actor,row.data.agent.input,policy,op!=='read');
   const view=batchView(row,from);
   if(op==='resume'&&row.state==='failed'&&attempt===row.attempt){
    if(course.phase!=='进行中')fail(409,'仅进行中的课程可以生成学习资源。');
    await checkPublicationPlan(client,actor,course,row.data.plan,verifiedOutput);
    if(hasStudioSourceRefs(row.data.plan)){
     await lockCourseActivity(client,[courseId]);
     await requireStudioCardSources(client,actor,course,row.data.plan);
    }
    row.data.attemptBase=attempt;
    row.data.failedAttempt=attempt;
    await client.query(`UPDATE teaching.studio_batches SET state='waiting',data=$2,updated_at=clock_timestamp()
     WHERE batch_key=$1`,[jobId,row.data]);
    await enqueue(execution(jobId,attempt),row.data);
    return batchView({...row,state:'waiting'},from);
   }
   return view;
  });
 }
 function enqueue(jobId:string,data:Task){
  return queue.add('generate',data,{jobId,removeOnComplete:{age:7*86400},removeOnFail:{age:7*86400}});
 }
 async function ready(expectedIssuer:string){
  if(expectedIssuer!==issuer||stopped()||worker.isPaused())return false;
  const paused=await tracked(()=>queue.isPaused());
  return !paused&&!stopped()&&!worker.isPaused();
 }
 let sampling:Promise<void>|undefined;
 function monitor(){
  if(stopped())return;
  return sampling??=tracked(async()=>{
   // LISTEN may reconnect without replaying a missed terminal event. Reuse
   // the startup reconciliation, never re-enqueue or repeat a purchase.
   if(missedFailures){
    missedFailures=false;
    try{
     for(let start=0;!stopped();start+=100)if((await reconcileFailed(start)).length<100)break;
    }catch(error){unavailable('postgres')(error);return}
   }
   if(stopped())return;
   const {waiting,delayed,active,failed}=await queue.getJobCounts('waiting','delayed','active','failed');
   const paused=worker.isPaused()||await queue.isPaused();
   if(!stopped()&&!missedFailures)log.success({pending:waiting+delayed,waiting,delayed,active,retainedFailed:failed,paused:Number(paused)});
  }).catch(unavailable('queue')).finally(()=>{sampling=undefined});
 }
 return {handle:(...args:Parameters<typeof handle>)=>tracked(()=>handle(...args)),ready,close,stopped,monitor};
}
