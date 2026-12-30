import {operatorDatabase,publishOperatorFile} from '../server/teaching/operator-files.ts';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {z} from 'zod';
import {snapshot} from '../server/teaching/db.ts';
import {schoolOperator} from '../server/teaching/school-operator.ts';
import {pilotOpenWork} from '../server/teaching/studio-report.ts';
import {schoolDispatchStopped} from '../server/teaching/ai-limits.ts';
import {schoolGrants} from '../server/teaching/school-grants.mjs';
import {schoolFeedStatus} from '../server/teaching/school-feed.ts';
import {schoolSyncStatus,schoolRevocationStatus} from '../server/teaching/school-directory.ts';
import {context,thresholds,readReport,fresh} from './pilot-evidence.mjs';
import {matchesPilotRelease,pilotRelease} from '../server/deployment-config.mjs';
import {archiveDigest} from './pilot-recovery-evidence.mjs';

const archive=z.strictObject({schoolId:z.string(),issuer:z.string(),verifiedAt:z.iso.datetime(),
 count:z.int().positive(),highWater:z.string().regex(/^[1-9]\d{0,18}$/),digest:archiveDigest});
const age=(time,now)=>time==null?null:now-new Date(time).getTime();
const within=(ms,s)=>Number.isFinite(ms)&&ms>=0&&ms<=s*1000;
export const checks=['live','ready','database','clock','source','scheduler','notification','revocation','archive','orders','school',
 'budget','ledger','studio'];
const counts={ai:['active','stale','pending','mismatch','unconfirmed'],studio:['waiting','running','overdue','failed']};
const workKeys=Object.entries(counts).flatMap(([group,keys])=>keys.map(key=>[group+'_'+key,key]));

// A failed task retained for follow-up is not an outstanding charge or a
// live worker. A tagged delivery must be drained before field admission.
export function drained(metrics){
 return metrics?.dispatch_stopped===1&&workKeys.every(([metric,key])=>key==='failed'?
  Number.isSafeInteger(metrics[metric])&&metrics[metric]>=0:metrics[metric]===0);
}

async function health(env,route,transport){
 const result=await transport(new URL(route,env.PLATFORM_ORIGIN),{signal:AbortSignal.timeout(7500),redirect:'error',cache:'no-store'});
 if(result.status!==200||!matchesPilotRelease(result.headers,pilotRelease(env))||
    !result.headers.get('content-type')?.startsWith('application/json')){
  await result.body?.cancel();
  return false;
 }
 return (await result.json()).status==='ok';
}

// The source and the verifier advance independently. A new committed event
// after verification is normal. A restored, older source cannot qualify.
async function readState(pool,env){
 return snapshot(pool,async client=>{
  const issuer=await schoolOperator(client,env,'monitor');
  const policy=await schoolSyncStatus(client,issuer);
  const feed=await schoolFeedStatus(client,issuer);
  const revocations=await schoolRevocationStatus(client,issuer);
  const stopped=await schoolDispatchStopped(client,issuer);
  const {rows:[work]}=await client.query(pilotOpenWork,[issuer]);
  const {rows:[summary]}=await client.query(`SELECT clock_timestamp() AS now,
    (SELECT count(*) FROM teaching.school_audit WHERE iss=$1) AS records,
    (SELECT max(event_id) FROM teaching.school_audit WHERE iss=$1) AS last,
    (SELECT min(o.created_at) FROM teaching.model_orders o JOIN teaching.model_duties d USING(duty)
      WHERE d.iss=$1 AND o.completed_at IS NULL) AS oldest,
    EXISTS(SELECT FROM teaching.school_holds WHERE iss=$1 AND target='' AND active) AS held`,[issuer]);
  return {policy,feed,revocations,summary,work,stopped};
 });
}

