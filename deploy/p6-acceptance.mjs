import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {admission} from './pilot-admission.mjs';
import {scope,stamp,fresh,prepareManifest,readReport,sha256,reportBytes} from './pilot-evidence.mjs';
import {archiveDigest as hash,releaseId} from './pilot-recovery-evidence.mjs';

const count=z.int().nonnegative(),positive=z.int().positive(),zero=z.literal(0);
const kinds=['roster','browser','postgres','redis','sqlite','files','wallet'];
const domain=z.strictObject({source:count,imported:count,reused:count,excluded:count,pending:zero,failed:zero,
 sourceDigest:hash,projectedDigest:hash,exclusions:hash.optional()}).refine(d=>
 d.source===d.imported+d.reused+d.excluded&&d.sourceDigest===d.projectedDigest&&
 (d.excluded===0||!!d.exclusions));
const latency=z.number().positive();
const records={
 migration:stamp.extend({snapshot:hash,sharedState:z.literal('postgres'),sharedImport:hash,
  sharedDifferences:zero,domains:z.strictObject(Object.fromEntries(kinds.map(k=>[k,domain]))),
  suspendedAccounts:count,replayWrites:zero,missingFiles:zero,orphanLinks:zero,balanceDifferences:zero,importedLocalPermissions:zero})
  .refine(r=>['roster','postgres','wallet'].every(k=>r.domains[k].imported+r.domains[k].reused>0)),
 integration:stamp.extend({evidence:hash,identityDevices:positive.min(2),incrementalRoster:positive,
  liveProviders:z.array(hash).min(5),localModels:z.array(hash).min(3),firstTokenMaxMs:latency,localP95Ms:latency,
  objectBytes:positive,notificationReceipts:positive,sandboxPayments:positive,sandboxRefunds:positive,
  unconfirmed:zero,duplicateCharges:zero}).refine(r=>[r.liveProviders,r.localModels].every(ids=>new Set(ids).size===ids.length)),
 load:stamp.extend({evidence:hash,experimentParticipants:positive.min(70),singleNodeInFlight:positive.min(500),
  registered:positive.min(5000),readBack:positive,instances:positive.min(2),peakModelStreams:positive,
  httpP95Ms:latency,errors:zero,crossNodeDifferences:zero,duplicateCharges:zero,
  observedSeconds:positive,unavailableSeconds:count,rollingUpdateDisconnects:zero})
  .refine(r=>r.readBack===r.registered&&r.unavailableSeconds<=r.observedSeconds*0.005),
 faults:stamp.extend({evidence:hash,hosts:z.array(hash).min(2),hostTakeovers:positive,
  postRevokeReads:zero,offlineReplays:positive,concurrentEdits:positive,postDebitCrashes:positive,
  streamResumes:positive,rejectedAfterRevocation:positive,rejectedAfterWithdrawal:positive,
  stuckHolds:zero,duplicateCharges:zero,unreconciled:zero}),
 settlement:stamp.extend({evidence:hash,batches:positive,chargedUnits:positive,authorUnits:positive,
  platformUnits:count,creditedUnits:positive,missingReceipts:zero,duplicateCredits:zero,selfApprovals:zero,
  journalDifferences:zero}).refine(r=>r.chargedUnits===r.authorUnits+r.platformUnits&&r.authorUnits===r.creditedUnits),
 rollback:stamp.extend({evidence:hash,previous:releaseId,snapshot:hash,oldCheckpoint:hash,newCheckpoint:hash,
  rollbackMs:positive,oldLoginAccepted:zero,writesLost:zero,afterWrite:z.literal('forward-repair')}),
 onsite:stamp.extend({evidence:hash,materials:z.array(hash).min(24),roles:z.array(hash).min(13)})
  .refine(r=>[r.materials,r.roles].every(ids=>new Set(ids).size===ids.length))
};
export const sections=Object.keys(records);
// Local contracts may tighten the platform baseline, never relax it.
const thresholds=z.strictObject({maxHttpP95Ms:latency.max(1500),maxFirstTokenMs:latency.max(3000),
 maxLocalP95Ms:latency.max(2000),minObservationSeconds:positive,maxRollbackMs:positive,minModelStreams:positive});
