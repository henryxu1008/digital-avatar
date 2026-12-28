import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {GenericContainer,Wait} from 'testcontainers';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {courseChat} from '../server/teaching/course-chat.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';

test('private student course AI history survives a lost settlement reply and service restart',async t=>{
 let calls=0,server;
 t.after(async()=>{if(server?.listening)await close()});
 const {env,request,pool,courseId,otherCourseId,authorization}=await teachingTestServer(t,{browser:false});
 // Execute the actual billing scripts in Redis. Only model inference is stubbed.
 const container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 let disconnect=false,crashed=false,invalid=false;
 async function redis(command){
  if(crashed&&command[0]==='EVAL'&&command[1].includes('-- course-teaching-unlock'))throw Error('Worker gone');
  const {output,exitCode}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  const result=JSON.parse(output);
  if(disconnect&&command[0]==='EVAL'&&command[1].includes('-- skill-settle')){
   disconnect=false;
   crashed=true;
   throw Error('Connection lost after successful Redis commit');
  }
  return result;
 }
 const sub='S001',teacher='T001',peer='S002';
 const scope='teaching:chat:'+createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex');
 const question='正则化与早停有何区别？',answer='早停限制训练轮次，正则项直接约束目标函数。';
 const body={action:'course-ai-chat',id:randomUUID(),courseId,modelId:9,revision:1,
  input:JSON.stringify({question,sources:[{id:'D1',text:'只用于推理的私有资料'}]})};
 await redis(['SET','course-ai:config:9',JSON.stringify({
  kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1',model:'fixture',revision:1,enabled:true,inputRate:'2',outputRate:'4'
 })]);
 await redis(['SET','wallet:units:'+sub,1000000]);
 async function start(){
  const gateway=createSkillGateway({env,redis,fetcher:async()=>{
   calls++;
   return Response.json({choices:[{message:{content:JSON.stringify({answer:invalid?'\0':answer,citations:['D1'],insufficient:false})}}],
    usage:{prompt_tokens:1000,completion_tokens:500}});
  }});
  server=createProductionServer({env,redis,gateway});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
 }
 async function close(){
  const done=once(server,'close');
  server.close();
  await done;
 }
 await start();
 async function ask(payload=body){
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/skill-gateway',{
   method:'POST',headers:{authorization:authorization(sub),'content-type':'application/json'},body:JSON.stringify(payload)
  });
  return {status:res.status,data:await res.json()};
 }
 const root='/courses/'+courseId;
 async function read(actor,path='/learning?section=questions'){
  const res=await request(actor,root+path);
  assert.equal(res.status,200,JSON.stringify(res.data));
  return res.data;
 }
 await t.test('school membership required even with a signed course claim',async()=>{
  assert.equal((await ask({...body,courseId:otherCourseId})).status,404);
  assert.equal(calls,0);
 });
 await t.test('settled answers are recorded once and visible only to the asking student',async()=>{
  const result=await ask();
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.deepEqual(await ask(),result);
  assert.equal((await ask({...body,input:JSON.stringify({question:'另一问',sources:[]})})).status,409);
  const history=await read(sub);
  assert.equal(history.total,1);
  const [entry]=history.questions;
  assert.deepEqual([entry.question,entry.answer,entry.source],[question,answer,'AI']);
  assert.ok(Date.parse(entry.askedAt)<Date.parse(entry.answeredAt));
  assert.equal(await redis(['GET','course-ai:receipt:'+sub+':'+body.id]),null);
  assert.ok(await redis(['GET',scope+':receipt:'+sub+':'+body.id]));
  assert.ok(!JSON.stringify(history).includes('只用于推理'));
  for(const actor of [teacher,peer]){
   assert.equal((await read(actor)).total,0);
   assert.equal((await request(actor,root+'/learning?questionId='+entry.id)).status,404);
  }
  assert.equal((await request(teacher,root+'/replies',{body:{questionId:entry.id,expectedRevision:1,answer:'代回复'}})).status,404);
  const study=await read(teacher,'/study?view=timeline');
  assert.equal(study.questions,1);
  assert.equal(study.timeline.total,0);
  assert.deepEqual(study.timeline.items,[]);
  for(const text of [question,answer,entry.id])assert.ok(!JSON.stringify(study).includes(text));
  const own=await read(sub,'/study?view=timeline');
  assert.equal(own.learningActions,1);
  assert.deepEqual(own.timeline.items.map(e=>e.kind),['answered','asked']);
  assert.ok(own.timeline.items.every(e=>e.details.discussionId===entry.id));
  assert.ok(!JSON.stringify(own).includes(answer));
  assert.equal((await read(peer,'/study')).questions,0);
  assert.equal(calls,1);
 });
 await t.test('a crash between settlement and delivery needs no browser retry or second charge',async()=>{
  const lost={...body,id:randomUUID()};
  disconnect=true;
  assert.equal((await ask(lost)).status,503);
  assert.equal((await read(sub)).total,1);
  await close();
  // Evict the ordinary 24-hour billing receipt, leaving only the delivery.
  assert.equal(await redis(['DEL',scope+':receipt:'+sub+':'+lost.id]),1);
  assert.ok(await redis(['GET',scope+':lock:'+sub+':'+lost.id]));
  crashed=false;
  await start();
  for(let n=0;n<80&&(await read(sub)).total<2;n++)await delay(100);
  assert.equal((await read(sub)).total,2);
  assert.equal((await read(teacher,'/study')).questions,2);
  const recovered=await read(sub,'/study?view=timeline');
  assert.equal(recovered.learningActions,2);
  assert.equal(recovered.timeline.total,4);
  assert.equal(new Set(recovered.timeline.items.map(e=>e.id)).size,4);
  const retried=await ask(lost);
  assert.equal(retried.status,200);
  assert.equal(JSON.parse(retried.data.text).answer,answer);
  const config=await redis(['GET','course-ai:config:9']);
  await redis(['DEL','course-ai:config:9']);
  assert.deepEqual(await ask(lost),retried);
  await redis(['SET','course-ai:config:9',config]);
  assert.equal(await redis(['LLEN','skill:usage:'+sub]),2);
  assert.equal(await redis(['GET','wallet:units:'+sub]),'920000');
  assert.equal(calls,2);
 });
 await t.test('invalid chat text cannot produce an empty answer, charge or activity',async()=>{
  assert.equal((await ask({...body,id:randomUUID(),input:JSON.stringify({question:'\0',sources:[]})})).status,400);
  assert.equal(calls,2);
  invalid=true;
  assert.equal((await ask({...body,id:randomUUID()})).status,502);
  invalid=false;
  assert.equal(await redis(['GET','wallet:units:'+sub]),'920000');
  assert.equal((await read(sub)).total,2);
  assert.equal(calls,3);
 });
 await t.test('revocation blocks both new questions and saved responses',async()=>{
  const snapshot=teachingSnapshot(2);
  snapshot.classes[0].studentIds=[peer];
  await replaceRoster(pool,snapshot);
  assert.equal((await ask()).status,404);
  assert.equal((await ask({...body,id:randomUUID()})).status,404);
  assert.equal((await read(teacher,'/study')).questions,0);
  assert.equal(calls,3);
 });
});

