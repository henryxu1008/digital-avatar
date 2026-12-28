import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {GenericContainer,Wait} from 'testcontainers';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway,reserveScript,settleScript} from '../server/skill-gateway.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {assignmentReviewItems,assignmentReviewSystem} from '../shared/assignment-review.mjs';
import {teachingInput,teachingReceiptQuery} from '../src/teaching-turn-recovery.ts';
import {actorKey} from '../src/remote-teaching/client.ts';
import {fillAdvice} from '../src/remote-teaching/assignment-advice.ts';
import {checkedGrade} from '../src/remote-teaching/grading.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

test('production bills only grounded assignment suggestions bound to the registered teacher and submission',async t=>{
 let server,container,gateway;
 t.after(async()=>{
  if(server?.listening){server.close();await server.teachingClosed}
  await gateway?.close();
  await container?.stop();
 });
 const {env,courseId,authorization,request,pool}=await teachingTestServer(t,{browser:false});
 const teacher='T001',student='S001';
 async function teaching(user,path,body){
  const result=await request(user,path,{body});
  assert.equal(result.status,200,path+' '+JSON.stringify(result.data).slice(0,240));
  return result.data;
 }
 await teaching(teacher,'/assignment-batches',{title:'验证模型',targets:[{courseId,rosterVersion:1,bankVersion:1}],
  questions:[{question:'选择测试集的原则',max:40,referenceAnswer:'独立采样'},
   {question:'如何识别过拟合？',max:60,referenceAnswer:'比较两组误差'}]});
 const {items:[{id:workId}]}=await teaching(student,'/courses/'+courseId+'/works');
 const path='/works/'+workId,initial=await teaching(student,path),[q1,q2]=initial.items;
 await teaching(student,path+'/submissions',{expectedRevision:initial.revision,answers:{
  [q1.id]:'学生甲 S001：采用独立测试集。',[q2.id]:'验证误差上升。'}});
 const work=await teaching(teacher,path);
 const question=JSON.stringify({items:assignmentReviewItems(work)});
 const {assignmentId,revision:expectedRevision}=work,assignment={assignmentId,workId,expectedRevision};
 const modelId=9,revision=1;
 const record=await teaching(teacher,path+'/review-requests',{courseId,assignmentId,expectedRevision,modelId,revision,question});
 const identity=userId=>actorKey({school:env.SKILL_SESSION_ISSUER,userId,role:'教师端'});
 const scope={id:record.id,modelId,revision,courseId,assignment,teachingActor:identity(teacher)};
 const prompt={mode:'批阅',prompt:question,hits:[]};
 const input=teachingInput(prompt);
 assert.deepEqual(JSON.parse(input).sources,[]);
 const body={...scope,action:'course-ai-teaching',input};
 const lookup={...scope,action:'course-ai-teaching-receipt',...await teachingReceiptQuery({...scope,...prompt})};
 assert.equal(lookup.digest,record.digest);
 assert.doesNotMatch(JSON.stringify(lookup),/独立测试集|误差上升/);
 assert.doesNotMatch(input,/学生甲|S001/);

 // Use the real HTTP adapter, PostgreSQL registration, Redis lease and settlement.
 // The model reply is controlled so revocation can occur on either side of the debit.
 container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 let afterHold,afterSettlement;
 async function redis(command){
  const {output,exitCode}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  const result=JSON.parse(output);
  if(command[1]===reserveScript&&result===1)await afterHold?.();
  if(command[1]===settleScript&&result[0]===1)await afterSettlement?.();
  return result;
 }
 const managedIssuer=createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex');
 const config={model:'fixture',revision,enabled:true,inputRate:'2',outputRate:'4',managedIssuer,
  kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1'};
 const wallet='wallet:units:'+teacher;
 await redis(['SET','course-ai:config:9',JSON.stringify(config)]);
 await redis(['SET',wallet,1000000]);
 const first={itemId:q1.id,score:40,reason:'满足独立性。',evidence:'独立测试集',feedback:'正确。'};
 const second={itemId:q2.id,score:38.25,reason:'缺少对照。',evidence:'验证误差上升',feedback:'请对照训练误差。'};
 const valid=JSON.stringify({items:[second,first]});
 const truncated=valid.slice(0,-3);
 const messages=[];
 let reply=valid,started,resume;
 gateway=createSkillGateway({env,redis,fetcher:async(_url,options)=>{
  messages.push(JSON.parse(options.body).messages);
  started?.resolve();
  await resume?.promise;
  return Response.json({choices:[{message:{content:reply},finish_reason:reply===truncated?'length':'stop'}],
   usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 server=createProductionServer({env,redis,gateway});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/api/skill-gateway';
 async function send(payload,status,user=teacher){
  const response=await fetch(url,{method:'POST',headers:{authorization:authorization(user),'content-type':'application/json'},
   body:JSON.stringify(payload)});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data).slice(0,240));
  return data;
 }
 async function checkCharges(n){
  assert.equal(await redis(['LLEN','skill:usage:'+teacher]),n);
  assert.equal(await redis(['GET',wallet]),String(1000000-n*40000));
  assert.equal(await redis(['EXISTS','skill:hold:'+teacher,'course-ai:lock:'+teacher+':'+record.id]),0);
 }
 let rosterVersion=1;
 async function roster(allowed){
  const snapshot=teachingSnapshot(++rosterVersion);
  if(!allowed)snapshot.courses[0].teacherIds=['T002'];
  await replaceRoster(pool,snapshot);
 }
 const unbound={assignment:undefined,teachingActor:undefined};
 await t.test('only the canonical request for the school model and current teacher reaches inference',async()=>{
  await send(body,409);
  await redis(['SET','platform-models:v1:'+managedIssuer,JSON.stringify({ids:[modelId]})]);
  for(const payload of [body,lookup]){
   await send(payload,403,student);
   await send({...payload,teachingActor:undefined},403);
   await send(payload,403,'T002');
   await send({...payload,teachingActor:identity('T002')},404,'T002');
   await send({...payload,experiment:{}},400);
   await send({...payload,assignment:{...assignment,courseId}},400);
   await send({...payload,assignment:{...assignment,expectedRevision:1}},409);
   await send({...payload,id:randomUUID()},404);
   const unavailable=await gateway({method:'POST',headers:{authorization:authorization(teacher)},body:payload});
   assert.equal(unavailable.status,503);
  }
  await send({...lookup,input},400);
  await send({...lookup,digest:'0'.repeat(64)},409);
  await send({...body,...unbound},400);
  await send({...body,action:'course-ai-chat'},400);
  for(const invalid of [' '+input,input.replace('批阅','实验验收'),input.replace('批阅','学情分析'),
   input.replace('"question":','"question":"extra","question":'),input.replace('[]','[{"id":"D1"}]'),
   teachingInput({...prompt,prompt:'{}'})])await send({...body,input:invalid},400);
  await send({...body,input:input.replace('独立测试集','验证集')},409);
  await redis(['SET',wallet,0]);
  await send(body,402);
  await redis(['SET',wallet,1000000]);
  assert.equal(messages.length,0);
  await checkCharges(0);
 });
 await t.test('a permission change while reserving points prevents any submission text reaching the model',async()=>{
  afterHold=()=>roster(false);
  await send(body,404);
  afterHold=undefined;
  assert.equal(messages.length,0);
  await checkCharges(0);
  await roster(true);
 });
 await t.test('truncated, duplicate, foreign or unsupported suggestions never auto-continue or bill',async()=>{
  for(reply of [truncated,JSON.stringify({items:[first,first]}),JSON.stringify({items:[first,{...second,itemId:randomUUID()}]}),
   JSON.stringify({items:[{...first,score:41},{...second,evidence:first.evidence}]})]){
   const before=messages.length;
   await send(body,502);
   assert.equal(messages.length,before+1);
   await checkCharges(0);
  }
  reply=valid;
  assert.deepEqual(await send(lookup,200),{state:'unknown'});
 });
 await t.test('a second device can check a pending request and loss of course access stops settlement',async()=>{
  started=Promise.withResolvers();resume=Promise.withResolvers();
  const call=send(body,404);
  try{
   assert.equal(await Promise.race([started.promise,call]),undefined);
   assert.deepEqual(await send(lookup,200),{state:'pending'});
   assert.deepEqual(await send({...lookup,...unbound},200),{state:'unknown'});
   await send(body,409);
   await roster(false);
   await send(lookup,404);
  }finally{resume.resolve();await call}
  await checkCharges(0);
  await roster(true);
 });
 await t.test('revocation after debit withholds the reply, then an authorized retry recovers it without another charge',async()=>{
  afterSettlement=()=>roster(false);
  await send(body,404);
  afterSettlement=undefined;
  await send(lookup,404);
  await send(body,404);
  await checkCharges(1);
  await roster(true);
  const paid=await send(body,200);
  assert.equal(paid.points,4);
  assert.equal(paid.digest,record.digest);
  assert.deepEqual(JSON.parse(paid.text),{items:[first,second]});
  assert.deepEqual(await send(lookup,200),{state:'complete',result:paid});
  assert.deepEqual(await send({...lookup,...unbound},200),{state:'unknown'});
  await redis(['DEL','course-ai:config:9']);
  assert.deepEqual(await send(lookup,200),{state:'complete',result:paid});
  await redis(['SET','course-ai:config:9',JSON.stringify(config)]);
  assert.deepEqual(await teaching(teacher,path),work);
 });
 await t.test('grading the paper retires the old advice even for the original teacher',async()=>{
  await teaching('T002',path+'/grades',{expectedRevision,comment:'已核对。',grades:{
   [q1.id]:{awarded:40,comment:'正确',releaseAnswer:false},
   [q2.id]:{awarded:40,comment:'请补充比较过程。',releaseAnswer:false}}});
  await send(lookup,409);
  await send(body,409);
  await checkCharges(1);
  assert.equal(messages.length,6);
  for(const sent of messages)assert.deepEqual(sent,[{role:'system',content:assignmentReviewSystem},{role:'user',content:input}]);
 });
 await t.test('structured advice verifies frozen evidence and feeds the same manual grade and publication',async()=>{
  const {rosterVersion,bankVersion}=(await teaching(teacher,'/me')).courses.find(c=>c.id===courseId);
  await teaching(teacher,'/assignment-batches',{title:'结构化试卷',kind:'测验',paperVersion:2,targets:[{courseId,rosterVersion,bankVersion}],
   questions:[{type:'连线题',question:'配对',max:30,matchingLeft:['甲','乙'],matchingRight:['苹果','梨']},
    {type:'材料分析题',question:'指出问题',materialText:'学生甲记录的两个样本',max:50,referenceAnswer:'样本过少'},
    {type:'填空题',question:'补全',max:20,blankCount:2,blankAnswers:[['蓝','私有别名'],['红']]}]});
  const summary=(await teaching(student,'/courses/'+courseId+'/works?format=2')).items.find(w=>w.kind==='测验');
  const path='/works/'+summary.id;
  const paper=await teaching(student,path+'?format=2');
  const [a,b,c]=paper.items.map(item=>item.id);
  await teaching(student,path+'/submissions',{expectedRevision:paper.revision,paperVersion:2,
   answers:{[a]:'["梨","苹果"]',[b]:'学生甲认为应增加样本数量。',[c]:'["蓝","红"]'}});
  const work=await teaching(teacher,path+'?format=2');
  const items=assignmentReviewItems(work),question=JSON.stringify({items});
  assert.equal(items[0].answer,'甲 → 梨；乙 → 苹果');
  assert.equal(items[1].materialText,'[已隐去]记录的两个样本');
  assert.equal(items[2].answer,'蓝；红');
  assert.doesNotMatch(question,/学生甲|私有别名|blankAnswers/);
  const {assignmentId,revision:expectedRevision}=work;
  const fields={courseId,assignmentId,expectedRevision,modelId,revision,question};
  const bad=await request(teacher,path+'/review-requests',{body:{...fields,question:question.replace('两个样本','全部样本')}});
  assert.equal(bad.status,400);
  const saved=await teaching(teacher,path+'/review-requests',fields);
  const requestScope={...scope,id:saved.id,assignment:{assignmentId,workId:work.id,expectedRevision}};
  const prompt={mode:'批阅',prompt:question,hits:[]};
  reply=JSON.stringify({items:[
   {itemId:b,score:44.5,reason:'教师私有依据',evidence:'增加样本数量',feedback:'补充样本范围'},
   {itemId:a,score:0,reason:'配对颠倒',evidence:'梨',feedback:'请核对对应关系'},
  ]});
  const input=teachingInput(prompt);
  const result=await send({...requestScope,action:'course-ai-teaching',input},200);
  const lookup={...requestScope,action:'course-ai-teaching-receipt',digest:saved.digest};
  assert.deepEqual(await send(lookup,200),{state:'complete',result});
  const [first,second,manual]=JSON.parse(result.text).items;
  assert.deepEqual([first.score,second.score,manual.score],[0,44.5,null]);
  await checkCharges(2);
  const draft=fillAdvice(work,fillAdvice(work,{},first),second);
  assert.equal(checkedGrade(work,draft),undefined);
  assert.deepEqual(await teaching(teacher,path+'?format=2'),work);
  const review=checkedGrade(work,{...draft,得分2:'45',得分3:'20'});
  await teaching(teacher,path+'/grades',review.body);
  await send(lookup,409);
  const before=await teaching(student,path+'?format=2');
  assert.equal(before.score,undefined);
  await teaching('T002',path+'/publication',{expectedRevision:before.revision});
  const after=await teaching(student,path+'?format=2');
  assert.equal(after.score,65);
  assert.equal(after.items[1].comment,'补充样本范围');
  assert.doesNotMatch(JSON.stringify(after),/教师私有依据|私有别名|referenceAnswer|blankAnswers/);
  await checkCharges(2);
 });
});
