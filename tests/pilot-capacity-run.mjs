import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {availableParallelism} from 'node:os';
import {createHistogram} from 'node:perf_hooks';
import {parseArgs} from 'node:util';
import {replaceRoster} from '../server/teaching/roster.ts';
import {applySchoolFeed,configureSchoolSync,schoolSyncStatus} from '../server/teaching/school-directory.ts';
import {teachingSnapshot} from './teaching-fixture.ts';

const round=x=>Math.round(x*100)/100;
const operations=9;
export const timeLimitSeconds=600;

// Input describes the synthetic class and its acceptance criteria. In
// particular no option can select a host, database, URL or credentials.
export function capacityTarget(args){
 const numeric={type:'string'};
 const {values,tokens}=parseArgs({args,tokens:true,options:{
  smoke:{type:'boolean'},students:numeric,teachers:numeric,levels:numeric,rounds:numeric,
  'min-duration-seconds':numeric,'p95-ms':numeric
 }});
 assert.equal(new Set(tokens.map(t=>t.name)).size,tokens.length,'Duplicate capacity option');
 function count(name,value,max){
  assert.ok(/^[1-9]\d*$/.test(value)&&Number(value)<=max,'Expected '+name+' between 1 and '+max);
  return Number(value);
 }
 const students=count('students',values.students??(values.smoke?8:96),256);
 const teachers=count('teachers',values.teachers??Math.min(students,values.smoke?2:8),Math.min(32,students));
 const levels=values.levels===undefined?(values.smoke?[1,4]:[1,8,16,32]).filter(n=>n<=students):
  values.levels.split(',').map(v=>count('level',v,Math.min(students,64)));
 assert.ok(levels.length<=8&&levels.every((n,i)=>!i||n>levels[i-1]),'Use up to eight increasing concurrency levels');
 return {students,teachers,levels,rounds:count('rounds',values.rounds??1,100),
  minDurationSeconds:values['min-duration-seconds']===undefined?0:count('min-duration-seconds',values['min-duration-seconds'],300),
  p95Ms:values['p95-ms']===undefined?null:count('p95-ms',values['p95-ms'],60_000),
  maxErrors:0,maxInconsistencies:0};
}

export function meetsDuration(target,observed){
 return observed.rounds>=target.rounds&&observed.measuredMs>=target.minDurationSeconds*1000;
}

// Verify every operation, grade and write. A partial run must never be
// promoted to a pass by a fast response or an average across phases.
export function capacityStatus(target,observed){
 const stages=target.levels.length*observed.rounds,grades=target.students*stages;
 if(!meetsDuration(target,observed)||observed.errors!==0||observed.inconsistencies!==0||
    !observed.worstP95||observed.verifiedStages!==stages||
    observed.requests!==operations*grades||observed.verifiedGrades!==grades||
    observed.receipts!==3*grades||observed.events!==3*grades||observed.p95Breaches!==0)return 'failed';
 return target.p95Ms===null?'measured':'passed';
}

// Fixed-size waves model a synchronized deadline, not a sustained arrival
// rate. Count errors in the same sample, then fail before dependent writes.
async function measure(stage,operation,concurrency,rows,run,report,signal){
 const {target,observed}=report;
 const iteration=observed.rounds+1;
 const latency=createHistogram(),errors=[];
 const start=performance.now();
 for(let i=0;i<rows.length;i+=concurrency){
  signal.throwIfAborted();
  const batch=rows.slice(i,i+concurrency);
  const results=await Promise.allSettled(batch.map(async row=>{
   const before=process.hrtime.bigint();
   try{await run(row)}finally{latency.record(process.hrtime.bigint()-before)}
  }));
  for(const result of results)if(result.status==='rejected')errors.push(result.reason);
 }
 const elapsedMs=performance.now()-start,seconds=elapsedMs/1000;
 const p95Ms=latency.percentile(95)/1e6;
 observed.measuredMs+=elapsedMs;
 observed.requests+=latency.count;
 observed.errors+=errors.length;
 observed.inconsistencies+=errors.filter(error=>error?.code==='ERR_ASSERTION').length;
 if(!observed.worstP95||p95Ms>observed.worstP95.p95Ms)
  observed.worstP95={round:iteration,stage,operation,p95Ms};
 if(target.p95Ms!==null&&p95Ms>target.p95Ms)observed.p95Breaches++;
 console.log('PILOT '+JSON.stringify({round:iteration,stage,operation,concurrency,requests:latency.count,
  errors:errors.length,requestsPerSecond:round(latency.count/seconds),elapsedMs:round(seconds*1000),
  p50Ms:round(latency.percentile(50)/1e6),p95Ms:round(p95Ms),maxMs:round(latency.max/1e6)}));
 if(errors.length){
  report.failedPhase={round:iteration,stage,operation};
  throw errors[0];
 }
 assert.equal(latency.count,rows.length);
}

async function checkLedger(pool,assignmentIds,students,observed){
 const {rows}=await pool.query(`SELECT r.command_kind,count(*)::int AS writes,
   count(DISTINCT w.id)::int AS works,count(r.result)::int AS receipts,count(e.request_id)::int AS events
  FROM teaching.works w LEFT JOIN teaching.receipts r ON w.id=r.work_id
  LEFT JOIN teaching.events e USING (iss,actor_id,request_id,command_kind)
  WHERE w.assignment_id=ANY($1::uuid[]) AND w.status='已发布'
  GROUP BY r.command_kind ORDER BY r.command_kind`,[assignmentIds]);
 const n=students*assignmentIds.length;
 try{
  assert.deepEqual(rows,['grade','publish','submit'].map(command_kind=>({command_kind,writes:n,works:n,receipts:n,events:n})));
 }catch(error){
  observed.inconsistencies++;
  throw error;
 }
}

