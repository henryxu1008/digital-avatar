import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {Pool} from 'pg';
import {digest,execute} from '../server/teaching/commands.ts';
import {quizHistory} from '../server/teaching/learning-read.ts';
import {getWork} from '../server/teaching/read.ts';
import {executeAvatar,getAvatar,getAvatarReceipt} from '../server/teaching/avatars.ts';
import {executeResource,resourceReceipt} from '../server/teaching/resource-write.ts';
import {avatarMounts,retrieve} from '../server/teaching/resource-read.ts';
import {readRoom,writeRoom} from '../server/teaching/conversations.ts';
import {readTask} from '../server/teaching/conversation-tasks.ts';
import {inTransaction} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {buildPaper,gradePaper} from '../shared/assignment-rules.ts';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';

// Release 005 predates the disclosure columns required by today's write API.
// Seed its actual persisted format, including the original publication receipt.
async function publishedWork(pool){
 const {courseId}=await seedTeaching(pool);
 const actor=(sub,role)=>({iss:'https://school.test',sub,role,courseIds:[courseId]});
 const teacher=actor('T001','教师端'),student=actor('S001','学生端'),peer=actor('S002','学生端');
 const items=buildPaper([{type:'简答题',question:'说明验证方法',max:100,referenceAnswer:'教师保留依据'}],
  [],()=>undefined,randomUUID);
 const id=items[0].id,assignmentId=randomUUID(),key=randomUUID();
 const {grades,scoreUnits,comment}=gradePaper(items,{[id]:{awarded:86.5,comment:'部分正确',releaseAnswer:false}},'教学复核');
 await pool.query('INSERT INTO teaching.batches(id,iss,teacher_id) VALUES ($1,$2,$3)',[assignmentId,teacher.iss,teacher.sub]);
 await pool.query("INSERT INTO teaching.assignments(id,batch_id,course_id,title,items) VALUES ($1,$1,$2,'验收作业',$3)",
  [assignmentId,courseId,JSON.stringify(items)]);
 const {rows:[{id:workId}]}=await pool.query(`INSERT INTO teaching.works
  (assignment_id,course_id,student_id,revision,status,submitted_at,answers,teacher_id,graded_at,grades,
   score_units,comment,published_by,result_published_at)
  VALUES ($1,$2,$3,4,'已发布',now(),$4,$5,now(),$6,$7,$8,$5,now()) RETURNING id`,
  [assignmentId,courseId,student.sub,{[id]:'合成答案'},teacher.sub,grades,scoreUnits,comment]);
 const command={kind:'publish',workId,body:{expectedRevision:3}};
 const receipt={requestId:key,kind:'publish',targets:[{courseId,assignmentId,workId,revision:4}],committedAt:new Date().toISOString()};
 await pool.query(`INSERT INTO teaching.receipts(iss,actor_id,request_id,actor_role,command_kind,digest,course_ids,work_id,result)
  VALUES ($1,$2,$3,$4,'publish',$5,$6,$7,$8)`,[teacher.iss,teacher.sub,key,teacher.role,digest(command),[courseId],workId,receipt]);
 await pool.query(`INSERT INTO teaching.events(iss,actor_id,request_id,command_kind,created_at)
  VALUES ($1,$2,$3,'publish',$4)`,[teacher.iss,teacher.sub,key,receipt.committedAt]);
 async function verify(db){
  const work=await getWork(db,student,workId);
  assert.equal(work.score,86.5);
  assert.equal(work.status,'已发布');
  assert.equal(work.items[0].referenceAnswer,undefined);
  assert.equal((await getWork(db,teacher,workId)).items[0].referenceAnswer,'教师保留依据');
  await assert.rejects(getWork(db,peer,workId),error=>error.status===404);
  assert.deepEqual(await execute(db,teacher,key,command),receipt);
  assert.equal((await getWork(db,teacher,workId)).revision,4);
  assert.equal((await db.query('SELECT 1 FROM teaching.events WHERE request_id=$1',[key])).rowCount,1);
 }
 return {courseId,student,verify};
}

