// Explicit, bounded pilot exercise. The fixture creates a disposable PostgreSQL
// database and a production HTTP child on a random loopback port. No external URL.
// Run with node --experimental-strip-types tests/pilot-capacity.mjs [--smoke].
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createHistogram} from 'node:perf_hooks';
import test from 'node:test';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

const smoke=process.argv.includes('--smoke');
const levels=smoke?[1,4]:[1,8,16,32];
const students=Array.from({length:smoke?8:96},(_,i)=>'S'+(100+i));
const teachers=Array.from({length:smoke?2:8},(_,i)=>'T'+(100+i));
const round=x=>Math.round(x*100)/100;

// Fixed-size waves model a synchronized deadline, not a sustained arrival
// rate. Count errors in the same sample, then fail before dependent writes.
async function measure(stage,operation,concurrency,rows,run){
 const latency=createHistogram(),errors=[];
 const start=performance.now();
 for(let i=0;i<rows.length;i+=concurrency){
  const batch=rows.slice(i,i+concurrency);
  const results=await Promise.allSettled(batch.map(async row=>{
   const before=process.hrtime.bigint();
   try{await run(row)}finally{latency.record(process.hrtime.bigint()-before)}
  }));
  for(const result of results)if(result.status==='rejected')errors.push(result.reason);
 }
 const seconds=(performance.now()-start)/1000;
 console.log('PILOT '+JSON.stringify({stage,operation,concurrency,requests:latency.count,
  errors:errors.length,requestsPerSecond:round(latency.count/seconds),elapsedMs:round(seconds*1000),
  p50Ms:round(latency.percentile(50)/1e6),p95Ms:round(latency.percentile(95)/1e6),maxMs:round(latency.max/1e6)}));
 if(errors.length)throw errors[0];
 assert.equal(latency.count,rows.length);
}

test('bounded classroom bursts preserve individual submissions, receipts and released grades',{timeout:180_000},async t=>{
 const {request,pool,courseId}=await teachingTestServer(t,{browser:false});
 const roster=teachingSnapshot(2);
 roster.classes[0].studentIds=students;
 roster.classes[0].teacherIds=roster.courses[0].teacherIds=teachers;
 for(const id of [...students,...teachers]){
  roster.accounts.push({id,name:id,role:id.startsWith('T')?'教师端':'学生端',enabled:true});
 }
 await replaceRoster(pool,roster);
 async function api(actor,path,options){
  const res=await request(actor,path,options);
  assert.equal(res.status,200,actor+' '+path+' HTTP '+res.status);
  return res.data;
 }
 const course=(await api(teachers[0],'/me')).courses.find(c=>c.id===courseId);
 const target={courseId,rosterVersion:course.rosterVersion,bankVersion:course.bankVersion};
 const list='/courses/'+courseId+'/works?pageSize=1';
 // Billing, model inference, roster import, assignment setup and direct
 // database verification are outside all measured phases.
 await Promise.all(students.slice(0,levels.at(-1)).map(actor=>api(actor,list)));
 for(const stage of levels){
  const staff=Math.min(teachers.length,stage);
  const batch=await api(teachers[0],'/assignment-batches',{body:{
   targets:[target],title:'并发验收 '+stage,
   questions:[{question:'说明模型评估过程 '+stage,type:'简答题',max:100,referenceAnswer:'教师参考'}]
  }});
  const {assignmentId}=batch.targets[0];
  const rows=students.map((student,i)=>({student,teacher:teachers[i%staff],answer:stage+'-答案-'+student,
   comment:stage+'-评语-'+student,score:i+1}));
  const phase=(operation,run,workers=stage)=>measure(stage,operation,workers,rows,run);
  await phase('list',async r=>{
   const [work]=(await api(r.student,list)).items;
   assert.equal(work.assignmentId,assignmentId);
   assert.equal(work.studentId,r.student);
   r.path='/works/'+work.id;
  });
  await phase('paper',async r=>{
   const work=await api(r.student,r.path);
   assert.equal(work.studentId,r.student);
   assert.equal(work.status,'待提交');
   r.item=work.items[0].id;
   r.command={key:randomUUID(),body:{expectedRevision:work.revision,answers:{[r.item]:r.answer}}};
  });
  await phase('submit',async r=>{
   r.receipt=await api(r.student,r.path+'/submissions',r.command);
   assert.equal(r.receipt.requestId,r.command.key);
  });
  await phase('replay',async r=>{
   assert.deepEqual(await api(r.student,r.path+'/submissions',r.command),r.receipt);
  });
  await phase('teacherRead',async r=>{
   const work=await api(r.teacher,r.path);
   assert.equal(work.items[0].answer,r.answer);
   assert.equal(work.status,'待批阅');
   r.revision=work.revision;
  },staff);
  await phase('grade',async r=>{
   const receipt=await api(r.teacher,r.path+'/grades',{body:{expectedRevision:r.revision,comment:r.comment,
    grades:{[r.item]:{awarded:r.score,comment:r.comment,releaseAnswer:false}}}});
   r.revision=receipt.targets[0].revision;
  },staff);
  await phase('private',async r=>{
   const work=await api(r.student,r.path);
   assert.equal(work.status,'待发布');
   assert.doesNotMatch(JSON.stringify(work),/comment|score|awarded|referenceAnswer/);
  });
  await phase('publish',async r=>{
   await api(r.teacher,r.path+'/publication',{body:{expectedRevision:r.revision}});
  },staff);
  await phase('result',async r=>{
   const work=await api(r.student,r.path);
   assert.equal(work.status,'已发布');
   assert.equal(work.studentId,r.student);
   assert.equal(work.score,r.score);
   assert.equal(work.comment,r.comment);
   assert.equal(work.items[0].answer,r.answer);
  });
  const {rows:commands}=await pool.query(`SELECT r.command_kind,count(*)::int AS writes,
    count(DISTINCT w.id)::int AS works,count(r.result)::int AS receipts,count(e.request_id)::int AS events
   FROM teaching.works w JOIN teaching.receipts r ON w.id=r.work_id
   LEFT JOIN teaching.events e USING (iss,actor_id,request_id,command_kind)
   WHERE w.assignment_id=$1 GROUP BY r.command_kind ORDER BY r.command_kind`,[assignmentId]);
  const n=students.length;
  assert.deepEqual(commands,['grade','publish','submit'].map(command_kind=>({command_kind,writes:n,works:n,receipts:n,events:n})));
  console.log('PILOT '+JSON.stringify({stage,students:n,teachers:staff,verifiedGrades:n,receipts:3*n,events:3*n}));
 }
});