export async function observe(env,{transport=fetch,pool}={}){
 const checkedAt=new Date().toISOString();
 const site=context(env),policyLimits=thresholds(env);
 const status=Object.fromEntries(checks.map(key=>[key,false]));
 if(!pool&&!env.PILOT_MONITOR_DATABASE_URL)throw Error('A separate monitor login is required');
 if(['TEACHING_DATABASE_URL','MODEL_OPS_DATABASE_URL','AUDIT_DATABASE_URL','SKILL_SESSION_SECRET','SKILL_REDIS_TOKEN',
  'SCHOOL_OIDC_CLIENT_SECRET','SCHOOL_FEED_TOKEN','PILOT_BINDING_KEY','OPENAI_ADMIN_KEY','OPENAI_API_KEY',
  'SKILL_CONFIG_ENCRYPTION_KEY','SKILL_EXECUTION_TOKENS','PAYMENT_CONFIG_KEY','SERVICE_SHARING_ENCRYPTION_KEY',
  'UPSTASH_REDIS_REST_TOKEN','SCHOOL_FEED_WEBHOOK'].some(key=>env[key]))throw Error('Use a separate monitoring environment');
 const own=!pool;
 pool??=new Pool({connectionString:operatorDatabase(env.PILOT_MONITOR_DATABASE_URL).href,max:1,connectionTimeoutMillis:4000,
  statement_timeout:4000,query_timeout:5000,options:'-c default_transaction_read_only=on'});
 const metrics={};
 let latestRevocation=null;
 try{
  const [live,ready,state,receipt]=await Promise.allSettled([
   health(env,'/healthz',transport),health(env,'/readyz',transport),
   readState(pool,env),Promise.resolve().then(async()=>{
    if(!env.AUDIT_STATUS_FILE||!isAbsolute(env.AUDIT_STATUS_FILE)||env.AUDIT_STATUS_FILE===env.PILOT_METRICS_FILE)
     throw Error('Expected separate audit status file');
    return archive.parse(await readReport(env.AUDIT_STATUS_FILE));
   })
  ]);
  status.live=live.status==='fulfilled'&&live.value===true;
  status.ready=ready.status==='fulfilled'&&ready.value===true;
  if(state.status==='fulfilled'){
   const {policy,feed,revocations,summary,work,stopped}=state.value;
   latestRevocation=revocations.latest;
   const now=summary.now.getTime(),lag=age(feed?.last_success_at,now);
   status.database=true;
   status.clock=Math.abs(now-Date.now())<30000;
   status.school=!summary.held;
   status.budget=stopped;
   status.ledger=work.stale===0&&work.unconfirmed===0&&work.active===0;
   status.studio=work.overdue===0;
   metrics.roster_revision=policy.revision;
   metrics.dispatch_stopped=Number(stopped);
   for(const [metric,key] of workKeys)metrics[metric]=work[key];
   status.source=policy.mode==='current'&&policy.remainingMs>0&&policy.ageMs>=0&&
    policy.maxAgeSeconds<=policyLimits.maxRevocationSeconds&&policy.maxAgeSeconds>policyLimits.maxSyncGapSeconds;
   status.scheduler=!!feed&&feed.failures===0&&feed.last_revision===policy.revision&&
    within(lag,policyLimits.maxSyncGapSeconds)&&(!feed.running||within(age(feed.last_attempt_at,now),90));
   status.notification=feed?.alert_state==='sent'||policyLimits.alerts==='external'&&feed?.alert_state==='off';
   status.orders=!summary.oldest||within(age(summary.oldest,now),300);
   status.revocation=revocations.observed===0||within(revocations.worstLagMs,policyLimits.maxRevocationSeconds);
   Object.assign(metrics,{source_age_ms:policy.ageMs,remaining_ms:policy.remainingMs,sync_gap_ms:lag,revocations:revocations.observed,
    revoked_sessions:revocations.revokedSessions,revocation_max_ms:revocations.worstLagMs,
    running_ms:feed?.running?age(feed.last_attempt_at,now):null,oldest_order_ms:age(summary.oldest,now),failures:feed?.failures});
   if(receipt.status==='fulfilled'){
    const r=receipt.value;
    metrics.audit_age_ms=age(r.verifiedAt,now);
    status.archive=r.schoolId===site.schoolId&&r.issuer===env.SKILL_SESSION_ISSUER&&
     fresh(r.verifiedAt,now,policyLimits.maxAuditAgeSeconds)&&r.count<=Number(summary.records)&&
     BigInt(r.highWater)<=BigInt(summary.last??0);
    // Allow replication lag during monitoring. Admission requires a
    // reconciled snapshot, including the actual device revocation drill.
    metrics.audit_current=Number(status.archive&&r.count===Number(summary.records)&&r.highWater===summary.last&&
     (!latestRevocation||Date.parse(r.verifiedAt)>=Date.parse(latestRevocation.recordedAt)));
   }
  }
 }finally{if(own)await pool.end()}
 const {deliveryId,endsAt}=pilotRelease(env);
 return {...site,checkedAt,limits:policyLimits,status,metrics,latestRevocation,...(deliveryId?{deliveryId,endsAt}:{})};
}

export function exposition(report){
 const lines=['digital_avatar_watch_timestamp_seconds '+Math.floor(Date.parse(report.checkedAt)/1000)];
 for(const key of checks){
  // The database incident already pages the operator. No measured zero
  // exists for the dependent probes when their snapshot failed.
  if(!report.status.database&&!['live','ready','database'].includes(key))continue;
  lines.push('digital_avatar_watch_ok{check="'+key+'"} '+Number(report.status[key]));
 }
 for(const [key,value] of Object.entries(report.metrics)){
  if(Number.isFinite(value))lines.push('digital_avatar_watch_'+key+' '+value);
 }
 return lines.join('\n')+'\n';
}
export async function emitMetrics(file,report){
 if(!isAbsolute(file)||!file.endsWith('.prom'))throw Error('Expected an absolute .prom path');
 await publishOperatorFile(file,exposition(report));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 if(process.argv.length===3&&process.argv[2]==='--grants')console.log(schoolGrants('monitor','school_monitor').sql);
 else try{
  if(process.argv.length!==2)throw Error('Invalid arguments');
  const report=await observe(process.env);
  await emitMetrics(process.env.PILOT_METRICS_FILE,report);
  console.log(JSON.stringify(report));
  if(!checks.every(key=>report.status[key]))process.exitCode=1;
 }catch{
  console.error('School monitor unavailable. Check independent configuration and metric freshness.');
  process.exitCode=1;
 }
}
