import {setTimeout as delay} from 'node:timers/promises';

type Component='teaching'|'course-chat'|'experiment-rewards'|'studio'|'ai-accounting'|'ai-settlements'|'pilot'|'wallet'|'payments';
type Dependency='teaching'|'postgres'|'redis'|'queue'|'worker'|'events'|'isolation'|'wallet'|'orders';
const counters=['pending','processed','failed','insufficient','redisFailed','postgresFailed','invalid',
 'waiting','active','delayed','retainedFailed','paused','mismatch','unconfirmed','stale','unknown','unpriced','blocked'] as const;
const transient=new Set(['ECONNREFUSED','ECONNRESET','ETIMEDOUT','EAI_AGAIN','EPIPE','ERR_STREAM_DESTROYED',
 'UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','PG_CONNECTION_LOST','08000','08001','08003','08006','57P01','57P02','57P03','timeout']);
const codes=new Set([...transient,'ENOTFOUND','53300','57014','42P01','42501','25006','LOOP_EXIT','PILOT_ENDED']);

export type DeliveryFailure='redisFailed'|'postgresFailed'|'invalid';
export function deliveryFailures(){
 const counts:Record<string,number>={failed:0};
 return {counts,record(reason:DeliveryFailure){
  counts.failed++;
  counts[reason]=(counts[reason]??0)+1;
 }};
}

// The timer and foreground completion may ask for the same scan. Its owner
// can stop new work and await acknowledgements before ending the shared pool.
export function recoveryTask(run:()=>Promise<void>,signal?:AbortSignal){
 let running:Promise<void>|undefined;
 function drain(){
  if(signal?.aborted)return Promise.resolve();
  return running??=run().finally(()=>{running=undefined});
 }
 return {drain,idle:()=>running};
}

export type RecoveryContext={signal:AbortSignal;allowed?:()=>Promise<boolean>};
export function deliveryRecovery<T>(component:'course-chat'|'experiment-rewards',dependency:'redis'|'postgres',
 scan:()=>Promise<T>,deliver:(page:T)=>Promise<Record<string,number>|undefined>,context?:RecoveryContext){
 const log=recoveryLog(component);
 const signal=context?.signal;
 async function batch(){
  let page:T;
  try{page=await scan()}
  catch(error){
   // Reconnect once on a lost transport, before any delivery. A reward
   // scan only marks last_attempt_at. Wallet operations, SQL acknowledgements
   // and post-delivery counts must never be replayed by this retry.
   if(signal?.aborted)return;
   if(!context||!transient.has(errorCode(error)))throw error;
   log.failure(dependency,error);
   await delay(1000,undefined,{signal});
   if((context.allowed&&!await context.allowed())||signal?.aborted)return;
   page=await scan();
  }
  if(signal?.aborted)return;
  const stats=await deliver(page);
  if(stats&&!signal?.aborted)log.success(stats);
 }
 return recoveryTask(()=>batch().catch(error=>{
  if(signal?.aborted)return;
  log.failure(dependency,error);
  throw error;
 }),signal);
}

// Never serialize a driver message, stack, URL, job payload or key. Even an
// error code may originate from an external service, so allow known codes only.
function errorCode(error:unknown){
 if(error instanceof Error){
  for(const cause of [error,error.cause]){
   if(cause instanceof Error&&'code' in cause&&typeof cause.code==='string'&&codes.has(cause.code))return cause.code;
  }
  // pg emits these transport failures without SQLSTATE. Keep a busy pool
  // distinct from a dropped socket so we do not retry into saturation.
  if(error.message==='Connection terminated unexpectedly')return 'PG_CONNECTION_LOST';
  if(error.message==='Connection terminated due to connection timeout')return 'timeout';
  if(error.message==='timeout exceeded when trying to connect')return 'PG_POOL_TIMEOUT';
  if(error.name==='TimeoutError'||error.name==='AbortError')return 'timeout';
  if('status' in error&&error.status===503)return 'unavailable';
 }
 return 'unknown';
}

// Only for delayed retries of tasks with no committed dispatch. Ordinary
// foreground operations must not retry into a saturated pool.
export function transientBeforeDispatch(error:unknown){
 const code=errorCode(error);
 return code==='PG_POOL_TIMEOUT'||code==='53300'||transient.has(code);
}

// One monitor per service, retained across reconnects. A failed sample has
// unknown backlog and must never be reported as an empty queue.
export function recoveryLog(component:Component){
 let last='',at=0;
 const failures=new Map<string,number>();
 function emit(level:'info'|'warn'|'error',event:string,details:Record<string,string|number>){
  at=Date.now();
  console[level](JSON.stringify({time:new Date(at).toISOString(),component,event,...details}));
 }
 return {
  failure(dependency:Dependency,error:unknown){
   const code=errorCode(error),key=dependency+':'+code;
   // A single socket loss can alternate worker and events errors many
   // times within a millisecond. Bound each known source independently.
   const previous=failures.get(key);
   if(previous!==undefined&&Date.now()-previous<30000)return;
   failures.set(key,Date.now());
   last='unavailable';
   emit('error','unavailable',{dependency,code});
  },
  success(stats:Record<string,number>){
   const data:Record<string,number>={};
   for(const key of counters)if(Number.isSafeInteger(stats[key])&&stats[key]>=0)data[key]=stats[key];
   const attention=data.pending||data.failed||data.insufficient||data.mismatch||data.unconfirmed||
    data.stale||data.unknown||data.unpriced||data.blocked;
   const state=data.paused?'paused':attention?'backlog':'snapshot';
   const restored=last==='unavailable';
   failures.clear();
   if(last===state&&Date.now()-at<(state==='snapshot'?300000:30000))return;
   const cleared=last==='backlog'||last==='paused';
   last=state;
   if(state!=='snapshot')emit('warn',state,data);
   else emit('info',restored||cleared?'recovered':'snapshot',data);
  }
 };
}
