import {strict as assert} from 'node:assert';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rmdir,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {catalogueSources} from '../shared/graph-review.ts';
import {publishedId} from '../shared/published-id.ts';
import {studioPlanInput} from '../shared/studio-batch.mjs';
import {textId} from '../shared/text-id.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {publishedSample} from '../src/studio-publication.ts';
import {graphHistory,graphHistoryEvidence} from '../deploy/pilot-graph-history.mjs';
import {sha256} from '../deploy/pilot-evidence.mjs';
import {sitePlan} from '../deploy/pilot-site.mjs';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {checkAlertHistory} from '../server/teaching/alert-upgrade.ts';
import {execute} from '../server/teaching/commands.ts';
import {authorizeCourse,inTransaction,migrate} from '../server/teaching/db.ts';
import {getCourseGraph} from '../server/teaching/knowledge-graph.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {checkPublicationPlan} from '../server/teaching/studio-previous.ts';
import {findBatch,insertBatch} from '../server/teaching/studio-records.ts';
import {web} from './deployment-fixture.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';

async function fixture(t,legacy=false){
 const {connectionString,pool}=await teachingDatabase(t);
 const env={PILOT_GRAPH_HISTORY_DATABASE_URL:connectionString};
 const folder=await mkdtemp(join(tmpdir(),'graph-history-'));
 const siteFile=join(folder,'site.json'),sourceFile=join(folder,'source.json');
 t.after(async()=>{
  for(const file of [siteFile,sourceFile])await unlink(file).catch(error=>{if(error.code!=='ENOENT')throw error});
  await rmdir(folder);
 });
 const roster=teachingSnapshot(),{iss}=roster;
 const site=JSON.parse(await readFile(new URL('../deploy/pilot-site.example.json',import.meta.url)));
 site.issuer=iss;
 await writeFile(siteFile,JSON.stringify(site));
 const {identity,id,profiles}=sitePlan(site);
 if(legacy){
  await installTeachingRelease(t,pool,31);
  // Reproduce the four public binding columns of the earlier installation.
  await pool.query('CREATE SCHEMA pilot');
  await pool.query(`CREATE TABLE pilot.binding AS SELECT $1::text AS school_id,$2::text AS issuer,
    $3::text AS origin,$4::text AS project_id`,[site.schoolId,iss,site.origin,site.projectId]);
 }else{
  await migrate(pool);
  await initializePilotDatabase({...web,...profiles.platform,PILOT_BINDING_KEY:randomUUID(),
   SCHOOL_OIDC_CLIENT_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 }
 const section=roster.courses[0].externalId,other=roster.courses[1].externalId;
 roster.classes[1].teacherIds.push('T002');
 roster.courses[1].teacherIds.push('T002');
 const courses=await replaceRoster(pool,roster);
 const source={...identity,issuer:iss,deliveryId:id,ticket:site.criteria.ticket,rosterRevision:1,
  coverage:'empty',sections:[],history:[]};
 async function retarget(change){
  const next={...site,...change};
  await writeFile(siteFile,JSON.stringify(next));
  const {identity,id}=sitePlan(next);
  return {...source,...identity,deliveryId:id};
 }
 async function write(value=source){
  const content=JSON.stringify(value);
  await writeFile(sourceFile,content);
  return sha256(content);
 }
 const run=(action,digest,plan)=>graphHistory(env,action,siteFile,sourceFile,digest,plan);
 const reviewer=async()=>{
  const db=new URL(connectionString);
  db.username='history_reader';
  db.password=randomUUID();
  await pool.query(`CREATE ROLE history_reader LOGIN PASSWORD '${db.password}';
   GRANT USAGE ON SCHEMA teaching,pilot TO history_reader;
   GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO history_reader;
   GRANT SELECT(version,filename,digest,installed_at) ON teaching.migrations TO history_reader;
   GRANT SELECT(source_version,source_digest,target_version) ON teaching.migration_conversions TO history_reader;
   GRANT SELECT(iss,revision) ON teaching.schools TO history_reader;
   GRANT SELECT(course_id,iss,external_id) ON teaching.courses TO history_reader;
   GRANT SELECT(id,course_id,created_at,author_id,data,base_revision) ON teaching.graph_proposals TO history_reader;
   GRANT SELECT(course_id,revision,created_at,restored_from) ON teaching.graph_versions TO history_reader;
   GRANT SELECT(course_id,revision,data) ON teaching.graph_publications TO history_reader;
   GRANT SELECT(proposal_id,action,created_at) ON teaching.graph_decisions TO history_reader;
   GRANT SELECT(course_id,kind,subject,revision,historical_at,stale_batches) ON teaching.graph_revocations TO history_reader;
   GRANT SELECT(created_at,course_id,iss,owner_id,owner_role,batch_key,task_id,data,materials)
    ON teaching.studio_batches TO history_reader;
   GRANT SELECT(event_id,revision,action,occurred_at,iss,ticket,actor,affected_count,changes)
    ON teaching.school_audit TO history_reader`);
  return (action,digest,plan)=>graphHistory({PILOT_GRAPH_HISTORY_DATABASE_URL:db.href},action,siteFile,sourceFile,digest,plan);
 };
 const stats=()=>pool.query(`SELECT (SELECT count(*)::int FROM teaching.graph_revocations) AS withdrawals,
  (SELECT count(*)::int FROM teaching.school_audit WHERE action='graph.history') AS audits`).then(r=>r.rows[0]);
 return {pool,roster,source,write,run,stats,reviewer,retarget,section,other,courseId:courses.get(section),otherId:courses.get(other)};
}

test('new installations require an approved empty source, a dry run and a committed audit',async t=>{
 const {pool,source,write,run,stats,roster}=await fixture(t);
 const digest=await write();
 await assert.rejects(run('preview','0'.repeat(64)));
 for(const change of [{issuer:'urn:other'},{schoolId:'another'},{binding:'0'.repeat(64)},
  {ticket:'ANOTHER'},{deliveryId:'0'.repeat(64)},{coverage:'reviewed'},{approve:true}]){
  await assert.rejects(run('preview',await write({...source,...change})));
 }
 await write();
 const preview=await run('preview',digest);
 assert.equal(preview.checkedSections,0);
 assert.equal(preview.withdrawals,0);
 assert.ok(!graphHistoryEvidence.safeParse(preview).success);
 await assert.rejects(run('apply',digest,'0'.repeat(64)));
 await assert.rejects(run('verify',digest,preview.planDigest));
 assert.deepEqual(await stats(),{withdrawals:0,audits:0});
 const applied=await run('apply',digest,preview.planDigest);
 assert.equal(applied.replayed,false);
 assert.ok(!graphHistoryEvidence.safeParse(applied).success);
 assert.deepEqual(await stats(),{withdrawals:0,audits:1});
 roster.revision++;
 await replaceRoster(pool,roster);
 const evidence=await run('verify',digest,preview.planDigest);
 assert.equal(evidence.rosterRevision,2);
 assert.equal(evidence.planDigest,preview.planDigest);
 assert.equal(evidence.sourceDigest,digest);
 assert.ok(graphHistoryEvidence.safeParse(evidence).success);
 await assert.rejects(run('verify',digest,'0'.repeat(64)));
 await t.test('metadata-only migration checks reject missing alert and receipt columns',async()=>{
  const client=await pool.connect();
  try{
   for(const sql of ['ALTER TABLE teaching.alert_decisions DROP COLUMN note',
    'ALTER TABLE teaching.receipts DROP COLUMN alert_decision_id']){
    await client.query('BEGIN');
    try{
     await client.query(sql);
     await assert.rejects(checkAlertHistory(client,false,true),/Missing teaching alert columns/);
    }finally{await client.query('ROLLBACK')}
   }
   await checkAlertHistory(client,false,true);
  }finally{client.release()}
 });
});

const subject='第一章.pdf';
function chapters(focus){
 return [[subject,'基础概念',focus],[subject,'课堂练习','比较训练误差与验证误差，记录评估指标。']]
  .map(([material,section,focus])=>({material,section,focus,digest:textId(JSON.stringify([focus]))}));
}
async function proposal(pool,courseId,base,approve,iss){
 const focus='课本节选'+base;
 const data={catalogue:chapters(focus),
  review:{courseId,revision:base,points:[],declined:[]}};
 const delayed=typeof approve==='function';
 const entities=delayed?[{id:'source',name:'旧提案',description:'旧版描述'}]:[];
 const model={revision:base,entities,relations:[]};
 const copies=JSON.stringify([{title:subject,id:'r1',version:1}]);
 const {rows:[{id}]}=await pool.query(`INSERT INTO teaching.graph_proposals
  (course_id,iss,author_id,author,base_revision,model,question_versions,data,resources,note)
  VALUES ($1,$2,'T001','甲',$3,$4,'[]',$5,$6,'私有提案') RETURNING id`,[courseId,iss,base,model,data,copies]);
 if(!approve||delayed){
  await pool.query('INSERT INTO teaching.graph_pending(course_id,proposal_id) VALUES($1,$2)',[courseId,id]);
  if(!approve)return id;
  await approve();
  await pool.query('DELETE FROM teaching.graph_pending WHERE proposal_id=$1',[id]);
 }
 await pool.query(`INSERT INTO teaching.graph_decisions(proposal_id,course_id,iss,author_id,reviewer_id,reviewer,action,note)
  VALUES($1,$2,$3,'T001','T002','乙','approve','私有复核')`,[id,courseId,iss]);
 await pool.query(`INSERT INTO teaching.graph_versions(course_id,iss,revision,teacher_id,author,entity_count,relation_count)
  VALUES($1,$2,$3,'T002','乙',$4,0)`,[courseId,iss,base+1,entities.length]);
 if(delayed)await pool.query(`INSERT INTO teaching.graph_entities(course_id,revision,id,ordinal,name,description)
  VALUES($1,$2,'source',0,'旧提案','旧版描述')`,[courseId,base+1]);
 data.review.revision++;
 await pool.query('INSERT INTO teaching.graph_publications(course_id,revision,data,resources) VALUES($1,$2,$3,$4)',
  [courseId,base+1,data,copies]);
}

function jobs(pool,iss,courseId){
 return async(revision,publicationRoster)=>{
  const kind='思维导图',digest=sha256(randomUUID());
  const task=publishedId(iss,'T001','教师端',courseId,revision,digest,1,kind),key=sha256(task);
  await pool.query(`INSERT INTO teaching.studio_batches
   (batch_key,iss,owner_id,owner_role,course_id,task_id,materials,data,state,attempt)
   VALUES($1,$2,'T001','教师端',$3,$4,$5,$6,'failed',1)`,
  [key,iss,courseId,task,[subject],{publicationRoster,plan:{kind,document:{coverage:{course:{version:2,digest,part:1}}}}}]);
  return key;
 };
}

// Use the published reader's actual two-chapter plan and the same locked
// admission as Studio. No provider request or worker starts in this test.
function lessons(pool,iss,courseId){
 const owner={iss,sub:'S001',role:'学生端',courseIds:[courseId]};
 const admit=plan=>inTransaction(pool,async client=>{
  const course=await authorizeCourse(client,owner,courseId);
  await checkPublicationPlan(client,owner,course,plan,()=>assert.fail('a lesson cannot be a patch'));
 });
 const record=async (revision,kind='教学讲解')=>{
  const source=await getCourseGraph(pool,owner,courseId);
  const plan=publicationPlan({school:iss,userId:owner.sub,role:owner.role},source,publishedSample(source),
   kind,{modelId:9,revision:1});
  await admit(plan);
  const key=sha256(plan.id),digest=sha256(studioPlanInput(plan));
  await insertBatch(pool,key,{owner,plan,digest,publicationRoster:revision,steps:[],events:[]},'failed',1);
  return {key,plan};
 };
 return {record,admit};
}

test('031 withdrawals are scoped, audited exactly once and preserve subsequent approvals, pending work and restores',async t=>{
 const {pool,source,write,run,stats,roster,section,other,courseId,otherId,reviewer}=await fixture(t,true);
 const {iss}=roster;
 const actor={iss,sub:'T002',role:'教师端',courseIds:[courseId,otherId]};
 const get=(id=courseId,revision)=>getCourseGraph(pool,actor,id,revision);
 const job=jobs(pool,iss,courseId);
 await proposal(pool,courseId,0,true,iss);
 const before=await proposal(pool,otherId,0,false,iss);
 const firstJob=await job(1);
 for(const enabled of [false,true]){
  for(const course of roster.courses)course.teacherIds=enabled?['T001','T002']:['T002'];
  roster.courses[0].resources[0].enabled=enabled;
  roster.revision++;
  await replaceRoster(pool,roster);
 }
 await proposal(pool,courseId,1,true,iss);
 const after=await proposal(pool,courseId,2,false,iss);
 const lateOldJob=await job(1),secondJob=await job(2);
 await migrate(pool);
 const lesson=lessons(pool,iss,courseId);
 const secondLesson=await lesson.record(roster.revision);
 const secondLayered=await lesson.record(roster.revision,'分层讲解');
 assert.equal((await get(otherId)).pending.id,before);
 assert.equal((await get()).pending.id,after);
 assert.ok((await get(courseId,1)).studio);
 source.rosterRevision=3;
 await assert.rejects(run('preview',await write()));
 source.coverage='reviewed';
 source.sections=[section,other];
 const events=await pool.query(`SELECT event_id::text AS "eventId",revision FROM teaching.school_audit
  WHERE action='roster.manual' ORDER BY revision`);
 source.history=events.rows.map(row=>({...row,withdrawals:[]}));
 const entries=source.history[1].withdrawals;
 entries.push({section,subject,kind:'material'},{section,subject:'T001',kind:'teacher'},
  {section:other,subject:'T001',kind:'teacher'});
 for(const change of [{history:source.history.slice(1)},{sections:[section]},{sections:[section,section]},
  {history:[source.history[0],{...source.history[1],withdrawals:[...entries,entries[0]]},source.history[2]]},
  {history:source.history.map((row,i)=>i===1?{...row,withdrawals:[{section,subject:'未知',kind:'material'}]}:row)}])
  await assert.rejects(run('preview',await write({...source,...change})));
 const digest=await write();
 const originalPlan=await run('preview',digest);
 // The versioned source can still be stale if a late task arrives
 // between review and application. Recompute under the school lock.
 const lateWJob=await job(1,3);
 await assert.rejects(run('apply',digest,originalPlan.planDigest));
 const inspect=await reviewer();
 const preview=await inspect('preview',digest);
 await assert.rejects(inspect('apply',digest,preview.planDigest),/Graph history reconciliation failed/);
 assert.notEqual(preview.planDigest,originalPlan.planDigest);
 assert.equal(preview.withdrawals,3);
 assert.equal(preview.checkedSections,2);
 assert.doesNotMatch(JSON.stringify(preview),/第一章|T001|课本|AI101/);
 assert.deepEqual(await stats(),{withdrawals:0,audits:0});
 const apply=()=>run('apply',digest,preview.planDigest);
 const results=await Promise.all([apply(),apply()]);
 assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
 assert.deepEqual(await stats(),{withdrawals:3,audits:1});
 const report=await inspect('verify',digest,preview.planDigest);
 assert.equal(report.decision,'verified');
 assert.equal((await get(otherId)).pending,undefined);
 assert.equal((await get()).pending.id,after);
 assert.equal((await get(courseId,1)).studio,undefined);
 assert.equal((await get()).studio.catalogue[0].focus,'课本节选1');
 assert.equal((await findBatch(pool,firstJob)).withdrawn,true);
 assert.equal((await findBatch(pool,lateOldJob)).withdrawn,true);
 assert.equal((await findBatch(pool,lateWJob)).withdrawn,true);
 assert.equal((await findBatch(pool,secondJob)).withdrawn,false);
 // Both modes use the same PPT storage kind. The edition check must
 // reconstruct each distinct ID to preserve the later approval.
 for(const record of [secondLesson,secondLayered]){
  assert.equal((await findBatch(pool,record.key)).withdrawn,false);
  await lesson.admit(record.plan);
 }
 const restore=(expectedRevision,revision)=>execute(pool,actor,randomUUID(),
  {courseId,kind:'restoreGraph',body:{expectedRevision,revision}});
 await restore(2,1);
 assert.equal((await get()).studio,undefined);
 await restore(3,2);
 assert.equal((await get()).studio.catalogue[0].focus,'课本节选1');
 const currentJob=await job(4,roster.revision);
 const currentLesson=await lesson.record(roster.revision);
 assert.equal((await findBatch(pool,currentJob)).withdrawn,false);
 assert.equal((await findBatch(pool,currentLesson.key)).withdrawn,false);
 assert.equal((await apply()).replayed,true);
 const originals=await pool.query('SELECT count(*)::int AS n FROM teaching.graph_publications WHERE revision<=2');
 assert.equal(originals.rows[0].n,2);
 assert.doesNotMatch(JSON.stringify((await pool.query("SELECT changes FROM teaching.school_audit WHERE action='graph.history'")).rows),
  /第一章|T001|课本|AI101/);
 roster.revision++;
 roster.courses[0].resources[0].enabled=false;
 await replaceRoster(pool,roster);
 assert.equal((await get()).studio,undefined);
 assert.equal((await findBatch(pool,currentJob)).withdrawn,true);
 assert.equal((await findBatch(pool,currentLesson.key)).withdrawn,true);
 await assert.rejects(lesson.admit(currentLesson.plan),{status:409});
 assert.equal((await run('verify',digest,preview.planDigest)).rosterRevision,4);
});

test('teacher history quarantines an approval across withdrawal and rejects recycled tickets in preview',async t=>{
 const {pool,source,write,run,stats,roster,section,courseId,reviewer,retarget}=await fixture(t,true);
 const {iss}=roster,job=jobs(pool,iss,courseId);
 const actor={iss,sub:'T002',role:'教师端',courseIds:[courseId]};
 const get=revision=>getCourseGraph(pool,actor,courseId,revision);
 const restore=(expectedRevision,revision)=>execute(pool,actor,randomUUID(),
  {courseId,kind:'restoreGraph',body:{expectedRevision,revision}});
 await proposal(pool,courseId,0,true,iss);
 const good=await job(1);
 await proposal(pool,courseId,1,async()=>{
  for(const enabled of [false,true]){
   roster.courses[0].teacherIds=enabled?['T001','T002']:['T002'];
   roster.revision++;
   await replaceRoster(pool,roster);
  }
 },iss);
 const revoked=await job(2);
 await migrate(pool);
 await restore(2,2);
 const derived=await job(3,3);
 const lesson=lessons(pool,iss,courseId);
 const oldLesson=await lesson.record(roster.revision);
 const oldLayered=await lesson.record(roster.revision,'分层讲解');
 assert.equal((await get()).model.entities[0].name,'旧提案');
 source.coverage='reviewed';
 source.sections=[section];
 source.rosterRevision=3;
 const events=await pool.query(`SELECT event_id::text AS "eventId",revision FROM teaching.school_audit
  WHERE action='roster.manual' ORDER BY revision`);
 source.history=events.rows.map(row=>({...row,withdrawals:row.revision===2?[{section,subject:'T001',kind:'teacher'}]:[]}));
 const digest=await write(),inspect=await reviewer();
 const preview=await inspect('preview',digest);
 assert.equal(preview.invalidApprovals,1);
 assert.equal(preview.awaitingReview,1);
 const applied=await run('apply',digest,preview.planDigest);
 assert.equal(applied.awaitingReview,1);
 await assert.rejects(inspect('verify',digest,preview.planDigest));
 assert.ok((await get(1)).studio);
 assert.equal((await findBatch(pool,good)).withdrawn,false);
 for(const revision of [2,3]){
  const graph=await get(revision);
  assert.equal(graph.studio,undefined);
  assert.deepEqual(graph.model,{revision,entities:[],relations:[]});
 }
 for(const key of [revoked,derived,oldLesson.key,oldLayered.key])assert.equal((await findBatch(pool,key)).withdrawn,true);
 // The revision and the approved excerpts still match. The teacher's
 // withdrawal between proposal and approval is the only reason to deny it.
 await assert.rejects(lesson.admit(oldLesson.plan),{status:409});
 await assert.rejects(lesson.admit(oldLayered.plan),{status:409});
 await assert.rejects(restore(3,1),/提案已失效/);
 const {materialsDigest}=await get(),focus='重新授权的节选';
 const catalogue=chapters(focus);
 const point={id:'new',aliases:[],conditions:'适用条件',counterexample:'反例',sources:[...catalogueSources(catalogue).values()]};
 const review={courseId,revision:3,points:[point],declined:[]};
 const submit=(sub,entities,studio)=>execute(pool,{...actor,sub},randomUUID(),
  {courseId,kind:'graph',body:{expectedRevision:3,entities,relations:[],questionVersions:[],studio}});
 await submit('T001',[{id:'new',name:'新提案',description:'新描述'}],
  {action:'propose',materialsDigest,note:'独立提案',data:{catalogue,review}});
 await assert.rejects(inspect('verify',digest,preview.planDigest));
 const {id}=(await get()).pending;
 await submit('T002',[],{action:'approve',id,note:'另行复核'});
 assert.equal((await get()).studio.catalogue[0].focus,focus);
 const newLesson=await lesson.record(roster.revision);
 assert.equal((await findBatch(pool,newLesson.key)).withdrawn,false);
 assert.equal((await findBatch(pool,oldLesson.key)).withdrawn,true);
 await assert.rejects(lesson.admit(oldLesson.plan),{status:409});
 assert.equal((await findBatch(pool,await job(4,3))).withdrawn,false);
 await assert.rejects(restore(4,2),/提案已失效/);
 assert.equal((await findBatch(pool,revoked)).withdrawn,true);
 const evidence=await inspect('verify',digest,preview.planDigest);
 assert.equal(evidence.sourceDigest,digest);
 assert.equal(evidence.planDigest,preview.planDigest);
 assert.ok(graphHistoryEvidence.safeParse(evidence).success);
 assert.equal((await run('apply',digest,preview.planDigest)).replayed,true);
 assert.equal((await inspect('preview',digest)).awaitingReview,0);
 await assert.rejects(inspect('preview',await write({history:source.history,...source})));
 for(const change of [{configVersion:'config-2'},{release:'b'.repeat(40)}]){
  await assert.rejects(inspect('preview',await write(await retarget(change))));
 }
 await retarget({});
 assert.equal((await inspect('preview',await write())).planDigest,preview.planDigest);
 assert.deepEqual(await stats(),{withdrawals:1,audits:1});
});
