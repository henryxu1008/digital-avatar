import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {recoveryFixture} from './pilot-recovery-fixture.mjs';
import {checks} from '../deploy/pilot-watch.mjs';
import {admission,prepare} from '../deploy/pilot-admission.mjs';
import {p6Proofs} from './p6-evidence-fixture.mjs';
import {context,sha256} from '../deploy/pilot-evidence.mjs';
import {capacityTarget} from '../server/pilot-capacity.mjs';
import {pilotReleaseTag} from '../server/deployment-config.mjs';
import {sitePlan,renderFiles} from '../deploy/pilot-site.mjs';
import {prepareDelivery,deliveryInventory} from '../deploy/pilot-delivery.mjs';
import {grantFixture} from './pilot-grants-fixture.mjs';
import {alertDrillFixture} from './pilot-alert-drill-fixture.mjs';
import example from '../deploy/pilot-site.example.json' with {type:'json'};

const args=['--students=4','--teachers=1','--levels=2','--min-duration-seconds=30','--p95-ms=500'];
const now=Date.now(),ago=ms=>new Date(now-ms).toISOString();
const digest='b'.repeat(64);
const env={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'sample',SKILL_SESSION_ISSUER:'urn:test',PLATFORM_ORIGIN:'https://test.invalid',
 PILOT_ENVIRONMENT:'target',PILOT_TARGET:'lab',PILOT_CONFIG_VERSION:'config-1',PILOT_RELEASE:'a'.repeat(40)};
const limits={alerts:'external',maxSyncGapSeconds:120,maxRevocationSeconds:600,maxAuditAgeSeconds:180};
const hash=value=>sha256(JSON.stringify(value));

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'admission-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 async function bundle(edit=()=>{},environment='target'){
  const site=context({...env,PILOT_ENVIRONMENT:environment});
  const stamp={...site,checkedAt:ago(2000)};
  const plan={...site,limits,archive:digest,maxRestoreSeconds:120,maxRecoveryAgeSeconds:7200,requiredPeak:40,
   capacityArgs:args,ticket:'CHANGE-1'};
  await writeFile(join(root,'policy.json'),JSON.stringify(plan));
  plan.preparedAt=ago(0);
  const data={
   web:{...stamp,service:'web',port:4310,executionPort:4315,build:'campus'},
   execution:{...stamp,service:'execution',port:4315},
   watch:{...stamp,limits:{...limits},status:Object.fromEntries(checks.map(k=>[k,true])),
    latestRevocation:{revision:7,issuedAt:ago(40000),recordedAt:ago(39000),sessions:2},
    metrics:{source_age_ms:12000,remaining_ms:588000,sync_gap_ms:10000,audit_age_ms:3000,audit_current:1,failures:0,
     roster_revision:7,dispatch_stopped:1,ai_active:0,ai_pending:0,ai_stale:0,ai_mismatch:0,ai_unconfirmed:0,
     studio_waiting:0,studio_running:0,studio_overdue:0,studio_failed:2,
     oldest_order_ms:null,running_ms:null,revocations:1,revoked_sessions:2,revocation_max_ms:1100}},
   recovery:recoveryFixture({...site,digest},now-3000),
   capacity:{status:'passed',target:capacityTarget(args),schoolSessions:5,schoolDirectory:'current',
    releaseTag:pilotReleaseTag(site),checkedAt:ago(4000),
    observed:{rounds:1,requests:36,verifiedStages:1,verifiedGrades:4,receipts:12,events:12,errors:0,inconsistencies:0,
     measuredMs:32000,worstP95:{round:1,stage:2,operation:'query',p95Ms:130},p95Breaches:0}}
  };
  data.field={...stamp,evidence:'c'.repeat(64),capacityAt:ago(4000),capacityDigest:hash(data.capacity),
   devices:2,revision:7,decidedAt:ago(41000),issuedAt:ago(40000),deniedAt:[ago(30000),ago(28000)],loginPeak:50,
   alerts:{source:'I-1',database:'I-2',observer:'I-3',recovery:'I-4',budget:'I-5',ledger:'I-6',studio:'I-7'},
   schoolApproval:'S-1',operatorApproval:'O-1',roleReview:'S-2',nginxCheck:'O-2',rollbackReview:'O-3',
   holdsReconciled:'O-4',paidDispatchDisabled:'O-5'};
  await edit(data,plan);
  plan.reports={};
  for(const [key,value] of Object.entries(data)){
   plan.reports[key]=hash(value);
   await writeFile(join(root,key+'.json'),JSON.stringify(value));
  }
  await writeFile(join(root,'plan.json'),JSON.stringify(plan));
  return hash(plan);
 }
 return {root,bundle};
}

