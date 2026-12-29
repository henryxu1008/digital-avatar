import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';

async function schoolRoster(t){
 const fixture=await teachingTestServer(t,{browser:false});
 // Intentionally duplicate every external roster ID, test signing key and audience.
 const second={...teachingSnapshot(),iss:'https://second-school.test'};
 const ids=await replaceRoster(fixture.pool,second);
 const secondId=ids.get(second.courses[0].externalId);
 assert.ok(secondId&&secondId!==fixture.courseId);
 return {...fixture,secondId,second};
}

test('two school origins share teaching PostgreSQL but never assignments, receipts or grades',async t=>{
 let server;
 t.after(async()=>{
  if(server?.listening){
   server.close();
   await server.teachingClosed;
  }
 });
 const {env,request,requestFor,pool,courseId,secondId,second}=await schoolRoster(t);
 server=createProductionServer({env:{...env,PLATFORM_ORIGIN:second.iss,SKILL_SESSION_ISSUER:second.iss}});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');

 const teacher='T001',student='S001';
 function school(iss,id,send,score){
  async function expect(code,user,path,options={}){
   // Give the signed session both internal IDs so the database must enforce school scope.
   const result=await send(user,path,{...options,overrides:{courseIds:[courseId,secondId],...options.overrides}});
   assert.equal(result.status,code,iss+' '+user+' '+path+' '+JSON.stringify(result.data).slice(0,200));
   assert.equal(result.cache,'no-store');
   return result.data;
  }
  return {iss,id,score,expect,ok:expect.bind(null,200),list:'/courses/'+id+'/works',study:'/courses/'+id+'/study'};
 }
 const a=school(env.SKILL_SESSION_ISSUER,courseId,request,72);
 const b=school(second.iss,secondId,requestFor(server.address().port,second.iss,second.iss),95);
 const batchKey=randomUUID(),submitKey=randomUUID(),gradeKey=randomUUID(),peerKey=randomUUID(),publishKey=randomUUID();

 async function prepare(own,other){
  for(const user of [teacher,student]){
   assert.deepEqual((await own.ok(user,'/me')).courses.map(c=>c.id),[own.id]);
   await own.expect(401,user,'/me',{overrides:{iss:other.iss}});
   await own.expect(403,user,own.list,{headers:{origin:other.iss}});
   const role=user===teacher?'教师端':'学生端';
   await own.expect(403,user,own.list,{headers:{'x-teaching-actor':encodeURIComponent(JSON.stringify([other.iss,user,role]))}});
   await own.expect(404,user,other.list);
   await own.expect(404,user,other.study);
  }
  const batch={title:'作业 '+own.iss,targets:[{courseId:own.id,rosterVersion:1,bankVersion:1}],
   questions:[{question:'简述验证方法',max:100,type:'简答题',referenceAnswer:'标准答案 '+own.iss}]};
  const receipt=await own.ok(teacher,'/assignment-batches',{key:batchKey,body:batch});
  assert.equal(receipt.targets[0].courseId,own.id);
  const list=await own.ok(student,own.list);
  assert.equal(list.total,1);
  const path='/works/'+list.items[0].id;
  const work=await own.ok(student,path);
  assert.equal(work.assignmentId,receipt.targets[0].assignmentId);
  const item=work.items[0].id;
  const submission={expectedRevision:work.revision,answers:{[item]:'作答 '+own.iss}};
  await other.expect(404,student,path);
  await other.expect(404,teacher,path);
  await other.expect(404,student,path+'/submissions',{body:submission});
  const submitted=await own.ok(student,path+'/submissions',{key:submitKey,body:submission});
  const view=await own.ok(teacher,path);
  assert.equal(view.items[0].answer,submission.answers[item]);
  const grade={expectedRevision:view.revision,comment:'批语 '+own.iss,grades:{
   [item]:{awarded:own.score,comment:'已审核',releaseAnswer:true},
  }};
  await own.expect(404,student,path+'/grades',{body:grade});
  await other.expect(404,teacher,path+'/grades',{body:grade});
  const graded=await own.ok(teacher,path+'/grades',{key:gradeKey,body:grade});
  const publish={expectedRevision:graded.targets[0].revision};
  await other.expect(404,teacher,path+'/publication',{body:publish});
  assert.equal((await own.ok(student,path)).score,undefined);
  return {path,grade,graded,submitted,submission,publish};
 }
 const [first,last]=await Promise.all([prepare(a,b),prepare(b,a)]);
 assert.notEqual(first.path,last.path);

 // The current roster must govern previous sessions, including idempotent replays.
 const removed=teachingSnapshot(2);
 removed.courses[0].teacherIds=['T002'];
 removed.classes[0].studentIds=['S002'];
 await replaceRoster(pool,removed);
 await a.expect(404,teacher,a.list);
 await a.expect(404,student,first.path);
 await a.expect(404,teacher,'/receipts/'+gradeKey);
 await a.expect(404,student,'/receipts/'+submitKey);
 await a.expect(404,teacher,first.path+'/grades',{key:gradeKey,body:first.grade});
 await a.expect(404,student,first.path+'/submissions',{key:submitKey,body:first.submission});
 await a.expect(404,teacher,first.path+'/publication',{key:publishKey,body:first.publish});

 async function release(own,work){
  assert.deepEqual(await own.ok(student,'/receipts/'+submitKey),work.submitted);
  assert.deepEqual(await own.ok(teacher,'/receipts/'+gradeKey),work.graded);
  assert.deepEqual(await own.ok(teacher,work.path+'/grades',{key:gradeKey,body:work.grade}),work.graded);
  // Only this school's pending paper blocks release, even with identical questions and group IDs.
  await own.expect(409,teacher,work.path+'/publication',{key:publishKey,body:work.publish});
  const peerList=await own.ok('S002',own.list);
  const peerPath='/works/'+peerList.items[0].id;
  const peer=await own.ok('S002',peerPath);
  await own.ok('S002',peerPath+'/submissions',{key:peerKey,body:{
   expectedRevision:peer.revision,answers:{[peer.items[0].id]:'另一份作答'},
  }});
  await own.ok(teacher,work.path+'/publication',{key:publishKey,body:work.publish});
  const published=await own.ok(student,work.path);
  assert.equal(published.score,own.score);
  assert.equal(published.comment,work.grade.comment);
  assert.equal(published.items[0].referenceAnswer,'标准答案 '+own.iss);
  for(const user of [teacher,student])assert.equal((await own.ok(user,own.study)).average,own.score);
 }
 await release(b,last);
 await replaceRoster(pool,teachingSnapshot(3));
 await a.expect(404,teacher,'/receipts/'+publishKey);
 assert.equal((await a.ok(student,first.path)).score,undefined);
 await release(a,first);
 for(const table of ['receipts','events']){
  const {rows}=await pool.query('SELECT iss,request_id FROM teaching.'+table);
  assert.equal(rows.length,10);
  for(const {iss} of [a,b])assert.deepEqual(rows.filter(r=>r.iss===iss).map(r=>r.request_id).sort(),
   [batchKey,submitKey,gradeKey,peerKey,publishKey].sort());
 }
});

