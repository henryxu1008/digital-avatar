type Component='teaching'|'course-chat'|'experiment-rewards'|'studio'|'ai-accounting'|'ai-settlements';
type Dependency='teaching'|'postgres'|'redis'|'queue'|'worker'|'events';
const counters=['pending','processed','failed','insufficient','redisFailed','postgresFailed','invalid',
 'waiting','active','delayed','retainedFailed','paused','mismatch','unconfirmed','stale','unknown','unpriced','blocked'] as const;
const codes=new Set(['ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','EPIPE','ERR_STREAM_DESTROYED',
 '08000','08001','08003','08006','53300','57P01','57P02','57P03','57014','42P01','42501','25006','LOOP_EXIT']);

export type DeliveryFailure='redisFailed'|'postgresFailed'|'invalid';
export function deliveryFailures(){
 const counts:Record<string,number>={failed:0};
 return {counts,record(reason:DeliveryFailure){
  counts.failed++;
  counts[reason]=(counts[reason]??0)+1;
 }};
}

// Never serialize a driver message, stack, URL, job payload or key. Even an
// error code may originate from an external service, so allow known codes only.
function errorCode(error:unknown){
 if(error instanceof Error){
  for(const cause of [error,error.cause]){
   if(cause instanceof Error&&'code' in cause&&typeof cause.code==='string'&&codes.has(cause.code))return cause.code;
  }
  if(error.name==='TimeoutError'||error.name==='AbortError')return 'timeout';
  if('status' in error&&error.status===503)return 'unavailable';
 }
 return 'unknown';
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
