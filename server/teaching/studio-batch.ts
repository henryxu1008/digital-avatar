import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createPostgresBackend,withBackend,runMigrations,DelayedError,type Job} from 'bullmq';
import type {Pool} from 'pg';
import {z} from 'zod';
import {studioItem,studioPlanInput,studioRequest,type StudioBatchView,type StudioProgress,type StudioEvent,type StudioPlan,
 type StudioReceipt,type StudioStepRequest} from '../../shared/studio-batch.mjs';
import {fail,type Actor} from './context.ts';
import {authorizeCourse,snapshot} from './db.ts';
import {confirmStudioCalls,studioMeter} from './studio-cost.ts';

type Watch={signal:AbortSignal;check:()=>void;progress:(view:StudioProgress)=>void};
const {Queue,Worker,QueueEvents}=withBackend(createPostgresBackend);
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const number=z.number().int().positive();
const courseNumber=number.max(2147483647);
const source=z.strictObject({
 id:z.string().regex(/^D(?:[1-9]|1[0-2])$/),material:z.string().min(1).max(250),
 section:z.string().max(150),text:z.string().min(1).max(800).refine(v=>!!v.trim())
});
const batch=z.strictObject({
 id:z.uuid(),courseId:courseNumber,modelId:number,revision:number,kind:z.enum(['自测题','记忆闪卡']),
 count:number.max(20),goal:z.string().max(300),avoidQuestion:z.string().max(500),
 sources:z.array(source).min(1).max(12)
}).refine(p=>p.sources.every((s,i)=>s.id==='D'+(i+1)));
const command=z.strictObject({
 action:z.literal('course-ai-studio-batch'),op:z.enum(['submit','read','resume']),id:z.uuid(),courseId:courseNumber,
 ownerId:z.string(),digest:z.string().regex(/^[a-f0-9]{64}$/),plan:batch.optional(),attempt:number.optional(),
 from:z.number().int().min(0).max(20).default(0)
});
type Task={owner:Actor;plan:StudioPlan;digest:string;steps:StudioReceipt[];events:StudioEvent[];
 pendingSince?:number;error?:string;failedAttempt?:number;busyUntil?:number};
