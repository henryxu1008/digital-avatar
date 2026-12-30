import assert from 'node:assert/strict';
import {rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {prepareP6,evaluateP6} from '../deploy/p6-acceptance.mjs';
import {sha256} from '../deploy/pilot-evidence.mjs';

// Synthetic values scoped to the existing school-delivery fixture only.
export async function p6Proofs({root,now,prior,prepareRun,site,snapshot}){
 const projectionDigest=sha256('projection');
 const migration={from:47,to:50,tables:119,rows:333,sequences:10,projectionDigest};
 const run=await prepareRun(({data})=>Object.assign(data.recovery,{migration,activeHolds:1,schoolWideHolds:0,validVisitorSessions:0}));
 assert.deepEqual(run.blocked,[]);
 const policy={maxHttpP95Ms:500,maxFirstTokenMs:1000,maxLocalP95Ms:2000,maxRollbackMs:5000,minModelStreams:4,minObservationSeconds:86400};
 await assert.rejects(prepareP6(root,{...policy,maxHttpP95Ms:1501},now));
 const stamp={...site,checkedAt:new Date(now-1000).toISOString()};
 const list=(tag,n)=>Array.from({length:n},(_,i)=>sha256(tag+i));
 const domain={source:333,imported:300,reused:30,excluded:3,exclusions:sha256('excluded'),pending:0,failed:0,
  sourceDigest:projectionDigest,projectedDigest:projectionDigest};
 const data={
  migration:{snapshot,sharedState:'postgres',sharedImport:sha256('shared'),sharedDifferences:0,suspendedAccounts:1,domains:Object.fromEntries(['roster','browser','postgres','redis','sqlite','files','wallet']
   .map(k=>[k,{...domain}])),replayWrites:0,missingFiles:0,orphanLinks:0,balanceDifferences:0,importedLocalPermissions:0},
  integration:{identityDevices:2,incrementalRoster:1,liveProviders:list('p',5),localModels:list('m',3),
   firstTokenMaxMs:800,localP95Ms:1000,objectBytes:1000,notificationReceipts:2,sandboxPayments:1,sandboxRefunds:1,
   unconfirmed:0,duplicateCharges:0},
  load:{experimentParticipants:70,singleNodeInFlight:500,registered:5000,readBack:5000,instances:2,
   peakModelStreams:4,httpP95Ms:250,errors:0,crossNodeDifferences:0,duplicateCharges:0,
   observedSeconds:86400,unavailableSeconds:0,rollingUpdateDisconnects:0},
  faults:{hosts:list('host',2),hostTakeovers:1,postRevokeReads:0,offlineReplays:1,concurrentEdits:1,postDebitCrashes:1,streamResumes:1,rejectedAfterRevocation:1,
   rejectedAfterWithdrawal:1,stuckHolds:0,duplicateCharges:0,unreconciled:0},
  settlement:{batches:1,chargedUnits:80,authorUnits:70,platformUnits:10,creditedUnits:70,
   missingReceipts:0,duplicateCredits:0,selfApprovals:0,journalDifferences:0},
  rollback:{previous:prior.release,snapshot,oldCheckpoint:'1'.repeat(64),newCheckpoint:'2'.repeat(64),
   rollbackMs:4000,oldLoginAccepted:0,writesLost:0,afterWrite:'forward-repair'},
  onsite:{materials:list('material',24),roles:list('role',13)}
 };
 async function seal(edit=()=>{}){
  const copy=structuredClone(data);edit(copy);
  for(const [key,row] of Object.entries(copy)){
   await writeFile(join(root,key+'.json'),JSON.stringify({...stamp,...(key==='migration'?{}:{evidence:sha256(key)}),...row}));
  }
  await rm(join(root,'p6.json'),{force:true});
  return (await prepareP6(root,policy,now)).digest;
 }
 const approved=await seal();
 assert.deepEqual(await evaluateP6(root,approved,now),{decision:'eligible-for-review',blocked:[],paidModels:'not-approved',releaseAuthorized:false});
 for(const digest of [undefined,sha256('other')])assert.deepEqual((await evaluateP6(root,digest,now)).blocked,['approval']);
 assert.deepEqual((await evaluateP6(root,approved,now+301000)).blocked,['approval']);
 await writeFile(join(root,'faults.json'),'{}');
 assert.deepEqual((await evaluateP6(root,approved,now)).blocked,['faults']);
 for(const [reason,edit] of [
  ['migration',r=>r.migration.domains.browser.source++],
  ['migration',r=>r.migration.missingFiles++],
  ['migration',r=>r.migration.sharedDifferences++],
  ['migration',r=>r.migration.sharedState='local'],
  ['faults',r=>r.faults.hosts.fill(sha256('host'))],
  ['faults',r=>r.faults.hostTakeovers--],
  ['faults',r=>r.faults.postRevokeReads++],
  ['integration',r=>r.integration.liveProviders.fill(sha256('same'))],
  ['load',r=>r.load.singleNodeInFlight--],
  ['load',r=>r.load.httpP95Ms=501],
  ['load',r=>r.load.unavailableSeconds=433],
  ['load',r=>r.load.observedSeconds--],
  ['load',r=>r.load.environment='simulation'],
  ['settlement',r=>r.settlement.creditedUnits++],
  ['faults',r=>r.faults.duplicateCharges++],
  ['pilot-and-recovery',r=>r.rollback.newCheckpoint=sha256('other')],
  ['pilot-and-recovery',r=>r.migration.suspendedAccounts=0],
  ['onsite',r=>r.onsite.roles.pop()]
 ])assert.ok((await evaluateP6(root,await seal(edit),now)).blocked.includes(reason),reason);
}