test('the controlled manifest binds every artifact and simulations can never authorize a pilot',async t=>{
 const {root,bundle}=await fixture(t);
 const approved=await bundle();
 const success=await admission(root,approved,now);
 assert.equal(success.decision,'diagnostic-only');
 const legacy=spawnSync(process.execPath,['--experimental-strip-types','deploy/pilot-admission.mjs',root,approved],{encoding:'utf8'});
 assert.equal(legacy.status,1);
 assert.equal(JSON.parse(legacy.stdout).decision,'diagnostic-only');
 assert.equal(success.paidModels,'not-approved');
 await rm(join(root,'plan.json'));
 const assembled=await prepare(root,join(root,'policy.json'),now);
 assert.equal(assembled.decision,'requires-independent-review');
 await assert.rejects(prepare(root,join(root,'policy.json'),now),{code:'EEXIST'});
 assert.equal((await admission(root,assembled.digest,now)).decision,success.decision);
 await bundle();
 assert.deepEqual((await admission(root,digest,now)).blocked,['approval']);
 assert.deepEqual((await admission(root,approved,now+301000)).blocked,['approval']);
 await writeFile(join(root,'watch.json'),'{}');
 assert.deepEqual((await admission(root,approved,now)).blocked,['watch']);
 await rm(join(root,'recovery.json'));
 assert.deepEqual((await admission(root,approved,now)).blocked,['watch','recovery']);
 const simulated=await bundle(undefined,'simulation');
 const cli=spawnSync(process.execPath,['--experimental-strip-types','deploy/pilot-admission.mjs',root,simulated],{encoding:'utf8'});
 assert.equal(cli.status,1);
 assert.deepEqual(JSON.parse(cli.stdout).blocked,['simulation']);
});

test('an approved digest cannot override failed checks or stale measurements',async t=>{
 const {root,bundle}=await fixture(t);
 const cases=[
  ['execution',d=>d.execution.release='f'.repeat(40)],
  ['service-ports',d=>d.execution.port=4200],
  ['web',d=>d.web.binding=digest],
  ['watch',d=>d.watch.checkedAt=ago(121000)],
  ['watch',d=>d.watch.metrics.remaining_ms=1000],
  ['watch',d=>d.watch.metrics.revocations=0],
  ['watch',d=>d.watch.metrics.audit_current=0],
  ['watch',d=>d.watch.metrics.roster_revision=6],
  ['watch',d=>d.watch.metrics.dispatch_stopped=0],
  ['watch',d=>delete d.watch.metrics.studio_failed],
  ...['ai_active','ai_pending','ai_stale','ai_mismatch','ai_unconfirmed','studio_waiting','studio_running','studio_overdue']
   .map(key=>['watch',d=>d.watch.metrics[key]++]),
  ['watch',d=>d.watch.latestRevocation=null],
  ['revocation-batch',d=>d.watch.latestRevocation.sessions=1],
  ['revocation-batch',d=>d.field.revision++],
  ['revocation-batch',d=>d.field.issuedAt=ago(40100)],
  ['revocation-batch',d=>d.field.deniedAt[1]=ago(39500)],
  ['review-before-recovery',d=>d.field.checkedAt=ago(3500)],
  ['watch-before-drill',d=>d.watch.checkedAt=ago(3000)],
  ['watch',d=>d.watch.metrics.running_ms=89500],
  ['watch',d=>d.watch.metrics.oldest_order_ms=299000],
  ['field',d=>d.field.capacityAt=ago(86401000)],
  ['watch',d=>d.watch.status.database=false],
  ['watch',d=>d.watch.limits.maxRevocationSeconds++],
  ['field',d=>d.field.deniedAt.pop()],
  ['field',d=>d.field.issuedAt=ago(700000)],
  ['field',d=>d.field.decidedAt=ago(700000)],
  ['field',d=>d.field.loginPeak=4],
  ['field',d=>delete d.field.alerts.observer],
  ['capacity',d=>d.capacity.observed.worstP95.p95Ms=850],
  ['capacity',d=>d.capacity.observed.receipts--],
  ['capacity',(d,p)=>d.capacity.releaseTag=pilotReleaseTag({...p,environment:'simulation'})],
  ['capacity-time',d=>d.field.capacityAt=ago(5000)],
  ['recovery',d=>d.recovery.validSessions++],
  ['recovery',d=>d.recovery.digest='c'.repeat(64)]
 ];
 for(const [key,edit] of cases){
  const proof=await bundle(edit);
  const result=await admission(root,proof,now);
  assert.ok(result.blocked.includes(key),key);
 }
});

