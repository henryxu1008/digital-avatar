import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {contend} from './teaching-postgres.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const workLock=id=>({text:'SELECT id FROM teaching.works WHERE id=$1 FOR NO KEY UPDATE',values:[id]});

test('cross-device teaching through the production HTTP server and PostgreSQL',async t=>{
 const {request,restart,courseId,otherCourseId,pool}=await teachingTestServer(t,{browser:false});
 const T='T001',second='T002',S='S001',peer='S002';
 const list='/courses/'+courseId+'/works',other='/courses/'+otherCourseId+'/works',study='/courses/'+courseId+'/study';
 async function expect(code,user,path,options){
  const result=await request(user,path,options);
  assert.equal(result.status,code,user+' '+path+' '+JSON.stringify(result.data).slice(0,240));
  assert.equal(result.cache,'no-store');
  return result.data;
 }
 const get=(user,path)=>expect(200,user,path);
 const target=id=>({courseId:id,rosterVersion:1,bankVersion:1});
 const originalDeadline=new Date(Date.now()+86400000).toISOString();
 const batch={
  title:'分类模型作业',allowPublished:true,targets:[target(courseId),target(otherCourseId)],dueAt:originalDeadline,
  questions:[
   {question:'',max:40,sourceQuestion:{id:'q1',version:1}},
   {question:'简述验证方法',max:60,type:'简答题',referenceAnswer:'PRIVATE_REFERENCE',explanation:'PRIVATE_EXPLANATION'},
  ],
 };
 const publishKey=randomUUID(),submitKey=randomUUID();
 const count=async(key,table='events')=>(await pool.query('SELECT count(*)::int AS n FROM teaching.'+table+' WHERE request_id=$1',[key])).rows[0].n;
 await t.test('current account, role, session course scope, actor binding and validated inputs',async()=>{
  const teacher=await get(T,'/me'),student=await get(S,'/me');
  assert.deepEqual(teacher.courses.map(c=>c.id),[courseId,otherCourseId]);
  assert.equal(teacher.courses[0].questions.length,1);
  assert.deepEqual(student.courses.map(c=>c.questions),[[]]);
  assert.equal((await get(second,'/me')).courses.length,1);
  assert.equal((await get(T,list)).total,0);
  await expect(401,T,'/me',{headers:{authorization:''}});
  await expect(403,T,list,{headers:{'x-teaching-actor':'old-account'}});
  await expect(403,T,'/me',{overrides:{courseIds:[2**32]}});
  await expect(404,T,list,{overrides:{courseIds:[otherCourseId]}});
  await expect(404,S,other);
  await expect(404,S,'/assignment-batches',{body:batch});
  await expect(400,T,study+'?days=9');
  await expect(400,T,list+'?pageSize=5000');
  await expect(400,T,'/assignment-batches',{body:batch,key:'invalid'});
  for(const dueAt of ['9999-12-31T23:59:59-02:00','2035-02-01T00:00:00+16:00'])
   await expect(400,T,'/assignment-batches',{body:{...batch,dueAt}});
  for(const invalid of [{title:'bad\u0000title'},{dueAt:'0000-02-01T00:00:00Z'},{title:'\uD800'},{questions:[{question:'bad',max:99}]}])
   await expect(400,T,'/assignment-batches',{body:{...batch,...invalid}});
  const api=await get(T,'/openapi.json');
  assert.ok(Object.keys(api.paths).some(k=>k.endsWith('/works/{workId}/submissions')));
 });

 await t.test('one invalid class rolls back the batch, concurrent duplicates create one immutable paper per class',async()=>{
  const failed=randomUUID();
  await expect(404,second,'/assignment-batches',{key:failed,body:batch});
  await expect(409,T,'/assignment-batches',{body:{...batch,targets:[target(courseId),{...target(otherCourseId),rosterVersion:0}]}});
  assert.equal((await get(T,list)).total,0);
  assert.equal(await count(failed,'receipts'),0);
  const copies=await Promise.all(Array.from({length:4},()=>expect(200,T,'/assignment-batches',{key:publishKey,body:batch})));
  for(const receipt of copies)assert.deepEqual(receipt,copies[0]);
  assert.equal(copies[0].targets.length,2);
  assert.equal(await count(publishKey),1);
  assert.equal((await get(T,list)).total,2);
  assert.equal((await get(T,other)).total,1);
  assert.equal((await get('S003',other)).total,1);
  const first=await get(T,list+'?pageSize=1&page=1'),last=await get(T,list+'?pageSize=1&page=2');
  assert.equal(first.total,2);
  assert.notEqual(first.items[0].id,last.items[0].id);
  await expect(409,T,'/assignment-batches',{key:publishKey,body:{...batch,title:'changed'}});
  await expect(404,second,'/receipts/'+publishKey);
 });

 const studentList=await get(S,list);
 assert.equal(studentList.total,1);
 const workId=studentList.items[0].id,path='/works/'+workId,initial=await get(S,path);
 const [q1,q2]=initial.items;
 const answers={[q1.id]:'独立测试集',[q2.id]:'仅属于本人的答案'};
 const submission={expectedRevision:initial.revision,answers};
 const postSubmission=()=>request(S,path+'/submissions',{key:submitKey,body:submission});
 await t.test('published snapshots survive question changes and exclude peer answers and private scoring fields',async()=>{
  assert.equal(initial.studentId,S);
  assert.equal(initial.status,'待提交');
  assert.deepEqual(q1.options,['独立测试集','训练集']);
  assert.doesNotMatch(JSON.stringify(initial),/PRIVATE_|referenceAnswer|explanation|awarded|comment|score/);
  await expect(404,peer,path);
  await expect(404,peer,path+'/submissions',{body:submission});
  await expect(400,S,path+'/submissions',{body:{...submission,answers:{...answers,[q1.id]:'无效选项'}}});
  const changed=teachingSnapshot(2);
  Object.assign(changed.courses[0].questions[0],{version:2,question:'新版本',options:['新甲','新乙']});
  await replaceRoster(pool,changed);
  assert.deepEqual(await get(S,path),initial);
  await expect(409,T,'/assignment-batches',{body:batch});
  const targets=(await get(T,'/me')).courses.map(({id,rosterVersion,bankVersion})=>({courseId:id,rosterVersion,bankVersion}));
  await expect(409,T,'/assignment-batches',{body:{...batch,targets}});
  assert.equal((await get(T,list)).total,2);
  assert.equal((await get(S,study)).students.length,1);
 });

 await t.test('double submission, connection loss and a process restart recover the same committed result',async()=>{
  const [first,duplicate]=await contend(pool,workLock(workId),[postSubmission,postSubmission]);
  assert.equal(first.status,200);
  assert.deepEqual(first.data,duplicate.data);
  assert.equal(first.data.targets[0].revision,initial.revision+1);
  assert.equal(await count(submitKey),1);
  assert.equal(await count(submitKey,'receipts'),1);
  // Discard the original HTTP reply and destroy every application-side cache.
  await restart();
  const receipt=await get(S,'/receipts/'+submitKey);
  assert.deepEqual(receipt,first.data);
  assert.doesNotMatch(JSON.stringify(receipt),/本人的答案|PRIVATE_/);
  const reversed={answers:{[q2.id]:answers[q2.id],[q1.id]:answers[q1.id]},expectedRevision:initial.revision};
  assert.deepEqual(await expect(200,S,path+'/submissions',{key:submitKey,body:reversed}),receipt);
  await expect(409,S,path+'/submissions',{key:submitKey,body:{...submission,answers:{...answers,[q2.id]:'替换'}}});
  await expect(409,S,path+'/submissions',{body:submission});
  await expect(404,peer,'/receipts/'+submitKey);
  assert.equal((await get(T,path)).items[1].answer,answers[q2.id]);
  const report=await get(T,study+'?days=14');
  assert.equal(report.timeZone,'Asia/Shanghai');
  assert.equal(report.trend.length,14);
  assert.equal(report.trend.reduce((n,d)=>n+d.submissions,0),1);
  assert.equal(report.submitted,1);
  assert.equal(report.assigned,2);
  assert.equal(report.students.find(r=>r.studentId===S).lastSubmittedAt,(await get(S,path)).submittedAt);
 });

 await t.test('extending a deadline only changes outstanding work and invalidates stale submission versions',async()=>{
  const original=(await get(peer,list)).items[0];
  const deadline='/assignments/'+initial.assignmentId+'/deadline';
  const dueAt=new Date(Date.now()+2*86400000).toISOString();
  const body={expectedRevision:initial.assignmentRevision,dueAt};
  await expect(200,T,deadline,{body});
  await expect(409,second,deadline,{body});
  assert.equal((await get(S,path)).dueAt,originalDeadline);
  const updated=await get(peer,'/works/'+original.id);
  assert.equal(updated.dueAt,dueAt);
  assert.equal(updated.revision,original.revision+1);
  assert.equal((await get('S003',other)).items[0].dueAt,originalDeadline);
  await expect(409,peer,'/works/'+original.id+'/submissions',{body:submission});
  const saved=await pool.query('SELECT submitted_due_at FROM teaching.works WHERE id=$1',[workId]);
  assert.equal(saved.rows[0].submitted_due_at.toISOString(),originalDeadline);
 });

 await t.test('a submission still waiting for its row when the deadline passes cannot be backdated',async()=>{
  const id=(await get('S003',other)).items[0].id;
  const before=await get('S003','/works/'+id);
  const key=randomUUID();
  const body={expectedRevision:before.revision,answers:{
   [before.items[0].id]:'独立测试集',[before.items[1].id]:'未完成的提交',
  }};
  // Move only the fixture cutoff to the instant between the start of the
  // blocked transaction and its final conditional update. No wall-clock sleeps.
  const [late]=await contend(pool,workLock(id),[
   ()=>request('S003','/works/'+id+'/submissions',{key,body}),
  ],client=>client.query('UPDATE teaching.works SET due_at=clock_timestamp() WHERE id=$1',[id]));
  assert.equal(late.status,409);
  assert.equal(await count(key,'receipts'),0);
  assert.equal((await get('S003','/works/'+id)).status,'待提交');
 });

 const gradeKeys=[randomUUID(),randomUUID()];
 let winningTeacher,winningGrade;
 await t.test('two teachers racing on the same revision cannot overwrite one another or publish an unreviewed score',async()=>{
  const work=await get(T,path);
  const grade=(comment,points)=>({comment,expectedRevision:work.revision,grades:{
   [q1.id]:{awarded:40,comment:'答对了',releaseAnswer:true},
   [q2.id]:{awarded:points,comment:'需补充过程',releaseAnswer:false},
  }});
  const bodies=[grade('第一位教师意见',48.25),grade('第二位教师意见',50.12)];
  await expect(400,T,path+'/grades',{body:grade('error',60.01)});
  await expect(409,T,path+'/publication',{body:{expectedRevision:work.revision}});
  const results=await contend(pool,workLock(workId),[T,second].map((user,i)=>()=>request(user,path+'/grades',{key:gradeKeys[i],body:bodies[i]})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results.findIndex(r=>r.status===200);
  winningTeacher=[T,second][winner];
  winningGrade=gradeKeys[winner];
  assert.equal(await count(winningGrade),1);
  assert.equal(await count(gradeKeys[1-winner],'receipts'),0);
  const graded=await get(T,path);
  assert.equal(graded.status,'待发布');
  assert.equal(graded.comment,bodies[winner].comment);
  assert.equal(graded.score,[88.25,90.12][winner]);
  const hidden=await get(S,path);
  assert.doesNotMatch(JSON.stringify(hidden),/comment|gradedAt|awarded|referenceAnswer|explanation|releaseAnswer|score|PRIVATE_/);
  assert.equal('score' in (await get(S,list)).items[0],false);
  assert.equal((await get(T,study)).average,null);
  const publish={expectedRevision:graded.revision};
  const publishes=await contend(pool,workLock(workId),[T,second].map(user=>()=>request(user,path+'/publication',{body:publish})));
  assert.deepEqual(publishes.map(r=>r.status).sort(),[200,409]);
  const released=await get(S,path);
  assert.equal(released.status,'已发布');
  assert.equal(released.score,graded.score);
  assert.equal(released.comment,graded.comment);
  assert.equal(released.items[0].referenceAnswer,'独立测试集');
  assert.equal(released.items[1].comment,'需补充过程');
  assert.equal(released.items[1].referenceAnswer,undefined);
  assert.doesNotMatch(JSON.stringify(released),/PRIVATE_/);
  const stats=await get(T,study);
  assert.equal(stats.published,1);
  assert.equal(stats.average,graded.score);
  assert.equal((await get(S,study)).average,graded.score);
  assert.equal((await get(peer,study)).average,null);
  assert.equal((await get('S003','/courses/'+otherCourseId+'/study')).submitted,0);
 });

 await t.test('course phase, removed student, teacher and class link are rechecked on old sessions and receipt replay',async()=>{
  const change=(revision,mutate)=>{
   const snapshot=teachingSnapshot(revision);
   mutate(snapshot);
   return replaceRoster(pool,snapshot);
  };
  const pending=(await get(peer,list)).items[0];
  for(const [i,phase] of ['未开始','已结束'].entries()){
   await change(i+3,s=>{s.courses[0].phase=phase;s.courses[0].questions=[]});
   await expect(409,peer,'/works/'+pending.id+'/submissions',{body:{...submission,expectedRevision:pending.revision}});
  }
  await change(5,s=>{s.classes[0].studentIds=[peer];s.courses[0].questions=[]});
  await expect(404,S,'/receipts/'+submitKey);
  await expect(404,S,path+'/submissions',{key:submitKey,body:submission});
  await expect(404,S,study);
  await expect(404,T,path);
  await expect(404,winningTeacher,'/receipts/'+winningGrade);
  const filtered=await get(T,study);
  assert.equal(filtered.published,0);
  assert.equal(filtered.assigned,1);
  await change(6,s=>{s.courses[0].teacherIds=[second];s.courses[0].questions=[]});
  await expect(404,T,list);
  await expect(404,T,'/receipts/'+publishKey);
  await expect(404,T,'/assignment-batches',{key:publishKey,body:batch});
  await change(7,s=>{s.courses[0].linked=false;s.courses[0].questions=[]});
  await expect(404,S,path);
  await expect(404,second,study);
  assert.deepEqual((await get(S,'/me')).courses,[]);
 });

 await t.test('a full multi-byte paper fits the teaching endpoint without relaxing other commands',async()=>{
  const course=(await get(T,'/me')).courses.find(c=>c.id===otherCourseId);
  const questions=Array.from({length:100},()=>({
   question:'题'.repeat(6000),referenceAnswer:'答'.repeat(6000),explanation:'析'.repeat(2000),max:1,
  }));
  const body={title:'长试卷',questions,targets:[{
   courseId:course.id,rosterVersion:course.rosterVersion,bankVersion:course.bankVersion,
  }]};
  assert.ok(Buffer.byteLength(JSON.stringify(body))>4*1024*1024);
  await expect(413,T,path+'/grades',{body});
  await expect(200,T,'/assignment-batches',{body});
  const newest=(await get('S003',other)).items[0];
  const paper=await get('S003','/works/'+newest.id);
  assert.equal(paper.items.length,100);
  assert.equal(paper.items.at(-1).question,questions.at(-1).question);
  assert.ok(paper.items.every(q=>!('referenceAnswer' in q)));
 });
});

test('publication can narrow disclosure, never edit a saved grade, and replays the exact withdrawal',async t=>{
 const {request,courseId,otherCourseId}=await teachingTestServer(t,{browser:false});
 async function api(actor,path,body,status=200,key){
  const result=await request(actor,path,{body,key,headers:{'x-teaching-format':'2'}});
  assert.equal(result.status,status,path+' '+JSON.stringify(result.data).slice(0,200));
  return result.data;
 }
 const target=courseId=>({courseId,bankVersion:1,rosterVersion:1});
 const questions=['同题','可分享','保密'].map((question,i)=>({type:'简答题',question,max:[50,30,20][i],
  referenceAnswer:question+'参考答案',explanation:question+'解析'}));
 await api('T001','/assignment-batches',{title:'原卷',paperVersion:2,questions,targets:[target(courseId)]});
 for(const who of ['S001','S002']){
  const {items:[work]}=await api(who,'/courses/'+courseId+'/works');
  const path='/works/'+work.id,paper=await api(who,path);
  await api(who,path+'/submissions',{paperVersion:2,expectedRevision:paper.revision,
   answers:Object.fromEntries(paper.items.map(q=>[q.id,'作答']))});
 }
 const {items:[work]}=await api('S001','/courses/'+courseId+'/works');
 const path='/works/'+work.id,submitted=await api('T001',path);
 const grades=Object.fromEntries(submitted.items.map(({id,max},index)=>[id,{awarded:max-1,comment:'评语'+index,releaseAnswer:index<2}]));
 await api('T001',path+'/grades',{expectedRevision:submitted.revision,grades,comment:'原总评'});
 const held=await api('T002',path),[first,second,third]=held.items.map(q=>q.id);
 assert.equal(held.blockedAnswers,undefined);
 await api('T001','/assignment-batches',{title:'无截止时间',paperVersion:2,targets:[target(otherCourseId)],
  questions:[{...questions[0],max:100}]});
 const endpoint=path+'/publication',body={expectedRevision:held.revision,withdrawAnswers:[first]};
 await api('T002',endpoint,{...body,withdrawAnswers:[second]},409);
 for(const patch of [{withdrawAnswers:[third]},{withdrawAnswers:[randomUUID()]},{withdrawAnswers:[first,first]},
  {grades},{score:100},{comment:'改总评'},{releaseAnswer:true},{withdrawAnswers:[]}]){
  await api('T002',endpoint,{...body,...patch},400);
 }
 await api('T002',endpoint,{...body,expectedRevision:held.revision-1},409);
 await api('S001',endpoint,body,404);
 const pending=await api('T002',path);
 assert.deepEqual(pending.items,held.items);
 assert.deepEqual(pending.blockedAnswers,[first]);
 assert.equal(pending.revision,held.revision);
 const key=randomUUID();
 const saved=await api('T002',endpoint,body,200,key);
 assert.deepEqual(saved.targets[0].withdrawAnswers,[first]);
 assert.deepEqual(await api('T002',endpoint,body,200,key),saved);
 assert.deepEqual(await api('T002','/receipts/'+key),saved);
 await api('T002',endpoint,{expectedRevision:held.revision},409,key);
 await api('T002',endpoint,body,409);
 const published=await api('T001',path),student=await api('S001',path);
 assert.equal(published.revision,held.revision+1);
 assert.equal(published.gradedAt,held.gradedAt);
 assert.deepEqual(published.items,held.items.map(q=>q.id===first?{...q,releaseAnswer:false}:q));
 assert.equal(student.score,97);
 assert.equal(student.comment,'原总评');
 assert.deepEqual(student.items.map(q=>q.comment),held.items.map(q=>q.comment));
 assert.equal(student.items[1].referenceAnswer,questions[1].referenceAnswer);
 assert.doesNotMatch(JSON.stringify([student.items[0],student.items[2]]),/referenceAnswer|explanation/);
 // Withheld items leave no disclosure evidence. Only the released one blocks reuse.
 const issue=question=>({title:'后续保密卷',paperVersion:2,targets:[target(courseId)],questions:[{...question,max:100}]});
 await api('T001','/assignment-batches',issue(questions[0]));
 await api('T001','/assignment-batches',issue(questions[1]),409);
});

test('an unchecked source class stays authorized and versioned without receiving the assignment',async t=>{
 const {request,courseId,otherCourseId,pool}=await teachingTestServer(t,{browser:false});
 const target=courseId=>({courseId,rosterVersion:1,bankVersion:1});
 const body={title:'跨班作业',paperVersion:2,allowPublished:true,sourceCourse:target(courseId),targets:[target(otherCourseId)],
  questions:[{question:'',sourceQuestion:{id:'q1',version:1},max:100}]};
 const issue=(body,key=randomUUID())=>request('T001','/assignment-batches',{key,body});
 assert.equal((await issue({...body,sourceCourse:{...target(courseId),rosterVersion:2}})).status,409);
 assert.equal((await request('T002','/assignment-batches',{body:{...body,sourceCourse:target(otherCourseId),targets:[target(courseId)]}})).status,404);
 const key=randomUUID(),receipt=await issue(body,key);
 assert.equal(receipt.status,200,JSON.stringify(receipt.data));
 assert.deepEqual(receipt.data.targets.map(t=>t.courseId),[otherCourseId]);
 assert.equal((await request('T001','/courses/'+courseId+'/works')).data.total,0);
 const work=(await request('T001','/courses/'+otherCourseId+'/works')).data.items[0];
 const detail=await request('T001','/works/'+work.id+'?format=2');
 assert.equal(detail.status,200,JSON.stringify(detail.data));
 const item=detail.data.items[0];
 assert.deepEqual(item.sourceQuestion,body.questions[0].sourceQuestion);
 assert.equal(item.point,'泛化能力');
 const changed=teachingSnapshot(2);
 Object.assign(changed.courses[0].questions[0],{version:2,point:'不同的知识点'});
 await replaceRoster(pool,changed);
 const current=(await request('T001','/me')).data.courses.find(c=>c.id===courseId);
 const result=await issue({...body,sourceCourse:{...target(courseId),bankVersion:current.bankVersion,rosterVersion:current.rosterVersion}});
 assert.equal(result.status,409);
 assert.match(JSON.stringify(result.data),/人工智能一班第 1 题/);
 assert.deepEqual((await issue(body,key)).data,receipt.data);
 assert.equal((await request('T001','/courses/'+otherCourseId+'/works')).data.total,1);
});