async function exercise({request,pool,courseId,openSessions},report,signal){
 const {target:plan,observed}=report;
 const students=Array.from({length:plan.students},(_,i)=>'S'+(100+i));
 const teachers=Array.from({length:plan.teachers},(_,i)=>'T'+(100+i));
 const roster=teachingSnapshot(2);
 roster.classes[0].studentIds=students;
 roster.classes[0].teacherIds=roster.courses[0].teacherIds=teachers;
 for(const id of [...students,...teachers]){
  roster.accounts.push({id,name:id,role:id.startsWith('T')?'教师端':'学生端',enabled:true,
   ...(openSessions?{oidcSubject:randomUUID()}:{})});
 }
 await replaceRoster(pool,roster);
 if(openSessions){
  const {iss,accounts,classes,courses}=roster;
  await configureSchoolSync(pool,iss,{maxAgeSeconds:3600,ticket:'capacity'});
  await applySchoolFeed(pool,iss,{kind:'snapshot',iss,revision:3,issuedAt:new Date().toISOString(),
   accounts,classes,courses:courses.map(({questions,materials,resources,faqs,...section})=>section)});
  report.schoolDirectory=(await schoolSyncStatus(pool,iss)).mode;
  assert.equal(report.schoolDirectory,'current');
  report.schoolSessions=await openSessions(accounts.filter(a=>a.oidcSubject),signal);
 }
 async function api(actor,path,options){
  signal.throwIfAborted();
  const res=await request(actor,path,{...options,signal});
  if(res.status!==200)throw Error(actor+' '+path+' HTTP '+res.status);
  return res.data;
 }
 const course=(await api(teachers[0],'/me')).courses.find(c=>c.id===courseId);
 const target={courseId,rosterVersion:course.rosterVersion,bankVersion:course.bankVersion};
 const list='/courses/'+courseId+'/works?pageSize=1';
 // Billing, model inference, roster import, assignment setup and direct
 // database verification are outside all measured phases.
 await Promise.all(students.slice(0,plan.levels.at(-1)).map(actor=>api(actor,list)));
 const assignmentIds=[];
 async function runStage(stage){
  const iteration=observed.rounds+1;
  const label=iteration+'-'+stage;
  const staff=Math.min(teachers.length,stage);
  const batch=await api(teachers[0],'/assignment-batches',{body:{
   targets:[target],title:'并发验收 '+label,
   questions:[{question:'说明模型评估过程 '+label,type:'简答题',max:100,referenceAnswer:'教师参考'}]
  }});
  const {assignmentId}=batch.targets[0];
  const rows=students.map((student,i)=>({student,teacher:teachers[i%staff],answer:label+'-答案-'+student,
   comment:label+'-评语-'+student,score:(i+iteration-1)%100+1}));
  const phase=(operation,run,workers=stage)=>measure(stage,operation,workers,rows,run,report,signal);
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
  const n=students.length;
  await checkLedger(pool,[assignmentId],n,observed);
  assignmentIds.push(assignmentId);
  observed.verifiedStages++;
  observed.verifiedGrades+=n;
  observed.receipts+=3*n;
  observed.events+=3*n;
  console.log('PILOT '+JSON.stringify({round:iteration,stage,students:n,teachers:staff,verifiedGrades:n,receipts:3*n,events:3*n}));
 }
 do{
  for(const stage of plan.levels)await runStage(stage);
  observed.rounds++;
 }while(!meetsDuration(plan,observed));
 // Re-read the full exercise, including the oldest assignments, to detect
 // later rounds overwriting previously verified results or receipts.
 if(assignmentIds.length>1)await checkLedger(pool,assignmentIds,students.length,observed);
}

// An isolated launcher may supply its own disposable fixture. The command
// line always uses teachingTestServer, never an operator-provided endpoint.
export async function runCapacity(fixture,argv=process.argv.slice(2)){
 const target=capacityTarget(argv);
 const observed={rounds:0,measuredMs:0,requests:0,errors:0,inconsistencies:0,verifiedStages:0,verifiedGrades:0,
  receipts:0,events:0,p95Breaches:0,worstP95:null};
 const report={target,runner:{node:process.version,platform:process.platform,arch:process.arch,
  availableParallelism:availableParallelism(),constrainedMemoryBytes:process.constrainedMemory()||null},
  observed,status:'failed'};
 let timer;
 const started=performance.now();
 try{
  const service=typeof fixture==='function'?await fixture():fixture;
  const controller=new AbortController();
  const deadline=new Promise((_,reject)=>{
   timer=setTimeout(()=>{
    const error=Error('Pilot capacity exceeded '+timeLimitSeconds+' seconds');
    controller.abort(error);
    reject(error);
   },timeLimitSeconds*1000);
  });
  await Promise.race([exercise(service,report,controller.signal),deadline]);
  report.status=capacityStatus(target,observed);
  assert.notEqual(report.status,'failed','Check PILOT_REPORT for incomplete totals or P95 breaches');
  return report;
 }finally{
  clearTimeout(timer);
  observed.elapsedMs=round(performance.now()-started);
  observed.measuredMs=round(observed.measuredMs);
  console.log('PILOT_REPORT '+JSON.stringify(report));
 }
}
