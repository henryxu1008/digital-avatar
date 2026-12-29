import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {sitePlan,renderFiles,writeNewDirectory,verifyGenerated} from '../deploy/pilot-site.mjs';
import {parseWebConfig,parseExecutionConfig,pilotRelease} from '../server/deployment-config.mjs';
import {thresholds} from '../deploy/pilot-evidence.mjs';
import {web} from './deployment-fixture.mjs';
import example from '../deploy/pilot-site.example.json' with {type:'json'};

const now=Date.parse('2028-01-01T00:00:00Z');
test('operator checklist feeds the installed parsers, proxy, per-service profiles and timer templates',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pilot-render-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const plan=sitePlan({...example,origin:'https://campus.example.edu',webPort:4430,executionPort:4435},now);
 const files=await renderFiles(plan);
 const output=join(dir,'immutable');
 await writeNewDirectory(output,files);
 await assert.rejects(writeNewDirectory(output,files),{code:'EEXIST'});
 const digest=await verifyGenerated(output,plan);
 assert.equal(digest.length,64);
 const load=name=>parseEnv(files[name+'.public.env']);
 const webEnv={...web,...load('platform'),PILOT_BINDING_KEY:'b'.repeat(32),SKILL_SESSION_SECRET:'c'.repeat(32),
  SKILL_CONFIG_ENCRYPTION_KEY:'d'.repeat(32),SKILL_REDIS_TOKEN:'e'.repeat(32),SCHOOL_OIDC_CLIENT_SECRET:'f'.repeat(32),
  TEACHING_DATABASE_URL:'postgresql://campus:fixture@db.test/pilot?sslmode=verify-full'};
 const app=parseWebConfig(webEnv,'campus');
 assert.equal(load('platform').STUDIO_BATCH_ENABLED,'false');
 for(const change of [{STUDIO_BATCH_ENABLED:'true'},{STUDIO_BATCH_SCHEMA_MODEL_IDS:'1'}])
  assert.throws(()=>parseWebConfig({...webEnv,...change},'campus'),/受限试点/);
 const executor=parseExecutionConfig({...load('execution'),PILOT_BINDING_KEY:webEnv.PILOT_BINDING_KEY,
  SKILL_EXECUTION_DB:join(dir,'execution.sqlite'),SKILL_EXECUTION_TOKENS:JSON.stringify({demo:'g'.repeat(32)})});
 assert.equal(app.port,4430);
 assert.equal(Number(app.execution.port),executor.port);
 assert.equal(executor.options.deliveryId,plan.id);
 assert.deepEqual(thresholds(load('watch')),example.criteria.limits);
 for(const key of Object.keys(plan.profiles)){
  const env=load(key);
  assert.equal(pilotRelease(env).tag,plan.releaseTag);
  assert.ok(!Object.keys(env).some(k=>/TOKEN|PASSWORD|SECRET|_KEY$|DATABASE_URL/.test(k)));
 }
 assert.equal(load('watch').PILOT_DELIVERY_ID,plan.id);
 assert.equal(load('audit-verify').AUDIT_STATUS_FILE,load('watch').AUDIT_STATUS_FILE);
 assert.equal(load('roster-sync').SCHOOL_FEED_FILE,example.feed.file);
 assert.equal(load('execution').SCHOOL_OIDC_CLIENT_ID,undefined);
 assert.match(files['digital-avatar.service'],/platform\.env\nEnvironmentFile=.*\/platform\.public\.env/);
 assert.equal(plan.registration.callback,'https://campus.example.edu/api/school/callback');
 assert.ok(!files['nginx.conf'].includes('4310'));
 assert.match(files['nginx.conf'],/127\.0\.0\.1:4430/);
 assert.match(files['nginx.conf'],/server_name campus\.example\.edu;/);
 await writeFile(join(output,'nginx.conf'),'drift');
 await assert.rejects(verifyGenerated(output,plan));
 assert.equal(await readFile(join(output,'nginx.conf'),'utf8'),'drift');
});

test('school admission rejects hidden configuration, inaccessible feeds, missing identity and invalid upgrade plans',()=>{
 for(const change of [
  d=>d.secret='private',d=>d.oidc.secret='private',d=>d.issuer+=' \nPORT=78',d=>d.origin+=':444',
  d=>d.oidc.issuer='http://school.invalid',d=>d.executionPort=d.webPort,d=>d.webPort=443,
  d=>d.maxDirectoryAgeSeconds=100,d=>d.criteria.requiredPeak=1000,d=>d.criteria.limits.maxSyncGapSeconds=30,
  d=>d.monitor.maxDeliverySeconds=d.maxDirectoryAgeSeconds,d=>d.monitor.maxDeliverySeconds=60,
  d=>{d.criteria.limits.maxSyncGapSeconds=90;d.maxDirectoryAgeSeconds=110;d.monitor.maxDeliverySeconds=120},
  d=>d.monitor.maxNotificationSeconds=0,d=>delete d.monitor.maxNotificationSeconds,
  d=>d.monitor.maxNotificationSeconds=d.monitor.maxDeliverySeconds+1,
  d=>d.criteria.limits.maxAuditAgeSeconds=60,d=>d.governance.endsAt=new Date(now).toISOString(),
  d=>d.feed.file='/var/tmp/directory',d=>d.feed.file='/home/private/drop',d=>d.feed.file='/var/../tmp/a',
  d=>d.feed={url:'https://example.edu/export?secret=redacted'},d=>d.feed={url:'http://feed.invalid'},
  d=>d.rollback={release:d.release,configVersion:d.configVersion}
 ]){
  const data=structuredClone(example);
  change(data);
  assert.throws(()=>sitePlan(data,now),String(change));
 }
 const remote=sitePlan({...example,feed:{url:'https://directory.example.edu/feed'}},now);
 assert.equal(remote.profiles['roster-sync'].SCHOOL_FEED_URL,'https://directory.example.edu/feed');
 assert.notEqual(remote.id,sitePlan(example,now).id);
});
