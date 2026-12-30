import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {stamp,scope,readReport,reportBytes,sha256,fresh} from './pilot-evidence.mjs';
import {archiveDigest,recoveryLabel} from './pilot-recovery-evidence.mjs';
import {pilotReleaseTag} from '../server/deployment-config.mjs';

const indicators=['source','database','budget','ledger','studio'];
export const scenarios=Object.freeze([...indicators,'observer']);
const time=z.iso.datetime();
export const tickets=z.strictObject(Object.fromEntries([...scenarios,'recovery'].map(k=>[k,recoveryLabel])));
const receipt=z.strictObject({
 status:z.enum(['firing','resolved']),fingerprint:z.string().regex(/^[a-f0-9]{16}$/),
 alertname:z.enum(['SchoolCheckFailed','SchoolObserverMissing']),check:z.enum(indicators).nullable(),
 receiver:recoveryLabel,instance:recoveryLabel,schoolId:scope.shape.schoolId,releaseTag:archiveDigest,
 startsAt:time,endsAt:time.nullable(),receivedAt:time,digest:archiveDigest
});
// The observer's textfile is timestamped in whole seconds. The associated
// Prometheus rule is checked against this value in the contract tests.
export const observerStaleSeconds=120;
const seconds=z.int().min(1).max(86400);
export const monitorPolicy=z.strictObject({
 receiver:recoveryLabel,instance:recoveryLabel,maxDeliverySeconds:seconds,maxNotificationSeconds:seconds
}).refine(p=>p.maxNotificationSeconds<=p.maxDeliverySeconds);
export function feasibleDelivery(policy,directoryAge){
 return policy.maxDeliverySeconds>Math.max(directoryAge,observerStaleSeconds);
}
const pair=z.strictObject({faultAt:time,restoredAt:time,firing:receipt,resolved:receipt});
const timed=pair.extend({lastSampleAt:time});
const drill=stamp.extend({
 alerts:tickets,...monitorPolicy.shape,maxDirectoryAgeSeconds:seconds,
 cases:z.strictObject(Object.fromEntries(scenarios.map(key=>[key,['source','observer'].includes(key)?timed:pair])))
});

function requireProof(condition){
 if(!condition)throw Error('Inconsistent or incomplete alert delivery proof');
}

// For a dedicated drill route only. Keep the original webhook bytes in the
// school's evidence store. Omit links, annotations and unrelated labels.
export function alertReceipts(bytes,receivedAt){
 const message=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 requireProof(message.version==='4'&&message.truncatedAlerts===0&&Array.isArray(message.alerts)&&message.alerts.length);
 return message.alerts.map(({status,fingerprint,startsAt,endsAt,labels})=>{
  requireProof(labels.job==='school-pilot'&&labels.severity==='critical');
  return receipt.parse({status,fingerprint,alertname:labels.alertname,check:labels.check??null,
   receiver:message.receiver,instance:labels.instance,schoolId:labels.school_id,releaseTag:labels.pilot_release,
   startsAt,endsAt:status==='resolved'?endsAt:null,receivedAt,digest:sha256(bytes)});
 });
}

export function verifyAlertDrill(report,field,now=Date.now()){
 const r=drill.parse(report);
 const policy=monitorPolicy.strip().parse(r);
 requireProof(feasibleDelivery(policy,r.maxDirectoryAgeSeconds));
 const site=stamp.extend({alerts:tickets}).strip().parse(field);
 const end=Date.parse(r.checkedAt);
 requireProof(fresh(site.checkedAt,now,86400)&&end<=Date.parse(site.checkedAt));
 for(const key of Object.keys(scope.shape))requireProof(r[key]===site[key]);
 for(const key of Object.keys(r.alerts))requireProof(r.alerts[key]===site.alerts[key]);
 const seen=new Set(),windows=[],messages=new Set();
 requireProof(new Set(Object.values(r.alerts)).size===scenarios.length+1);
 for(const key of scenarios){
  const {faultAt,lastSampleAt,restoredAt,firing:f,resolved:s}=r.cases[key];
  const fault=Date.parse(faultAt),restore=Date.parse(restoredAt),first=Date.parse(f.receivedAt),last=Date.parse(s.receivedAt);
  // Keep the full outage clock. Only the separate notification clock
  // starts when the last valid directory or observer sample expires.
  let due=fault;
  if(lastSampleAt){
   const sample=Date.parse(lastSampleAt);
   due=sample+1000*(key==='observer'?observerStaleSeconds:r.maxDirectoryAgeSeconds);
   requireProof(sample<=fault&&fault<due);
  }
  requireProof(fresh(faultAt,now,86400)&&due<=Date.parse(f.startsAt)&&Date.parse(f.startsAt)<=first&&
   first<restore&&restore<=Date.parse(s.endsAt)&&Date.parse(s.endsAt)<=last&&last<=end);
  requireProof(first-fault<=r.maxDeliverySeconds*1000&&last-restore<=r.maxDeliverySeconds*1000);
  requireProof(first-due<=r.maxNotificationSeconds*1000&&last-restore<=r.maxNotificationSeconds*1000);
  requireProof(f.status==='firing'&&f.endsAt===null&&s.status==='resolved'&&s.endsAt!==null&&
   f.fingerprint===s.fingerprint&&!seen.has(f.fingerprint)&&s.startsAt===f.startsAt&&f.digest!==s.digest);
  seen.add(f.fingerprint);
  // A single incident can produce several alerts. Only independently
  // triggered and recovered exercises qualify for the school handover.
  requireProof(windows.every(window=>last<=window.start||fault>=window.end));
  windows.push({start:fault,end:last});
  for(const event of [f,s]){
   requireProof(!messages.has(event.digest));
   messages.add(event.digest);
   requireProof(event.receiver===r.receiver&&event.instance===r.instance&&event.schoolId===r.schoolId&&
    event.releaseTag===pilotReleaseTag(site));
   requireProof(key==='observer'?event.alertname==='SchoolObserverMissing'&&event.check===null:
    event.alertname==='SchoolCheckFailed'&&event.check===key);
  }
 }
 return {environment:r.environment,checkedAt:r.checkedAt,alerts:r.alerts};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  if(process.argv[2]==='--receipt'&&process.argv.length===5){
   console.log(JSON.stringify(alertReceipts(await reportBytes(process.argv[3]),process.argv[4])));
  }else if(process.argv.length===4){
   console.log(JSON.stringify(verifyAlertDrill(await readReport(process.argv[2]),await readReport(process.argv[3]))));
  }else throw Error();
 }catch{
  console.error('Alert drill evidence unavailable or invalid');
  process.exitCode=1;
 }
}
