import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sha256} from '../deploy/pilot-evidence.mjs';
import {parse} from 'yaml';
import {alertReceipts,verifyAlertDrill,observerStaleSeconds} from '../deploy/pilot-alert-drill.mjs';
import {alertDrillFixture} from './pilot-alert-drill-fixture.mjs';

const now=Date.now();
const field={environment:'simulation',schoolId:'north',release:'a'.repeat(40),binding:'b'.repeat(64),
 configVersion:'test-1',target:'internal',checkedAt:new Date(now).toISOString(),
 alerts:{source:'I-1',database:'I-2',observer:'I-3',recovery:'I-4',budget:'I-5',ledger:'I-6',studio:'I-7'},schoolApproval:'approval'};
const fixture=()=>alertDrillFixture(field);

test('delivery and recovery evidence is paired, scoped, timely and independently reviewable',()=>{
 const proof=fixture();
 assert.deepEqual(verifyAlertDrill(proof,field,now),{environment:'simulation',checkedAt:proof.checkedAt,alerts:field.alerts});
 for(const edit of [
  r=>r.environment='target',r=>r.target='other',r=>r.alerts.recovery='other',r=>r.instance='another',
  r=>r.checkedAt=new Date(now+1).toISOString(),r=>r.maxDeliverySeconds=19,
  r=>delete r.cases.database,r=>r.cases.source=r.cases.database,r=>r.cases.observer.resolved=null,
  r=>delete r.cases.budget,r=>r.cases.ledger=r.cases.database,r=>r.cases.studio.resolved=null,
  r=>r.cases.observer.firing.alertname='SchoolCheckFailed',r=>r.cases.observer.resolved.check='source',
  r=>r.cases.source.firing.startsAt=r.cases.source.restoredAt,r=>r.cases.source.firing.endsAt=r.checkedAt,
  r=>r.cases.source.resolved.endsAt=r.cases.source.faultAt,r=>r.cases.source.resolved.digest=r.cases.source.firing.digest,
  r=>r.cases.source.resolved.receivedAt=field.checkedAt,r=>r.cases.source.resolved.receiver='wrong',
  r=>r.cases.source.resolved.fingerprint='c'.repeat(16),r=>r.cases.source.resolved.schoolId='other',
  r=>r.cases.source.resolved.releaseTag='c'.repeat(64),r=>r.cases.database.resolved.status='firing'
 ]){
  const altered=fixture();
  edit(altered);
  assert.throws(()=>verifyAlertDrill(altered,field,now),String(edit));
 }
 assert.throws(()=>verifyAlertDrill(proof,field,now+86341000));
 assert.throws(()=>verifyAlertDrill(proof,{...field,environment:'target'},now));
 const same=fixture();
 same.alerts.budget=same.alerts.database;
 assert.throws(()=>verifyAlertDrill(same,{...field,alerts:same.alerts},now));
 const concurrent=fixture();
 const {database,ledger}=concurrent.cases;
 Object.assign(ledger,{faultAt:database.faultAt,restoredAt:database.restoredAt});
 for(const phase of ['firing','resolved']){
  const {startsAt,endsAt,receivedAt}=database[phase];
  Object.assign(ledger[phase],{startsAt,endsAt,receivedAt});
 }
 assert.throws(()=>verifyAlertDrill(concurrent,field,now));
 const copied=fixture();
 copied.cases.ledger.firing.digest=copied.cases.database.firing.digest;
 assert.throws(()=>verifyAlertDrill(copied,field,now));
});

test('source and observer drills must exhaust the deployed lifetimes before the alert fires',async()=>{
 const rules=parse(await readFile(new URL('../deploy/pilot-alerts.yml',import.meta.url),'utf8'));
 const {expr}=rules.groups.flatMap(group=>group.rules).find(rule=>rule.alert==='SchoolObserverMissing');
 const threshold=expr.match(/abs\(time\(\) - digital_avatar_watch_timestamp_seconds\{job="school-pilot"\}\) > (\d+)/);
 assert.equal(Number(threshold?.[1]),observerStaleSeconds);
 const ago=seconds=>new Date(now-seconds*1000).toISOString();
 for(const key of ['source','observer']){
  for(const edit of [
   pair=>delete pair.lastSampleAt,
   pair=>pair.lastSampleAt=pair.faultAt=ago(60), // immediate synthetic staleness
   pair=>pair.lastSampleAt=pair.firing.startsAt,
   pair=>pair.faultAt=ago(59), // injected after expiry
   pair=>pair.firing.startsAt=ago(61)
  ]){
   const report=fixture();
   edit(report.cases[key]);
   assert.throws(()=>verifyAlertDrill(report,field,now),key+' '+String(edit));
  }
 }
});

test('a timely notification cannot erase a late drill and a long directory lifetime cannot excuse late notifications',()=>{
 const report=fixture();
 report.maxDeliverySeconds=report.maxDirectoryAgeSeconds+20;
 report.maxNotificationSeconds=20;
 verifyAlertDrill(report,field,now);
 assert.throws(()=>verifyAlertDrill({...report,maxDeliverySeconds:report.maxDeliverySeconds-1},field,now));
 for(const key of ['source','database','observer']){
  for(const phase of ['firing','resolved']){
   const late=fixture();
   late.maxNotificationSeconds=20;
   const receipt=late.cases[key][phase];
   receipt.receivedAt=new Date(Date.parse(receipt.receivedAt)+1).toISOString();
   assert.throws(()=>verifyAlertDrill(late,field,now),key+' '+phase);
  }
 }
});

test('receiver projection preserves the raw digest while excluding annotations, destination and unrelated labels',async t=>{
 const report=fixture(),{firing}=report.cases.source;
 const event={status:'firing',fingerprint:firing.fingerprint,startsAt:firing.startsAt,
  endsAt:new Date(now+60000).toISOString(),annotations:{summary:'private-annotation'},
  labels:{alertname:firing.alertname,instance:firing.instance,job:'school-pilot',check:firing.check,
   severity:'critical',school_id:field.schoolId,pilot_release:firing.releaseTag,private_label:'private-id'}};
 const hook={version:'4',truncatedAlerts:0,receiver:firing.receiver,externalURL:'private-url',alerts:[event]};
 const bytes=Buffer.from(JSON.stringify(hook)+'\n');
 const expected=[{...firing,digest:sha256(bytes)}];
 assert.deepEqual(alertReceipts(bytes,firing.receivedAt),expected);
 const dir=await mkdtemp(join(tmpdir(),'drill-evidence-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const raw=join(dir,'webhook.json'),sample=join(dir,'alerts.json'),review=join(dir,'field.json');
 await writeFile(raw,bytes);
 await writeFile(sample,JSON.stringify(report));
 await writeFile(review,JSON.stringify(field));
 const run=(...args)=>spawnSync(process.execPath,['deploy/pilot-alert-drill.mjs',...args],{encoding:'utf8'});
 const projection=run('--receipt',raw,firing.receivedAt);
 assert.equal(projection.status,0);
 assert.deepEqual(JSON.parse(projection.stdout),expected);
 assert.equal(run(sample,review).status,0);
 assert.equal(run(raw,review).status,1);
 hook.truncatedAlerts=1;
 assert.throws(()=>alertReceipts(Buffer.from(JSON.stringify(hook)),firing.receivedAt));
 hook.truncatedAlerts=0;
 event.labels.job='external';
 assert.throws(()=>alertReceipts(Buffer.from(JSON.stringify(hook)),firing.receivedAt));
});
