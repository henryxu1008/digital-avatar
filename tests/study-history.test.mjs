import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {copyFile,mkdtemp,readdir,rmdir,unlink} from 'node:fs/promises';
import {join,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {migrate,inTransaction} from '../server/teaching/db.ts';
import {execute} from '../server/teaching/commands.ts';
import {study} from '../server/teaching/read.ts';
import {alerts} from '../server/teaching/alerts.ts';
import {seedTeaching} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

// Reproduce real upgrade paths without rewriting a developer's migrations
// or manually stamping any schema version as applied.
async function installRelease(t,pool,through){
 const src=new URL('../server/teaching/migrations/',import.meta.url);
 const dir=await mkdtemp(join(tmpdir(),'teaching-release-'));
 const root=pathToFileURL(dir+sep);
 t.after(async()=>{
  for(const file of await readdir(dir))await unlink(join(dir,file));
  await rmdir(dir);
 });
 for(const file of await readdir(src)){
  if(Number(file.slice(0,3))<=through)await copyFile(new URL(file,src),new URL(file,root));
 }
 await migrate(pool,root);
}

test('upgrading a populated teaching service preserves historical facts and retains each later reading revision atomically',async t=>{
 const {pool}=await teachingDatabase(t);
 await installRelease(t,pool,5);
 const {courseId}=await seedTeaching(pool);
 const student={iss:'https://school.test',role:'学生端',sub:'S001',courseIds:[courseId]};
 const send=(kind,body,key=randomUUID())=>execute(pool,student,key,{kind,courseId,body});
 const save=(percent,expectedRevision,key)=>send('progress',{resourceId:'r1',version:1,percent,expectedRevision},key);
 const report=()=>study(pool,student,courseId,7);
 const history=async()=>(await report()).timeline.items.filter(e=>'percent' in e.details);
 const sizes=async()=>(await history()).map(e=>e.details.percent);
 const attempts=async()=>pool.query('SELECT revision,progress FROM teaching.resource_progress_history ORDER BY revision');
 await send('ask',{questionId:randomUUID(),question:'什么是泛化能力？'});
 await send('quiz',{questionId:'p1',version:1,selected:1,expectedRevision:0});
 await save(10,0);
 const key=randomUUID(),first=await save(25,1,key);
 const {rows:[{updated_at}]}=await pool.query('SELECT updated_at FROM teaching.resource_progress');
 await Promise.all([migrate(pool),migrate(pool)]);
 assert.equal((await attempts()).rowCount,0);
 assert.deepEqual(await save(25,1,key),first);
 const initial=await report();
 assert.deepEqual(initial.timeline.items.map(e=>e.kind),['reading','practiced','answered','asked']);
 assert.deepEqual([initial.questions,initial.quizAttempts,initial.resourcesCompleted,initial.learningActions],[1,1,0,2]);
 assert.deepEqual(await sizes(),[25]);
 const [event]=await history();
 assert.equal(event.occurredAt,updated_at.toISOString());

 await assert.rejects(inTransaction(pool,async client=>{
  await client.query('UPDATE teaching.resource_progress SET progress=50,revision=revision+1,updated_at=statement_timestamp()');
  assert.equal((await client.query('SELECT 1 FROM teaching.resource_progress_history')).rowCount,1);
  assert.deepEqual(await sizes(),[25]); // an independent reader cannot see either uncommitted change
  throw Error('abort reading');
 }),/abort reading/);
 assert.equal((await attempts()).rowCount,0);
 assert.deepEqual(await history(),[event]);
 await save(75,2);
 await assert.rejects(save(80,2),e=>e.status===409);
 await save(100,3);
 await migrate(pool);
 assert.deepEqual(await sizes(),[100,75,25]);
 assert.deepEqual((await history())[2],event);
 assert.deepEqual((await attempts()).rows,[{revision:2,progress:25},{revision:3,progress:75}]);
 const after=await report();
 assert.equal(after.learningActions,3);
 assert.equal(after.resourcesCompleted,1);
 assert.equal(after.timeline.total,initial.timeline.total+2);
 // The prior quiz on version 005 remains the first of two mistakes when
 // evaluating the new alert rules. An upgrade never creates a decision.
 const teacher={...student,role:'教师端',sub:'T001'};
 const risks=()=>alerts(pool,teacher,courseId,{page:1});
 assert.equal((await risks()).active,0);
 await send('quiz',{questionId:'p1',version:1,selected:1,expectedRevision:1});
 const upgraded=await risks();
 assert.equal(upgraded.active,1);
 assert.deepEqual(upgraded.items[0].evidence.signals.map(s=>s.kind),['repeat']);
 assert.equal(upgraded.items[0].revision,0);
 assert.equal((await pool.query('SELECT id FROM teaching.alert_decisions')).rowCount,0);
});

test('an existing graph installation can add the independent event view while digests and dependency order remain strict',async t=>{
 const {pool}=await teachingDatabase(t);
 await installRelease(t,pool,8);
 const installed=async()=>(await pool.query('SELECT version FROM teaching.migrations WHERE version<=10 ORDER BY version')).rows.map(r=>r.version);
 assert.deepEqual(await installed(),[1,2,3,4,5,6,8]);
 await migrate(pool);
 assert.deepEqual(await installed(),[1,2,3,4,5,6,8,9,10]);
 await pool.query('DELETE FROM teaching.migrations WHERE version=6');
 await assert.rejects(migrate(pool),/Missing earlier teaching migration: 006/);
 await pool.query("UPDATE teaching.migrations SET digest='modified' WHERE version=5");
 await assert.rejects(migrate(pool),/Modified teaching migration: 005/);
});
