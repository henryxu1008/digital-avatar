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
 let calls=0,server,tutorReply;
 t.after(async()=>{if(server?.listening)await close()});
 const {origin:backend,env,request,pool,courseId,otherCourseId,authorization}=await teachingTestServer(t,{browser:false});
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
   if(tutorReply)return tutorReply();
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
  const receipt='/chat-receipts/'+body.id;
  const beforeCredit=await redis(['GET','wallet:units:'+sub]);
  assert.deepEqual(await read(sub,receipt),{state:'complete',discussionId:entry.id});
  assert.deepEqual(await read(peer,receipt),{state:'unknown'});
  assert.deepEqual(await read(sub,'/chat-receipts/'+randomUUID()),{state:'unknown'});
  assert.equal((await request(teacher,root+receipt)).status,404);
  assert.equal((await request(sub,'/courses/'+otherCourseId+receipt)).status,404);
  assert.equal(await redis(['GET','wallet:units:'+sub]),beforeCredit);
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
 if(process.env.DIGITAL_AVATAR_COURSE_REFRESH_EDGE==='1'){
  const {verifyCourseRefresh}=await import('./course-refresh-edge.mjs');
  await verifyCourseRefresh({backend,gateway:'http://127.0.0.1:'+server.address().port,authorization,issuer:env.SKILL_SESSION_ISSUER,courseId,userId:sub,role:'学生端',id:body.id,answer});
 }
  assert.equal(calls,1);
 });
 await t.test('already settled AI answer supports a source-bound edited note without a new charge',async()=>{
  const {questions:[entry]}=await read(sub),path='/resources/course-note/'+courseId+'/'+entry.id;
  const funds=await redis(['GET','wallet:units:'+sub]),before=calls;
  const view=await request(sub,path);assert.equal(view.status,200);assert.equal(view.data.answer,answer);
  for(const actor of [teacher,peer])assert.equal((await request(actor,path)).status,404);
  const key=randomUUID(),body={source:view.data.source,expectedRevision:0,content:'本人复习：早停与正则项的区别'};
  assert.equal((await request(sub,path,{key:randomUUID(),body:{...body,source:{...body.source,digest:'0'.repeat(64)}}})).status,409);
  const saved=await request(sub,path,{body,key});assert.equal(saved.status,200,JSON.stringify(saved.data));
  const current=await request(sub,path);assert.equal(current.status,200);
  assert.equal(current.data.answer,answer);assert.equal(current.data.note.text,body.content);
  assert.equal(current.data.note.privateMeta.courseDiscussion.digest,view.data.source.digest);
  assert.deepEqual((await request(sub,path,{body,key})).data,saved.data);
  assert.equal(calls,before);assert.equal(await redis(['GET','wallet:units:'+sub]),funds);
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
 await t.test('campus tutoring cannot import demo questions, use unmanaged models, resume partials or settle after submission',async()=>{
  const assignment=await request(teacher,'/assignment-batches',{body:{title:'题级辅导',targets:[{courseId,rosterVersion:1,bankVersion:1}],
   questions:[{question:'如何理解留出法？',max:100,referenceAnswer:'教师私有依据'}]}});
  assert.equal(assignment.status,200);
  const {id}= (await read(sub,'/works')).items[0];
  const path='/works/'+id,work=(await request(sub,path)).data;
  const issuer=env.SKILL_SESSION_ISSUER,digest=createHash('sha256').update(issuer).digest('hex');
  const tutoring={workId:id,itemId:work.items[0].id,revision:work.revision,actor:encodeURIComponent(JSON.stringify([issuer,sub,'学生端']))};
  const query={mode:'作业辅导',question:'能举个例子吗？',sources:[]};
  const draft={...body,id:randomUUID(),input:JSON.stringify({...query,tutoring})};
  assert.equal((await ask({...draft,input:JSON.stringify({...query,homework:{question:'本地演示题'}})})).status,400);
  assert.equal((await ask(draft)).status,409);
  await redis(['SET','platform-models:v1:'+digest,JSON.stringify({ids:[9]})]);
  assert.equal((await ask(draft)).status,409);
  const config=JSON.parse(await redis(['GET','course-ai:config:9']));
  await redis(['SET','course-ai:config:9',JSON.stringify({...config,managedIssuer:digest})]);
  let inferences=0,finish_reason='length',basis='general',insufficient=false,submit=false;
  tutorReply=async()=>{
   inferences++;
   if(submit){
    const result=await request(sub,path+'/submissions',{body:{expectedRevision:work.revision,answers:{[tutoring.itemId]:'交卷'}}});
    assert.equal(result.status,200);
   }
   const text=JSON.stringify({answer:'不应展示或记录的回复',citations:[],basis,insufficient});
   return Response.json({choices:[{message:{content:text},finish_reason}],usage:{prompt_tokens:100,completion_tokens:50}});
  };
  assert.equal((await ask(draft)).status,502);
  assert.equal(inferences,1);
  assert.equal((await read(sub)).total,2);
  assert.equal(await redis(['GET','wallet:units:'+sub]),'920000');
  finish_reason='stop';
  for(const type of ['out','insufficient']){
   basis=type==='out'?'out':'general';insufficient=type==='insufficient';
   const turn={...draft,id:randomUUID()},result=await ask(turn);
   assert.equal(result.status,200,JSON.stringify(result.data));
   assert.deepEqual(await ask(turn),result);
   assert.match(JSON.parse(result.data.text).answer,type==='out'?/当前课程/:/无法可靠回答/);
   assert.doesNotMatch(JSON.stringify(await read(sub)),/不应展示或记录的回复/);
  }
  assert.equal(inferences,3);
  assert.equal((await read(sub)).total,4);
  submit=true;
  const before=await redis(['GET','wallet:units:'+sub]);
  assert.equal((await ask({...draft,id:randomUUID()})).status,409);
  assert.equal(inferences,4);
  assert.equal(await redis(['GET','wallet:units:'+sub]),before);
  assert.equal((await read(sub)).total,4);
  assert.equal(await redis(['LLEN','skill:usage:'+sub]),4);
  tutorReply=undefined;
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

test('homework tutoring binds the student, paper and item, including changes during inference',async t=>{
 const {env,pool,courseId,otherCourseId,request}=await teachingTestServer(t,{browser:false});
 const actor={iss:env.SKILL_SESSION_ISSUER,sub:'S001',role:'学生端',courseIds:[courseId,otherCourseId]};
 const owner=user=>encodeURIComponent(JSON.stringify([actor.iss,user,actor.role]));
 const chat=courseChat(pool,actor.iss,async()=>assert.fail('reading a paper should not reserve points'));
 const call=async(user,path,body)=>{
  const response=await request(user,path,{body,headers:{'x-teaching-format':'2'}});
  assert.equal(response.status,200,JSON.stringify(response.data));
  return response.data;
 };
 for(const kind of ['作业','测验']){
  await call('T001','/assignment-batches',{title:kind,kind,paperVersion:2,targets:[{courseId,rosterVersion:1,bankVersion:1}],
   questions:[{question:'学生甲要如何分析误差？',type:'简答题',referenceAnswer:'未公开答案',max:60},
    {question:'第二题题面',type:'简答题',max:40}]});
 }
 const tasks=async sub=>(await call(sub,'/courses/'+courseId+'/works')).items;
 const list=await tasks(actor.sub);
 const work=await call(actor.sub,'/works/'+list.find(w=>w.kind==='作业').id);
 const quiz=await call(actor.sub,'/works/'+list.find(w=>w.kind==='测验').id);
 const peer=(await tasks('S002')).find(w=>w.kind==='作业');
 const link={workId:work.id,itemId:work.items[0].id,revision:work.revision,actor:owner(actor.sub)};
 const ask=(patch={},extra={},course=courseId)=>chat.tutor(actor,course,{
  question:'学生甲 S001 想知道下一步',mode:'作业辅导',sources:[],tutoring:{...link,...patch},...extra
 });
 await assert.rejects(ask({actor:owner('S002')}),{status:403});
 await assert.rejects(ask({workId:peer.id}),{status:404});
 await assert.rejects(ask({itemId:randomUUID()}),{status:404});
 await assert.rejects(ask({workId:quiz.id,itemId:quiz.items[0].id}),{status:404});
 await assert.rejects(ask({},{},otherCourseId),{status:404});
 await assert.rejects(ask({revision:work.revision+1}),{status:409});
 await assert.rejects(ask({},{homework:{question:'伪造题面'}}),{status:400});
 await assert.rejects(ask({},{recentConversation:[{question:'外部记录'}]}),{status:400});
 const first=await ask({answer:'学生甲 S001 的未提交草稿 demo@example.com 13800138000'});
 assert.doesNotMatch(first.modelInput,/S001|学生甲|未公开答案|第二题题面|example.com|13800138000/);
 assert.match(first.modelInput,/未提交草稿/);
 assert.equal(JSON.parse((await ask()).modelInput).homework.studentAnswer,undefined);
 await first.verify();
 await pool.query("UPDATE teaching.works SET due_at=statement_timestamp()-interval '1 day' WHERE id=$1",[work.id]);
 await assert.rejects(first.verify(),{status:409});
 await pool.query('UPDATE teaching.works SET due_at=NULL WHERE id=$1',[work.id]);
 await call(actor.sub,'/works/'+work.id+'/submissions',{paperVersion:2,expectedRevision:work.revision,
  answers:Object.fromEntries(work.items.map(q=>[q.id,'正式答案']))});
 await assert.rejects(first.verify(),{status:409});
 await assert.rejects(ask({revision:work.revision+1}),{status:409});
 assert.equal((await pool.query('SELECT id FROM teaching.discussions')).rowCount,0);

 // A legitimate one-character identifier must not alter operands, options
 // or the course title in the model input.
 const roster=teachingSnapshot(2);
 roster.accounts.push({id:'1',name:'林',enabled:true,role:'学生端'});
 roster.classes[0].studentIds.push('1');
 await replaceRoster(pool,roster);
 const {rosterVersion,bankVersion}=(await call('T001','/me')).courses.find(c=>c.id===courseId);
 await call('T001','/assignment-batches',{title:'林场练习',kind:'作业',paperVersion:2,
  targets:[{courseId,rosterVersion,bankVersion}],questions:[{question:'1 + 1 = ?',type:'单选题',options:['1','2'],max:100}]});
 const numeric=(await tasks('1')).find(w=>w.title==='林场练习');
 const paper=await call('1','/works/'+numeric.id);
 const projected=await chat.tutor({...actor,sub:'1'},courseId,{mode:'作业辅导',question:'学号 1，如何列式？',sources:[],
  tutoring:{actor:owner('1'),workId:paper.id,itemId:paper.items[0].id,revision:paper.revision}});
 const payload=JSON.parse(projected.modelInput);
 assert.equal(payload.homework.title,'林场练习');
 assert.equal(payload.homework.question,'1 + 1 = ?');
 assert.deepEqual(payload.homework.options,paper.items[0].options);
 assert.doesNotMatch(payload.question,/学号 1/);
});
