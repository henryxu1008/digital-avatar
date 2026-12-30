import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {capacityStatus,capacityTarget} from '../server/pilot-capacity.mjs';
import {verifyRecoveryEvidence,archiveDigest,recoveryLabel} from './pilot-recovery-evidence.mjs';
import {scope,stamp,fresh,limits,readReport,prepareManifest,deviceProofs} from './pilot-evidence.mjs';
import {checks,drained} from './pilot-watch.mjs';
import {tickets} from './pilot-alert-drill.mjs';
import {pilotReleaseTag} from '../server/deployment-config.mjs';

const positive=z.int().positive(),ms=z.number().nonnegative();
export const admissionRecords=Object.freeze(['web','execution','watch','capacity','recovery','field']);
export const admissionCriteria=z.strictObject({
 limits,maxRestoreSeconds:positive,maxRecoveryAgeSeconds:positive,requiredPeak:positive,
 capacityArgs:z.array(z.string()).nonempty(),ticket:recoveryLabel
});
const schema=scope.extend({
 ...admissionCriteria.shape,archive:archiveDigest,preparedAt:z.iso.datetime(),
 delivery:z.record(z.string(),archiveDigest).optional(),
 reports:z.strictObject(Object.fromEntries(admissionRecords.map(key=>[key,archiveDigest])))
});
const web=stamp.extend({service:z.literal('web'),port:positive.max(65535),
 executionPort:positive.max(65535),build:z.enum(['campus','remote']),
 deliveryId:archiveDigest.optional(),oidc:archiveDigest.optional(),login:z.string().optional(),
 dispatchStopped:z.literal(true).optional()});
const execution=stamp.extend({service:z.literal('execution'),port:positive.max(65535),deliveryId:archiveDigest.optional()});
const watch=stamp.extend({limits,deliveryId:archiveDigest.optional(),endsAt:z.iso.datetime().optional(),
 status:z.strictObject(Object.fromEntries(checks.map(key=>[key,z.literal(true)]))),
 latestRevocation:z.strictObject({revision:positive,issuedAt:z.iso.datetime(),recordedAt:z.iso.datetime(),sessions:positive}),
 metrics:z.record(z.string(),z.number().nullable())});
// The independently approved field record is needed even if no real user
// was revoked during the last monitoring interval. No account IDs or tokens.
const field=stamp.extend({
 evidence:archiveDigest,capacityDigest:archiveDigest,capacityAt:z.iso.datetime(),devices:positive.min(2),
 decidedAt:z.iso.datetime(),issuedAt:z.iso.datetime(),revision:positive,
 deniedAt:z.array(z.iso.datetime()).min(2),loginPeak:positive,
 deviceProofs:deviceProofs.optional(),historySource:archiveDigest.optional(),historyPlan:archiveDigest.optional(),
 alerts:tickets,
 schoolApproval:recoveryLabel,operatorApproval:recoveryLabel,roleReview:recoveryLabel,
 nginxCheck:recoveryLabel,rollbackReview:recoveryLabel,holdsReconciled:recoveryLabel,
 paidDispatchDisabled:recoveryLabel
});

function requireMatch(ok){if(!ok)throw Error('Invalid acceptance evidence')}
function match(value,plan,now,maxSeconds){
 for(const key of Object.keys(scope.shape))requireMatch(value[key]===plan[key]);
 requireMatch(fresh(value.checkedAt,now,maxSeconds)&&Date.parse(value.checkedAt)<=Date.parse(plan.preparedAt));
}
function validateCapacity(report,plan){
 requireMatch(report.releaseTag===pilotReleaseTag(plan));
 z.iso.datetime().parse(report.checkedAt);
 const requested=capacityTarget(plan.capacityArgs);
 requireMatch(requested.p95Ms!==null&&requested.minDurationSeconds>0&&isDeepStrictEqual(report.target,requested));
 const observed=report.observed;
 requireMatch(report.schoolDirectory==='current'&&report.schoolSessions===requested.teachers+requested.students);
 requireMatch(report.status==='passed'&&capacityStatus(requested,observed)==='passed');
 positive.parse(observed.rounds);
 ms.parse(observed.measuredMs);
 const worst=observed.worstP95;
 requireMatch(ms.parse(worst.p95Ms)<=requested.p95Ms&&requested.levels.includes(worst.stage)&&
  positive.parse(worst.round)<=observed.rounds);
}

// Assembly is not approval. The read-only reviewer must verify the policy,
// artifacts and ticket before recording this digest outside the bundle.
export async function prepare(directory,policyFile,now=Date.now()){
 return preparePolicy(directory,await readReport(policyFile),now);
}
export async function preparePolicy(directory,input,now=Date.now()){
 const policy=schema.omit({reports:true,preparedAt:true}).parse(input);
 return prepareManifest(directory,'plan.json',policy,admissionRecords,now);
}