const policy=scope.extend({pilotPlan:hash,...thresholds.shape});
const manifest=policy.extend({reports:z.strictObject(Object.fromEntries(sections.map(k=>[k,hash]))),preparedAt:z.iso.datetime()});
const check=value=>{if(!value)throw Error('Inconsistent evidence')};
export async function prepareP6(dir,limits,now=Date.now()){
 const bytes=await reportBytes(join(dir,'plan.json'));
 const site=scope.strip().parse(JSON.parse(bytes.toString('utf8')));
 return prepareManifest(dir,'p6.json',{...site,...thresholds.parse(limits),pilotPlan:sha256(bytes)},sections,now);
}

// This only qualifies evidence for human review. A restricted pilot cannot
// authorize paid traffic, settlement, a deployment or a rollback.
export async function evaluateP6(dir,approval,now=Date.now()){
 const blocked=[];
 const result={decision:'blocked',blocked,paidModels:'not-approved',releaseAuthorized:false};
 let plan;
 try{
  hash.parse(approval);
  plan=manifest.parse(await readReport(join(dir,'p6.json'),approval));
  check(fresh(plan.preparedAt,now,300));
 }catch{return {...result,blocked:['approval']}}
 const match=r=>Object.keys(scope.shape).every(k=>r[k]===plan[k]);
 if(plan.environment!=='target')blocked.push('simulation');
 const reports={},seen=new Set();
 for(const key of sections){
  try{
   const report=records[key].parse(await readReport(join(dir,key+'.json'),plan.reports[key]));
   check(match(report)&&fresh(report.checkedAt,now,86400)&&Date.parse(report.checkedAt)<=Date.parse(plan.preparedAt));
   const proof=report.evidence??report.snapshot;
   check(!seen.has(proof));seen.add(proof);
   if(key==='faults')check(new Set(report.hosts).size===report.hosts.length);
   if(key==='integration')check(report.localP95Ms<=plan.maxLocalP95Ms&&report.firstTokenMaxMs<=plan.maxFirstTokenMs);
   if(key==='load')check(report.httpP95Ms<=plan.maxHttpP95Ms&&report.peakModelStreams>=plan.minModelStreams&&
    report.observedSeconds>=plan.minObservationSeconds);
   if(key==='rollback')check(report.rollbackMs<=plan.maxRollbackMs&&report.previous!==plan.release);
   reports[key]=report;
  }catch{blocked.push(key)}
 }
 try{
  const pilot=await readReport(join(dir,'plan.json'),plan.pilotPlan);
  check(match(pilot));
  const decision=await admission(dir,plan.pilotPlan,now,true);
  check(decision.decision==='eligible-for-school-review');
  const recovery=await readReport(join(dir,'recovery.json'),pilot.reports.recovery);
  const rollback=reports.rollback;
  check([46,47].includes(recovery.migration?.from)&&recovery.migration.to===50&&recovery.validVisitorSessions===0&&
   recovery.schoolWideHolds===0&&recovery.activeHolds===reports.migration?.suspendedAccounts&&
   recovery.digest===reports.migration?.snapshot&&recovery.digest===rollback?.snapshot&&
   recovery.rollbackRelease===rollback.previous&&recovery.rollbackCheckpoint===rollback.oldCheckpoint&&
   recovery.upgradedCheckpoint===rollback.newCheckpoint&&
   recovery.migration.rows===reports.migration.domains.postgres.source&&
   recovery.migration.projectionDigest===reports.migration.domains.postgres.projectedDigest);
 }catch{blocked.push('pilot-and-recovery')}
 if(!blocked.length)result.decision='eligible-for-review';
 return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const args=process.argv.slice(2);
  const result=args[0]==='--prepare'&&args.length===3?await prepareP6(args[1],await readReport(args[2])):
   await evaluateP6(args[0],args.length===2?args[1]:undefined);
  console.log(JSON.stringify(result));
  if(result.blocked?.length)process.exitCode=1;
 }catch{console.error('P6 evidence preparation failed');process.exitCode=1}
}
