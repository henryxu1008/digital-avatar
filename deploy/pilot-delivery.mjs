import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {readReport,reportBytes,sha256,fresh,stamp,verifiedDevices} from './pilot-evidence.mjs';
import {archiveDigest,releaseId,recoveryLabel} from './pilot-recovery-evidence.mjs';
import {admission,admissionRecords,preparePolicy} from './pilot-admission.mjs';
import {sitePlan,requireCondition as check,renderFiles,writeNewDirectory} from './pilot-site.mjs';
import {install,inspectInstallation} from './pilot-install.mjs';
import {verifyGrantReports} from './pilot-grants.mjs';
import {verifyAlertDrill} from './pilot-alert-drill.mjs';
import {schoolDuties} from '../server/teaching/school-grants.mjs';

const installation=stamp.extend({
 deliveryId:archiveDigest,action:z.enum(['install','upgrade']),profiles:archiveDigest,
 assets:archiveDigest,lock:archiveDigest,
 prior:z.strictObject({release:releaseId,configVersion:recoveryLabel,assets:archiveDigest,
  deliveryId:archiveDigest,profiles:archiveDigest}).nullable()
});
const keys=['site','installation','history','alerts','roles',...schoolDuties.map(k=>'grant-'+k)];
const pinned=z.strictObject(Object.fromEntries(keys.map(key=>[key,archiveDigest])));
const path=(root,key)=>join(root,key+'.json');

// Collection aid only. Do not emit values, bind evidence to a plan, or imply
// passing admission on the basis of file presence.
export async function deliveryInventory(root){
 const required=[...keys,...admissionRecords];
 const blocked=[];
 for(const key of required){
  try{
   const report=await readReport(path(root,key));
   check(report&&typeof report==='object'&&!Array.isArray(report)&&Object.keys(report).length>0);
  }catch{blocked.push(key+'.json')}
 }
 return {decision:blocked.length?'blocked':'collected',paidModels:'not-approved',
  required:required.length,collected:required.length-blocked.length,blocked};
}

export async function prepareDelivery(root,archive,now=Date.now()){
 const delivery={};
 for(const key of keys)delivery[key]=sha256(await reportBytes(path(root,key)));
 const {site,identity}=sitePlan(await readReport(path(root,'site'),delivery.site),now);
 return preparePolicy(root,{...identity,...site.criteria,archive:archiveDigest.parse(archive),delivery},now);
}

// Called by Q's admission verifier, after reading the original six reports
// under the same approved digest. Do not re-read any of the six unpinned.
export async function verifyDelivery(root,plan,values,now){
 const hashes=pinned.parse(plan.delivery);
 const read=key=>readReport(path(root,key),hashes[key]);
 const profile=sitePlan(await read('site'),now);
 const {site,identity,id,registration}=profile;
 for(const [key,value] of Object.entries({...identity,...site.criteria}))check(isDeepStrictEqual(plan[key],value));
 const {web,execution,watch,field,recovery}=values;
 const end=Date.parse(field.checkedAt);
 check(verifiedDevices(field.deviceProofs,field.devices,Date.parse(watch.latestRevocation.recordedAt),end,field.deniedAt));
 const installed=installation.parse(await read('installation'));
 const {graphHistoryEvidence}=await import('./pilot-graph-history.mjs');
 const history=graphHistoryEvidence.parse(await read('history'));
 for(const [key,value] of Object.entries(identity))check(history[key]===value);
 check(history.deliveryId===id&&history.ticket===plan.ticket&&history.rosterRevision===watch.metrics.roster_revision);
 check(fresh(history.checkedAt,end,86400)&&Date.parse(history.checkedAt)>=Date.parse(installed.checkedAt));
 check(history.sourceDigest===field.historySource&&history.planDigest===field.historyPlan);
 const roles=await read('roles');
 const results=await Promise.all(schoolDuties.map(async duty=>{
  const grant=await read('grant-'+duty);
  check(grant.duty===duty&&Date.parse(grant.checkedAt)<=end);
  return grant;
 }));
 verifyGrantReports(results,roles,identity,now);
 for(const key of Object.keys(identity))check(installed[key]===identity[key]);
 check(fresh(installed.checkedAt,now,86400)&&Date.parse(installed.checkedAt)<=end);
 check(installed.profiles===sha256(JSON.stringify(await renderFiles(profile))));
 check([web,execution,watch,installed].every(value=>value.deliveryId===id));
 check(watch.endsAt===site.governance.endsAt);
 check(web.build===site.build&&web.port===site.webPort&&execution.port===site.executionPort);
 check(web.oidc===sha256(JSON.stringify(registration))&&web.dispatchStopped===true&&web.login===roles.web);
 check(watch.metrics.source_age_ms+watch.metrics.remaining_ms===site.maxDirectoryAgeSeconds*1000);
 check(installed.action===(site.rollback?'upgrade':'install')&&Boolean(installed.prior)===Boolean(site.rollback));
 const previous=site.rollback??site;
 check(recovery.rollbackRelease===previous.release&&recovery.rollbackConfigVersion===previous.configVersion);
 if(installed.prior)check(installed.prior.release===previous.release&&installed.prior.configVersion===previous.configVersion&&
  installed.prior.deliveryId!==installed.deliveryId&&installed.prior.profiles!==installed.profiles);
 const alerts=await read('alerts');
 verifyAlertDrill(alerts,field,now);
 check(alerts.maxDirectoryAgeSeconds===site.maxDirectoryAgeSeconds);
 for(const [key,value] of Object.entries(site.monitor))check(alerts[key]===value);
}

let stage='delivery-input';
async function main([command,file,output,previous,...rest]){
 if(rest.length||!file)throw Error();
 if(command==='inventory'&&output===undefined&&previous===undefined)return deliveryInventory(file);
 if(command==='prepare'&&output&&!previous)return prepareDelivery(file,output);
 if(command==='review'&&output&&!previous)return admission(file,output,Date.now(),true);
 const profile=sitePlan(await readReport(file));
 const {identity,id,registration,releaseTag}=profile;
 const summary={...identity,deliveryId:id,releaseTag,callback:registration.callback};
 if(command==='check'&&!output)return summary;
 if(command==='render'&&output&&!previous){
  await writeNewDirectory(output,await renderFiles(profile));
  return summary;
 }
 if(command==='install'&&output)return install(profile,output,previous,step=>{stage=step});
 if(command==='inspect'&&output){
  stage='inspection';
  return inspectInstallation(profile,output,previous);
 }
 throw Error();
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const result=await main(process.argv.slice(2));
  console.log(JSON.stringify(result));
  if(result.blocked?.length)process.exitCode=1;
 }catch(error){
  // Do not echo input values, deploy paths, SQL, or child process output.
  const fields=error instanceof z.ZodError?error.issues.map(issue=>issue.path.join('.')).filter(Boolean):[];
  console.error(JSON.stringify({decision:'blocked',reason:stage,fields}));
  process.exitCode=1;
 }
}
