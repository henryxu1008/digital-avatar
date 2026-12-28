import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {eventTypes} from '../shared/study-events.ts';
import {study} from '../server/teaching/read.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {contend} from './teaching-postgres.mjs';
import {teachingTestServer,experimentSnapshot} from './teaching-test-server.mjs';
import {publishedBands} from '../shared/study-policy.ts';

const teacher='T001',colleague='T002',student='S001',peer='S002',admin='A001';
const idOf=e=>e.id;
const kinds=report=>report.timeline.items.map(e=>e.kind);
const count=(items,kind)=>items.filter(e=>e.kind===kind).length;
const sum=(rows,key)=>rows.reduce((n,row)=>n+row[key],0);
const root=id=>'/courses/'+id;

test('one authorized study snapshot unifies six teaching workflows through production HTTP',async t=>{
 const {pool,courseId,otherCourseId,env,request,restart}=await teachingTestServer(t,{browser:false,experiments:true});
 const base=root(courseId),lab=base+'/experiments',inbox=base+'/interventions',path=base+'/study';
 async function expect(code,user,url,options){
  const res=await request(user,url,options);
  assert.equal(res.status,code,user+' '+url+' '+JSON.stringify(res.data).slice(0,240));
  assert.equal(res.cache,'no-store');
  return res.data;
 }
 const get=(user,url)=>expect(200,user,url);
 const post=(user,url,body,key)=>expect(200,user,url,{body,key});
 const report=(user,params={})=>get(user,path+'?'+new URLSearchParams({pageSize:50,...params}));
 const mine=()=>report(student);
 const individual=()=>report(teacher,{studentId:student});
 const other=()=>get(teacher,root(otherCourseId)+'/study?view=timeline');
 const progress=base+'/resource-progress',practice=base+'/quiz-attempts';
 const reading=(percent,expectedRevision)=>({resourceId:'r1',version:1,percent,expectedRevision});
 const quiz=(selected,expectedRevision)=>({questionId:'p1',version:1,selected,expectedRevision});
 const sendLab=(who,step,body,key)=>post(who,lab+'/'+step,body,key);
 const secret='不进入时间线的私有正文';
 const itemBody={interventionId:randomUUID(),rosterVersion:1,studentId:student,kind:'复习资料',message:secret,
  resource:{id:'r1',version:1},quiz:{id:'p1',version:1}};
 let itemId,runId,finalReceipt;
 await t.test('empty course, roster and query scopes are explicit',async()=>{
  const empty=await report(teacher);
  assert.equal(empty.students.length,2);
  assert.equal(empty.lastActivityAt,null);
  assert.equal(empty.timeline.total,0);
  assert.equal(empty.active,0);
  const doc=await get(teacher,'/openapi.json');
  assert.equal(doc.openapi,'3.1.0');
  const route=doc.paths['/api/teaching/v1/courses/{courseId}/study'].get;
  assert.ok(route.parameters.some(p=>p.in==='query'&&p.name==='view'));
  assert.ok(route.parameters.some(p=>p.in==='query'&&p.name==='gradeBands'));
  assert.deepEqual(route.responses[200].content['application/json'].schema.anyOf.map(s=>s.$ref).sort(),
   ['#/components/schemas/Study','#/components/schemas/StudySummary']);
  for(const query of ['category=invalid','studentId=','range=invalid','pageSize=51','pageSize=0','before=%00']){
   await expect(400,teacher,path+'?'+query);
  }
  await expect(404,student,path+'?studentId='+peer);
  await expect(400,student,path+'?gradeBands=1');
  await expect(400,teacher,path+'?gradeBands=1&studentId='+student);
  await expect(400,teacher,path+'?gradeBands=1&view=summary');
  await expect(400,teacher,path+'?gradeBands=2');
  await expect(404,teacher,path+'?studentId=S003');
  await expect(403,admin,path);
  await expect(404,teacher,path,{overrides:{courseIds:[]}});
  await expect(404,student,root(otherCourseId)+'/study');
 });

 await t.test('publication is context, a student submission is activity and only a released grade is visible',async()=>{
  await post(teacher,'/assignment-batches',{title:'模型评估作业',targets:[{courseId,rosterVersion:1,bankVersion:1}],
   questions:[{question:'请说明评估方法。',type:'简答题',max:100,referenceAnswer:secret}]});
  const open=await report(teacher);
  assert.deepEqual([open.assigned,open.active,open.learningActions,open.lastActivityAt],[2,0,0,null]);
  assert.equal(new Set(open.timeline.items.map(idOf)).size,2);
  const {workId}= (await mine()).timeline.items[0].details;
  const work=await get(student,'/works/'+workId);
  const question=work.items[0].id;
  await post(student,'/works/'+workId+'/submissions',{expectedRevision:1,answers:{[question]:secret}});
  await post(teacher,'/works/'+workId+'/grades',{expectedRevision:2,comment:secret,
   grades:{[question]:{awarded:81.25,comment:secret,releaseAnswer:false}}});
  const pending=await mine();
  assert.deepEqual(kinds(pending),['submitted','assigned']);
  assert.equal(pending.average,null);
  assert.ok(!JSON.stringify(pending).includes('81.25'));
  assert.equal((await report(teacher)).average,null);
  assert.deepEqual((await report(teacher,{gradeBands:1})).gradeBands,[0,0,0,0,0]);
  await post(teacher,'/works/'+workId+'/publication',{expectedRevision:3});
  const published=await mine();
  assert.equal(published.average,81.25);
  assert.deepEqual((await report(teacher,{gradeBands:1})).gradeBands,[0,0,0,1,0]);
  for(const legacy of [await report(teacher),await get(teacher,path),published])assert.ok(!('gradeBands' in legacy));
  assert.equal(published.timeline.items[0].score,81.25);
  assert.equal(published.lastActivityAt,pending.lastActivityAt);
  assert.equal(published.students[0].lastSubmittedAt,pending.lastActivityAt);
 });

 await t.test('same-key retries, competing progress and a linked retest produce no duplicate learning actions',async()=>{
  const questionId=randomUUID();
  await post(student,base+'/questions',{questionId,question:secret});
  const beforeReply=await mine();
  await post(teacher,base+'/replies',{questionId,expectedRevision:1,answer:secret});
  assert.equal((await mine()).lastActivityAt,beforeReply.lastActivityAt);
  await post(student,practice,quiz(1,0));
  const key=randomUUID(),body=reading(20,0);
  const original=await post(student,progress,body,key);
  const beforeRace=await mine();
  const jobs=[reading(45,1),reading(75,1)];
  const race=await contend(pool,'LOCK TABLE teaching.resource_progress IN SHARE MODE',
   jobs.map(value=>()=>request(student,progress,{body:value})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const winner=jobs[race.findIndex(r=>r.status===200)].percent;
  assert.deepEqual(await post(student,progress,body,key),original);
  assert.equal((await mine()).lastActivityAt,beforeRace.lastActivityAt);
  assert.equal((await mine()).resourcesCompleted,0);
  const partial=(await mine()).timeline.items.filter(e=>e.kind==='reading');
  assert.deepEqual(partial.map(e=>e.details.percent),[winner,20]);
  await post(teacher,inbox,itemBody);
  itemId=(await get(student,inbox)).items[0].id;
  await post(student,inbox+'/receive',{itemId,expectedRevision:1});
  assert.equal((await mine()).lastActivityAt,beforeRace.lastActivityAt);
  const learnKey=randomUUID(),learn={itemId,expectedRevision:2};
  const [a,b]=await contend(pool,'LOCK TABLE teaching.interventions IN SHARE MODE',[
   ()=>post(student,inbox+'/study',learn,learnKey),()=>post(student,inbox+'/study',learn,learnKey),
  ]);
  assert.deepEqual(a,b);
  const learned=await mine();
  assert.equal(learned.resourcesCompleted,1);
  assert.equal(learned.learningActions,beforeRace.learningActions+1);
  assert.deepEqual(learned.timeline.items.filter(e=>e.kind==='reading'),partial);
  assert.equal(count(learned.timeline.items,'confirmedReading'),1);
  const retest={itemId,expectedRevision:3,expectedAttemptRevision:1,selected:0};
  const retestKey=randomUUID();
  const saved=await post(student,inbox+'/retest',retest,retestKey);
  const afterRetest=await mine();
  await post(student,inbox+'/feedback',{itemId,expectedRevision:4,feedback:secret});
  await restart();
  assert.deepEqual(await get(student,'/receipts/'+retestKey),saved);
  assert.deepEqual(await post(student,inbox+'/retest',retest,retestKey),saved);
  const latest=await mine();
  assert.equal(latest.lastActivityAt,afterRetest.lastActivityAt);
  assert.deepEqual([latest.quizAttempts,latest.quizAnswered,latest.quizCorrect,latest.questions],[2,1,1,1]);
  assert.equal(latest.interventionEffect.improved,1);
  assert.equal(count(latest.timeline.items,'retested'),1);
  assert.equal(latest.timeline.items.find(e=>e.kind==='retested').details.itemId,itemId);
  assert.equal(latest.learningActions,5);
 });

 await t.test('each submission round survives returns, two finalizers, a lost reply and restart',async()=>{
  await sendLab(teacher,'assignments',{assignmentId:randomUUID(),templateId:'E01',templateVersion:1,
   studentIds:[student],rosterVersion:1,dueAt:new Date(Date.now()+86400000).toISOString()});
  runId=(await get(student,lab)).items[0].id;
  const step=expectedRevision=>({runId,expectedRevision});
  const submission=revision=>({...step(revision),result:secret,
   evidence:[{title:'证据',kind:'笔记',content:secret}],attachments:[{name:'secret.txt',type:'text/plain',base64:'eA=='}]});
  const review=(revision,submissionVersion,passed)=>({...step(revision),submissionVersion,passed,feedback:secret});
  await sendLab(student,'start',step(1));
  const questionId=randomUUID();
  await sendLab(student,'questions',{...step(2),questionId,question:secret});
  await sendLab(teacher,'answers',{...step(3),questionId,answer:secret});
  await sendLab(student,'submissions',submission(4));
  await sendLab(teacher,'reviews',review(5,1,false));
  await sendLab(student,'submissions',submission(6));
  await sendLab(teacher,'reviews',review(7,2,true));
  await sendLab(admin,'finalizations',review(8,2,false));
  await sendLab(student,'submissions',submission(9));
  const before=await mine();
  await sendLab(teacher,'reviews',review(10,3,true));
  assert.equal((await mine()).experiments.accepted,0);
  const body=review(11,3,true);
  const result=await contend(pool,'LOCK TABLE teaching.experiment_reviews IN SHARE MODE',
   [0,1].map(()=>()=>request(admin,lab+'/finalizations',{body})));
  assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);
  finalReceipt=result.find(r=>r.status===200).data;
  await restart();
  assert.deepEqual(await sendLab(admin,'finalizations',body,finalReceipt.requestId),finalReceipt);
  const after=await mine();
  assert.equal(after.lastActivityAt,before.lastActivityAt);
  assert.equal(after.learningActions,10);
  assert.equal(after.questions,1);
  assert.deepEqual(after.experiments,{assigned:1,started:1,submitted:1,submissions:3,returns:2,accepted:1,questions:1});
  const current=(await get(teacher,lab)).progress;
  assert.deepEqual([after.experiments.submitted,after.experiments.accepted],[current.submitted,current.accepted]);
  assert.equal(count(after.timeline.items,'accepted'),1);
  assert.deepEqual(after.timeline.items.filter(e=>e.details.runId===runId&&e.details.submissionVersion)
   .map(e=>[e.kind,e.details.submissionVersion]),[
    ['accepted',3],['reviewed',3],['resubmitted',3],['finalReturned',2],['reviewed',2],['resubmitted',2],
    ['returned',1],['labSubmitted',1],
   ]);
 });

 await t.test('pre-event clients get the exact old summary, while both generations of timeline clients retain all six sources',async()=>{
  // Freeze the contract consumed by the original strict client independently
  // of the current schemas. An additional field at any depth used to break it.
  const metrics=['assigned','submitted','published','average','questions','quizAttempts','quizAnswered','quizCorrect',
   'resourcesCompleted','lastActivityAt'];
  const pick=(row,keys)=>Object.fromEntries(keys.map(k=>[k,row[k]]));
  const summary=r=>({
   ...pick(r,['courseId','timeZone','days','active',...metrics,'interventionEffect','knowledge']),
   students:r.students.map(s=>pick(s,[...metrics,'studentId','studentName','lastSubmittedAt'])),
   trend:r.trend.map(d=>pick(d,['date','submissions','questions','quizzes','resources','active'])),
  });
  const withoutTime=({asOf,...value})=>{
   assert.ok(Number.isFinite(Date.parse(asOf)));
   return value;
  };
  for(const user of [teacher,student]){
   const full=await get(user,path+'?view=timeline&days=7&range=all&pageSize=10');
   assert.equal(full.timeline.pageSize,10);
   assert.equal(full.experiments.accepted,1);
   assert.equal(full.learningActions,10);
   const unversioned=await get(user,path+'?days=7&range=all&pageSize=10');
   assert.deepEqual(withoutTime(unversioned),withoutTime(full));
   for(const suffix of ['','?days=7','?view=summary&days=7']){
    const data=await get(user,path+suffix);
    assert.deepEqual(withoutTime(data),summary(full));
    assert.ok(!JSON.stringify(data).includes(secret));
   }
   for(const days of [14,30]){
    const overview=await get(user,path+'?days='+days);
    assert.equal(overview.trend.length,days);
    assert.deepEqual(withoutTime(overview),summary(await get(user,path+'?view=timeline&days='+days)));
   }
  }
  for(const query of ['view=unknown','view=','view=summary&view=timeline','view=summary&studentId=S001',
   'view=summary&range=all','view=summary&pageSize=10','view=summary&category=quiz','view=summary&before=ZW50cnk']){
   await expect(400,teacher,path+'?'+query);
  }
  for(const suffix of ['?days=7','?view=summary','?view=timeline']){
   await expect(403,admin,path+suffix);
   await expect(403,teacher,path+suffix,{headers:{'x-teaching-actor':'changed'}});
   await expect(404,teacher,path+suffix,{overrides:{courseIds:[]}});
  }
  await expect(404,student,path+'?view=timeline&studentId='+peer);
 });

 await t.test('the teacher, another teacher and the learner agree on totals, with no private content in the feed',async()=>{
  const [a,b,c,d]=await Promise.all([mine(),individual(),report(colleague),report(peer)]);
  assert.deepEqual(b.students,a.students);
  assert.deepEqual(b.timeline,a.timeline);
  assert.deepEqual(c.students.find(s=>s.studentId===student),a.students[0]);
  assert.deepEqual(c.timeline.items.filter(e=>e.studentId===student),a.timeline.items);
  assert.equal(c.active,1);
  assert.equal(c.learningActions,sum(c.students,'learningActions'));
  assert.deepEqual([c.experiments,c.interventionEffect],[a.experiments,a.interventionEffect]);
  assert.deepEqual(kinds(d),['assigned']);
  assert.equal(d.learningActions,0);
  assert.equal(d.active,0);
  assert.equal((await other()).timeline.total,0);
  assert.ok(!JSON.stringify([a,b,c,d]).includes(secret));
  assert.ok(!JSON.stringify(c).includes('secret.txt'));
  assert.equal(a.timeline.total,a.timeline.items.length);
  assert.equal(new Set(a.timeline.items.map(idOf)).size,a.timeline.total);
  assert.deepEqual(new Set(kinds(a).map(k=>eventTypes[k].category)),
   new Set(['assignment','discussion','quiz','resource','intervention','experiment']));
  const actions=['questions','quizzes','resources','submissions','studies','experiments'];
  assert.deepEqual(actions.map(k=>sum(c.trend,k)),[1,2,1,1,0,5]);
  assert.equal(sum(c.trend,'experimentSubmissions'),3);
  assert.equal(sum(c.trend,'experimentAccepted'),1);
  assert.equal(actions.reduce((n,k)=>n+sum(c.trend,k),0),a.learningActions);
  const attempts=await report(student,{category:'quiz'});
  assert.deepEqual(kinds(attempts),['retested','practiced']);
  assert.equal(attempts.learningActions,a.learningActions);
  assert.equal(attempts.timeline.total,2);
 });

 await t.test('keyset pages neither shift nor repeat while another device inserts events',async()=>{
  const all=(await mine()).timeline.items;
  let page=await report(student,{pageSize:3});
  const first=page.timeline.items.slice();
  assert.equal(first.length,3);
  const cursor=page.timeline.next;
  assert.equal(cursor,first[2].id);
  await post(student,base+'/questions',{questionId:randomUUID(),question:'什么是泛化能力？'});
  const latest=await mine();
  assert.deepEqual(kinds(latest).slice(0,2),['answered','asked']);
  const recovered=await report(student,{before:cursor,pageSize:3});
  assert.deepEqual(recovered.timeline.items,all.slice(3,6));
  const found=[...first];
  for(let i=0;i<all.length&&page.timeline.next;i++){
   page=await report(student,{before:page.timeline.next,pageSize:3});
   found.push(...page.timeline.items);
  }
  assert.deepEqual(found,all);
  const newest=await report(student,{pageSize:1});
  assert.equal(newest.timeline.total,all.length+2);
  assert.equal(newest.timeline.items[0].kind,'answered');
  await expect(409,peer,path+'?before='+cursor);
  await expect(409,student,path+'?category=resource&before='+cursor);
  await expect(409,teacher,root(otherCourseId)+'/study?before='+cursor);
  assert.equal((await report(student,{pageSize:1,before:newest.timeline.next})).timeline.items[0].kind,'asked');
 });

 await t.test('a commit during the report is visible only on the next repeatable-read snapshot',async()=>{
  const before=await report(teacher);
  const job={...itemBody,interventionId:randomUUID(),studentId:peer,resource:undefined,quiz:undefined};
  let inserted=false;
  const interleaved={async connect(){
   const client=await pool.connect();
   return {release:discard=>client.release(discard),async query(sql,...values){
    const result=await client.query(sql,...values);
    if(!inserted&&sql.includes('jsonb_object_agg(kind,n)')){
     inserted=true;
     await post(teacher,inbox,job);
     const id=(await get(peer,inbox)).items[0].id;
     await post(peer,inbox+'/receive',{itemId:id,expectedRevision:1});
     await post(peer,inbox+'/study',{itemId:id,expectedRevision:2});
    }
    return result;
   }};
  }};
  const during=await study(interleaved,{iss:env.SKILL_SESSION_ISSUER,sub:teacher,role:'教师端',courseIds:[courseId]},
   courseId,7,{pageSize:50});
  assert.ok(inserted);
  for(const field of ['students','trend','active','knowledge','timeline','interventionEffect','experiments']){
   assert.deepEqual(during[field],before[field],field);
  }
  const after=await report(teacher);
  assert.equal(after.timeline.total,before.timeline.total+3);
  assert.deepEqual(new Set(kinds(after)),new Set(Object.keys(eventTypes)));
  const raw=await pool.query('SELECT DISTINCT kind FROM teaching.learning_events WHERE course_id=$1',[courseId]);
  assert.deepEqual(new Set(raw.rows.map(r=>r.kind)),new Set(Object.keys(eventTypes)));
  assert.equal(after.active,2);
  assert.equal(sum(after.trend,'studies'),1);
  assert.equal(after.interventionEffect.learned,2);
  assert.equal((await individual()).interventionEffect.learned,1);
  assert.equal((await report(teacher,{studentId:peer})).learningActions,1);
 });

 await t.test('transfer removes all six sources, old cursors and personal reports from the former class',async()=>{
  const cursor=(await report(teacher,{studentId:student,pageSize:2})).timeline.next;
  const changed=experimentSnapshot(2);
  changed.classes[0].studentIds=[peer];
  await replaceRoster(pool,changed);
  await expect(404,student,path);
  await expect(404,teacher,path+'?studentId='+student);
  await expect(409,teacher,path+'?before='+cursor);
  const current=await report(teacher);
  assert.equal(current.students.length,1);
  assert.deepEqual((await report(teacher,{gradeBands:1})).gradeBands,[0,0,0,0,0]);
  assert.equal(current.timeline.total,4);
  assert.ok(current.timeline.items.every(e=>e.studentId===peer));
  assert.equal(current.experiments.submissions,0);
  assert.equal(current.interventionEffect.sent,1);
  assert.equal(current.learningActions,1);
  assert.ok(!JSON.stringify(current).includes(runId));
  assert.ok(!JSON.stringify(current).includes(itemId));
  await expect(404,admin,'/receipts/'+finalReceipt.requestId);
  const revoked=experimentSnapshot(3);
  revoked.classes[0].teacherIds=[colleague];
  await replaceRoster(pool,revoked);
  await expect(404,teacher,path);
 });
});

test('opt-in class grade distribution counts each released work at exact point boundaries despite timeline filters',async t=>{
 const {courseId,request,pool,restart}=await teachingTestServer(t,{browser:false,experiments:true});
 const base=root(courseId),path=base+'/study?gradeBands=1&pageSize=1&category=quiz&range=window';
 async function call(user,url,body){
  const res=await request(user,url,{body});
  assert.equal(res.status,200,url+' '+JSON.stringify(res.data).slice(0,160));
  return res.data;
 }
 const pairs=[[0,59.99],[0,60],[69.99,70],[79.99,80],[89.99,90],[100,85]];
 for(const [i,pair] of pairs.entries()){
  const title='分段作业 '+i;
  await call(teacher,'/assignment-batches',{title,targets:[{courseId,rosterVersion:1,bankVersion:1}],
   questions:[{question:'说明评估方法。',type:'简答题',max:100}]});
  for(const [index,awarded] of pair.entries()){
   const user=[student,peer][index];
   const work=(await call(user,base+'/works')).items.find(w=>w.title===title);
   const item='/works/'+work.id;
   const question=(await call(user,item)).items[0].id;
   await call(user,item+'/submissions',{expectedRevision:1,answers:{[question]:'我的回答'}});
   await call(teacher,item+'/grades',{expectedRevision:2,comment:'教师批阅',
    grades:{[question]:{awarded,comment:'逐题说明',releaseAnswer:false}}});
   await call(teacher,item+'/publication',{expectedRevision:3});
  }
 }
 await restart();
 const report=await call(teacher,path);
 assert.equal(report.published,12);
 assert.equal(report.timeline.total,0);
 assert.deepEqual(report.gradeBands,[3,2,2,3,2]);
 assert.deepEqual(report.gradeBands,publishedBands(pairs.flat().map(score=>({score}))).map(b=>b.count));
 const moved=experimentSnapshot(2);
 moved.classes[0].studentIds=[peer];
 await replaceRoster(pool,moved);
 assert.deepEqual((await call(teacher,path)).gradeBands,[1,1,1,2,1]);
});
