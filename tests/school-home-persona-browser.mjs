import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {openMemory} from '../server/memory-service.mjs';
import {executeLibrary} from '../server/teaching/library-graph.ts';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {readTask} from '../server/teaching/conversation-tasks.ts';
import {readRoom,writeRoom} from '../server/teaching/conversations.ts';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {web} from './deployment-fixture.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {pilotRuntime} from './pilot-runtime.mjs';
import {initializePilotDatabase,verifyPilotDatabase} from '../server/pilot-isolation.mjs';
import {teachingHttp} from '../server/teaching/http.ts';
import {schoolLogin} from '../server/school-login.mjs';
import {schoolActor} from '../server/school-request.mjs';

// The normal browser fixture's old bearer token is intentionally insufficient
// for a knowledge-only persona. Exercise the actual cookie admission, task
// session, non-owner Web role and authoritative teaching HTTP service.
async function authenticSchool(t,strictReply){
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot(),iss=roster.iss;
 const env={...web,TEACHING_DATABASE_URL:connectionString,SKILL_SESSION_ISSUER:iss,
  PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'test-school',PILOT_BINDING_KEY:randomUUID(),
  SCHOOL_OIDC_ISSUER:'https://id.invalid/realm',SCHOOL_OIDC_CLIENT_ID:'test-school',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};
 await initializePilotDatabase(env,pool);
 for(const account of roster.accounts)if(['S001','S002'].includes(account.id)){
  account.oidcSubject=account.id;account.oidcPermissions=['memory:use'];
 }
 if(strictReply)roster.accounts.push({id:'A001',name:'知识管理员',role:'管理端',enabled:true});
 await replaceRoster(pool,roster);
 let supplierCalls=0;
 const unavailable=async()=>{supplierCalls++;throw Error('Fixture must never call a provider')};
 const teaching=teachingHttp(await pilotRuntime(pool,connectionString),env.PLATFORM_ORIGIN,
  ()=>schoolActor(env),undefined,undefined,c=>verifyPilotDatabase(env,c),{issuer:iss,enabled:true,allowed:async()=>true,
   interactionRealm:JSON.stringify([iss,env.SKILL_SESSION_AUDIENCE]),
   gateway:{models:async()=>[{modelId:91,revision:1,model:'offline-fixture',inputRate:'1',outputRate:'2'}],
    invoke:strictReply?async (_a,r,{begin,verify})=>{
     supplierCalls++;assert.equal(JSON.parse(r.input).sources[0].text,strictReply.text);
     const digest='3'.repeat(64);await begin(digest);strictReply.started.resolve();await strictReply.release.promise;await verify();
     return {digest,points:0.25,text:JSON.stringify({answer:strictReply.text,basis:'materials',insufficient:false,citations:['D1']})};
    }:unavailable,lookup:unavailable,ack:strictReply?async()=>{}:unavailable}});
 const runtime=teaching.accountingPool();
 let sessions;
 const avatarFields={name:'我的私人助手',identity:'私人学习伙伴',intro:'',style:'',values:'',boundaries:'',expectedRevision:0};
 try{
  sessions=Object.fromEntries(await Promise.all(['S001','S002'].map(async sub=>
   [sub,await createSchoolSession(runtime,iss,sub,600)])));
  const {avatarId}=await executeAvatar(runtime,sessions.S001.actor,randomUUID(),{kind:'create',body:avatarFields});
  if(strictReply){
   const mem=openMemory(undefined,iss,env.SKILL_SESSION_AUDIENCE,runtime,true);
   const actor=sessions.S001.actor;
   await mem(actor,{op:'interaction-consent',owner:actor.sub,role:actor.role,enabled:true,version:0},()=>assert.fail('no memory inference'),true);
   const m={iss,sub:'A001',role:'管理端',permissions:['knowledge:manage'],courseIds:[]};
   const {libraryId}=await executeLibrary(runtime,m,randomUUID(),{kind:'create',body:{scope:'official',name:'课本',intro:'',enabled:true,visibility:'public',entries:[],entities:[],relations:[],expectedRevision:0}});
   const bytes=Buffer.from(strictReply.text),sha256=createHash('sha256').update(bytes).digest('hex');
   const {fileId}=await beginResourceFile(runtime,m,randomUUID(),{name:'课本.txt',size:bytes.length,purpose:'knowledge',sha256});
   await putResourcePart(runtime,m,fileId,0,sha256,bytes);await completeResourceFile(runtime,m,fileId);
   const {resourceId,revision}=await executeResource(runtime,m,randomUUID(),{kind:'resource',body:{kind:'knowledge',title:'植物课本',fileId,indexed:true,published:true,library:{libraryId,revision:1},text:'',links:[],expectedRevision:0}});
   const mount=(n,links)=>executeResource(runtime,sessions.S001.actor,randomUUID(),{kind:'mount',avatarId,body:{avatarRevision:1,expectedRevision:n,links}});
   await mount(0,[{resourceId,revision}]);strictReply.revoke=()=>mount(1,[]);
  }
 }catch(e){await teaching.close();throw e}
 const login=schoolLogin(env,unavailable,async()=>runtime);
 const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,env.PLATFORM_ORIGIN);
   await login.handle(req,res,url,json,()=>{
    if(url.pathname.startsWith('/api/teaching/'))return teaching.handle(req,res);
    return json(res,503,{error:'Isolated browser fixture'});
   });
  }catch(e){if(!res.headersSent)json(res,e.status??500,{error:e.message});else res.destroy()}
 }).listen(0,'127.0.0.1');
 await once(server,'listening');
 return {api:{pool,env},sessions,runtime,sub:'S001',avatarFields,origin:'http://127.0.0.1:'+server.address().port,
  credentials:sub=>({cookie:'__Host-school-session='+sessions[sub].sessionId}),
  supplierCalls:()=>supplierCalls,
  close:async()=>{await new Promise(resolve=>server.close(resolve));await login.close();await teaching.close()}};
}
test('actual school home: selecting an owned persona and asking an unsupported question never dispatches a model', {timeout:180000},async t=>{
 const school=await authenticSchool(t);
 let p,peer;
 try{
  const {openPage,state}=await freeBrowser(t,school,{schoolTransport:school});
  p=await openPage('S001','学生端/学习驾驶仓',1440);
  await p.getByRole('button',{name:'选择个人分身'}).click();
  const dialog=p.getByRole('dialog',{name:'选择个人分身'});await dialog.getByRole('checkbox',{name:'选择 '+school.avatarFields.name,exact:true}).check();
  await dialog.getByRole('button',{name:'进入会话'}).click();
  await p.getByLabel('会话消息').fill('海星如何再生？');await p.getByLabel('会话消息').press('Enter');
  const msg='当前分身已挂载的知识中没有找到能支持回答的原文。本次未调用模型。';
  try{await p.getByText(msg,{exact:true}).waitFor({timeout:40000})}catch(e){throw Error(e.message+'; '+JSON.stringify(state.network.slice(-14))+'; '+(await p.locator('body').innerText()).slice(-750))}
  const {rows}=await school.api.pool.query('SELECT plan,points,request_digest,dispatched_at,status,session_ref FROM teaching.conversation_tasks');
  assert.equal(rows.length,1);assert.equal(rows[0].plan.selection.knowledgeOnly,true);assert.equal(rows[0].points,null);assert.equal(rows[0].request_digest,null);assert.equal(rows[0].dispatched_at,null);assert.ok(rows[0].session_ref);
  peer=await openPage('S002','学生端/学习驾驶仓',390);
  const pick=peer.getByRole('button',{name:'选择个人分身'});
  if(!await pick.isVisible()){const list=peer.locator('.chat-mobile-list-toggle');if(await list.isVisible())await list.click()}
  await pick.click();
  const empty=peer.getByRole('dialog',{name:'选择个人分身'});await empty.getByText('还没有可用的个人分身').waitFor();assert.equal(await empty.getByRole('checkbox',{name:'选择 '+school.avatarFields.name}).count(),0);
  assert.equal(rows[0].status,'completed');assert.equal(school.supplierCalls(),0);assert.deepEqual(state.failures,[]);assert.equal(state.submitted,1);
 }finally{
  await p?.close();await peer?.close();await school.close();
 }
});

