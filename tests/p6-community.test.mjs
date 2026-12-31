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

test('school source validation, private drafts on two devices, conflict, deletion and withdrawal',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=experimentSnapshot();
 await replaceRoster(pool,roster);
 const {iss}=roster;
 const a={SKILL_SESSION_ISSUER:iss,CONTENT_REQUIRE_VERIFIED_SOURCES:'true',PLATFORM_SHARED_STATE:'postgres',TEACHING_DATABASE_URL:connectionString},b={...a};
 t.after(()=>Promise.all([closeShared(a),closeShared(b)]));
 await importShared(pool,iss,{fresh:true});
 const user={iss,sub:'S001',role:'学生端',courseIds:[]},admin={iss,sub:'A001',role:'管理端',permissions:['content:review'],courseIds:[]};
 const pubs=[a,b].map(communityPublications),learning=[a,b].map(communityLearning);
 // The original school picker must only submit an authenticated owner's
 // source. A draft is private, even from the review queue.
 const asset=randomUUID();
 await pool.query(`INSERT INTO teaching.asset_heads(iss,id,owner_id,owner_role,kind,revision)
  VALUES($1,$2,$3,$4,'note',1)`,[iss,asset,user.sub,user.role]);
 await pool.query(`INSERT INTO teaching.asset_versions(iss,resource_id,revision,author_id,archived,title,body,
  published,indexed,links,status,parser,fragment_count)
  VALUES($1,$2,1,$3,false,'笔记','正文',false,false,'[]','ready','plain',0)`,[iss,asset,user.sub]);
 const {sources:[source]}=await learning[0].view(user,'sources');
 assert.equal(source.id,'school-note:'+asset+':1');
 const note={title:'课堂',description:'介绍',kind:source.kind,sourceId:source.id,sourceType:source.type,content:source.content};
 await assert.rejects(learning[1].execute(user,{action:'snapshot',...note,content:'替换'}),/学习来源/);
 const {id:snapshotId}=await learning[1].execute(user,{action:'snapshot',...note});
 const draft={action:'draft',id:'d',work:note,snapshotId,expectedRevision:0};
 await pubs[0].execute(user,draft);
 assert.equal((await pubs[1].list('workspace',user)).find(w=>w.id==='d').status,'草稿');
 assert.ok(!(await pubs[1].list('review',admin)).some(w=>w.id==='d'));
 const changes=await Promise.allSettled(pubs.map(p=>p.execute(user,{...draft,expectedRevision:1})));
 assert.deepEqual(changes.map(r=>r.reason?.status??200).sort(),[200,409]);
 await pubs[0].execute(user,{...draft,id:'deleted'});
 await pubs[1].execute(user,{id:'deleted',action:'delete-draft',expectedRevision:1});
 await assert.rejects(pubs[0].execute(user,{...draft,id:'deleted'}),/状态/);
 assert.ok(!(await pubs[1].list('workspace',user)).some(w=>w.id==='deleted'));
 await pubs[1].execute(user,{...draft,action:'submit',consent:true,expectedRevision:2});
 await pubs[0].execute(admin,{action:'review',id:'d',reason:'同意',approved:true,expectedRevision:3});
 assert.equal((await pubs[1].list('public')).some(w=>w.id==='d'),true);
 await pool.query('UPDATE teaching.asset_heads SET revision=2 WHERE id=$1',[asset]);
 assert.equal((await pubs[0].list('public')).some(w=>w.id==='d'),false);
 await assert.rejects(pubs[0].execute(user,{...draft,id:'again'}),/学习来源/);
});