test('field inventory reports filenames only and cannot approve or prepare evidence',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pilot-inventory-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const missing=await deliveryInventory(root);
 assert.equal(missing.required,24);
 assert.ok(missing.blocked.includes('history.json'));
 assert.equal(missing.collected,0);
 assert.equal(missing.blocked.length,new Set(missing.blocked).size);
 assert.ok(missing.blocked.includes('grant-exit.json')&&missing.blocked.includes('watch.json'));
 assert.deepEqual(await readdir(root),[]);
 for(const name of missing.blocked)await writeFile(join(root,name),'{"note":"never echo this"}');
 const complete=await deliveryInventory(root);
 assert.deepEqual(complete,{decision:'collected',paidModels:'not-approved',required:24,collected:24,blocked:[]});
 assert.deepEqual((await admission(root,digest,now,true)).blocked,['approval']);
 for(const value of ['{','[]','null','{}','false','"never echo this"']){
  await writeFile(join(root,'watch.json'),value);
  const partial=await deliveryInventory(root);
  assert.deepEqual(partial,{...complete,decision:'blocked',blocked:['watch.json'],collected:23});
 }
 assert.deepEqual((await readdir(root)).sort(),missing.blocked.sort());
});

test('delivery pins Q evidence, matching release, access, independent notifications and rollback configuration',async t=>{
 const {root,bundle}=await fixture(t);
 const save=(key,value)=>writeFile(join(root,key+'.json'),JSON.stringify(value));
 const prior={release:'e'.repeat(40),configVersion:'before'};
 async function prepareRun(edit=()=>{},environment='target',rollback=prior){
  await bundle(async data=>{
   const site={...example,environment,rollback,governance:{...example.governance,endsAt:ago(-600000)},
    criteria:{...example.criteria,capacityArgs:args,requiredPeak:5}};
   const profile=sitePlan(site,now);
   const {roles,reports}=grantFixture(profile.identity,now-4000);
   const installation={...profile.identity,checkedAt:ago(5000),action:rollback?'upgrade':'install',
    profiles:hash(await renderFiles(profile)),deliveryId:profile.id,lock:digest,assets:digest,
    prior:rollback?{...rollback,assets:digest,profiles:digest,deliveryId:digest}:null};
   const alerts=alertDrillFixture(data.field);
   const old=rollback??site;
   Object.assign(data.recovery,{rollbackRelease:old.release,rollbackConfigVersion:old.configVersion});
   Object.assign(data.web,{deliveryId:profile.id,dispatchStopped:true,login:roles.web,oidc:hash(profile.registration)});
   data.execution.deliveryId=profile.id;
   data.watch.deliveryId=profile.id;
   data.watch.endsAt=site.governance.endsAt;
   const history={...profile.identity,checkedAt:ago(3100),decision:'verified',deliveryId:profile.id,
    ticket:site.criteria.ticket,rosterRevision:7,checkedSections:1,withdrawals:2,sourceDigest:hash('source'),planDigest:hash('plan')};
   Object.assign(data.field,{historySource:history.sourceDigest,historyPlan:history.planDigest,
    deviceProofs:data.field.deniedAt.map((deniedAt,i)=>({device:i+1,evidence:hash(i),signal:'notification',
     hiddenAt:ago(35000),deniedAt}))});
   edit({site,data,roles,reports,installation,alerts,history});
   for(const [key,value] of Object.entries({site,roles,installation,alerts,history}))await save(key,value);
   for(const report of reports)await save('grant-'+report.duty,report);
  },environment);
  await rm(join(root,'plan.json'));
  const receipt=await prepareDelivery(root,digest,now);
  return admission(root,receipt.digest,now,true);
 }
 for(const previous of [null,prior]){
  const result=await prepareRun(undefined,'target',previous);
  assert.deepEqual(result.blocked,[]);
  assert.equal(result.decision,'eligible-for-school-review');
 }
 await t.test('P6 evidence binds the verified school upgrade and rejects mismatches',async()=>{
  await p6Proofs({root,now,prior,prepareRun,site:context(env),snapshot:digest});
 });
 assert.deepEqual((await prepareRun(undefined,'simulation')).blocked,['simulation']);
 assert.equal((await deliveryInventory(root)).decision,'collected');
 for(const edit of [
  x=>x.installation.prior.release='d'.repeat(40),
  x=>x.history.rosterRevision--,
  x=>x.history.deliveryId=digest,
  x=>x.history.ticket='unrelated',
  x=>x.history.checkedAt=ago(5100),
  x=>x.history.checkedSections=0,
  x=>x.history.decision='preview',
  x=>x.history.binding=digest,
  x=>delete x.data.field.historySource,
  x=>x.data.field.historyPlan=digest,
  x=>delete x.data.field.deviceProofs,
  x=>x.data.field.deviceProofs[1].device=1,
  x=>x.data.field.deviceProofs[1].evidence=x.data.field.deviceProofs[0].evidence,
  x=>x.data.field.deviceProofs[1].signal='heartbeat',
  x=>x.data.field.deviceProofs[1].hiddenAt=ago(40000),
  x=>x.data.field.deviceProofs[1].deniedAt=ago(29000),
  x=>delete x.installation.prior.profiles,
  x=>x.installation.prior.profiles=x.installation.profiles,
  x=>x.installation.prior.deliveryId=x.installation.deliveryId,
  x=>x.site.webPort=4100,
  x=>x.data.web.login=x.roles.duty,
  x=>x.data.web.oidc=digest,
  x=>delete x.data.web.dispatchStopped,
  x=>x.data.execution.deliveryId=digest,
  x=>delete x.data.watch.deliveryId,
  x=>x.data.watch.endsAt=ago(-10000),
  x=>x.reports[1].checkedAt=ago(87000000),
  x=>x.reports[0].verified=false,
  x=>x.alerts.instance='elsewhere',
  x=>x.alerts.maxDirectoryAgeSeconds--,
  x=>x.alerts.maxNotificationSeconds++,
  x=>x.alerts.maxDeliverySeconds++,
  x=>x.alerts.cases.observer.lastSampleAt=x.alerts.cases.observer.firing.startsAt,
  x=>x.alerts.cases.database.resolved=null,
  x=>x.data.recovery.rollbackConfigVersion='mismatch',
  x=>x.data.watch.metrics.remaining_ms--,
  x=>x.data.watch.status.live=false
 ])assert.ok((await prepareRun(edit)).blocked.length,String(edit));
 const plain=await bundle();
 assert.deepEqual((await admission(root,plain,now,true)).blocked,['delivery']);
});
