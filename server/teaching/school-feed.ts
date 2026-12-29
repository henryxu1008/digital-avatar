import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {Readable} from 'node:stream';
import type {ReadableStream} from 'node:stream/web';
import type {Pool,PoolClient} from 'pg';
import {applySchoolFeed} from './school-directory.ts';

const limit=8*1024*1024;
type Failure='configuration'|'source'|'payload'|'rejected'|'database'|'interrupted';
type Result={status:'applied'|'unchanged'|'busy';revision?:number};
type Source={file:string}|{url:URL;token:string};

export function endpoint(raw:string){
 if(!/^https:\/\//i.test(raw)||/[\s\\?#]/.test(raw))throw Error();
 const url=new URL(raw);
 if(url.protocol!=='https:'||url.username||url.password)throw Error();
 return url;
}

function source(env:NodeJS.ProcessEnv):Source{
 const {SCHOOL_FEED_FILE:file,SCHOOL_FEED_URL:url,SCHOOL_FEED_TOKEN:token}=env;
 if(file&&!url&&!token&&isAbsolute(file)&&!/^[/\\]{2}/.test(file))return {file};
 if(!file&&url&&token&&token.length<=4096&&/^[a-zA-Z0-9._~+/-]+=*$/.test(token))
  return {url:endpoint(url),token};
 throw Error();
}

// Bound decoded bytes even if the server omits Content-Length or compresses
// its response. Never import a prefix of a large or unfinished delivery.
async function bounded(stream:Readable){
 const chunks:Buffer[]=[];
 let bytes=0;
 for await(const chunk of stream){
  bytes+=chunk.length;
  if(bytes>limit)throw Error();
  chunks.push(chunk);
 }
 return Buffer.concat(chunks,bytes);
}

async function readDelivery(input:Source){
 if('file' in input){
  if(!(await lstat(input.file)).isFile())throw Error();
  const handle=await open(input.file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const before=await handle.stat();
   if(!before.isFile()||before.size>limit)throw Error();
   const data=await bounded(handle.createReadStream({autoClose:false,end:limit}));
   const after=await handle.stat();
   if(data.length!==before.size||data.length!==after.size||after.mtimeMs!==before.mtimeMs)throw Error();
   return data;
  }finally{await handle.close()}
 }
 const response=await fetch(input.url,{headers:{Authorization:'Bearer '+input.token,Accept:'application/json'},
  signal:AbortSignal.timeout(15000),redirect:'error',cache:'no-store'});
 if(!response.body||response.status!==200||Number(response.headers.get('content-length'))>limit||
    !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')){
  await response.body?.cancel();
  throw Error();
 }
 return bounded(Readable.fromWeb(response.body as ReadableStream<Uint8Array>));
}

async function notify(hook:string,event:object){
 try{
  const response=await fetch(endpoint(hook),{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify(event),signal:AbortSignal.timeout(5000),redirect:'error'});
  await response.body?.cancel();
  return response.ok?'sent':'failed';
 }catch{return 'failed'}
}

export async function schoolFeedStatus(pool:Pool|PoolClient,iss:string){
 const {rows}=await pool.query(`SELECT last_attempt_at,running,last_success_at,last_revision,failures,
  last_failure_at,error_code,last_alert_at,alert_state FROM teaching.school_feed WHERE iss=$1`,[iss]);
 return rows[0]??null;
}

// Commit the outcome before attempting a notification. A broken webhook must
// not undo revocation or mask a failed feed. Coalesce each outage in PostgreSQL
// across process restarts, retry failed notifications and report recovery once.
async function finish(worker:PoolClient,iss:string,hook:string|undefined,outcome:Failure|number){
 const failure=typeof outcome==='string'?outcome:null;
 const {rows:[state]}=await worker.query(`UPDATE teaching.school_feed SET
  running=false,last_revision=coalesce($2,last_revision),
  last_success_at=CASE WHEN $3::text IS NULL THEN clock_timestamp() ELSE last_success_at END,
  failures=CASE WHEN $3 IS NULL THEN 0 ELSE failures+1 END,
  last_failure_at=CASE WHEN $3 IS NULL THEN last_failure_at ELSE clock_timestamp() END,
  error_code=coalesce($3,error_code),
  alert_state=CASE WHEN NOT $4 THEN 'off'
   WHEN $3 IS NOT NULL AND (failures=0 OR alert_state='off') THEN 'pending'
   WHEN $3 IS NULL AND failures>0 AND alert_state<>'off' THEN 'pending'
   ELSE alert_state END
  WHERE iss=$1 RETURNING failures,alert_state,
   last_alert_at<clock_timestamp()-interval '5 minutes' AS retry,
   last_alert_at<clock_timestamp()-interval '15 minutes' AS remind`,
  [iss,typeof outcome==='number'?outcome:null,failure,!!hook]);
 const event={component:'school-feed',event:failure?'failure':'recovery',reason:failure,failures:state.failures};
 if(hook&&(state.alert_state==='pending'||state.alert_state==='failed'&&state.retry||
    failure&&state.alert_state==='sent'&&state.remind)){
  const alert=await notify(hook,event);
  await worker.query('UPDATE teaching.school_feed SET last_alert_at=clock_timestamp(),alert_state=$2 WHERE iss=$1',[iss,alert]);
  if(alert==='failed')console.error(JSON.stringify({component:'school-feed',event:'notification-failed'}));
 }
 if(failure)console.error(JSON.stringify(event));
}

const schoolLock="hashtextextended('teaching.school-feed:' || $1,0)";

// One dedicated PostgreSQL session per invocation. Its advisory lock spans
// network I/O without an open transaction. Directory writes take the normal
// school lock on a separate pooled connection and check their own revision.
export async function runSchoolFeed(pool:Pool,env:NodeJS.ProcessEnv):Promise<Result>{
 const iss=env.SKILL_SESSION_ISSUER,hook=env.SCHOOL_FEED_WEBHOOK;
 const failed=()=>Error('School sync failed. Check school feed status and service logs.');
 let worker:PoolClient|undefined,result:Result|undefined,acquired=false;
 try{
  if(!iss||pool.options.max<2)throw Error();
  worker=await pool.connect();
  worker.on('error',()=>console.error(JSON.stringify({component:'school-feed',event:'connection-lost'})));
  const {rows:[lock]}=await worker.query(`SELECT pg_try_advisory_lock(${schoolLock}) AS acquired`,[iss]);
  acquired=lock.acquired;
  if(!acquired)return {status:'busy'};
  const previous=await worker.query('SELECT running FROM teaching.school_feed WHERE iss=$1',[iss]);
  if(previous.rows[0]?.running)await finish(worker,iss,hook,'interrupted');
  await worker.query(`INSERT INTO teaching.school_feed (iss,last_attempt_at,running) VALUES ($1,clock_timestamp(),true)
   ON CONFLICT (iss) DO UPDATE SET running=true,last_attempt_at=excluded.last_attempt_at`,[iss]);
  let stage:Failure='configuration';
  try{
   const input=source(env);
   stage='source';
   const bytes=await readDelivery(input);
   stage='payload';
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   stage='database';
   await worker.query('SELECT 1');
   stage='rejected';
   const {revision,replayed}=await applySchoolFeed(pool,iss,data);
   result={status:replayed?'unchanged':'applied',revision};
  }catch(error){
   if(stage==='rejected'&&!(error&&typeof error==='object'&&'status' in error&&[400,403,409].includes(Number(error.status))))
    stage='database';
  }
  await finish(worker,iss,hook,result?.revision??stage);
 }catch{
  console.error(JSON.stringify({component:'school-feed',event:'status-unavailable'}));
  throw failed();
 }finally{
  // Discarding a pooled client initiates socket shutdown but does not wait
  // for PostgreSQL to notice it. Acknowledge unlock before the next poll.
  try{
   if(worker&&acquired){
    const unlock=await worker.query(`SELECT pg_advisory_unlock(${schoolLock}) AS released`,[iss]);
    if(unlock.rows[0]?.released!==true)throw failed();
   }
  }catch{
   console.error(JSON.stringify({component:'school-feed',event:'unlock-unconfirmed'}));
   throw failed();
  }finally{worker?.release(true)}
 }
 if(!result)throw failed();
 return result;
}
