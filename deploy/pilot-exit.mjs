import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {z} from 'zod';
import {operatorDatabase} from '../server/deployment-config.mjs';
import {snapshot} from '../server/teaching/db.ts';
import {schoolOperator} from '../server/teaching/school-operator.ts';
import {pilotOpenWork} from '../server/teaching/studio-report.ts';
import {schoolDispatchStopped} from '../server/teaching/ai-limits.ts';
import {scope,stamp,context,readReport,prepareManifest,fresh,sha256,deviceProofs,verifiedDevices} from './pilot-evidence.mjs';
import {archiveDigest,recoveryLabel,verifyRecoveryEvidence} from './pilot-recovery-evidence.mjs';

const positive=z.int().positive(),time=z.iso.datetime();
const ticket=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/);
const auditPosition={issuer:z.string().min(1),count:positive,highWater:z.string().regex(/^[1-9]\d{0,18}$/)};
const receipt=z.strictObject({...auditPosition,schoolId:scope.shape.schoolId,verifiedAt:time,digest:archiveDigest});
const pending=['sessions','grants','orders','feed','batches','waiting','running','overdue','rewards',
 'active','stale','pending','mismatch','unconfirmed'];
const frozen=stamp.extend({...auditPosition,ticket,heldAt:time,activeHolds:positive,dispatchStopped:z.literal(true),
 revokedSessions:positive.min(2),failed:z.int().nonnegative(),...Object.fromEntries(pending.map(key=>[key,z.literal(0)]))});
const retention={retentionOwner:recoveryLabel,retentionUntil:time};
const inventory=stamp.extend({ticket,archive:archiveDigest,checkpointDigest:archiveDigest,auditDigest:archiveDigest,
 ...retention,retainedFailed:z.int().nonnegative(),sqliteCount:z.int().nonnegative(),fileSets:z.int().nonnegative(),
 tables:z.record(z.string(),z.int().nonnegative())});
const handover=stamp.extend({ticket,archive:archiveDigest,auditDigest:archiveDigest,inventoryDigest:archiveDigest,
 schoolApproval:recoveryLabel,operatorApproval:recoveryLabel,received:recoveryLabel,ingressClosed:recoveryLabel,
 credentialsRevoked:recoveryLabel,queueDrained:recoveryLabel,ledgerClosed:recoveryLabel,
 ...retention,devicesDenied:positive.min(2),deviceProofs,reloginDeniedAt:time});
const files=['snapshot','audit','checkpoint','recovery','inventory','handover'];
const policy=scope.extend({ticket,archive:archiveDigest,maxRestoreSeconds:positive,maxRecoveryAgeSeconds:positive});
const manifest=policy.extend({preparedAt:time,reports:z.strictObject(Object.fromEntries(files.map(k=>[k,archiveDigest])))});

// This is a point-in-time read after the operator fenced ALL writers.
// Inspect the source: a cold restore invalidates sessions and permits by
// design, even if the originals were never revoked.
export async function exitSnapshot(env){
 const site=context(env);
 if(['TEACHING_DATABASE_URL','MODEL_OPS_DATABASE_URL','AUDIT_DATABASE_URL','PILOT_MONITOR_DATABASE_URL',
  'PILOT_BINDING_KEY','SCHOOL_OIDC_CLIENT_SECRET','SKILL_REDIS_TOKEN','SKILL_SESSION_SECRET',
  'OPENAI_API_KEY','OPENAI_ADMIN_KEY','SCHOOL_FEED_TOKEN'].some(key=>env[key]))throw Error('Use a separate exit verifier');
 const db=new Pool({connectionString:operatorDatabase(env.PILOT_EXIT_DATABASE_URL).href,max:1,
  connectionTimeoutMillis:5000,statement_timeout:15000,options:'-c default_transaction_read_only=on'});
 try{
  return await snapshot(db,async client=>{
   await client.query('SET LOCAL row_security=off');
   const issuer=await schoolOperator(client,env,'exit');
   const dispatchStopped=await schoolDispatchStopped(client,issuer);
   const {rows:[row]}=await client.query(`
    SELECT transaction_timestamp() AS "checkedAt",h.ticket,a.occurred_at AS "heldAt",a.affected_count AS "revokedSessions",
     (SELECT count(*)::int FROM teaching.school_holds WHERE active) AS "activeHolds",
     (SELECT count(*)::int FROM teaching.school_audit WHERE iss=$1) AS count,
     (SELECT max(event_id)::text FROM teaching.school_audit WHERE iss=$1) AS "highWater",
     (SELECT count(*)::int FROM teaching.school_sessions) AS sessions,
     (SELECT count(*)::int FROM teaching.model_duties WHERE revoked_at IS NULL) AS grants,
     (SELECT count(*)::int FROM teaching.model_orders WHERE completed_at IS NULL) AS orders,
     (SELECT count(*)::int FROM teaching.school_feed WHERE running) AS feed,
     (SELECT count(*)::int FROM teaching.experiment_rewards WHERE credited_at IS NULL) AS rewards,
     work.*
    FROM teaching.school_holds h JOIN teaching.school_audit a ON a.iss=h.iss AND a.ticket=h.ticket
     AND a.action='emergency.suspend' AND a.account_id IS NULL
    CROSS JOIN (${pilotOpenWork}) work
    WHERE h.iss=$1 AND h.target='' AND h.active AND NOT EXISTS(SELECT FROM teaching.schools WHERE iss<>$1)
    `,[issuer]);
   if(!row)throw Error('Missing school hold');
   return {...site,...row,issuer,dispatchStopped,heldAt:row.heldAt.toISOString(),checkedAt:row.checkedAt.toISOString()};
  });
 }finally{await db.end()}
}

