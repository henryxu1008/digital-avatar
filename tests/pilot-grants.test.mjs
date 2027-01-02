import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {schoolDispatchStopped} from '../server/teaching/ai-limits.ts';
import {Pool} from 'pg';
import {grantPlan,verifyGrants,verifyGrantReports} from '../deploy/pilot-grants.mjs';
import {context} from '../deploy/pilot-evidence.mjs';
import {teachingDatabase,installTeachingRelease} from './teaching-postgres.mjs';
import {teachingSnapshot,seedTeaching} from './teaching-fixture.ts';
import {web} from './deployment-fixture.mjs';
import {grantFixture} from './pilot-grants-fixture.mjs';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {migrate,teachingDatabaseReady} from '../server/teaching/db.ts';
import {studioCardDecksReady} from '../server/teaching/studio-upgrade.ts';
import {schoolDuties} from '../server/teaching/school-grants.mjs';
import {applySchoolFeed,configureSchoolSync} from '../server/teaching/school-directory.ts';
import {controlSchool} from '../server/teaching/school-controls.ts';

const env={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',PLATFORM_ORIGIN:web.PLATFORM_ORIGIN,
 SKILL_SESSION_ISSUER:teachingSnapshot().iss,PILOT_RELEASE:'a'.repeat(40),PILOT_TARGET:'local',
 PILOT_CONFIG_VERSION:'v1',PILOT_ENVIRONMENT:'simulation'};
const site=context(env);

test('independent login inventory and evidence are specific to this school and release',()=>{
 const now=Date.now(),{roles,reports}=grantFixture(site,now);
 const script=grantPlan(env,roles);
 assert.doesNotMatch(script,/CREATE ROLE|GRANT ALL|ON ALL TABLES|PASSWORD/i);
 assert.throws(()=>grantPlan(env,{...roles,web:roles.monitor}));
 assert.throws(()=>grantPlan(env,{...roles,directory:'operator; --'}));
 assert.throws(()=>grantPlan(env,{...roles,worker:'pg_system'}));
 assert.throws(()=>grantPlan(env,{...roles,policy:undefined}));
 assert.equal(verifyGrantReports(reports,roles,site,now),true);
 for(const bad of [{verified:false},{login:roles.worker},{duty:'duty'},{target:'other'},
  {checkedAt:new Date(now-86400001).toISOString()},{checkedAt:new Date(now+1).toISOString()}])
  assert.throws(()=>verifyGrantReports([{...reports[0],...bad},...reports.slice(1)],roles,site,now));
 assert.throws(()=>verifyGrantReports(reports.slice(1),roles,site,now));
 assert.throws(()=>verifyGrantReports([...reports.slice(1),reports[1]],roles,site,now));
});

