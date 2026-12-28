import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {GenericContainer,Wait} from 'testcontainers';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';
import {teachingInput,teachingReceiptQuery} from '../src/teaching-turn-recovery.ts';
import {actorKey} from '../src/remote-teaching/client.ts';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';

test('production checks the submitted experiment in PostgreSQL before generating or replaying paid advice',async t=>{
 let server,container;
 // Close both production pools before the fixture stops PostgreSQL.
 t.after(async()=>{
  if(server?.listening){const done=once(server,'close');server.close();await done}
  await container?.stop();
 });
 const {env,courseId,authorization,request,pool}=await teachingTestServer(t,{browser:false,experiments:true});
 const teacher='T001',student='S001',base=experimentBase(courseId);
 async function teaching(actor,kind,body){
  const response=await request(actor,base+(kind?experimentPaths[kind]:''),{body});
  assert.equal(response.status,200,JSON.stringify(response.data).slice(0,250));
  return response.data;
 }
 const step=run=>({runId:run.id,expectedRevision:run.revision});
 const current=async()=>(await teaching(student)).items[0];
 await teaching(teacher,'expAssign',{assignmentId:randomUUID(),templateId:'E02',templateVersion:1,
  studentIds:[student],rosterVersion:1,dueAt:new Date(Date.now()+86400000).toISOString()});
 await teaching(student,'expStart',step(await current()));
 const attachments=[{name:'附件.txt',type:'text/plain',base64:Buffer.from('不发送给模型').toString('base64')}];
 const submission='第一组返回三个字段，第二组只返回一个。';
 await teaching(student,'expSubmit',{...step(await current()),result:'姓名已在发出前删除。'+submission,attachments,evidence:[]});
 const {items:[run],assignments:[{acceptance}]}=await teaching(teacher);
 const experiment={...step(run),submissionVersion:run.submissionVersion};

 // Exercise the production callback and settlement scripts. Only inference is stubbed.
 container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 async function redis(command){
  const {output,exitCode}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 }
 const managedIssuer=createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex');
 const config={model:'fixture',revision:1,enabled:true,inputRate:'2',outputRate:'4'};
 await redis(['SET','platform-models:v1:'+managedIssuer,JSON.stringify({ids:[9]})]);
 await redis(['SET','course-ai:config:9',JSON.stringify({...config,managedIssuer,kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1'})]);
 await redis(['SET','wallet:units:'+teacher,1000000]);
 const messages=[];
 const advice={checks:[{criterion:'比较输入',status:'supported',evidence:submission,note:'记录了两组结果。'}],feedback:'请补充两组约束。'};
 const gateway=createSkillGateway({env,redis,fetcher:async(_url,options)=>{
  messages.push(JSON.parse(options.body).messages.at(-1).content);
  return Response.json({choices:[{message:{content:JSON.stringify(advice)}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 server=createProductionServer({env,redis,gateway});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/api/skill-gateway';
 async function send(payload,status){
  const response=await fetch(url,{method:'POST',headers:{authorization:authorization(teacher),'content-type':'application/json'},
   body:JSON.stringify(payload)});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data).slice(0,250));
  return data;
 }
 const catalog=await send({action:'course-ai-available'},200);
 assert.equal(catalog.managed,true);
 assert.deepEqual(catalog.configs,[{modelId:9,...config}]);
 const [{modelId,revision}]=catalog.configs;
 const common={id:randomUUID(),modelId,revision,courseId,experiment,
  teachingActor:actorKey({school:env.SKILL_SESSION_ISSUER,userId:teacher,role:'教师端'})};
 const prompt={mode:'实验验收',prompt:JSON.stringify({acceptance,submission,attachmentCount:1}),hits:[]};
 const input=teachingInput(prompt);
 const body={...common,action:'course-ai-teaching',input};
 const paid=await send(body,200);
 assert.deepEqual(JSON.parse(paid.text),advice);
 const lookup={...common,action:'course-ai-teaching-receipt',...await teachingReceiptQuery({...common,...prompt})};
 assert.equal(lookup.digest,paid.digest);
 assert.deepEqual(await send(lookup,200),{state:'complete',result:paid});
 const revoked=experimentSnapshot(2);
 revoked.courses[0].teacherIds=['T002'];
 await replaceRoster(pool,revoked);
 await send(lookup,404);
 await send(body,404);
 await replaceRoster(pool,experimentSnapshot(3));
 await teaching(teacher,'expReview',{...experiment,passed:false,feedback:'请补充约束。'});
 await send(lookup,409);
 await teaching(student,'expSubmit',{...step(await current()),result:'',attachments,evidence:[]});
 const next=await current();
 await send({...body,id:randomUUID(),experiment:{...step(next),submissionVersion:next.submissionVersion}},409);
 assert.deepEqual(messages,[input]);
 assert.equal(await redis(['LLEN','skill:usage:'+teacher]),1);
 assert.equal(await redis(['GET','wallet:units:'+teacher]),'960000');

 await t.test('a truncated generic teaching reply extends the original reservation and settles once',async()=>{
  const calls=[];
  const generate=createSkillGateway({env,redis,fetcher:async(_url,options)=>{
   const {messages}=JSON.parse(options.body);
   calls.push(messages);
   const continuation=calls.length===2;
   return Response.json({choices:[{finish_reason:continuation?'stop':'length',
    message:{content:continuation?'复习建议","sources":[]}':'{"answer":"课程'}}],
    usage:{prompt_tokens:1000,completion_tokens:500}});
  }});
  const input=teachingInput({mode:'学情分析',prompt:'如何复习？',hits:[]});
  const id=randomUUID(),body={action:'course-ai-teaching',modelId,revision,courseId,id,input};
  const ask=()=>generate({method:'POST',headers:{authorization:authorization(teacher)},body});
  const before=Number(await redis(['GET','wallet:units:'+teacher]));
  const result=await ask();
  assert.equal(result.status,200,JSON.stringify(result.body));
  assert.equal(JSON.parse(result.body.text).answer,'课程复习建议');
  assert.equal(result.body.points,8);
  assert.deepEqual(await ask(),result);
  assert.equal(calls.length,2);
  assert.equal(calls[1].at(-2).content,'{"answer":"课程');
  assert.equal(Number(await redis(['GET','wallet:units:'+teacher])),before-80000);
  assert.equal(await redis(['GET','skill:hold:'+teacher]),null);
  assert.equal(await redis(['GET','course-ai:partial:'+teacher+':'+id]),null);
 });

});