test('restore both generations without losing a published grade or rolling past a new structured attempt',async t=>{
 const {pool:source,container}=await teachingDatabase(t);
 const pools=[];
 const dir=await mkdtemp(join(tmpdir(),'teaching-checkpoints-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const pre=join(dir,'before.json'),post=join(dir,'upgrade.json');
 const cli=(db,...args)=>promisify(execFile)(process.execPath,['--experimental-strip-types',
  fileURLToPath(new URL('../server/teaching/manage.ts',import.meta.url)),...args],
  {env:{...process.env,TEACHING_DATABASE_URL:db.options.connectionString,STUDIO_BATCH_ENABLED:'true',
   TEACHING_ROLLBACK_DATABASE_URL:source.options.connectionString}});
 // All archives and databases stay inside this test's disposable container.
 const file=new URL('../deploy/teaching-archive.sh',import.meta.url);
 const target='/tmp/teaching-archive.sh';
 await container.copyContentToContainer([{target,content:await readFile(file,'utf8')}]);
 async function archive(operation,db,name,failure){
  const result=await container.exec(['sh',target,operation,db,'/tmp/'+name],{env:{PGUSER:container.getUsername()}});
  if(failure){
   assert.notEqual(result.exitCode,0);
   assert.match(result.output,failure);
  }else assert.equal(result.exitCode,0,result.output);
 }
 async function backup(pool,name){
  const checkpoint=JSON.parse(JSON.stringify(await databaseCheckpoint(pool)));
  const db=(await pool.query('SELECT current_database() AS db')).rows[0].db;
  await archive('backup',db,name);
  return {name,checkpoint};
 }
 async function restore({name,checkpoint},db){
  await archive('restore',db,name);
  const url=new URL(container.getConnectionUri());
  url.pathname='/'+db;
  const pool=new Pool({connectionString:url.href,connectionTimeoutMillis:5000});
  pools.push(pool);
  await verifyCheckpoint(pool,checkpoint);
  return pool;
 }
 try{
  const oldRelease=fileURLToPath(await installTeachingRelease(t,source,5));
  const {courseId,student,verify}=await publishedWork(source);
  const before=await backup(source,'before');
  await cli(source,'checkpoint',pre);
  await assert.rejects(cli(source,'checkpoint',pre),/EEXIST/);
  await assert.rejects(cli(source,'upgrade',pre,post),/separately named restored/);
  const candidate=await restore(before,'candidate');
  await cli(candidate,'verify',pre);
  await assert.rejects(cli(candidate,'upgrade',pre,pre),/EEXIST/);
  await cli(candidate,'verify',pre);
  await cli(candidate,'upgrade',pre,post);
  await cli(candidate,'verify',post);
  await assert.rejects(cli(candidate,'rollback-check',post),/old migration directory/);
  await assert.rejects(cli(candidate,'rollback-check',post,'server/teaching/migrations'),/Rollback release does not match/);
  await cli(candidate,'rollback-check',post,oldRelease);
  await verify(candidate);
  const ready=await databaseCheckpoint(candidate);
  await archive('backup','candidate','before',/requires a new directory/);
  await archive('restore','candidate','before',/requires a new database/);
  await archive('restore','dbname=candidate','before',/application database name/);
  await archive('restore','damaged','before/../before',/local archive directory/);
  await archive('backup','candidate','damaged');
  const corrupt=await container.exec(['sh','-c','printf x >> /tmp/damaged/teaching.dump']);
  assert.equal(corrupt.exitCode,0,corrupt.output);
  await archive('restore','damaged','damaged',/checksum mismatch/);
  assert.equal((await source.query("SELECT 1 FROM pg_database WHERE datname='damaged'")).rowCount,0);
  await assert.rejects(installTeachingRelease(t,candidate,5),/Unexpected teaching migration/);
  await verifyCheckpoint(candidate,ready);
  await candidate.query('ALTER TABLE teaching.resource_progress DISABLE TRIGGER retain_reading_progress');
  await assert.rejects(verifyCheckpoint(candidate,ready),/checkpoint mismatch/i);
  await candidate.query('ALTER TABLE teaching.resource_progress ENABLE TRIGGER retain_reading_progress');
  await verifyCheckpoint(candidate,ready);

  const school=teachingSnapshot(2);
  school.courses[0].questions.push({id:'calc',version:1,type:'计算题',enabled:true,assignmentEnabled:false,
   selfTestEnabled:true,point:'变化量',question:'计算差值',answer:'0.3',tolerance:0.1,explanation:'减法'});
  await replaceRoster(candidate,school);
  await assert.rejects(cli(candidate,'rollback-check',post,oldRelease),/checkpoint mismatch/i);
  await assert.rejects(cli(candidate,'upgrade',pre,join(dir,'wrong.json')),/checkpoint mismatch/i);
  const cutover=await databaseCheckpoint(candidate);
  const attempt={kind:'quiz',courseId,body:{questionId:'calc',version:1,format:2,answer:'0.4',expectedRevision:0}};
  const key=randomUUID(),receipt=await execute(candidate,student,key,attempt);
  const sourceAlias={space:'a'.repeat(64),legacyId:17};
  const create={kind:'create',body:{name:'恢复样本',intro:'',identity:'',style:'',values:'',boundaries:'',
   source:sourceAlias,expectedRevision:0}};
  const saved=await executeAvatar(candidate,student,randomUUID(),create);
  const edit={kind:'save',avatarId:saved.avatarId,body:{name:'第二版',intro:'',identity:'',style:'',values:'',
   boundaries:'',expectedRevision:1}};
  const revised=await executeAvatar(candidate,student,randomUUID(),edit);
  const note={kind:'resource',body:{kind:'note',title:'恢复的笔记',text:'recoverycitation 复核记录',
   indexed:true,published:false,links:[],expectedRevision:0}};
  const created=await executeResource(candidate,student,randomUUID(),note);
  const links=[{resourceId:created.resourceId,revision:1}];
  const attach={kind:'mount',avatarId:saved.avatarId,body:{avatarRevision:2,expectedRevision:0,links}};
  const mounted=await executeResource(candidate,student,randomUUID(),attach);
  const {conversationId}=await writeRoom(candidate,student,randomUUID(),{kind:'create',body:{title:'恢复的会话',courseId,participants:[]}});
  const message={kind:'send',id:conversationId,body:{expectedRevision:1,text:'恢复后核对任务',
   generate:{modelId:91,revision:1,selection:{avatar:{avatarId:saved.avatarId,avatarRevision:2,mountRevision:1},memory:true}}}};
  const queued=await writeRoom(candidate,student,randomUUID(),message,undefined,true);
  await assert.rejects(verifyCheckpoint(candidate,cutover),/checkpoint mismatch/i);
  const after=await backup(candidate,'after');
  const retained=await restore(after,'retained');
  await verify(retained);
  assert.deepEqual(await getAvatarReceipt(retained,student,saved.requestId),saved);
  assert.deepEqual(await resourceReceipt(retained,student,mounted.requestId),mounted);
  assert.deepEqual(await writeRoom(retained,student,queued.requestId,message),queued);
  assert.equal((await readTask(retained,student,queued.taskId,0)).status,'queued');
  assert.equal((await readRoom(retained,student,conversationId)).messages[0].text,message.body.text);
  assert.deepEqual(await executeResource(retained,student,created.requestId,note),created);
  assert.deepEqual(await executeResource(retained,student,mounted.requestId,attach),mounted);
  const pins=await inTransaction(retained,client=>avatarMounts(client,student,saved.avatarId));
  assert.deepEqual(pins.links,links);
  assert.equal(pins.unavailable,0);
  assert.equal((await retrieve(retained,student,'recoverycitation','text',5,saved.avatarId)).items[0].resourceId,created.resourceId);
  assert.deepEqual(await executeAvatar(retained,student,revised.requestId,edit),revised);
  assert.equal((await getAvatar(retained,student,saved.avatarId)).name,'第二版');
  assert.deepEqual(await executeAvatar(retained,student,saved.requestId,create),saved);
  assert.equal((await retained.query('SELECT count(*)::int AS n FROM teaching.avatar_revisions')).rows[0].n,2);
  assert.deepEqual(await execute(retained,student,key,attempt),receipt);
  const history=await quizHistory(retained,student,courseId,1,10);
  assert.equal(history.total,1);
  assert.equal(history.items[0].answer,'0.4');
  assert.equal(history.items[0].isCorrect,true);
  await assert.rejects(quizHistory(retained,student,courseId,1,10,false),error=>error.status===409);

  // Rollback is a separate restore. It must neither replace the retained
  // candidate nor be passed off as containing its post-cutover writes.
  const rollback=await restore(before,'rollback');
  await installTeachingRelease(t,rollback,5);
  assert.equal((await rollback.query('SELECT score_units FROM teaching.works')).rows[0].score_units,8650);
  assert.equal((await rollback.query('SELECT 1 FROM teaching.quiz_attempts')).rowCount,0);
  await assert.rejects(verifyCheckpoint(rollback,after.checkpoint),/checkpoint mismatch/i);
  await verifyCheckpoint(source,before.checkpoint);
  await verifyCheckpoint(retained,after.checkpoint);
  await verifyCheckpoint(candidate,after.checkpoint);

  // The first nextval changes only is_called on this unused identity sequence.
  const sequence='teaching.quiz_attempts_seq_seq';
  const state=async()=> (await rollback.query('SELECT last_value,is_called FROM teaching.quiz_attempts_seq_seq')).rows[0];
  const initial=await state();
  assert.equal(initial.is_called,false);
  await rollback.query('SELECT nextval($1)',[sequence]);
  assert.deepEqual(await state(),{...initial,is_called:true});
  await assert.rejects(verifyCheckpoint(rollback,before.checkpoint),/checkpoint mismatch/i);
  await rollback.query('SELECT setval($1,$2,false)',[sequence,initial.last_value]);
  await verifyCheckpoint(rollback,before.checkpoint);
  await rollback.query("UPDATE teaching.works SET comment='同样行数，不同内容'");
  await assert.rejects(verifyCheckpoint(rollback,before.checkpoint),/checkpoint mismatch/i);
 }finally{await Promise.all(pools.map(pool=>pool.end()))}
});
