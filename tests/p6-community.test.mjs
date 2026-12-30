import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrate} from '../server/teaching/db.ts';
import {options} from '../deploy/shared-import.mjs';
import {sharedState,sharedReady,closeShared,requireSharedBinding} from '../server/shared-state.mjs';
import {importShared} from '../server/shared-import.mjs';
import {communityLearning} from '../server/community-learning.mjs';
import {communityPublications} from '../server/community-publications.mjs';
import {serverSafety} from '../server/content-safety.mjs';

test('an operator must distinguish missing archives from an explicit fresh installation',()=>{
 assert.equal(options(['--fresh']).dryRun,true);
 const archives=['--safety','policy.sqlite','--no-community','--no-sharing'];
 assert.equal(options(archives).fresh,false);
 assert.equal(options([...archives,'--apply','a'.repeat(64)]).dryRun,false);
 for(const invalid of [[],['--safety','a'],['--fresh','--safety','a'],[...archives,'--apply',''],
  [...archives,'--apply','stale'],[...archives,'--community','c'],[...archives,'--safety','second']])
  assert.throws(()=>options(invalid));
});

test('SQLite import, shared review, concurrent replay, source and reviewer revocation',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=experimentSnapshot();
 await replaceRoster(pool,roster);
 const {iss}=roster;
 const dir=await mkdtemp(join(tmpdir(),'p6-review-'));
 const files={safety:join(dir,'safety.sqlite'),community:join(dir,'community.sqlite')};
 const key=randomUUID();
 const req={headers:{authorization:'Bearer '+key}};
 const base={SKILL_SESSION_ISSUER:iss,LEARNING_SOURCE_REGISTRY_KEY:key,CONTENT_REQUIRE_VERIFIED_SOURCES:'true'};
 const old={...base,CONTENT_PUBLICATION_DB:files.community,CONTENT_SAFETY_DB:files.safety};
 const a={...base,PLATFORM_SHARED_STATE:'postgres',TEACHING_DATABASE_URL:connectionString},b={...a};
 assert.throws(()=>sharedState({...a,...old}));
 const user={iss,sub:'S001',role:'学生端',courseIds:[]},admin={iss,sub:'A001',role:'管理端',permissions:['content:review'],courseIds:[]};
 const work={sourceId:'artifact',content:'学习内容',title:'案例',description:'简介',kind:'学习产物'};
 const reg={...work,ownerId:user.sub,enabled:true,expectedRevision:0};
 const legacy=communityLearning(old),local=communityPublications(old),rules=serverSafety(old);
 t.after(async()=>{
  await Promise.all([closeShared(a),closeShared(b)]);
  await rm(dir,{recursive:true,force:true});
 });
 let snap;
 try{
  rules.read();
  legacy.registry(req,reg);
  snap=legacy.execute(user,{action:'snapshot',...work});
  local.execute(user,{action:'submit',id:'paper',snapshotId:snap.id,work,consent:true,expectedRevision:0});
 }finally{legacy.close();local.close();rules.close()}
 assert.equal(await sharedReady(a),false);
 const localEnv={...base,TEACHING_DATABASE_URL:connectionString};
 assert.equal(await sharedReady(localEnv,pool),true);
 await assert.rejects(requireSharedBinding(a));
 await assert.rejects(importShared(pool,iss,{...files,sharing:files.community,dryRun:true}),/Unrecognized/);
 const preview=await importShared(pool,iss,{...files,dryRun:true});
 assert.equal(preview.counts.community.learning_snapshots,1);
 assert.equal((await pool.query('SELECT * FROM teaching.community_publications')).rowCount,0);
 await assert.rejects(importShared(pool,iss,{...files,expectedDigest:'a'.repeat(64)}),/does not match/);
 const imports=await Promise.all([0,1].map(()=>importShared(pool,iss,{...files,expectedDigest:preview.digest})));
 assert.equal(await sharedReady(localEnv,pool),false);
 await assert.rejects(requireSharedBinding(localEnv));
 await requireSharedBinding({...a});
 assert.deepEqual(imports.map(x=>x.reused).sort(),[false,true]);
 assert.ok(imports.every(result=>result.digest===preview.digest));
 await assert.rejects(importShared(pool,iss,{fresh:true}),/another archive/);
 assert.equal(await sharedReady(a),true);
 const pubs=[a,b].map(communityPublications),learning=[a,b].map(communityLearning);
 for(const service of learning)assert.deepEqual(await service.execute(user,{action:'snapshot',...work}),snap);
 const approve={action:'review',id:'paper',reason:'确认',approved:true,expectedRevision:1};
 const race=await Promise.allSettled(pubs.map(p=>p.execute(admin,approve)));
 assert.deepEqual(race.map(r=>r.reason?.status??200).sort(),[200,409]);
 const comment={action:'comment',id:'paper',text:'学习交流',commentId:'c1'};
 const comments=await Promise.all(pubs.map(p=>p.execute(user,comment)));
 assert.deepEqual(comments[0],comments[1]);
 assert.equal((await pubs[0].comments('paper')).length,1);
 assert.equal((await pubs[1].list('public'))[0].sourceId,'');
 await learning[0].execute(user,{action:'favorite',id:'paper',enabled:true});
 assert.deepEqual((await learning[1].view(user,'favorites')).ids,['paper']);
 const other={...user,sub:'S002'};
 await pubs[0].execute(other,{...comment,commentId:'c2'});
 assert.equal((await pubs[1].comments('paper')).length,2);
 await pool.query('UPDATE teaching.accounts SET enabled=false WHERE iss=$1 AND id=$2',[iss,other.sub]);
 assert.deepEqual((await pubs[1].comments('paper')).map(c=>c.id),['c1']);
 await pool.query('UPDATE teaching.accounts SET enabled=false WHERE iss=$1 AND id=$2',[iss,user.sub]);
 assert.deepEqual(await pubs[0].list('public'),[]);
 await pool.query('UPDATE teaching.accounts SET enabled=true WHERE iss=$1 AND id=$2',[iss,user.sub]);
 assert.equal((await pubs[1].list('public')).length,1);
 const revoke={...reg,enabled:false,expectedRevision:1};
 const revokes=await Promise.allSettled(learning.map(s=>s.registry(req,revoke)));
 assert.deepEqual(revokes.map(r=>r.reason?.status??200).sort(),[200,409]);
 for(const p of pubs){
  assert.deepEqual(await p.list('public'),[]);
  await assert.rejects(p.comments('paper'),{status:404});
  assert.equal((await p.list('review',admin))[0].sourceRevoked,true);
 }
 await pool.query('UPDATE teaching.accounts SET enabled=false WHERE iss=$1 AND id=$2',[iss,admin.sub]);
 await assert.rejects(pubs[0].list('review',admin),{status:403});
 assert.equal((await pool.query('SELECT * FROM teaching.community_events')).rowCount,4);
});