test('DBA grants bind one school, initialize each role atomically and detect privilege drift',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const previousRelease=await installTeachingRelease(t,pool,69);
 await initializePilotDatabase({...web,...env,PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),
  SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool,previousRelease);
 await seedTeaching(pool);
 const oldVersions=(await pool.query('SELECT version,filename,digest FROM teaching.migrations ORDER BY version')).rows;
 await migrate(pool);
 const installed=(await pool.query('SELECT version,filename,digest FROM teaching.migrations ORDER BY version')).rows;
 assert.deepEqual(installed.slice(0,oldVersions.length),oldVersions);
 assert.deepEqual(installed.slice(oldVersions.length).map(row=>row.version),[70,71,72,73,76,77,78,79,81,83,84,85,86,90,94]);
 assert.equal(installed.at(-1).filename,'094_school_announcement_media.sql');
 assert.equal(await studioCardDecksReady(pool),true);
 const {roles}=grantFixture(site);
 const credentials={};
 for(const [duty,user] of Object.entries(roles)){
  const url=new URL(connectionString);
  url.username=user; url.password=randomUUID();
  await pool.query("CREATE ROLE "+user+" LOGIN PASSWORD '"+url.password+"'");
  credentials[duty]={...env,TEACHING_DATABASE_URL:url.href};
 }
 const db=await pool.connect();
 try{
  const sql=grantPlan(env,roles);
  await assert.rejects(db.query(grantPlan({...env,PILOT_SCHOOL_ID:'wrong'},roles)),/Wrong school binding/);
  await db.query('ROLLBACK');
  await db.query('GRANT SELECT ON teaching.accounts TO school_emergency');
  await assert.rejects(db.query(sql),/Review missing/);
  await db.query('ROLLBACK');
  assert.equal((await db.query("SELECT has_table_privilege('school_web','teaching.works','UPDATE') AS granted")).rows[0].granted,false);
  await db.query('REVOKE SELECT ON teaching.accounts FROM school_emergency');
  await db.query(sql);
  await db.query(sql);
 }finally{db.release(true)}
 const reports=[];
 for(const key of schoolDuties)reports.push(await verifyGrants(credentials[key],roles,key));
 assert.equal(verifyGrantReports(reports,roles,site),true);
 async function as(key,run){
  const session=new Pool({connectionString:credentials[key].TEACHING_DATABASE_URL,max:1});
  try{return await run(session)}finally{await session.end()}
 }
 const {iss,accounts,classes,courses}=teachingSnapshot();
 const stop=key=>spawnSync(process.execPath,['--experimental-strip-types','server/teaching/manage.ts','school-stop-dispatch'],
  {env:credentials[key],encoding:'utf8',windowsHide:true});
 assert.equal(stop('web').status,1);
 assert.equal(await schoolDispatchStopped(pool,iss),false);
 const blocked=stop('budget');
 assert.equal(blocked.status,0,blocked.stderr);
 assert.equal(await schoolDispatchStopped(pool,iss),true);
 await assert.rejects(as('budget',db=>db.query('SELECT * FROM teaching.school_sessions')));
 await as('policy',db=>configureSchoolSync(db,iss,{maxAgeSeconds:600,ticket:'SET-1'}));
 for(const account of accounts)account.oidcSubject=randomUUID();
 await as('directory',db=>applySchoolFeed(db,iss,{kind:'snapshot',iss,revision:2,
  issuedAt:new Date().toISOString(),accounts,classes,
  courses:courses.map(({questions,materials,resources,faqs,...section})=>section)}));
 assert.equal(await as('web',db=>teachingDatabaseReady(db,iss,false,true)),true);
 // Table-level runtime privileges include the new non-content marker;
 // it needs no new grant to policy or operator roles.
 assert.deepEqual((await as('web',db=>db.query(`SELECT
  has_column_privilege('teaching.studio_provider_calls','private_voice_preview','SELECT') AS readable,
  has_column_privilege('teaching.studio_provider_calls','private_voice_preview','INSERT') AS writable`))).rows,[{readable:true,writable:true}]);
 for(const [permission,table] of [['INSERT','avatar_receipts'],['SELECT','avatar_revisions'],['UPDATE(archived)','avatars'],['INSERT','teacher_task_dispatches'],['SELECT','teacher_task_quiz_counts'],['INSERT','teacher_task_qa'],['INSERT','teacher_task_business_refs'],['SELECT(active)','school_holds'],
  ['SELECT','school_execution_requests'],['INSERT','school_execution_requests'],['UPDATE(receipt)','school_execution_requests'],
  ['UPDATE(task_id)','school_execution_requests'],['UPDATE(retryable)','school_execution_requests'],
  ['SELECT','flashcard_publications'],['INSERT','flashcard_publications'],['SELECT','personal_flashcard_drafts'],['INSERT','personal_flashcard_drafts'],['UPDATE(revision)','personal_flashcard_drafts'],['UPDATE(draft)','personal_flashcard_drafts'],['UPDATE(saved_at)','personal_flashcard_drafts'],
  ['SELECT','school_announcement_files'],['INSERT','school_announcement_files'],['SELECT','school_announcement_versions'],['INSERT','school_announcement_versions'],['SELECT','school_announcement_reads'],['INSERT','school_announcement_reads'],
  ['SELECT','personal_language'],['INSERT','personal_language'],['UPDATE(revision)','personal_language'],['UPDATE(language)','personal_language'],['UPDATE(request_id)','personal_language'],
  ['SELECT','roster_candidates'],['SELECT','roster_observations'],['INSERT','roster_reviews'],['INSERT','roster_proposals'],['INSERT','roster_proposal_receipts']]){
  await pool.query('REVOKE '+permission+' ON teaching.'+table+' FROM school_web');
  assert.equal(await as('web',db=>teachingDatabaseReady(db,iss,false,true)),false,permission+' '+table);
  await pool.query('GRANT '+permission+' ON teaching.'+table+' TO school_web');
 }
 await assert.rejects(as('web',db=>db.query('UPDATE teaching.avatars SET owner_id=owner_id')),{code:'42501'});
 await assert.rejects(as('directory',db=>db.query('SELECT * FROM teaching.avatar_revisions')),{code:'42501'});
 // Verify forbidden write edges at the actual SQL boundary, not only API role claims.
 for(const [key,query] of [
  ['web','UPDATE teaching.school_announcement_versions SET title=title'],
  ['web','DELETE FROM teaching.school_announcement_versions'],
  ['web','DELETE FROM teaching.school_announcement_reads'],
  ['web','DELETE FROM teaching.school_announcement_files'],['worker','SELECT * FROM teaching.school_announcement_files'],
  ['web','UPDATE teaching.personal_language SET account_id=account_id'],
  ['directory','SELECT * FROM teaching.school_announcement_reads'],
  ['web','UPDATE teaching.flashcard_publications SET output=output'],
  ['web','DELETE FROM teaching.flashcard_publications'],
  ['web','UPDATE teaching.personal_flashcard_drafts SET teacher_id=teacher_id'],
  ['web','UPDATE teaching.personal_flashcard_drafts SET task_id=task_id'],
  ['web','DELETE FROM teaching.personal_flashcard_drafts'],
  ['web','UPDATE teaching.studio_batches SET data=data'],
  ['directory','SELECT * FROM teaching.flashcard_publications'],
  ['worker','SELECT * FROM teaching.personal_flashcard_drafts'],
  ['web','UPDATE teaching.interaction_records SET task_id=task_id'],
  ['web','UPDATE teaching.interaction_consent SET owner_id=owner_id'],
  ['directory','SELECT edited FROM teaching.interaction_records'],
  ['web','DELETE FROM teaching.class_members'],
  ['web','DELETE FROM teaching.roster_candidates'],
  ['web',"INSERT INTO teaching.roster_observations SELECT 'example',gen_random_uuid(),true,1"],
  ['web','UPDATE teaching.roster_reviews SET approve=true'],
  ['web','UPDATE teaching.teacher_task_refs SET digest=digest'],
  ['web','UPDATE teaching.school_execution_requests SET digest=digest'],
  ['directory','UPDATE teaching.roster_reviews SET approve=true'],
  ['directory','SELECT reason FROM teaching.roster_reviews'],
  ['directory','DELETE FROM teaching.roster_observations'],
  ['directory','SELECT * FROM teaching.school_execution_requests'],
  ['worker','UPDATE teaching.roster_proposals SET teacher=teacher'],
  ['worker','UPDATE teaching.school_execution_requests SET receipt=receipt'],
  ['worker','DELETE FROM teaching.teacher_task_settlements']
 ])await assert.rejects(as(key,db=>db.query(query)),{code:'42501'});
 assert.equal(await as('web',db=>teachingDatabaseReady(db,iss,false,true)),true);
 const pause=db=>controlSchool(db,iss,{action:'suspend',scope:'school',ticket:'STOP-1'});
 await assert.rejects(as('web',pause));
 assert.equal((await as('emergency',pause)).active,true);
 await assert.rejects(verifyGrants(credentials.web,roles,'monitor'));
 await pool.query('REVOKE UPDATE ON teaching.works FROM school_web');
 await assert.rejects(verifyGrants(credentials.web,roles,'web'));
 await pool.query('GRANT UPDATE(daily_calls) ON teaching.ai_limits TO school_directory');
 await assert.rejects(verifyGrants(credentials.directory,roles,'directory'));
 await pool.query('GRANT SELECT ON teaching.works TO school_duty');
 await assert.rejects(verifyGrants(credentials.duty,roles,'duty'));
 // Earlier model-operations instructions granted the whole binding table.
 // The worker only needs its bound site columns and the storage tag.
 await pool.query('GRANT SELECT ON pilot.binding TO school_worker');
 await assert.rejects(verifyGrants(credentials.worker,roles,'worker'),/Unexpected pilot grants/);
 await pool.query('GRANT SELECT ON teaching.works TO PUBLIC');
 await assert.rejects(verifyGrants(credentials.approval,roles,'approval'));
});