test('the database timeline includes a settled reply immediately despite gateway clock skew',async t=>{
 const {env,pool,courseId,request}=await teachingTestServer(t,{browser:false});
 const actor={iss:env.SKILL_SESSION_ISSUER,sub:'S001',role:'学生端',courseIds:[courseId]};
 const {rows:[{now}]}=await pool.query('SELECT statement_timestamp() AS now');
 for(const skew of [60000,-60000]){
  const requestId=randomUUID(),time=new Date(now.getTime()+skew).toISOString();
  const askedAt=new Date(Date.parse(time)-750).toISOString();
  const receipt={digest:requestId,text:'已结算',time};
  const turn={iss:actor.iss,courseId,studentId:actor.sub,requestId,askedAt,time,question:'提问',answer:'已回答',receipt};
  let pending=JSON.stringify(turn);
  const chat=courseChat(pool,actor.iss,async ([command])=>{
   if(command==='HGET')return pending;
   assert.equal(command,'HDEL');
   pending=null;
  });
  assert.deepEqual(await chat.open(actor,courseId,requestId,receipt.digest),receipt);
  assert.equal(pending,null);
  const {data,status}=await request(actor.sub,'/courses/'+courseId+'/study?view=timeline');
  assert.equal(status,200);
  assert.equal(data.timeline.total,skew>0?2:4);
  const {rows:[row]}=await pool.query(`SELECT asked_at,answered_at FROM teaching.discussions
   WHERE gateway_request_id=$1`,[requestId]);
  assert.equal(row.answered_at-row.asked_at,750);
  if(skew<0)assert.equal(row.answered_at.toISOString(),time);
 }
});