test('independent Redis wallets settle a repeated account and request once per school',async t=>{
 const listeners=[];
 t.after(async()=>{
  for(const {server,gateway} of listeners){
   if(server.listening){server.close();await server.teachingClosed}
   await gateway.close();
  }
 });
 const {env,authorization,courseId,secondId,second,pool}=await schoolRoster(t);
 const student='S001',wallet='wallet:units:'+student,id=randomUUID();
 async function open(iss,course,balance,completion){
  const redis=await teachingTestWallet(t);
  await redis(['SET',wallet,balance]);
  await redis(['SET','course-ai:config:9',JSON.stringify({
   kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1',model:'fixture',revision:1,enabled:true,inputRate:'2',outputRate:'4'
  })]);
  const config={...env,PLATFORM_ORIGIN:iss,SKILL_SESSION_ISSUER:iss};
  let calls=0;
  const gateway=createSkillGateway({env:config,redis,teachingPool:()=>pool,fetcher:async()=>{
   calls++;
   return Response.json({choices:[{message:{content:JSON.stringify({answer:'回复 '+iss,citations:['D1'],insufficient:false})}}],
    usage:{prompt_tokens:1000,completion_tokens:completion}});
  }});
  const server=createProductionServer({env:config,redis,gateway});
  listeners.push({server,gateway});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  async function ask(status,issuer=iss,target=course){
   const auth=authorization(student,{iss:issuer,courseIds:[courseId,secondId]});
   const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/skill-gateway',{
    method:'POST',headers:{authorization:auth,'content-type':'application/json'},
    body:JSON.stringify({action:'course-ai-chat',id,courseId:target,modelId:9,revision:1,
     input:JSON.stringify({question:'如何防止过拟合？',sources:[{id:'D1',text:'早停'}]})}),
   });
   const data=await result.json();
   assert.equal(result.status,status,JSON.stringify(data));
   return data;
  }
  return {iss,ask,calls:()=>calls,balance:async()=>Number(await redis(['GET',wallet]))};
 }
 const a=await open(env.SKILL_SESSION_ISSUER,courseId,1000000,500);
 const b=await open(second.iss,secondId,2000000,1000);
 await a.ask(401,b.iss);
 await b.ask(401,a.iss);
 await a.ask(404,a.iss,secondId);
 await b.ask(404,b.iss,courseId);
 assert.deepEqual([a.calls(),b.calls()],[0,0]);
 const first=await a.ask(200);
 assert.equal(first.points,4);
 assert.equal(JSON.parse(first.text).answer,'回复 '+a.iss);
 assert.deepEqual([await a.balance(),await b.balance()],[960000,2000000]);
 const last=await b.ask(200);
 assert.equal(last.points,6);
 assert.equal(JSON.parse(last.text).answer,'回复 '+b.iss);
 assert.deepEqual(await a.ask(200),first);
 const removed=teachingSnapshot(2);
 removed.classes[0].studentIds=['S002'];
 await replaceRoster(pool,removed);
 await a.ask(404);
 assert.deepEqual(await b.ask(200),last);
 assert.deepEqual([a.calls(),b.calls()],[1,1]);
 assert.deepEqual([await a.balance(),await b.balance()],[960000,1940000]);
 const {rows}=await pool.query('SELECT iss,units::int,state FROM teaching.ai_settlements');
 assert.equal(rows.length,2);
 for(const [iss,units] of [[a.iss,40000],[b.iss,60000]])
  assert.deepEqual(rows.find(r=>r.iss===iss),{iss,units,state:'confirmed'});
});
