import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {alerts} from '../server/teaching/alerts.ts';
import {digest,execute,getReceipt} from '../server/teaching/commands.ts';
import {migrate,verifyTeachingRelease} from '../server/teaching/db.ts';
import {teachingHttp} from '../server/teaching/http.ts';
import {seedTeaching} from './teaching-fixture.ts';
import {contend,installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';

const issuer='https://school.test';
const oldDigest='73b10ba1f356fb1c12c94775c6b44d4591e3cc59c590d48d0971cf36addb3242';
const source=new URL('../server/teaching/migrations/',import.meta.url);
const oldIndex='alert_interventions_by_student',newIndex='alert_chain_by_student';

// Reproduce the original SQL before running the real installer. Never stamp
// the expected digest onto a database built from a different definition.
async function release(t,legacy){
 const dir=await mkdtemp(join(tmpdir(),'teaching-legacy-alerts-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const root=pathToFileURL(dir+sep);
 for(const name of await readdir(source)){
  if(!/^\d{3}_.*\.sql$/.test(name)||legacy&&Number(name.slice(0,3))>10)continue;
  let sql=(await readFile(new URL(name,source),'utf8')).replaceAll('\r\n','\n');
  if(legacy&&name==='010_teaching_alerts.sql'){
   sql=sql.replace(newIndex,oldIndex)
    .replace("INCLUDE (item_id) WHERE action IN ('intervene','review');","WHERE item_id IS NOT NULL;");
   assert.equal(createHash('sha256').update(sql).digest('hex'),oldDigest);
  }
  await writeFile(new URL(name,root),sql);
 }
 return root;
}

const ledger=async pool=>(await pool.query('SELECT version,filename,digest,installed_at::text FROM teaching.migrations ORDER BY version')).rows;
const indexes=async pool=>(await pool.query(`
 SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='teaching' AND tablename='alert_decisions'
 AND indexname IN ($1,$2) ORDER BY indexname`,[oldIndex,newIndex])).rows;
const history=async pool=>(await pool.query(`
 SELECT to_jsonb(d) AS decision,to_jsonb(r) AS receipt,to_jsonb(e) AS event
 FROM teaching.alert_decisions d LEFT JOIN teaching.receipts r ON r.alert_decision_id=d.id
 LEFT JOIN teaching.events e USING(iss,actor_id,request_id) ORDER BY d.revision`)).rows;

async function seedHistory(pool){
 const {courseId}=await seedTeaching(pool);
 const teacher={iss:issuer,sub:'T001',role:'教师端',courseIds:[courseId]};
 const requestId=randomUUID(),decisionId=randomUUID(),itemId=randomUUID(),batchId=randomUUID();
 const body={decisionId,studentId:'S001',rosterVersion:1,expectedRevision:1,alertVersion:'c'.repeat(64),
  action:'review',note:'已核对干预结果'};
 const command={kind:'alertDecision',courseId,body};
 const receipt={requestId,kind:command.kind,committedAt:'2026-12-26T08:00:00.000Z',
  targets:[{courseId,learningId:decisionId,revision:2}]};
 const evidence={policyVersion:1,signals:[],lastActivityAt:null,overdue:0,repeat:0,retest:0,returns:0};
 await pool.query(`INSERT INTO teaching.intervention_batches(id,course_id,teacher_id,whole_class,kind,message)
  VALUES ($1,$2,'T001',false,'复习资料','重新复习第一章')`,[batchId,courseId]);
 await pool.query(`INSERT INTO teaching.interventions(id,course_id,batch_id,student_id)
  VALUES ($1,$2,$3,'S001')`,[itemId,courseId,batchId]);
 await pool.query(`INSERT INTO teaching.alert_decisions
  (id,course_id,student_id,teacher_id,revision,action,created_at,evidence,basis,note,item_id) VALUES
  ($1,$2,'S001','T001',1,'intervene',now(),$3,$4,NULL,$5),
  ($6,$2,'S001','T001',2,'review',now(),$3,$4,$7,NULL)`,
  [randomUUID(),courseId,evidence,body.alertVersion,itemId,decisionId,body.note]);
 await pool.query(`INSERT INTO teaching.receipts
  (iss,actor_id,request_id,actor_role,command_kind,digest,course_ids,result,alert_decision_id)
  VALUES ($1,'T001',$2,'教师端','alertDecision',$3,$4,$5,$6)`,
  [issuer,requestId,digest(command),[courseId],receipt,decisionId]);
 await pool.query(`INSERT INTO teaching.events(iss,actor_id,request_id,command_kind,created_at)
  VALUES ($1,'T001',$2,'alertDecision',$3)`,[issuer,requestId,receipt.committedAt]);
 return {teacher,command,requestId,receipt,itemId};
}

test('concurrent upgrades preserve 010 decisions, receipt replay and original migration provenance',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const pilot=await release(t,true);
 await migrate(pool,pilot);
 await verifyTeachingRelease(pool,pilot);
 const canonical=await release(t,true);
 await writeFile(new URL('010_teaching_alerts.sql',canonical),await readFile(new URL('010_teaching_alerts.sql',source)));
 await assert.rejects(verifyTeachingRelease(pool,canonical),/Modified teaching migration: 010/);
 const {teacher,command,requestId,receipt,itemId}=await seedHistory(pool);
 const before=await ledger(pool),facts=await history(pool);
 assert.equal(before.at(-1).digest,oldDigest);
 assert.equal(facts.length,2);
 assert.equal((await indexes(pool))[0].indexname,oldIndex);
 const service=teachingHttp(connectionString,issuer,()=>assert.fail('Readiness should not start a session'));
 const ready=()=>service.ready(issuer,false);
 try{
  assert.equal(await ready(),false);
  await contend(pool,"SELECT pg_advisory_xact_lock(hashtext('teaching.migrations')::bigint)",
   [()=>migrate(pool),()=>migrate(pool)]);
  const after=await ledger(pool);
  assert.deepEqual(after.slice(0,before.length),before);
  assert.equal(after.find(m=>m.version===20)?.filename,'020_alert_history_index.sql');
  assert.deepEqual((await indexes(pool)).map(i=>i.indexname),[newIndex]);
  assert.match((await indexes(pool))[0].indexdef,/INCLUDE \(item_id\).*'intervene'.*'review'/);
  assert.equal(await ready(),true);
  await migrate(pool);
  assert.deepEqual(await ledger(pool),after);
  assert.deepEqual((await pool.query('SELECT source_version,source_digest,target_version FROM teaching.migration_conversions')).rows,
   [{source_version:10,source_digest:oldDigest,target_version:20}]);
  const report=await alerts(pool,teacher,command.courseId,{studentId:'S001',page:1});
  assert.deepEqual(report.history.map(d=>d.action),['review','intervene']);
  assert.equal(report.history[1].progress.itemId,itemId);
  assert.equal(report.items[0].progress,undefined);
  assert.deepEqual(await getReceipt(pool,teacher,requestId),receipt);
  assert.deepEqual(await execute(pool,teacher,requestId,command),receipt);
  assert.deepEqual(await history(pool),facts);
  await pool.query("UPDATE teaching.migration_conversions SET source_digest='unverified' WHERE source_version=10");
  assert.equal(await ready(),false);
  await assert.rejects(migrate(pool),/Inconsistent teaching migration conversion/);
  await pool.query('UPDATE teaching.migration_conversions SET source_digest=$1 WHERE source_version=10',[oldDigest]);
  assert.equal(await ready(),true);
  await pool.query(`DROP INDEX teaching.alert_chain_by_student;
   CREATE INDEX alert_chain_by_student ON teaching.alert_decisions (course_id,student_id,revision DESC)
   INCLUDE (item_id) WHERE action='intervene'`);
  assert.equal(await ready(),false);
  await assert.rejects(migrate(pool));
  assert.deepEqual(await ledger(pool),after);
  assert.deepEqual(await history(pool),facts);
 }finally{await service.close()}
});

test('a missing or altered pilot index and an unknown 010 digest cannot authorize conversion',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool,await release(t,true));
 await seedHistory(pool);
 const original=(await indexes(pool))[0].indexdef;
 const facts=await history(pool);
 async function refuse(){
  const before=await ledger(pool),definitions=await indexes(pool);
  await assert.rejects(migrate(pool));
  assert.deepEqual(await ledger(pool),before);
  assert.deepEqual(await indexes(pool),definitions);
  assert.deepEqual(await history(pool),facts);
 }
 await pool.query('DROP INDEX teaching.alert_interventions_by_student');
 await refuse();
 await pool.query(`CREATE INDEX alert_interventions_by_student ON teaching.alert_decisions
  (course_id,student_id,revision ASC) WHERE item_id IS NOT NULL`);
 await refuse();
 await pool.query('DROP INDEX teaching.alert_interventions_by_student');
 await pool.query(original);
 await pool.query(`ALTER TABLE teaching.receipts DROP CONSTRAINT receipts_alert_decision_id_fkey,
  ADD CONSTRAINT receipts_alert_decision_id_fkey FOREIGN KEY(alert_decision_id) REFERENCES teaching.alert_decisions(id) ON DELETE CASCADE`);
 await refuse();
 await pool.query(`ALTER TABLE teaching.receipts DROP CONSTRAINT receipts_alert_decision_id_fkey,
  ADD CONSTRAINT receipts_alert_decision_id_fkey FOREIGN KEY(alert_decision_id) REFERENCES teaching.alert_decisions(id)`);
 await pool.query('ALTER TABLE teaching.alert_decisions DROP CONSTRAINT alert_decisions_course_id_student_id_item_id_fkey');
 await refuse();
 await pool.query(`ALTER TABLE teaching.alert_decisions ADD FOREIGN KEY (course_id,student_id,item_id)
  REFERENCES teaching.interventions (course_id,student_id,id)`);
 await pool.query('ALTER TABLE teaching.alert_decisions DROP CONSTRAINT alert_decisions_course_id_student_id_revision_key');
 await refuse();
 await pool.query('ALTER TABLE teaching.alert_decisions ADD UNIQUE (course_id,student_id,revision)');
 await pool.query('UPDATE teaching.migrations SET digest=$1 WHERE version=10',[oldDigest.slice(0,-1)+'3']);
 await refuse();
});