test('school avatar test restores only its original settled turn on refresh, without replay or a local debit',{timeout:180000},async t=>{
 const fixture={text:'光合作用通过叶绿素吸收光能产生有机物。',started:Promise.withResolvers(),release:Promise.withResolvers()};
 const school=await authenticSchool(t,fixture);let page,diag;
 try{
  const {openPage,state}=await freeBrowser(t,school,{schoolTransport:school});diag=state;
  page=await openPage('S001','学生端/学习驾驶仓',1440);
  const sidebar=page.getByRole('navigation',{name:'学生端导航'});
  await sidebar.getByRole('button',{name:'我的分身',exact:true}).click();
  const list=sidebar.getByRole('button',{name:'分身列表',exact:true});if(await list.isVisible())await list.click();
  const card=page.locator('.personal-avatar-card').filter({hasText:school.avatarFields.name});
  const button=card.getByRole('button',{name:'对话测试',exact:true});await button.waitFor({timeout:50000});await button.click();
  const dialog=page.getByRole('dialog',{name:'分身对话测试'}),question='光合作用是什么？';
  await dialog.getByLabel('测试消息').fill(question);await dialog.getByRole('button',{name:'发送',exact:true}).click();
  await Promise.race([fixture.started.promise,dialog.getByRole('alert').waitFor({timeout:50000}).then(async()=>assert.fail(await dialog.getByRole('alert').textContent()))]);
  const stored=await page.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage).filter(([k])=>k.includes('receipt-v1')&&k.includes('selftest'))));
  assert.equal(Object.keys(stored).length,1);const pointer=JSON.parse(Object.values(stored)[0]);assert.deepEqual(Object.keys(pointer).sort(),['id','time']);
  assert.ok(!JSON.stringify(stored).includes(question)&&!JSON.stringify(stored).includes(fixture.text));
  await page.setViewportSize({width:390,height:844});await page.reload({waitUntil:'domcontentloaded'});await dialog.waitFor({timeout:50000});
  fixture.release.resolve();await dialog.getByText(fixture.text,{exact:true}).waitFor({timeout:50000});
  await dialog.getByText(question,{exact:true}).waitFor();await dialog.getByText(/本轮扣除 0.2500 积分/).waitFor();
  assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.includes('receipt-v1')&&k.includes('selftest')).length),0);
  assert.equal(school.supplierCalls(),1);assert.equal(state.submitted,1);
  const {rows:[task]}=await school.api.pool.query('SELECT id,room_id,plan,points FROM teaching.conversation_tasks');
  assert.equal(task.plan.avatarTest,true);assert.equal(Number(task.points),0.25);
  assert.equal((await school.api.pool.query('SELECT count(*)::int AS n FROM teaching.interaction_records')).rows[0].n,0);
  assert.equal((await school.api.pool.query('SELECT count(*)::int AS n FROM teaching.conversation_tasks')).rows[0].n,1);
  await assert.rejects(readTask(school.runtime,school.sessions.S002.actor,task.id,0),{status:404});
  await assert.rejects(writeRoom(school.runtime,school.sessions.S001.actor,randomUUID(),{kind:'send',id:task.room_id,body:{text:'普通消息',expectedRevision:3}},undefined,true),{status:409});
  await fixture.revoke();
  await assert.rejects(readTask(school.runtime,school.sessions.S001.actor,task.id,0),e=>[403,404,409].includes(e.status));
  const withdrawn=await readRoom(school.runtime,school.sessions.S001.actor,task.room_id);assert.ok(withdrawn.messages.every(m=>m.redacted));
  assert.equal(school.supplierCalls(),1);assert.deepEqual(state.failures,[]);
 }catch(e){throw Error(e.message+' // '+JSON.stringify(diag?.network.slice(-16))+' // '+(page?(await page.locator('body').innerText()).slice(-1000):''),{cause:e})}
 finally{fixture.release.resolve();await page?.close();await school.close()}
});
