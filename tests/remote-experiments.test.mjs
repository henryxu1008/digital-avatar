import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {contend} from './teaching-postgres.mjs';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {listWorks} from '../server/teaching/read.ts';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';

const afterDays=days=>new Date(Date.now()+days*86400000).toISOString();
const runLock=id=>({text:'SELECT id FROM teaching.experiment_runs WHERE id=$1 FOR NO KEY UPDATE',values:[id]});
const step=run=>({runId:run.id,expectedRevision:run.revision});
const review=(run,passed,feedback)=>({...step(run),submissionVersion:run.submissionVersion,passed,feedback});
const upload=text=>({name:'数据与结果.txt',type:'text/plain',base64:Buffer.from(text).toString('base64')});

test('course experiments use current school membership, persisted submissions and explicit two-stage review',async t=>{
 const {request,restart,courseId,otherCourseId,pool}=await teachingTestServer(t,{browser:false,experiments:true});
 const admin='A001',teacher='T001',second='T002',student='S001',peer='S002',other='S003';
 const list=experimentBase(courseId),otherList=experimentBase(otherCourseId);
 const path=(kind,id=courseId)=>experimentBase(id)+experimentPaths[kind];
 const detail=(id,course=courseId)=>experimentBase(course)+'/runs/'+id;
 const download=(runId,id,course=courseId)=>detail(runId,course)+'/attachments/'+id;
 async function expect(status,user,path,options){
  const result=await request(user,path,options);
  assert.equal(result.status,status,user+' '+path+' '+JSON.stringify(result.data).slice(0,300));
  assert.equal(result.cache,'no-store');
  return result.data;
 }
 const get=(user,path)=>expect(200,user,path);
 const post=(user,path,body,key=randomUUID())=>expect(200,user,path,{body,key});
 const receipt=key=>'/receipts/'+key;
 const events=async key=>(await pool.query('SELECT count(*)::int AS n FROM teaching.events WHERE request_id=$1',[key])).rows[0].n;
 async function checkDownload(user,url,attachment){
  const response=await request(user,url,{binary:true});
  assert.equal(response.status,200);
  assert.match(response.cache,/no-store/);
  assert.match(response.headers.get('content-disposition'),/^attachment/i);
  assert.ok(response.headers.get('content-disposition').includes(encodeURIComponent(attachment.name)));
  assert.equal(response.headers.get('content-type'),'application/octet-stream');
  assert.ok(response.data.equals(Buffer.from(attachment.base64,'base64')),'file bytes differ from the submitted version');
 }
 await t.test('the platform identity is part of the experiment roster only',async()=>{
  const me=await get(admin,'/me');
  assert.equal(me.role,'管理端');
  assert.deepEqual(me.courses.map(c=>c.id),[courseId,otherCourseId]);
  for(const permissions of [[],['experiments:manage'],['experiments:finalize']]){
   await expect(403,admin,list,{overrides:{permissions}});
  }
  await expect(404,admin,list,{overrides:{courseIds:[otherCourseId]}});
  await expect(403,admin,'/courses/'+courseId+'/works');
  await expect(403,admin,'/courses/'+courseId+'/interventions');
  await assert.rejects(listWorks(pool,{iss:me.school,sub:admin,role:me.role,courseIds:[courseId],
   permissions:['experiments:manage','experiments:finalize']},courseId,1,20),{status:403});
  assert.equal((await get(teacher,list)).templates.length,20);
  assert.equal((await get(teacher,list)).total,0);
  assert.equal((await get(second,list)).students.length,2);
  await expect(404,second,otherList);
  await expect(404,student,otherList);
  await expect(404,other,list);
  await expect(404,teacher,list,{overrides:{courseIds:[otherCourseId]}});
 });

 const templateId=randomUUID(),assignmentId=randomUUID(),dueAt=afterDays(3);
 const standard={title:'误差对照实验',references:'独立验证集',guide:'分别记录两个数据集的误差。',acceptance:'提交误差表及解释。'};
 const template={...standard,templateId,expectedRevision:0,enabled:true,rewardPoints:0,teacherRewardPoints:0};
 const assigned={assignmentId,templateId,templateVersion:1,studentIds:[student],rosterVersion:1,dueAt};
 const whole={assignmentId:randomUUID(),templateId,templateVersion:2,wholeClass:true,rosterVersion:1,dueAt:afterDays(6)};
 const assignmentKey=randomUUID();
 await t.test('the teacher schedules only an explicitly authorized roster against a published template version',async()=>{
  await expect(404,student,path('expTemplate'),{body:template});
  await post(admin,path('expTemplate'),template);
  const v1=(await get(teacher,list)).templates.find(t=>t.id===templateId);
  assert.equal(v1.official,true);
  assert.equal(v1.version,1);
  assert.equal(v1.acceptance,standard.acceptance);
  assert.deepEqual((await get(student,list)).templates,[]);
  await expect(404,teacher,path('expTemplate'),{body:{...template,expectedRevision:1}});
  for(const patch of [{studentIds:[]},{studentIds:[student,student]},{wholeClass:true},{studentIds:undefined}])
   await expect(400,teacher,path('expAssign'),{body:{...assigned,...patch}});
  for(const patch of [{rosterVersion:2},{templateVersion:2},{dueAt:afterDays(-1)}])
   await expect(409,teacher,path('expAssign'),{body:{...assigned,...patch}});
  await expect(404,teacher,path('expAssign'),{body:{...assigned,studentIds:[student,other]}});
  assert.equal((await get(teacher,list)).total,0,'one invalid student must reject the whole command');
  const schedule=()=>post(teacher,path('expAssign'),assigned,assignmentKey);
  const copies=await Promise.all([schedule(),schedule()]);
  assert.deepEqual(copies[0],copies[1]);
  assert.equal(await events(assignmentKey),1);
  await expect(409,teacher,path('expAssign'),{body:{...assigned,assignmentId:randomUUID()}});
  assert.equal((await get(teacher,list)).total,1);
  assert.equal((await get(peer,list)).total,0);
  assert.equal((await get(peer,list)).assignments.length,0);
  assert.equal((await get(teacher,otherList)).total,0);
 });
 const [initial]=(await get(student,list)).items;
 const runId=initial.id,url=detail(runId);
 const read=(user=student)=>get(user,url);
 const changed={...template,expectedRevision:1,title:'新版误差实验',guide:'记录至少三组数据。',references:'多组测试集',acceptance:'新增误差来源分析。'};
 await t.test('new standards apply only to new runs, preserving both an individual and a whole-class snapshot',async()=>{
  const before=await read();
  assert.equal(before.status,'待开始');
  assert.equal(before.assignmentId,assignmentId);
  assert.equal(before.assignment.wholeClass,false);
  assert.equal(before.assignment.templateVersion,1);
  for(const [key,value] of Object.entries(standard))assert.equal(before.assignment[key],value);
  await post(admin,path('expTemplate'),changed);
  await expect(409,admin,path('expTemplate'),{body:changed});
  await expect(409,teacher,path('expAssign'),{body:{...whole,templateVersion:1}});
  await post(teacher,path('expAssign'),whole);
  const now=await get(teacher,list+'?page=1&pageSize=1');
  assert.equal(now.total,3);
  assert.equal(now.items.length,1);
  assert.equal(now.progress.total,3);
  const classRows=(await get(teacher,list)).items.filter(r=>r.assignmentId===whole.assignmentId);
  assert.deepEqual(classRows.map(r=>r.studentId).sort(),[student,peer]);
  const classRun=await get(peer,detail(classRows.find(r=>r.studentId===peer).id));
  assert.equal(classRun.assignment.wholeClass,true);
  assert.equal(classRun.assignment.templateVersion,2);
  for(const key of Object.keys(standard))assert.equal(classRun.assignment[key],changed[key]);
  await post(admin,path('expTemplate'),{...changed,expectedRevision:2,enabled:false});
  assert.ok(!(await get(teacher,list)).templates.some(t=>t.id===templateId));
  assert.deepEqual(await get(peer,detail(classRun.id)),classRun);
  assert.deepEqual(await read(),before);
  await expect(404,peer,url);
  await expect(404,teacher,detail(runId,otherCourseId));
  await expect(404,student,path('expStart'),{body:step(classRun)});
 });

 await t.test('personal templates stay with their author and schedules stay in their course',async()=>{
  const personal={...template,templateId:randomUUID(),title:'教师个人实验'};
  await post(teacher,path('expTemplate'),personal);
  assert.ok((await get(teacher,list)).templates.some(t=>t.id===personal.templateId&&t.ownerId===teacher&&!t.official));
  for(const user of [second,admin])assert.ok(!(await get(user,list)).templates.some(t=>t.id===personal.templateId));
  const schedule={...whole,assignmentId:randomUUID(),templateId:personal.templateId,templateVersion:1};
  await expect(404,second,path('expAssign'),{body:schedule});
  await expect(404,teacher,path('expAssign',otherCourseId),{body:schedule});
  const ownSecond={...personal,templateId:randomUUID()};
  await post(teacher,path('expTemplate',otherCourseId),ownSecond);
  await post(teacher,path('expAssign',otherCourseId),{...schedule,templateId:ownSecond.templateId});
  const published=await get(admin,otherList);
  assert.ok(!published.templates.some(t=>t.id===ownSecond.templateId));
  assert.equal(published.assignments.find(a=>a.id===schedule.assignmentId).acceptance,ownSecond.acceptance);
  const otherRuns=await get(other,otherList);
  assert.equal(otherRuns.total,1);
  assert.equal(otherRuns.items[0].studentId,other);
  await expect(404,teacher,detail(otherRuns.items[0].id));
  assert.equal((await get(teacher,list)).total,3);
 });
 await t.test('the largest individual attachment fits the submission route and stays in its course',async()=>{
  const [run]=(await get(other,otherList)).items;
  await post(other,path('expStart',otherCourseId),step(run));
  const active=await get(other,detail(run.id,otherCourseId));
  const size=5*1024*1024;
  const attachment=bytes=>({name:'二进制实验数据.bin',type:'application/octet-stream',base64:Buffer.alloc(bytes,0xff).toString('base64')});
  const body=file=>({...step(active),result:'',evidence:[],attachments:[file]});
  const pathToSubmit=path('expSubmit',otherCourseId);
  // Both payloads have the same base64 length. Count decoded bytes.
  await expect(400,other,pathToSubmit,{body:body(attachment(size+1))});
  const file=attachment(size);
  await post(other,pathToSubmit,body(file));
  const submitted=await get(other,detail(run.id,otherCourseId));
  assert.equal(submitted.submissions.length,1);
  const [metadata]=submitted.submissions[0].attachments;
  assert.equal(metadata.size,size);
  const url=download(run.id,metadata.id,otherCourseId);
  await checkDownload(teacher,url,file);
  await expect(404,second,url,{binary:true});
  await expect(404,other,download(run.id,metadata.id),{binary:true});
 });
 await t.test('extensions require the assigning teacher and a new assignment revision without invalidating the run',async()=>{
  const before=await read();
  const extension={assignmentId,expectedRevision:before.assignment.revision,dueAt:afterDays(9)};
  await expect(404,second,path('expExtend'),{body:extension});
  await expect(409,teacher,path('expExtend'),{body:{...extension,dueAt}});
  await post(teacher,path('expExtend'),extension);
  await expect(409,teacher,path('expExtend'),{body:{...extension,dueAt:afterDays(10)}});
  const after=await read();
  assert.equal(after.revision,before.revision);
  assert.equal(after.assignment.revision,before.assignment.revision+1);
  assert.equal(after.assignment.dueAt,extension.dueAt);
  assert.equal(after.assignment.acceptance,standard.acceptance);
 });

 const questionId=randomUUID();
 await t.test('identical starts share a single result and teacher Q&A advances the same run',async()=>{
  const startKey=randomUUID(),start=()=>request(student,path('expStart'),{key:startKey,body:step(initial)});
  await expect(409,student,path('expSubmit'),{body:{...step(initial),result:'未经开始',evidence:[],attachments:[]}});
  const [first,retry]=await contend(pool,runLock(runId),[start,start]);
  assert.equal(first.status,200,JSON.stringify(first.data));
  assert.deepEqual(retry,first);
  assert.equal(await events(startKey),1);
  const started=await read();
  assert.equal(started.revision,initial.revision+1);
  assert.equal(started.status,'进行中');
  assert.ok(started.startedAt);
  const ask={...step(started),questionId,question:'应报告哪一组误差？'};
  await expect(404,peer,path('expAsk'),{body:ask});
  await post(student,path('expAsk'),ask);
  const waiting=await read(teacher);
  assert.equal(waiting.revision,started.revision+1);
  assert.equal(waiting.unanswered,1);
  assert.equal(waiting.questions[0].question,ask.question);
  assert.equal((await get(teacher,list)).progress.unanswered,1);
  await expect(409,student,path('expAsk'),{body:{...ask,...step(waiting),questionId:randomUUID()}});
  const answer={...step(waiting),questionId,answer:'请同时保留训练误差和验证误差。'};
  await expect(404,peer,path('expAnswer'),{body:answer});
  await post(teacher,path('expAnswer'),answer);
  const answered=await read();
  assert.equal(answered.revision,waiting.revision+1);
  assert.equal(answered.unanswered,0);
  assert.equal(answered.questions.length,1);
  assert.equal(answered.questions[0].answer,answer.answer);
  assert.equal(answered.questions[0].answeredBy,teacher);
  assert.deepEqual((await read(admin)).questions,[]);
  assert.equal((await get(teacher,list)).progress.unanswered,0);
 });

 const file1=upload('第一轮原始数据\n0.13,0.34'),file2=upload('第二轮修正数据\n0.11,0.29');
 const evidence={title:'误差表',kind:'实验记录',content:'第一轮记录的两个误差分别为 0.13 和 0.34。'};
 const firstBody={...step(await read()),result:'第一轮分析',evidence:[evidence],attachments:[file1]};
 const submitKey=randomUUID();
 await t.test('invalid or empty evidence is rejected atomically before an actual submission',async()=>{
  for(const invalid of [
   {result:' ',evidence:[],attachments:[]},
   {evidence:[{...evidence,content:' '}]},
   {attachments:[{...file1,name:'文件夹/结果.txt'}]},
   {attachments:[{...file1,base64:'bad!'}]},
   {attachments:Array(6).fill(file1)},
  ])await expect(400,student,path('expSubmit'),{body:{...firstBody,...invalid}});
  assert.deepEqual((await read()).submissions,[]);
  await expect(404,peer,path('expSubmit'),{body:firstBody});
  await expect(404,student,path('expSubmit',otherCourseId),{body:firstBody});
  const submitted=await post(student,path('expSubmit'),firstBody,submitKey);
  assert.doesNotMatch(JSON.stringify(submitted),/第一轮|误差表|base64/);
  assert.equal(await events(submitKey),1);
 });
 const firstRun=await read(),firstSubmission=firstRun.submissions[0];
 const firstFile=firstSubmission.attachments[0],firstURL=download(runId,firstFile.id);
 await t.test('restart recovers the committed binary and submission without disclosing evidence to peers or premature final review',async()=>{
  assert.equal(firstRun.status,'待验收');
  assert.equal(firstRun.submissionVersion,1);
  assert.equal(firstSubmission.version,1);
  assert.equal(firstSubmission.result,firstBody.result);
  assert.equal(firstSubmission.evidence[0].content,evidence.content);
  assert.equal(firstFile.name,file1.name);
  assert.equal(firstFile.size,Buffer.from(file1.base64,'base64').length);
  assert.equal('base64' in firstFile,false);
  assert.equal((await get(teacher,list)).progress.pendingTeacher,1);
  await restart();
  const saved=await get(student,receipt(submitKey));
  assert.deepEqual(await post(student,path('expSubmit'),firstBody,submitKey),saved);
  await expect(409,student,path('expSubmit'),{key:submitKey,body:{...firstBody,result:'替换旧稿'}});
  assert.equal(await events(submitKey),1);
  assert.deepEqual(await read(),firstRun);
  assert.deepEqual((await read(teacher)).submissions,firstRun.submissions);
  assert.deepEqual((await read(admin)).submissions,[]);
  for(const user of [student,teacher])await checkDownload(user,firstURL,file1);
  for(const user of [peer,other,admin])await expect(404,user,firstURL,{binary:true});
  await expect(404,teacher,download(runId,firstFile.id,otherCourseId),{binary:true});
  const [classRun]=(await get(peer,list)).items;
  await expect(404,teacher,download(classRun.id,firstFile.id),{binary:true});
  await expect(404,peer,receipt(submitKey));
  await expect(409,admin,path('expFinalize'),{body:review(firstRun,true,'未经过初审')});
 });

 await t.test('two overlapping teacher reviews record one decision tied to the first submission',async()=>{
  const keys=[randomUUID(),randomUUID()];
  const attempts=keys.map((key,i)=>()=>request(teacher,path('expReview'),{
   key,body:review(firstRun,false,'请补充对照条件 '+i),
  }));
  const results=await contend(pool,runLock(runId),attempts);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results.findIndex(r=>r.status===200);
  assert.equal(await events(keys[winner]),1);
  assert.equal(await events(keys[1-winner]),0);
  await expect(404,teacher,receipt(keys[1-winner]));
  const returned=await read();
  assert.equal(returned.status,'需补充');
  assert.equal(returned.reviews.length,1);
  assert.equal(returned.reviews[0].feedback,'请补充对照条件 '+winner);
  assert.equal(returned.reviews[0].reviewerId,teacher);
  assert.equal(returned.reviews[0].submissionVersion,1);
  assert.equal((await get(teacher,list)).progress.returned,1);
  assert.deepEqual((await read(admin)).reviews,[]);
 });
 const secondBody={...step(await read()),result:'',evidence:[],attachments:[file2]};
 await post(student,path('expSubmit'),secondBody);
 const secondRun=await read();
 const secondFile=secondRun.submissions[1].attachments[0],secondURL=download(runId,secondFile.id);
 await t.test('the platform sees only submissions and attachments accepted in the corresponding teacher round',async()=>{
  assert.equal(secondRun.status,'待验收');
  assert.equal(secondRun.submissionVersion,2);
  assert.notEqual(secondFile.id,firstFile.id);
  assert.deepEqual(secondRun.submissions[0],firstSubmission);
  await checkDownload(student,firstURL,file1);
  await checkDownload(teacher,secondURL,file2);
  await expect(404,admin,secondURL,{binary:true});
  const pass=review(secondRun,true,'第二轮对照已补全');
  await expect(409,teacher,path('expReview'),{body:{...pass,submissionVersion:1}});
  await post(teacher,path('expReview'),pass);
  const waiting=await read(admin);
  assert.equal(waiting.status,'待平台终验');
  assert.deepEqual(waiting.submissions,[secondRun.submissions[1]]);
  assert.deepEqual(waiting.questions,[]);
  assert.deepEqual(waiting.reviews.map(r=>[r.submissionVersion,r.stage,r.passed]),[[2,'teacher',true]]);
  await checkDownload(admin,secondURL,file2);
  await expect(404,admin,firstURL,{binary:true});
  assert.equal((await get(admin,list)).progress.pendingPlatform,1);
  const reject=review(waiting,false,'请提供书面解释');
  await expect(404,teacher,path('expFinalize'),{body:reject});
  await expect(409,admin,path('expFinalize'),{body:{...reject,submissionVersion:1}});
  await post(admin,path('expFinalize'),reject);
  const returned=await read();
  assert.equal(returned.status,'需补充');
  assert.equal(returned.reviews.at(-1).stage,'platform');
  assert.equal(returned.reviews.at(-1).feedback,reject.feedback);
  assert.equal(returned.reviews.at(-1).reviewerId,admin);
 });

 let finalKey;
 await t.test('a platform return requires a new submission and teacher review before final acceptance',async()=>{
  const thirdBody={...step(await read()),result:'验证误差更高，需改善泛化能力。',evidence:[],attachments:[]};
  await post(student,path('expSubmit'),thirdBody);
  const pending=await read();
  assert.equal(pending.submissionVersion,3);
  assert.equal(pending.status,'待验收');
  assert.deepEqual(pending.submissions.slice(0,2),secondRun.submissions);
  assert.equal(pending.submissions[2].result,thirdBody.result);
  assert.deepEqual((await read(admin)).submissions,[secondRun.submissions[1]]);
  await expect(409,admin,path('expFinalize'),{body:review(pending,true,'缺少本轮初审')});
  await post(teacher,path('expReview'),review(pending,true,'本轮已通过初审'));
  const ready=await read(admin);
  assert.equal(ready.status,'待平台终验');
  assert.deepEqual(ready.submissions.map(s=>s.version),[2,3]);
  const decision=review(ready,true,'终验通过');
  const keys=[randomUUID(),randomUUID()];
  const finish=key=>request(admin,path('expFinalize'),{body:decision,key});
  const decisions=await contend(pool,runLock(runId),keys.map(key=>()=>finish(key)));
  assert.deepEqual(decisions.map(r=>r.status).sort(),[200,409]);
  const winner=decisions.findIndex(r=>r.status===200);
  finalKey=keys[winner];
  assert.deepEqual(await finish(finalKey),decisions[winner]);
  assert.equal(await events(finalKey),1);
  assert.equal(await events(keys[1-winner]),0);
  const done=await read();
  assert.equal(done.status,'已验收');
  assert.equal(done.assignment.acceptance,standard.acceptance);
  assert.deepEqual(done.reviews.map(r=>[r.submissionVersion,r.stage,r.passed]),[
   [1,'teacher',false],[2,'teacher',true],[2,'platform',false],[3,'teacher',true],[3,'platform',true],
  ]);
  await expect(409,student,path('expSubmit'),{body:{...thirdBody,...step(done)}});
  await expect(409,admin,path('expFinalize'),{body:review(done,false,'不可覆盖')});
  assert.deepEqual(await read(),done);
  assert.deepEqual((await get(teacher,list)).progress,{total:3,started:1,submitted:1,pendingTeacher:0,
   pendingPlatform:0,returned:0,accepted:1,unanswered:0});
 });

 await t.test('live teacher and student revocation also removes old attachment and receipt access',async()=>{
  const changedRoster=experimentSnapshot(2);
  changedRoster.classes[0].teacherIds=[second];
  changedRoster.courses[0].teacherIds=[second];
  await replaceRoster(pool,changedRoster);
  await expect(404,teacher,list);
  await expect(404,teacher,firstURL,{binary:true});
  await expect(404,teacher,receipt(assignmentKey));
  assert.equal((await get(teacher,otherList)).total,1);
  await checkDownload(student,firstURL,file1);
  await checkDownload(admin,secondURL,file2);
  const moved=experimentSnapshot(3);
  moved.classes[0].studentIds=[peer];
  moved.classes[1].studentIds.push(student);
  await replaceRoster(pool,moved);
  for(const user of [student,teacher,second,admin]){
   await expect(404,user,url);
   await expect(404,user,secondURL,{binary:true});
  }
  await expect(404,student,receipt(submitKey));
  await expect(404,admin,receipt(finalKey));
  assert.equal((await get(student,otherList)).total,0);
  assert.equal((await get(second,list)).total,1);
  assert.equal((await get(second,list)).progress.accepted,0);
 });
});

