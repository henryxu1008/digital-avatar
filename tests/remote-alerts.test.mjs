import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {replaceRoster} from '../server/teaching/roster.ts';
import {appendQuizAttempt,practiceQuestion} from '../server/teaching/learning-commands.ts';
import {contend} from './teaching-postgres.mjs';
import {teachingTestServer,experimentSnapshot} from './teaching-test-server.mjs';

const teacher='T001',colleague='T002',student='S001',peer='S002',admin='A001';
const kinds=row=>row.evidence.signals.map(s=>s.kind);
const decision=(row,action='watch')=>({
 decisionId:randomUUID(),studentId:row.studentId,rosterVersion:1,expectedRevision:row.revision,
 alertVersion:row.alertVersion,action,note:'教师内部记录 '+action,
});
const compose=row=>({
 interventionId:randomUUID(),studentId:row.studentId,rosterVersion:1,alertVersion:row.alertVersion,
 kind:'复习资料',message:'请重读第一章，完成指定复测。',quiz:{id:'p1',version:1},resource:{id:'r1',version:1},
 ...(row.progress?{parentId:row.progress.itemId}:{}),
});

test('teacher alerts, decisions and fixed outcomes use one authorized course history',async t=>{
 const {pool,courseId,otherCourseId,request,restart}=await teachingTestServer(t,{browser:false,experiments:true});
 const base='/courses/'+courseId,path=base+'/alerts',decisions=path+'/decisions',inbox=base+'/interventions';
 const attempts=base+'/quiz-attempts',lab=base+'/experiments';
 async function expect(code,user,url,options){
  const res=await request(user,url,options);
  assert.equal(res.status,code,user+' '+url+' '+JSON.stringify(res.data).slice(0,350));
  assert.equal(res.cache,'no-store');
  return res.data;
 }
 const get=(user,url)=>expect(200,user,url);
 const post=(user,url,body,key)=>expect(200,user,url,{body,key});
 const detail=(id=student,who=teacher)=>get(who,path+'?studentId='+id);
 const current=async(id,who)=>(await detail(id,who)).items[0];
 const quiz=(selected,expectedRevision)=>({questionId:'p1',version:1,selected,expectedRevision});
 const attempt=(value,revision,id=student)=>post(id,attempts,quiz(value,revision));
 let watchReceipt,sendReceipt;

 await t.test('no alerts for new students, no student or platform access, stable version across devices',async()=>{
  const empty=await get(teacher,path);
  assert.deepEqual([empty.population,empty.active,empty.total,empty.items.length],[2,0,0,0]);
  assert.equal((await current()).stage,'clear');
  const paths=Object.keys((await get(teacher,'/openapi.json')).paths);
  for(const tail of ['/alerts','/alerts/decisions'])assert.ok(paths.some(p=>p.endsWith('/courses/{courseId}'+tail)));
  for(const q of ['studentId=','rule=fake','stage=fake','page=0'])await expect(400,teacher,path+'?'+q);
  await expect(404,student,path);
  await expect(403,admin,path);
  await expect(404,teacher,path+'?studentId=S003');
  await expect(404,teacher,path,{overrides:{courseIds:[]}});
  await expect(404,colleague,'/courses/'+otherCourseId+'/alerts');
  await expect(409,teacher,decisions,{body:decision(await current())});
  await attempt(1,0);
  assert.equal((await get(teacher,path)).active,0);
  await attempt(1,1);
  const row=await current();
  assert.equal(row.stage,'pending');
  assert.deepEqual(kinds(row),['repeat']);
  assert.deepEqual(row.evidence.signals[0].quiz,{id:'p1',version:1,point:'过拟合',material:'第一章.pdf'});
  assert.deepEqual(await current(student,colleague),row);
  assert.equal((await get(teacher,path+'?stage=pending&rule=repeat&search=s001')).total,1);
  assert.equal((await get(teacher,path+'?rule=returns')).total,0);
  await expect(404,student,decisions,{body:decision(row)});
  await expect(400,teacher,decisions,{body:{...decision(row),evidence:row.evidence}});
  await expect(400,teacher,inbox,{body:{...compose(row),studentId:undefined,wholeClass:true}});
  await expect(409,teacher,inbox,{body:{...compose(row),studentId:peer}});
  await expect(409,teacher,decisions,{body:decision(row,'review')});
 });

 await t.test('same request settles once, observation expires by school date and new evidence reopens it',async()=>{
  const initial=await current();
  const key=randomUUID(),body=decision(initial);
  const jobs=[0,1].map(()=>()=>post(teacher,decisions,body,key));
  const [one,two]=await contend(pool,'LOCK TABLE teaching.alert_decisions IN SHARE MODE',jobs);
  assert.deepEqual(one,two);
  watchReceipt=one;
  assert.deepEqual(one.targets,[{courseId,learningId:body.decisionId,revision:1}]);
  const watching=await current(student,colleague);
  assert.equal(watching.stage,'watching');
  assert.equal(watching.revision,1);
  assert.match(watching.watchUntil,/^\d{4}-\d\d-\d\d$/);
  await restart();
  assert.deepEqual(await get(teacher,'/receipts/'+key),one);
  assert.deepEqual(await post(teacher,decisions,body,key),one);
  await expect(409,teacher,decisions,{body:{...body,note:'不同意见'},key});
  await expect(404,colleague,'/receipts/'+key);
  await expect(409,colleague,inbox,{body:compose(initial)});
  await expect(409,teacher,decisions,{body:decision(watching)});
  const report=await detail();
  assert.equal(report.history.length,1);
  assert.equal(report.history[0].note,body.note);
  assert.equal(report.history[0].teacherName,'教师甲');
  assert.ok(!JSON.stringify(await get(student,base+'/study')).includes(body.note));
  assert.equal((await get(teacher,path)).actionable,0);
  // Move only the test clock boundary. Reading an expired observation must
  // never create an extra decision, even with multiple teachers polling.
  await pool.query("UPDATE teaching.alert_decisions SET watch_until=(now() AT TIME ZONE 'Asia/Shanghai')::date");
  const expired=await current();
  assert.equal(expired.stage,'pending');
  assert.notEqual(expired.alertVersion,watching.alertVersion);
  assert.equal(expired.revision,1);
  await post(colleague,decisions,decision(expired));
  assert.equal((await current()).stage,'watching');
  await attempt(1,2);
  const reopened=await current();
  assert.equal(reopened.stage,'pending');
  assert.equal(reopened.revision,2);
  assert.deepEqual(kinds(reopened),['repeat']);
  assert.deepEqual((await detail()).history[1].evidence,initial.evidence);
 });

 await t.test('two teachers race, one tracked task wins and a stale retry cannot issue a duplicate',async()=>{
  const row=await current();
  const bodies=[compose(row),compose(row)];
  const users=[teacher,colleague];
  const race=await contend(pool,'LOCK TABLE teaching.alert_decisions IN SHARE MODE',
   users.map((user,i)=>()=>request(user,inbox,{body:bodies[i]})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const winner=race.findIndex(r=>r.status===200);
  sendReceipt=race[winner].data;
  const accepted=await current(student,users[1-winner]);
  assert.equal(accepted.revision,3);
  assert.equal(accepted.stage,'tracking');
  assert.equal(accepted.progress.baselineCorrect,false);
  assert.equal(accepted.progress.hasQuiz,true);
  assert.equal((await get(teacher,path)).tracking,1);
  const itemId=accepted.progress.itemId;
  assert.deepEqual((await get(student,inbox)).items.map(i=>i.id),[itemId]);
  assert.equal((await get(peer,inbox)).items.length,0);
  assert.equal((await detail()).history[0].id,sendReceipt.targets[0].learningId);
  assert.deepEqual(await post(users[winner],inbox,bodies[winner],sendReceipt.requestId),sendReceipt);
  await expect(409,teacher,inbox,{body:compose(accepted)});
  await expect(409,teacher,decisions,{body:decision(accepted)});
  await post(student,inbox+'/receive',{itemId,expectedRevision:1});
  assert.ok((await current()).progress.receivedAt);
  await post(student,inbox+'/study',{itemId,expectedRevision:2});
  assert.ok((await current()).progress.learnedAt);
  const retest={itemId,expectedRevision:3,expectedAttemptRevision:3,selected:1};
  const result=await post(student,inbox+'/retest',retest);
  assert.deepEqual(await post(student,inbox+'/retest',retest,result.requestId),result);
  const wrong=await current();
  assert.equal(wrong.stage,'tracking');
  assert.deepEqual(kinds(wrong),['retest']);
  assert.equal(wrong.evidence.signals[0].itemId,itemId);
  assert.equal(wrong.progress.retestCorrect,false);
  assert.ok(wrong.progress.retestedAt);
  await post(student,inbox+'/feedback',{itemId,expectedRevision:4,feedback:'仍有疑问。'});
  const next=await current(student,colleague);
  assert.ok(next.progress.feedbackAt);
  assert.equal(next.stage,'followUp');
  assert.deepEqual(kinds(next),['retest']);
  await expect(409,teacher,inbox,{body:{...compose(next),parentId:undefined}});
  await expect(409,teacher,inbox,{body:compose(wrong)});
  await post(colleague,inbox,compose(next));
  const sent=await current();
  const latest=sent.progress.itemId;
  assert.notEqual(latest,itemId);
  assert.equal(sent.stage,'tracking');
  assert.equal(sent.revision,4);
  assert.equal((await get(student,inbox+'/'+latest)).parentId,itemId);
  await post(student,inbox+'/receive',{itemId:latest,expectedRevision:1});
  await post(student,inbox+'/study',{itemId:latest,expectedRevision:2});
  await post(student,inbox+'/retest',{itemId:latest,expectedRevision:3,expectedAttemptRevision:4,selected:0});
  const improved=await current();
  assert.deepEqual(kinds(improved),[]);
  assert.equal(improved.stage,'tracking');
  assert.equal(improved.progress.retestCorrect,true);
  await expect(409,teacher,decisions,{body:decision(improved,'review')});
  await post(student,inbox+'/feedback',{itemId:latest,expectedRevision:4,feedback:'已弄清。'});
  const review=await current();
  assert.equal(review.stage,'review');
  const reviews=await contend(pool,'LOCK TABLE teaching.alert_decisions IN SHARE MODE',
   users.map(user=>()=>request(user,decisions,{body:decision(review,'review')})));
  assert.deepEqual(reviews.map(r=>r.status).sort(),[200,409]);
  const done=await detail();
  assert.equal(done.items[0].stage,'closed');
  assert.deepEqual(done.history.map(h=>h.action),['review','intervene','intervene','watch','watch']);
  assert.deepEqual(done.history.slice(1,3).map(h=>[h.progress.baselineCorrect,h.progress.retestCorrect]),
   [[false,true],[false,false]]);
  assert.deepEqual(done.history[1].evidence,next.evidence);
  const totals=await get(teacher,path);
  assert.deepEqual([totals.active,totals.actionable,totals.tracking],[0,0,0]);
  assert.deepEqual(totals.effect,{sent:2,received:2,learned:2,assignedRetests:2,retested:2,feedbackCount:2,
   comparable:2,beforeCorrect:0,afterCorrect:1,improved:1});
  assert.deepEqual(done.effect,totals.effect);
  assert.equal((await detail(peer)).effect.sent,0);
  assert.equal((await get(teacher,base+'/study')).interventionEffect.improved,1);
  await post(teacher,inbox,{interventionId:randomUUID(),rosterVersion:1,studentId:peer,kind:'定向答疑',message:'普通辅导'});
  assert.equal((await get(teacher,base+'/study')).interventionEffect.sent,3);
  assert.deepEqual((await get(teacher,path+'?rule=repeat')).effect,totals.effect);
 });

 await t.test('a correction committed during the lock wait cancels an obsolete decision without rewriting outcomes',async()=>{
  await attempt(1,5);
  assert.deepEqual(kinds(await current()),[]);
  await attempt(1,6);
  const again=await current();
  assert.deepEqual(kinds(again),['repeat']);
  assert.equal(again.stage,'pending');
  assert.equal(again.progress,undefined,'a reviewed chain is historical, never the parent of a new alert');
  const key=randomUUID();
  const [result]=await contend(pool,'SELECT course_id FROM teaching.courses WHERE course_id='+courseId+' FOR SHARE',
   [()=>request(teacher,inbox,{body:compose(again),key})],async client=>{
    const question=await practiceQuestion(client,courseId,'p1',1);
    await appendQuizAttempt(client,student,courseId,question,0,7);
   });
  assert.equal(result.status,409);
  await expect(404,teacher,'/receipts/'+key);
  const report=await detail();
  assert.equal(report.items[0].stage,'closed');
  assert.equal(report.total,5);
  assert.deepEqual(report.history.slice(1,3).map(h=>h.progress.retestCorrect),[true,false]);
  assert.equal((await get(student,inbox)).items.length,2);
 });

 await t.test('only current outstanding deadlines count, extensions invalidate observed evidence',async()=>{
  async function assign(title,days){
   const receipt=await post(teacher,'/assignment-batches',{title,targets:[{courseId,rosterVersion:1,bankVersion:1}],
    questions:[{question:'说明如何判断。',type:'简答题',max:100,referenceAnswer:'隐私内容'}]});
   const id=receipt.targets[0].assignmentId;
   await pool.query(`UPDATE teaching.works SET due_at=((now() AT TIME ZONE 'Asia/Shanghai')::date-$2::int)
    AT TIME ZONE 'Asia/Shanghai' WHERE assignment_id=$1`,[id,days]);
   return id;
  }
  const extend=id=>post(teacher,'/assignments/'+id+'/deadline',{expectedRevision:1,dueAt:new Date(Date.now()+86400000).toISOString()});
  const first=await assign('第一项',6);
  assert.equal((await get(teacher,path)).active,0);
  const second=await assign('第二项',1);
  const two=await current();
  assert.deepEqual(kinds(two),['overdue']);
  assert.equal(two.evidence.signals[0].count,2);
  assert.equal(two.evidence.signals[0].title,'第一项');
  assert.equal((await get(teacher,path)).active,2);
  assert.equal((await get(teacher,'/courses/'+otherCourseId+'/alerts')).active,0);
  await extend(first);
  assert.deepEqual(kinds(await current()),[]);
  await expect(409,colleague,decisions,{body:decision(two)});
  await extend(second);
  const long=await assign('跨七个自然日',7);
  const one=await current(peer);
  assert.deepEqual(kinds(one),['overdue']);
  assert.equal(one.evidence.overdue,1);
  assert.ok(!JSON.stringify(one).includes('隐私内容'));
  await extend(long);
  await expect(409,colleague,inbox,{body:compose(one)});
  assert.equal((await get(teacher,path)).active,0);
 });

 await t.test('school calendar inactivity, quiz window and change of version use actual learning events',async()=>{
  await attempt(1,0,peer);
  async function backdate(days,revision){
   await pool.query(`UPDATE teaching.quiz_attempts SET created_at=((now() AT TIME ZONE 'Asia/Shanghai')::date-$3::int)
    AT TIME ZONE 'Asia/Shanghai' WHERE student_id=$1 AND revision=$2`,[peer,revision,days]);
  }
  await backdate(6,1);
  assert.deepEqual(kinds(await current(peer)),[]);
  await backdate(7,1);
  const idle=await current(peer);
  assert.deepEqual(kinds(idle),['inactive']);
  assert.equal(idle.evidence.lastActivityAt,(await get(peer,base+'/study')).lastActivityAt);
  await backdate(14,1);
  await attempt(1,1,peer);
  assert.deepEqual(kinds(await current(peer)),[]);
  await expect(409,teacher,decisions,{body:decision(idle)});
  await backdate(13,1);
  const missed=await current(peer);
  assert.deepEqual(kinds(missed),['repeat']);
  await pool.query("UPDATE teaching.questions SET enabled=false WHERE course_id=$1 AND id='p1'",[courseId]);
  assert.deepEqual(kinds(await current(peer)),[]);
  await pool.query("UPDATE teaching.questions SET enabled=true,version=2 WHERE course_id=$1 AND id='p1'",[courseId]);
  assert.deepEqual(kinds(await current(peer)),[]);
  await pool.query("UPDATE teaching.questions SET version=1 WHERE course_id=$1 AND id='p1'",[courseId]);
  await attempt(0,2,peer);
  assert.deepEqual(kinds(await current(peer)),[]);
 });

 await t.test('repeated experiment returns use both stages but clear on resubmission and withhold private content',async()=>{
  await post(teacher,lab+'/assignments',{assignmentId:randomUUID(),templateId:'E01',templateVersion:1,
   studentIds:[peer],rosterVersion:1,dueAt:new Date(Date.now()+86400000).toISOString()});
  const runId=(await get(peer,lab)).items[0].id;
  const step=expectedRevision=>({runId,expectedRevision});
  const submit=n=>post(peer,lab+'/submissions',{...step(n),result:'实验正文',
   evidence:[{title:'证据',kind:'笔记',content:'笔记正文'}],attachments:[{name:'private.txt',type:'text/plain',base64:'eA=='}]});
  const review=(n,submissionVersion,passed)=>({...step(n),submissionVersion,passed,feedback:'教师批注'});
  await post(peer,lab+'/start',step(1));
  await submit(2);
  await post(teacher,lab+'/reviews',review(3,1,false));
  assert.deepEqual(kinds(await current(peer)),[]);
  await submit(4);
  await post(teacher,lab+'/reviews',review(5,2,true));
  await post(admin,lab+'/finalizations',review(6,2,false));
  const returned=await current(peer);
  assert.deepEqual(kinds(returned),['returns']);
  const signal=returned.evidence.signals[0];
  assert.deepEqual([signal.runId,signal.count,signal.round],[runId,2,2]);
  assert.doesNotMatch(JSON.stringify(returned),/批注|正文|private\.txt/);
  await post(teacher,decisions,decision(returned));
  await submit(7);
  const clear=await current(peer);
  assert.equal(clear.stage,'review');
  assert.deepEqual(kinds(clear),[]);
  await expect(409,teacher,inbox,{body:compose(returned)});
  await post(colleague,decisions,decision(clear,'review'));
  assert.equal((await current(peer)).stage,'closed');
 });

 await t.test('a new cycle is independent, failures roll back publication, and an inbox follow-up stays linked',async()=>{
  await attempt(1,8);
  await attempt(1,9);
  const row=await current();
  assert.equal(row.stage,'pending');
  const publish={...compose(row),quiz:undefined,resource:undefined};
  const collision=watchReceipt.targets[0].learningId;
  const key=randomUUID();
  await expect(409,teacher,inbox,{body:{...publish,interventionId:collision},key});
  await expect(404,teacher,'/receipts/'+key);
  assert.equal((await pool.query('SELECT id FROM teaching.intervention_batches WHERE id=$1',[collision])).rowCount,0);
  assert.deepEqual(await current(),row);
  await post(teacher,inbox,publish);
  const itemId=(await current()).progress.itemId;
  assert.equal((await get(student,inbox+'/'+itemId)).parentId,undefined);
  await post(student,inbox+'/receive',{itemId,expectedRevision:1});
  await post(student,inbox+'/study',{itemId,expectedRevision:2});
  await post(student,inbox+'/feedback',{itemId,expectedRevision:3,feedback:'希望加练。'});
  const awaiting=await current();
  assert.equal(awaiting.stage,'followUp');
  const follow={...compose(awaiting),alertVersion:undefined};
  await post(colleague,inbox,follow);
  const sent=await detail();
  assert.equal(sent.items[0].stage,'tracking');
  assert.equal(sent.history[0].id,follow.interventionId);
  assert.equal(sent.history[1].progress.hasQuiz,false);
  assert.equal(sent.history[2].action,'review');
  assert.equal(sent.history[3].progress.retestCorrect,true);
  assert.equal(sent.history[4].progress.retestCorrect,false);
  await expect(409,teacher,inbox,{body:{...follow,interventionId:randomUUID()}});
  const item=sent.items[0].progress.itemId;
  await post(student,inbox+'/receive',{itemId:item,expectedRevision:1});
  await post(student,inbox+'/study',{itemId:item,expectedRevision:2});
  await post(student,inbox+'/retest',{itemId:item,expectedRevision:3,expectedAttemptRevision:10,selected:0});
  await post(student,inbox+'/feedback',{itemId:item,expectedRevision:4,feedback:'已掌握。'});
  await post(teacher,decisions,decision(await current(),'review'));
  assert.equal((await current()).stage,'closed');
 });

 await t.test('teacher decisions and personal receipts respect transfers and course membership',async()=>{
  const moved=experimentSnapshot(2);
  moved.classes[0].studentIds=[peer];
  await replaceRoster(pool,moved);
  const view=await get(teacher,path);
  assert.equal(view.population,1);
  assert.equal(view.effect.sent,0);
  assert.ok(view.items.every(r=>r.studentId===peer));
  await expect(404,teacher,path+'?studentId='+student);
  await expect(404,teacher,'/receipts/'+watchReceipt.requestId);
  for(const user of [teacher,colleague])await expect(404,user,'/receipts/'+sendReceipt.requestId);
  const revoked=experimentSnapshot(3);
  revoked.classes[0].teacherIds=[colleague];
  revoked.courses[0].teacherIds=[colleague];
  await replaceRoster(pool,revoked);
  await expect(404,teacher,path);
  await expect(404,teacher,'/receipts/'+watchReceipt.requestId);
  assert.ok((await detail(student,colleague)).history.length>=5);
 });

 await t.test('a wrongly answered retest without a baseline never becomes a failed comparison',async()=>{
  const id='S003',target='/courses/'+otherCourseId,items=target+'/interventions';
  const personal=async()=>(await get(teacher,target+'/alerts?studentId='+id)).items[0];
  const c=(await get(teacher,'/me')).courses.find(c=>c.id===otherCourseId);
  const receipt=await post(teacher,'/assignment-batches',{title:'待延期',targets:[
   {courseId:otherCourseId,rosterVersion:c.rosterVersion,bankVersion:c.bankVersion}],
   questions:[{question:'说明原因。',type:'简答题',max:100,referenceAnswer:'参考'}]});
  const assignmentId=receipt.targets[0].assignmentId;
  await pool.query("UPDATE teaching.works SET due_at=now()-interval '8 days' WHERE assignment_id=$1",[assignmentId]);
  const row=await personal();
  assert.deepEqual(kinds(row),['overdue']);
  await post(teacher,items,{...compose(row),rosterVersion:c.rosterVersion});
  const itemId=(await personal()).progress.itemId;
  await post(id,items+'/receive',{itemId,expectedRevision:1});
  await post(id,items+'/study',{itemId,expectedRevision:2});
  await post(id,items+'/retest',{itemId,expectedRevision:3,selected:1,expectedAttemptRevision:0});
  await post(id,items+'/feedback',{itemId,expectedRevision:4,feedback:'我之前没有做过这道题。'});
  const wrong=await personal();
  assert.equal(wrong.progress.baselineCorrect,undefined);
  assert.equal(wrong.progress.retestCorrect,false);
  const {effect}=await get(teacher,target+'/alerts');
  assert.deepEqual([effect.retested,effect.comparable,effect.improved],[1,0,0]);
  assert.deepEqual(kinds(wrong),['overdue']);
  await post(teacher,'/assignments/'+assignmentId+'/deadline',{expectedRevision:1,dueAt:new Date(Date.now()+86400000).toISOString()});
  const resolved=await personal();
  assert.equal(resolved.stage,'review');
  assert.deepEqual(kinds(resolved),[]);
 });

 await t.test('pagination and multi-signal counts are student scoped, closed courses are read only',async()=>{
  const expanded=experimentSnapshot(4);
  for(let i=1;i<=22;i++){
   const id='N'+String(i).padStart(3,'0');
   expanded.accounts.push({id,name:'新生'+i,enabled:true,role:'学生端'});
   expanded.classes[0].studentIds.push(id);
  }
  await replaceRoster(pool,expanded);
  const c=(await get(teacher,'/me')).courses.find(c=>c.id===courseId);
  const {targets:[assignment]}=await post(teacher,'/assignment-batches',{title:'大班练习',targets:[
   {courseId,rosterVersion:c.rosterVersion,bankVersion:c.bankVersion}],
   questions:[{question:'说明原因。',type:'简答题',max:100,referenceAnswer:'参考'}]});
  await pool.query("UPDATE teaching.works SET due_at=now()-interval '9 days' WHERE assignment_id=$1",[assignment.assignmentId]);
  await attempt(1,0,'N022');
  await attempt(1,1,'N022');
  const one=await get(teacher,path),two=await get(colleague,path+'?page=2');
  assert.deepEqual([one.population,one.total,one.active,one.actionable],[24,24,24,24]);
  assert.deepEqual([one.pageSize,one.items.length,two.items.length],[20,20,4]);
  assert.equal(new Set([...one.items,...two.items].map(r=>r.studentId)).size,24);
  assert.equal(one.items[0].studentId,'N022');
  assert.deepEqual(kinds(one.items[0]),['overdue','repeat']);
  assert.equal((await get(teacher,path+'?rule=repeat&page=99')).page,1);
  assert.equal((await get(teacher,path+'?search='+encodeURIComponent('新生'))).total,22);
  const body={...decision(one.items[0]),rosterVersion:c.rosterVersion};
  await expect(409,teacher,decisions,{body:{...body,rosterVersion:1}});
  const archived=structuredClone(expanded);
  archived.revision=5;
  archived.courses[0].phase='已结束';
  await replaceRoster(pool,archived);
  const closed=await get(teacher,path);
  assert.equal(closed.actionable,0);
  await expect(409,teacher,decisions,{body:{...decision(closed.items[0]),rosterVersion:closed.rosterVersion}});
  await expect(409,teacher,inbox,{body:{...compose(closed.items[0]),rosterVersion:closed.rosterVersion}});
 });
});
