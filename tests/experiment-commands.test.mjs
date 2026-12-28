import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {contend,teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {migrate} from '../server/teaching/db.ts';
import {execute,getReceipt} from '../server/teaching/commands.ts';

test('experiment writes serialize overlapping schedules, deadlines and submission history',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const {courseId}=await seedTeaching(pool);
 const fixture=teachingSnapshot();
 const actor=sub=>({
  sub,iss:fixture.iss,courseIds:[courseId],role:fixture.accounts.find(a=>a.id===sub).role,
 });
 const send=(sub,kind,body,key=randomUUID())=>execute(pool,actor(sub),key,{kind,courseId,body});
 const schedule=(templateId,days=1)=>({
  assignmentId:randomUUID(),templateId,templateVersion:1,rosterVersion:1,
  dueAt:new Date(Date.now()+days*86400000).toISOString(),
 });
 const runs=async id=>(await pool.query(`
  SELECT id,student_id,status,revision,round FROM teaching.experiment_runs
  WHERE assignment_id=$1 ORDER BY student_id`,[id])).rows;
 const outcome=async command=>{
  try{await command();return 200}catch(error){
   if(error.status!==409)throw error;
   return error.status;
  }
 };
 const clean=async key=>{
  const result=await pool.query(`
   SELECT 1 FROM teaching.receipts WHERE request_id=$1
   UNION ALL SELECT 1 FROM teaching.events WHERE request_id=$1`,[key]);
  assert.equal(result.rowCount,0,'a rejected command must not consume its key or leave an event');
 };
 // Permit both overlap checks to read, but stop the first write until the
 // other request is also waiting. No timing assumption about the winner.
 const assignmentBarrier='LOCK TABLE teaching.experiment_assignments IN SHARE MODE';
 await t.test('the command layer rejects blank criteria and review text even without the HTTP validator',async()=>{
  const key=randomUUID();
  await assert.rejects(send('T001','expTemplate',{
   templateId:randomUUID(),expectedRevision:0,title:'误差实验',guide:'记录训练误差',references:'',
   acceptance:'   ',enabled:true,rewardPoints:0,teacherRewardPoints:0,
  },key),{status:400});
  await clean(key);
  const plan={...schedule('E05'),studentIds:['S001']};
  await send('T001','expAssign',plan);
  const [run]=await runs(plan.assignmentId);
  const start=await send(run.student_id,'expStart',{runId:run.id,expectedRevision:run.revision});
  const submitted=await send(run.student_id,'expSubmit',{
   runId:run.id,expectedRevision:start.targets[0].revision,result:'已记录',evidence:[],attachments:[],
  });
  const reviewKey=randomUUID();
  await assert.rejects(send('T001','expReview',{
   runId:run.id,expectedRevision:submitted.targets[0].revision,submissionVersion:1,feedback:'   ',passed:true,
  },reviewKey),{status:400});
  await clean(reviewKey);
  assert.equal((await runs(plan.assignmentId))[0].status,'待验收');
 });

 await t.test('two teachers racing to schedule the same seed cannot both reach an overlapping student',async()=>{
  const base=schedule('E01');
  const bodies=[{...base,wholeClass:true},{...base,assignmentId:randomUUID(),studentIds:['S001']}];
  const keys=[randomUUID(),randomUUID()];
  const attempts=['T001','T002'].map((teacher,i)=>()=>outcome(()=>send(teacher,'expAssign',bodies[i],keys[i])));
  const results=await contend(pool,assignmentBarrier,attempts);
  assert.deepEqual([...results].sort(),[200,409]);
  const winner=results.indexOf(200),loser=1-winner;
  assert.deepEqual((await runs(bodies[winner].assignmentId)).map(r=>r.student_id),
   winner===0?['S001','S002']:['S001']);
  assert.deepEqual(await runs(bodies[loser].assignmentId),[]);
  assert.equal((await pool.query('SELECT 1 FROM teaching.experiment_assignments WHERE id=$1',
   [bodies[loser].assignmentId])).rowCount,0);
  await clean(keys[loser]);
 });

 await t.test('schedule and extension request their final course lock before either can upgrade a shared lock',async()=>{
  const initial={...schedule('E06'),studentIds:['S001']};
  await send('T001','expAssign',initial);
  const later={...schedule('E06',2),studentIds:['S001']};
  // EXCLUSIVE still permits the authorization SELECTs. Stop both writers
  // on their first row-locking statement, before either can take a shared
  // course lock and then deadlock trying to upgrade it (PostgreSQL 40P01).
  let locks;
  const results=await contend(pool,'LOCK TABLE teaching.courses IN EXCLUSIVE MODE',[
   ()=>outcome(()=>send('T001','expExtend',{assignmentId:initial.assignmentId,expectedRevision:1,dueAt:later.dueAt})),
   ()=>outcome(()=>send('T002','expAssign',later)),
  ],async client=>{
   const {rows}=await client.query(`SELECT query FROM pg_stat_activity
    WHERE datname=current_database() AND wait_event_type='Lock' AND state='active'`);
   locks=rows.map(r=>r.query);
  });
  assert.equal(locks.length,2);
  for(const query of locks)assert.match(query,/teaching\.courses[\s\S]*FOR NO KEY UPDATE/i);
  assert.deepEqual(results.sort(),[200,409]);
 });

 await t.test('extension and publication check each other, while disjoint students may share a deadline',async()=>{
  const initial={...schedule('E02'),studentIds:['S001']},later={...schedule('E02',2),studentIds:['S001']};
  await send('T001','expAssign',initial);
  const extend={assignmentId:initial.assignmentId,expectedRevision:1,dueAt:later.dueAt};
  const results=await contend(pool,assignmentBarrier,[
   ()=>outcome(()=>send('T001','expExtend',extend)),
   ()=>outcome(()=>send('T002','expAssign',later)),
  ]);
  assert.deepEqual(results.sort(),[200,409]);
  await send('T002','expAssign',{...later,assignmentId:randomUUID(),studentIds:['S002']});
  const {rows}=await pool.query(`
   SELECT r.student_id FROM teaching.experiment_assignments a JOIN teaching.experiment_runs r ON r.assignment_id=a.id
   WHERE a.course_id=$1 AND a.template_id=$2 AND a.due_at=$3 ORDER BY r.student_id`,
   [courseId,later.templateId,later.dueAt]);
  assert.deepEqual(rows.map(r=>r.student_id),['S001','S002']);
 });

 await t.test('the database clock after the deadline lock governs both start and submission',async()=>{
  const plan={...schedule('E03'),wholeClass:true};
  await send('T001','expAssign',plan);
  const [first,second]=await runs(plan.assignmentId);
  await send(first.student_id,'expStart',{runId:first.id,expectedRevision:first.revision});
  const before=await runs(plan.assignmentId),keys=[randomUUID(),randomUUID()];
  const lock={text:'SELECT 1 FROM teaching.experiment_assignments WHERE id=$1 FOR NO KEY UPDATE',values:[plan.assignmentId]};
  // Set the isolated fixture's cutoff between transaction start and lock
  // release. A transaction timestamp taken before the wait would be stale.
  const results=await contend(pool,lock,[
   ()=>outcome(()=>send(first.student_id,'expSubmit',{
    runId:first.id,expectedRevision:before[0].revision,result:'截止前发起',evidence:[],attachments:[],
   },keys[0])),
   ()=>outcome(()=>send(second.student_id,'expStart',{runId:second.id,expectedRevision:second.revision},keys[1])),
  ],client=>client.query('UPDATE teaching.experiment_assignments SET due_at=clock_timestamp() WHERE id=$1',[plan.assignmentId]));
  assert.deepEqual(results,[409,409]);
  assert.deepEqual(await runs(plan.assignmentId),before);
  for(const key of keys)await clean(key);
 });

 await t.test('invalid second file rolls back all bytes and evidence, then a corrected same-key retry commits once',async()=>{
  const plan={...schedule('E04'),studentIds:['S001']};
  await send('T001','expAssign',plan);
  const [run]=await runs(plan.assignmentId);
  await send(run.student_id,'expStart',{runId:run.id,expectedRevision:run.revision});
  const before=await runs(plan.assignmentId),key=randomUUID();
  const file=(name,base64)=>({name,type:'application/octet-stream',base64});
  const submit=base64=>send(run.student_id,'expSubmit',{
   runId:run.id,expectedRevision:before[0].revision,result:'',
   evidence:[{title:'误差表',kind:'数据',content:'0.1,0.2'}],
   attachments:[file('one.bin','AQ=='),file('two.bin',base64)],
  },key);
  const files=async()=>(await pool.query(`
   SELECT round,position,content FROM teaching.experiment_attachments WHERE run_id=$1 ORDER BY position`,[run.id])).rows;
  const history=async()=>(await pool.query(`
   SELECT round,evidence,submitted_at FROM teaching.experiment_submissions WHERE run_id=$1`,[run.id])).rows;
  // AB== decodes to the same byte as AA== but has non-zero padding bits.
  await assert.rejects(submit('AB=='),{status:400});
  assert.deepEqual(await runs(plan.assignmentId),before);
  assert.deepEqual(await files(),[]);
  assert.deepEqual(await history(),[]);
  await clean(key);
  const receipt=await submit('AA==');
  assert.deepEqual(await submit('AA=='),receipt);
  assert.deepEqual(await getReceipt(pool,actor(run.student_id),key),receipt);
  assert.deepEqual(await files(),[
   {round:1,position:0,content:Buffer.from([1])},{round:1,position:1,content:Buffer.from([0])},
  ]);
  const submissions=await history();
  assert.equal(submissions.length,1);
  const [evidence]=submissions[0].evidence;
  assert.ok(evidence.id);
  assert.equal(evidence.content,'0.1,0.2');
  assert.equal(evidence.createdAt,submissions[0].submitted_at.toISOString());
 });
});