test('a 70-student class starts, submits, receives a return and resubmits over independent HTTP requests',async t=>{
 const {request,courseId,pool}=await teachingTestServer(t,{browser:false,experiments:true});
 const roster=experimentSnapshot(2);
 const ids=roster.classes[0].studentIds;
 while(ids.length<70){
  const id='P'+String(ids.length+1).padStart(3,'0');
  roster.accounts.push({id,name:'实验学生 '+id,role:'学生端',enabled:true});
  ids.push(id);
 }
 await replaceRoster(pool,roster);
 const base=experimentBase(courseId),teacher='T001',templateId=randomUUID(),assignmentId=randomUUID();
 async function send(actor,kind,body,key=randomUUID()){
  const result=await request(actor,base+experimentPaths[kind],{body,key});
  assert.equal(result.status,200,actor+' '+kind+' '+JSON.stringify(result.data));
  assert.equal(result.data.requestId,key);
  assert.equal(result.data.kind,kind);
  return result.data;
 }
 await send(teacher,'expTemplate',{templateId,expectedRevision:0,title:'整班数据分析',enabled:true,
  references:'课堂记录',guide:'记录本人的实验结果。',acceptance:'提交数据与解释。',rewardPoints:0,teacherRewardPoints:0});
 await send(teacher,'expAssign',{assignmentId,templateId,templateVersion:1,rosterVersion:roster.revision,
  dueAt:afterDays(7),wholeClass:true});
 async function state(status,round){
  const result=await request(teacher,base+'?page=1&pageSize=100');
  assert.equal(result.status,200);
  const {items,total,progress}=result.data;
  assert.equal(total,70);
  assert.equal(items.length,70);
  assert.equal(new Set(items.map(r=>r.id)).size,70);
  assert.deepEqual(new Set(items.map(r=>r.studentId)),new Set(ids));
  for(const r of items){
   assert.equal(r.assignmentId,assignmentId);
   assert.equal(r.status,status,r.studentId);
   assert.equal(r.submissionVersion,round);
  }
  assert.equal(progress.started,status==='待开始'?0:70);
  assert.equal(progress.submitted,round?70:0);
  assert.equal(progress.pendingTeacher,status==='待验收'?70:0);
  assert.equal(progress.returned,status==='需补充'?70:0);
  return items;
 }
 const results=(r,version)=>r.studentId+' 的第 '+version+' 轮实验结果';
 const submission=(r,version)=>({...step(r),result:results(r,version),attachments:[],evidence:[]});
 const correction=r=>'请补充解释 '+r.studentId;
 const keys=[];
 async function wave(items,kind,body){
  const sends=items.map(r=>{
   const key=randomUUID();
   keys.push(key);
   return ()=>send(kind==='expReview'?teacher:r.studentId,kind,body(r),key);
  });
  // Launch all 70 requests before awaiting any. Keep the table locked until
  // PostgreSQL observes at least two blocked writers. The application's
  // connection pool is deliberately smaller than the number of students.
  const groups=[sends.slice(0,35),sends.slice(35)];
  const replies=await contend(pool,'LOCK TABLE teaching.experiment_runs IN SHARE MODE',
   groups.map(group=>()=>Promise.all(group.map(start=>start()))));
  const receipts=replies.flat();
  assert.equal(receipts.length,70);
  for(const [i,r] of items.entries())assert.equal(receipts[i].targets[0].revision,r.revision+1);
 }
 await wave(await state('待开始',0),'expStart',step);
 await wave(await state('进行中',0),'expSubmit',r=>submission(r,1));
 await wave(await state('待验收',1),'expReview',r=>review(r,false,correction(r)));
 await wave(await state('需补充',1),'expSubmit',r=>submission(r,2));
 const submitted=await state('待验收',2);
 const audit=await pool.query(`
  SELECT count(*)::int AS total,count(DISTINCT request_id)::int AS ids
  FROM teaching.events WHERE request_id=ANY($1::text[])`,[keys]);
 assert.deepEqual(audit.rows[0],{total:280,ids:280});
 await Promise.all(submitted.map(async r=>{
  const {status,data}=await request(r.studentId,base+'/runs/'+r.id);
  assert.equal(status,200);
  assert.equal(data.studentId,r.studentId);
  assert.deepEqual(data.submissions.map(s=>[s.version,s.result]),[[1,results(r,1)],[2,results(r,2)]]);
  assert.deepEqual(data.reviews.map(v=>[v.submissionVersion,v.feedback,v.passed]),[[1,correction(r),false]]);
 }));
});