type PrivateReceipt=StudioReceipt&{studioInvocation?:string};
type Lookup={state:'pending'|'unknown'}|{state:'complete';result:PrivateReceipt};
export type StudioGateway={
 (actor:Actor,request:StudioStepRequest,verify:()=>Promise<void>,lookup:true):Promise<Lookup>;
 (actor:Actor,request:StudioStepRequest,verify:()=>Promise<void>,lookup:false,context:{
  plan:StudioPlan;retrying:boolean;previousFailures:number;meter:ReturnType<typeof studioMeter>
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
 if(!item)fail(409,'已结算内容与当前步骤不匹配，请核对积分用量。');
 return item;
}

export async function migrateStudio(pool:Pool){
 const client=await pool.connect();
 try{await runMigrations(client)}finally{client.release()}
}

// The job is the durable task, including its immutable source snapshot and
// completed steps. BullMQ owns execution leases, stall recovery and retries.
// Progress events contain counters only, never excerpts or answers.
export async function studioBatches(pool:Pool,connectionString:string,issuer:string,invoke:StudioGateway,review=false){
 // An old queue schema alone cannot support supplier accounting. Refuse
 // admission before reserving credits or consuming pending jobs.
 await pool.query('SELECT call_id FROM teaching.studio_provider_calls LIMIT 0');
 if(review&&!(await pool.query("SELECT 1 FROM teaching.migrations WHERE filename='012_studio_review.sql'")).rowCount)
  throw Error('Studio review requires the provider review migration');
 const name='studio-v1-'+hash(issuer).slice(0,24);
 // BullMQ sets search_path for its own SQL functions on new connections.
 // Never change the teaching pool's search_path or reserve its slots for LISTEN.
 const connection={connectionString,max:4,connectionTimeoutMillis:5000};
 const queue=new Queue<Task>(name,{connection});
 const key=(actor:Actor,id:string)=>hash(JSON.stringify([actor.iss,actor.sub,actor.role,id]));
 async function authorize(actor:Actor,plan:StudioPlan,writing:boolean){
  if(actor.iss!==issuer||!['学生端','教师端'].includes(actor.role)||
   !Array.isArray(actor.courseIds)||!actor.courseIds.includes(plan.courseId))fail(403,'请使用原账号和课程查看任务。');
  const course=await snapshot(pool,client=>authorizeCourse(client,{...actor,courseIds:[plan.courseId]},plan.courseId,false));
  if(!plan.sources.every(s=>course.materials.includes(s.material)))fail(404,'任务来源不可用。');
  if(writing&&course.phase!=='进行中')fail(409,'仅进行中的课程可以生成学习资源。');
 }
 async function run(job:Job<Task>){
  const data=job.data,{owner,plan,steps}=data;
  // A process that lost its BullMQ lock may still receive a slow model
  // response. Fence both settlement and writes to the task checkpoint.
  const checkLease=async()=>{
   if(!job.token||!await job.extendLock(job.token,leaseMs))throw Error('Worker no longer owns the task');
  };
  const verify=async()=>{await checkLease();await authorize(owner,plan,true)};
  const save=async(type:StudioEvent['type'],step:number)=>{
   await checkLease();
   event(data,type,step);
   await job.updateData(data);
   await job.updateProgress({event:type,step,done:steps.length,total:plan.count});
  };
  try{
   const titles:string[]=[],items:ReturnType<typeof verifiedItem>[]=[];
   const append=(item:ReturnType<typeof verifiedItem>)=>{
    items.push(item);
    titles.push('question' in item?item.question:item.heading);
   };
   for(const receipt of steps)append(verifiedItem(plan,titles,receipt));
   // Only failed jobs can be explicitly resumed. A stalled worker may
   // reconcile a settled call but cannot silently repeat an unknown one.
   const resumed=data.failedAttempt===job.attemptsStarted-1;
   delete data.failedAttempt;
   delete data.error;
   await save('started',Math.min(steps.length+1,plan.count));
   while(steps.length<plan.count){
    await verify();
    const request=studioRequest(plan,titles),index=steps.length+1;
    const lookup=()=>invoke(owner,request,verify,true);
    const scope={iss:issuer,batchKey:key(owner,plan.id),plan,step:index};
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
    }
    if(!result){
     const firstDispatch=!data.pendingSince;
     data.pendingSince??=Date.now();
     await save('dispatched',index);
     const retrying=resumed&&!firstDispatch;
     const previousFailures=retrying?data.events.filter(e=>e.step===index&&e.type==='failed').length:0;
     const meter=studioMeter(pool,scope,items);
     try{result=await invoke(owner,request,verify,false,{plan,retrying,previousFailures,meter})}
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
    const {studioInvocation,...receipt}=result;
    append(verifiedItem(plan,titles,receipt));
    if(studioInvocation)await confirmStudioCalls(pool,scope,studioInvocation);
    if(recovered)event(data,'recovered',index);
    steps.push(receipt);
    delete data.pendingSince;
    delete data.busyUntil;
    await save('saved',index);
   }
   await save('completed',steps.length);
  }catch(e){
   if(e instanceof DelayedError)throw e;
   delete data.busyUntil;
   data.failedAttempt=job.attemptsStarted;
   data.error=e instanceof Error&&'status' in e?e.message.slice(0,300):'生成服务暂时不可用，请稍后核对原任务。';
   await save('failed',Math.min(steps.length+1,plan.count));
   throw Error(data.error);
  }
 }
 let lastError=0;
 const unavailable=(error:Error)=>{
  if(Date.now()-lastError<30000)return;
  lastError=Date.now();
  console.error('Studio queue unavailable',error.name);
 };
 queue.on('error',unavailable);
 // Fail before starting the worker if the database hasn't been migrated.
 try{await queue.waitUntilReady()}catch(error){await queue.close();throw error}
 const worker=new Worker<Task>(name,run,{connection,concurrency:3,lockDuration:leaseMs});
 worker.on('error',unavailable);
 // One PostgreSQL-backed QueueEvents connection per service, shared by all
 // browsers. Events only wake the matching readers. Never forward their payloads.
 const events=new QueueEvents(name,{connection,blockingTimeout:2000});
 events.on('error',unavailable);
 const readers=new Map<string,Set<()=>void>>();
 function notify({jobId}:{jobId:string}){
  for(const wake of readers.get(jobId)??[])wake();
 }
 events.on('progress',notify);
 events.on('completed',notify);
 events.on('failed',notify);
 const closing=new AbortController();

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
 async function handle(actor:Actor,body:unknown,watch?:Watch):Promise<StudioBatchView>{
  const parsed=command.safeParse(body);
  if(!parsed.success||parsed.data.op==='resume'&&!parsed.data.attempt)fail(400,'批量生成请求格式无效。');
  const {op,id,ownerId}=parsed.data;
  if(actor.sub!==ownerId||actor.iss!==issuer||!['学生端','教师端'].includes(actor.role))fail(403,'请使用原账号查看生成记录。');
  const jobId=key(actor,id);
  if(watch&&op==='read')return observe(actor,parsed.data,jobId,watch);
  return snapshotFor(actor,parsed.data,jobId);
 }
 async function snapshotFor(actor:Actor,request:z.infer<typeof command>,jobId:string):Promise<StudioBatchView>{
  const {op,id,courseId,digest,plan,attempt,from}=request;
  if(op==='submit'){
   if(!plan||plan.id!==id||plan.courseId!==courseId||hash(studioPlanInput(plan))!==digest)fail(400,'生成任务与请求摘要不匹配。');
   await authorize(actor,plan,true);
   const owner={iss:issuer,sub:actor.sub,role:actor.role,courseIds:[courseId]};
   const data:Task={owner,plan,digest,steps:[],events:[]};
   event(data,'queued',0);
   await queue.add('generate',data,{jobId,removeOnComplete:{age:7*86400},removeOnFail:{age:7*86400}});
  }
  // add() can return the producer's payload for a duplicate ID. Always load
  // the winning job before comparing inputs or returning any content.
  let job=await queue.getJob(jobId);
  if(!job||job.data.plan.courseId!==courseId)fail(404,'未找到该生成任务。');
  if(job.data.digest!==digest)fail(409,'生成任务编号已用于其他内容。');
  await authorize(actor,job.data.plan,op==='resume');
  let state=await job.getState();
  if(op==='resume'&&state==='failed'&&attempt===job.attemptsStarted){
   await job.retry('failed');
   state=await job.getState();
  }
  // A processor can finish between getJob and getState.
  if(state==='completed'||state==='failed')job=await queue.getJob(jobId)??job;
  const {steps,events,error}=job.data;
  if(from>steps.length)fail(409,'生成记录与后台进度不一致，请核对原任务。');
  return {id,digest,steps:steps.slice(from),events,attempt:job.attemptsStarted,
   state:state==='completed'?'completed':state==='failed'?'failed':state==='active'?'running':'waiting',
   ...(state==='failed'?{error:error||'任务中断，请核对后重试。'}:{})};
 }
 return {handle,async close(){
  closing.abort();
  try{await events.close()}finally{try{await worker.close()}finally{await queue.close()}}
 }};
}