export async function prepareExit(dir,policyFile,now=Date.now()){
 const rules=policy.parse(await readReport(policyFile));
 return prepareManifest(dir,'exit-plan.json',rules,files,now);
}

export async function reviewExit(dir,digest,now=Date.now()){
 const blocked=[];
 let stage='approval';
 try{
  const plan=manifest.parse(await readReport(join(dir,'exit-plan.json'),archiveDigest.parse(digest)));
  const check=(value,key)=>{if(!value)blocked.push(key)};
  const read=async key=>{
   stage=key;
   return readReport(join(dir,key+'.json'),plan.reports[key]);
  };
  const matches=report=>Object.keys(scope.shape).every(key=>plan[key]===report[key])&&plan.ticket===report.ticket;
  check(plan.environment==='target','simulation');
  check(fresh(plan.preparedAt,now,300),'expired');
  const state=frozen.parse(await read('snapshot'));
  check(matches(state)&&fresh(state.checkedAt,now,120)&&Date.parse(state.checkedAt)<=Date.parse(plan.preparedAt),'source');
  const audit=receipt.parse(await read('audit'));
  check(audit.schoolId===plan.schoolId&&Object.keys(auditPosition).every(key=>state[key]===audit[key]),'audit-position');
  const {schoolId,release,configVersion,maxRestoreSeconds,maxRecoveryAgeSeconds:maxAgeSeconds,archive}=plan;
  const drill=verifyRecoveryEvidence(await read('recovery'),
   {schoolId,release,configVersion,digest:archive,maxRestoreSeconds,maxAgeSeconds},now);
  check(drill.rollbackRelease===release&&drill.rollbackConfigVersion===configVersion&&
   drill.activeHolds===state.activeHolds&&Date.parse(state.heldAt)<=Date.parse(drill.frozenAt),'freeze');
  const checkpoint=await read('checkpoint');
  const count=name=>checkpoint.tables.find(t=>t.relation==='teaching.'+name)?.count;
  check(sha256(JSON.stringify(checkpoint))===drill.rollbackCheckpoint&&count('school_sessions')===0&&
   count('school_audit')===state.count&&count('school_holds')>=state.activeHolds,'archive-state');
  const record=handover.parse(await read('handover'));
  check(matches(record)&&record.archive===archive&&record.auditDigest===audit.digest&&
   record.schoolApproval!==record.operatorApproval&&Date.parse(record.retentionUntil)>now,'transfer');
  const verified=Date.parse(audit.verifiedAt),accepted=Date.parse(record.checkedAt);
  const held=Date.parse(state.heldAt),frozenAt=Date.parse(drill.frozenAt);
  check(state.revokedSessions>=record.devicesDenied&&verifiedDevices(record.deviceProofs,record.devicesDenied,held,frozenAt)&&
   held<=Date.parse(record.reloginDeniedAt)&&Date.parse(record.reloginDeniedAt)<=frozenAt,'devices');
  const list=inventory.parse(await read('inventory'));
  check(matches(list)&&record.inventoryDigest===plan.reports.inventory&&list.archive===archive&&
   list.checkpointDigest===drill.rollbackCheckpoint&&list.auditDigest===audit.digest&&
   list.retainedFailed===state.failed&&state.failed<=count('studio_batches')&&
   list.sqliteCount===drill.sqliteCount&&list.fileSets===drill.fileSets&&
   list.retentionOwner===record.retentionOwner&&list.retentionUntil===record.retentionUntil&&
   Object.keys(list.tables).length===checkpoint.tables.length&&
   new Set(checkpoint.tables.map(t=>t.relation)).size===checkpoint.tables.length&&
   checkpoint.tables.every(t=>list.tables[t.relation]===t.count)&&
   Math.max(verified,Date.parse(drill.completedAt))<=Date.parse(list.checkedAt)&&Date.parse(list.checkedAt)<=accepted,'inventory');
  check(Date.parse(drill.frozenAt)<=verified&&verified<=accepted&&Date.parse(drill.completedAt)<=accepted&&
   accepted<=Date.parse(state.checkedAt),'sequence');
 }catch{blocked.push(stage)}
 return {decision:blocked.length?'blocked':'eligible-for-exit-review',blocked};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const args=process.argv.slice(2);
 try{
  if(args.length===1&&args[0]==='--snapshot'){
   const current=await exitSnapshot(process.env);
   console.log(JSON.stringify(current));
   if(!frozen.safeParse(current).success)process.exitCode=1;
  }else if(args.length===3&&args[0]==='--prepare'){
   console.log(JSON.stringify(await prepareExit(args[1],args[2])));
  }else if(args.length===2){
   const result=await reviewExit(...args);
   console.log(JSON.stringify(result));
   if(result.blocked.length)process.exitCode=1;
  }else throw Error();
 }catch{
  console.error('Exit verification unavailable. Keep the site closed and preserve evidence.');
  process.exitCode=1;
 }
}
