import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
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
async function authenticSchool(t){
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
 await replaceRoster(pool,roster);
 let supplierCalls=0;
 const unavailable=async()=>{supplierCalls++;throw Error('Fixture must never call a provider')};
 const teaching=teachingHttp(await pilotRuntime(pool,connectionString),env.PLATFORM_ORIGIN,
  ()=>schoolActor(env),undefined,undefined,c=>verifyPilotDatabase(env,c),{issuer:iss,enabled:true,allowed:async()=>true,
   interactionRealm:JSON.stringify([iss,env.SKILL_SESSION_AUDIENCE]),
   gateway:{models:async()=>[{modelId:91,revision:1,model:'offline-fixture',inputRate:'1',outputRate:'2'}],
    invoke:unavailable,lookup:unavailable,ack:unavailable}});
 const runtime=teaching.accountingPool();
 let sessions;
 const avatarFields={name:'我的私人助手',identity:'私人学习伙伴',intro:'',style:'',values:'',boundaries:'',expectedRevision:0};
 try{
  sessions=Object.fromEntries(await Promise.all(['S001','S002'].map(async sub=>
   [sub,await createSchoolSession(runtime,iss,sub,600)])));
  await executeAvatar(runtime,sessions.S001.actor,randomUUID(),{kind:'create',body:avatarFields});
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
 return {api:{pool,env},sub:'S001',avatarFields,origin:'http://127.0.0.1:'+server.address().port,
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