test('a forged pilot digest on the canonical index cannot bypass the upgrade guard',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,10);
 await pool.query('UPDATE teaching.migrations SET digest=$1 WHERE version=10',[oldDigest]);
 const before=await ledger(pool);
 await assert.rejects(migrate(pool));
 assert.deepEqual(await ledger(pool),before);
 assert.deepEqual((await indexes(pool)).map(i=>i.indexname),[newIndex]);
});

test('SQL failure after converting 010 rolls back the index, all later migrations and conversion history',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool,await release(t,true));
 await seedHistory(pool);
 const before=await ledger(pool),definitions=await indexes(pool),facts=await history(pool);
 const root=await release(t,false);
 await writeFile(new URL('999_injected_failure.sql',root),
  'SELECT 1/0 FROM teaching.migration_conversions WHERE source_version=10 AND target_version=20;');
 await assert.rejects(migrate(pool,root),{code:'22012'});
 assert.deepEqual(await ledger(pool),before);
 assert.deepEqual(await indexes(pool),definitions);
 assert.deepEqual(await history(pool),facts);
 assert.equal((await pool.query("SELECT to_regclass('teaching.migration_conversions') AS name")).rows[0].name,null);
 await migrate(pool);
 assert.deepEqual(await history(pool),facts);
});