// The approval digest is provided through a separate change-control channel.
// An evidence directory cannot authorize itself. No report executes a deploy.
export async function admission(directory,approvedDigest,now=Date.now(),requireDelivery=false){
 const blocked=[];
 const result={decision:'blocked',paidModels:'not-approved',blocked};
 let plan;
 try{
  archiveDigest.parse(approvedDigest);
  plan=schema.parse(await readReport(join(directory,'plan.json'),approvedDigest));
  requireMatch(fresh(plan.preparedAt,now,300));
 }catch{
  blocked.push('approval');
  return result;
 }
 const values={};
 for(const key of admissionRecords){
  try{
   const input=await readReport(join(directory,key+'.json'),plan.reports[key]);
   if(key==='recovery'){
    const {schoolId,release,configVersion,archive:digest,maxRecoveryAgeSeconds:maxAgeSeconds,maxRestoreSeconds}=plan;
    const report=verifyRecoveryEvidence(input,{schoolId,release,configVersion,digest,maxAgeSeconds,maxRestoreSeconds},now);
    requireMatch(Date.parse(report.completedAt)<=Date.parse(plan.preparedAt));
    values.recovery=report;
   }else if(key==='capacity'){
    validateCapacity(input,plan);
    values.capacity=input;
   }else{
    const report={web,execution,watch,field}[key].parse(input);
    match(report,plan,now,key==='watch'?120:key==='field'?86400:900);
    if(key==='watch'){
     const m=report.metrics;
     requireMatch(isDeepStrictEqual(report.limits,plan.limits));
     const since=now-Date.parse(report.checkedAt);
     for(const [metric,threshold] of [['source_age_ms','maxRevocationSeconds'],['sync_gap_ms','maxSyncGapSeconds'],
      ['audit_age_ms','maxAuditAgeSeconds']]){
      requireMatch(ms.parse(m[metric])+since<plan.limits[threshold]*1000);
     }
     requireMatch(ms.parse(m.remaining_ms)>since&&m.failures===0&&m.audit_current===1);
     requireMatch(m.oldest_order_ms===null||ms.parse(m.oldest_order_ms)+since<=300000);
     requireMatch(m.running_ms===null||ms.parse(m.running_ms)+since<=90000);
     requireMatch(positive.parse(m.revocations)&&ms.parse(m.revocation_max_ms)<=plan.limits.maxRevocationSeconds*1000);
     requireMatch(positive.parse(m.revoked_sessions)>=2&&drained(m));
     requireMatch(positive.parse(m.roster_revision)>=report.latestRevocation.revision);
    }
    if(key==='field'){
     requireMatch(report.capacityDigest===plan.reports.capacity&&fresh(report.capacityAt,Date.parse(report.checkedAt),86400));
     requireMatch(report.schoolApproval!==report.operatorApproval&&report.loginPeak>=plan.requiredPeak);
     requireMatch(fresh(report.decidedAt,now,86400)&&fresh(report.capacityAt,now,86400));
     const decided=Date.parse(report.decidedAt),issued=Date.parse(report.issuedAt),end=Date.parse(report.checkedAt);
     requireMatch(decided<=issued);
     requireMatch(report.deniedAt.length===report.devices&&fresh(report.issuedAt,end,86400));
     for(const when of report.deniedAt){
      const at=Date.parse(when);
      requireMatch(issued<=at&&at<=end&&at-decided<=plan.limits.maxRevocationSeconds*1000);
     }
    }
    values[key]=report;
   }
  }catch{blocked.push(key)}
 }
 if(values.web&&values.execution&&
  (values.web.executionPort!==values.execution.port||values.web.port===values.execution.port))blocked.push('service-ports');
 if(values.watch&&values.field&&Date.parse(values.watch.checkedAt)<Date.parse(values.field.checkedAt))blocked.push('watch-before-drill');
 if(values.recovery&&values.field&&Date.parse(values.recovery.completedAt)>Date.parse(values.field.checkedAt))
  blocked.push('review-before-recovery');
 if(values.capacity&&values.field&&values.capacity.checkedAt!==values.field.capacityAt)blocked.push('capacity-time');
 if(values.watch&&values.field){
  const event=values.watch.latestRevocation,field=values.field;
  const issued=Date.parse(event.issuedAt),recorded=Date.parse(event.recordedAt);
  if(event.revision!==field.revision||issued!==Date.parse(field.issuedAt)||recorded<issued||
     recorded>Math.min(...field.deniedAt.map(time=>Date.parse(time)))||event.sessions<field.devices||
     event.sessions>values.watch.metrics.revoked_sessions||recorded-issued>values.watch.metrics.revocation_max_ms)
   blocked.push('revocation-batch');
 }
 if(requireDelivery||plan.delivery||values.web?.deliveryId||values.execution?.deliveryId||values.watch?.deliveryId){
  try{
   requireMatch(plan.delivery);
   const {verifyDelivery}=await import('./pilot-delivery.mjs');
   await verifyDelivery(directory,plan,values,now);
  }catch{blocked.push('delivery')}
 }
 if(plan.environment!=='target')blocked.push('simulation');
 if(!blocked.length)result.decision=plan.delivery?'eligible-for-school-review':'diagnostic-only';
 return {...result,release:plan.release,target:plan.target,ticket:plan.ticket};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const result=process.argv[2]==='--prepare'&&process.argv.length===5?
  await prepare(process.argv[3],process.argv[4]).catch(()=>({decision:'blocked',blocked:['preparation']})):
  await admission(process.argv[2],process.argv.length===4?process.argv[3]:undefined);
 console.log(JSON.stringify(result));
 if(result.blocked?.length||result.decision==='diagnostic-only')process.exitCode=1;
}
