import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {env as base,request,token} from './managed-skill-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrate} from '../server/teaching/db.ts';
import {executeLibrary} from '../server/teaching/library-graph.ts';
import {beginResourceFile,completeResourceFile,putResourcePart} from '../server/teaching/resource-uploads.ts';
import {makeSkillPackage,exportSkillPackage} from '../src/skill-package.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {createProductionServer} from '../server/production.mjs';
import {createAccountCredits} from '../server/account-credits.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {readRoom,listRooms} from '../server/teaching/conversations.ts';

const issuer=base.SKILL_SESSION_ISSUER;
const teacher={iss:issuer,sub:'T001',role:'教师端',courseIds:[]};
const student={iss:issuer,sub:'S001',role:'学生端',courseIds:[]};
const manager={iss:issuer,sub:'A001',role:'管理端',permissions:['products:manage','credits:manage'],courseIds:[]};
const draft={name:'教学分身',intro:'',identity:'课堂助教',style:'耐心解答',values:'',boundaries:'',expectedRevision:0};
const write=(a,body)=>({...body,requestId:randomUUID(),actorId:a.sub});
const invoke=(ref,text='微积分 如何复习？')=>write(student,{action:'invoke',...ref,text});
function stream(){
 const frame=data=>'data: '+JSON.stringify({id:'chatcmpl-test',model:'gpt-5.4-mini-2026-03-17',...data})+'\n\n';
 const text=JSON.stringify({answer:'先回看第一章，再自测。',insufficient:false,basis:'general',citations:[]});
 return new Response([text.slice(0,15),text.slice(15)].map(content=>
  frame({choices:[{index:0,delta:{content},finish_reason:null}]})).join('')+
  frame({choices:[{index:0,delta:{},finish_reason:'stop'}]})+
  frame({choices:[],usage:{prompt_tokens:1000,completion_tokens:500,total_tokens:1500}})+'data: [DONE]\n\n',
  {headers:{'Content-Type':'text/event-stream'}});
}

test('P5 real market delivery, P3 conversation, P4 journal and author accrual',async t=>{
 let server,origin,gateway,dir;
 async function restart(){
  if(server?.listening){server.close();await server.teachingClosed}
  server=createProductionServer({env,redis,gateway,dist:join(dir,'dist')});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
 }
 t.after(async()=>{
  if(server?.listening){server.close();await server.teachingClosed}
  await gateway?.close();if(dir)await rm(dir,{recursive:true,force:true});
 });
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot();
 roster.accounts.push({role:manager.role,id:manager.sub,name:'审核员',enabled:true});
 await replaceRoster(pool,{...roster,iss:issuer});
 dir=await mkdtemp(join(tmpdir(),'market-'));
 for(const view of ['dist','dist-admin']){
  await mkdir(join(dir,view,'assets'),{recursive:true});
  await writeFile(join(dir,view,'index.html'),'<head></head><main>'+view+'</main>');
  await writeFile(join(dir,view,'assets','view.js'),view);
 }
 const env={...base,MARKET_ENABLED:'true',TEACHING_DATABASE_URL:connectionString,
  PLATFORM_ORIGIN:base.SKILL_ALLOWED_ORIGIN,SERVICE_SHARING_DB:join(dir,'copies.sqlite')};
 const raw=await teachingTestWallet(t);
 let offline=false,lost=false,inference;
 const prompts=[];
 const redis=async cmd=>{
  if(offline&&cmd[0]==='EVAL'&&cmd[3]?.startsWith?.('market:v1:'))throw Error('pricing offline');
  const result=await raw(cmd);
  if(lost&&cmd[0]==='EVAL'&&cmd[1].includes('-- skill-settle')){lost=false;throw Error('lost acknowledgement')}
  return result;
 };
 const wallet=walletClient({pool,issuer,redis});
 gateway=createSkillGateway({env,redis:wallet,teachingPool:()=>pool,fetcher:async(url,opts)=>{
  prompts.push(opts.body);
  await inference?.();
  return stream();
 }});
 const configure=body=>gateway(request(manager.role,manager.sub,body,['models:manage']));
 assert.equal((await configure({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'fixture-only'})).status,200);
 assert.equal((await configure({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',
  name:'gpt-5.4-mini-2026-03-17',inputRate:'1',outputRate:'2'}]})).status,200);
 const credits=createAccountCredits({env,redis:wallet});
 await credits(request(manager.role,manager.sub,{},manager.permissions),{action:'initialize',actorId:'A001',accountId:'S001',amount:500});
 const {avatarId}=await executeAvatar(pool,teacher,randomUUID(),{kind:'create',body:draft});
 const librarian={...manager,permissions:['knowledge:manage']};
 const pin=({resourceId,revision})=>({resourceId,revision});
 const libraryBody={scope:'official',name:'数学课',intro:'',enabled:true,visibility:'public',entries:[],
  entities:[],relations:[],expectedRevision:0};
 const {libraryId}=await executeLibrary(pool,librarian,randomUUID(),{kind:'create',body:libraryBody});
 const library={libraryId,revision:1};
 async function file(user,purpose,name,bytes){
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const {fileId}=await beginResourceFile(pool,user,randomUUID(),{size:bytes.length,name,purpose,sha256});
  await putResourcePart(pool,user,fileId,0,sha256,Buffer.from(bytes));
  await completeResourceFile(pool,user,fileId);
  return fileId;
 }
 async function create(user,kind,title,fields){
  return pin(await executeResource(pool,user,randomUUID(),{kind:'resource',body:{
   kind,title,text:'',indexed:false,published:false,expectedRevision:0,links:[],...fields}}));
 }
 const zip=exportSkillPackage(makeSkillPackage('tutor','问答','每次提问后给出一条类比。',[
  {path:'scripts/demo.js',encoding:'utf8',content:'throw Error("DO_NOT_RUN")'},
 ]));
 const skill=await create(librarian,'skill','教学技能',{library,published:true,
  fileId:await file(librarian,'skill','tutor.zip',zip)});
 const source=await create(librarian,'knowledge','学习资料',{library,published:true,indexed:true,
  fileId:await file(librarian,'knowledge','calculus.txt',Buffer.from('第一课\n微积分 的导数法则'))});
 const note=await executeResource(pool,teacher,randomUUID(),{kind:'resource',
  body:{kind:'note',title:'私人笔记',text:'秘密甲乙',indexed:true,published:false,expectedRevision:0,links:[]}});
 await executeResource(pool,teacher,randomUUID(),{kind:'mount',avatarId,body:{
  avatarRevision:1,expectedRevision:0,links:[source,skill,{resourceId:note.resourceId,revision:note.revision}]}});
 await restart();
 await t.test('the admin bundle, public share and existing campus paths stay distinct',async()=>{
  const page=async path=>(await fetch(origin+path)).text();
  const html=await page('/admin/');
  assert.match(html,/name="service-market" content="enabled"/);
  assert.match(html,/<main>dist-admin<\/main>/);
  assert.equal(await page('/admin/assets/view.js'),'dist-admin');
  assert.match(await page('/admin/products'),/<main>dist<\/main>/);
  assert.match(await page('/?service=expired&version=1'),/<main>dist<\/main>/);
 });
 async function api(a,data,status=200,path=a?'/api/market':'/api/market/public'){
  const authorization=a?'Bearer '+(typeof a==='string'?a:token(a.role,a.sub,a.permissions,a.courseIds)):undefined;
  const response=await fetch(origin+path,{method:data?'POST':'GET',
   headers:{...(a?{authorization}:{}),origin:env.PLATFORM_ORIGIN,'content-type':'application/json'},body:JSON.stringify(data)});
  const body=await response.json();
  assert.equal(response.status,status,JSON.stringify({path,action:data?.action,body}));
  return body;
 }
 const state=a=>api(a,{action:'state'});
 const value=async sql=>(await pool.query(sql)).rows[0];
 async function until(read,ready){
  const deadline=Date.now()+90000;
  let result;
  do{
   result=await read();if(ready(result))return result;
   await wait(200);
  }while(Date.now()<deadline);
  assert.fail(JSON.stringify(result));
 }
 const done=taskId=>until(()=>api(student,{action:'task',taskId}),v=>v.status==='completed');
 const status=async taskId=>(await pool.query('SELECT status,points FROM teaching.conversation_tasks WHERE id=$1',[taskId])).rows[0];
 const form=write(teacher,{action:'submit',expectedRevision:0,name:'复习指导',description:'指导课后复习',avatarId,
  avatarRevision:1,mountRevision:1,modelId:17,modelRevision:1,inputRate:'2',outputRate:'4',allowOpen:true,audience:'public'});
 const submitted=await Promise.all([api(teacher,form),api(teacher,form)]);
 assert.deepEqual(submitted[0],submitted[1]);
 const {id,version}=submitted[0],ref={id,version};
 const approve=write(manager,{action:'approve',...ref,expectedRevision:1});
 await t.test('two editors, review separation, offline target and a restarted publisher',async()=>{
  assert.equal((await state()).items.length,0);
  await api(teacher,{...approve,actorId:teacher.sub},403);
  await api(teacher,{...form,name:'异意图'},409);
  await api(student,{...invoke(ref),inputRate:'0.01'},400);
  offline=true;
  const pending=await api(manager,approve);
  assert.equal(pending.item.state,'publishing');
  assert.equal((await state()).items.length,0);
  await api(manager,{...approve,requestId:randomUUID()},409);
  await api(student,invoke(ref),404);
  offline=false;
  await pool.query("UPDATE teaching.market_deliveries SET due_at=now() WHERE delivered_at IS NULL");
  await restart();
  const published=await until(()=>state(),v=>v.items.length===1);
  assert.equal(published.items[0].version,1);
  assert.equal(published.items[0].avatarId,undefined);
  assert.equal((await api(manager,approve)).item.state,'live');
  await api(null,{},410,'/api/service-sharing');
  await api(student,{action:'market-ai-chat'},410,'/api/skill-gateway');
 });
 let first;
 await t.test('cross-device retry and SSE continuation, one model dispatch, one charge and one accrual',async()=>{
  const command=invoke(ref);
  const receipts=await Promise.all([api(student,command),api(student,command),api(student,command)]);
  first=receipts[0];
  assert.deepEqual(receipts,[first,first,first]);
  await api(student,{...command,text:'请求变化'},409);
  await api(teacher,{action:'task',taskId:first.taskId},404);
  const task=await done(first.taskId);
  assert.equal(task.points,4);
  assert.equal(task.answer,'先回看第一章，再自测。');
  const tail=await api(student,{action:'task',taskId:first.taskId,after:task.events[0].seq});
  assert.deepEqual(tail.events,task.events.slice(1));
  assert.equal((await state(student)).calls[0].taskId,first.taskId);
  assert.deepEqual(await api(student,command),first);
  assert.equal((await listRooms(pool,student)).items.length,0);
  await assert.rejects(readRoom(pool,student,first.conversationId),e=>e.status===404);
  assert.equal(prompts.length,1);
  assert.match(prompts[0],/课堂助教/);assert.match(prompts[0],/每次提问后给出一条类比/);
  assert.match(prompts[0],/微积分 的导数法则/);assert.doesNotMatch(prompts[0],/秘密甲乙|DO_NOT_RUN/);
  const [earning]=(await state(teacher)).earnings;
  assert.deepEqual([earning.count,earning.chargedUnits,earning.authorUnits,earning.platformUnits],[1,40000,32000,8000]);
  assert.equal((await state(student)).earnings.length,0);
  assert.deepEqual((await state(manager)).earnings,[earning]);
  assert.equal(await raw(['GET','wallet:units:S001']),'4960000');
  assert.equal(await raw(['GET','wallet:units:T001']),null);
 });
 await t.test('concurrent follow-ups and a lost Redis acknowledgement use the original P3 and P4 proof',async()=>{
  const task=await done(first.taskId);
  const follow={...invoke(ref,'还能做什么？'),conversationId:first.conversationId,expectedRevision:task.revision};
  lost=true;
  const next=await api(student,follow);
  await api(student,{...follow,requestId:randomUUID()},409);
  await until(()=>status(next.taskId),x=>x.status==='uncertain');
  await wallet.recover();
  await pool.query("UPDATE teaching.conversation_tasks SET lease_until=now() WHERE id=$1",[next.taskId]);
  await restart();
  assert.deepEqual(await api(student,follow),next);
  await done(next.taskId);
  assert.equal(prompts.length,2);
  assert.match(prompts[1],/第一章/);
  assert.equal((await state(teacher)).earnings[0].count,2);
  assert.deepEqual((await reconcileWallet({pool,env,redis:raw})).issues,[]);
 });
 await t.test('open application uses the same task, explicit payer and version, revocation hides output',async()=>{
  const grant=await api(student,write(student,{action:'open-grant',...ref,name:'复习小程序',limit:1,consent:true}));
  const path='/api/v1/products/'+id,body={text:'第三次',version,requestId:randomUUID()};
  const send=()=>api(grant.value,body,200,path+'/chat');
  const app=await send();
  assert.equal((await send()).taskId,app.taskId);
  const read=path+'/tasks/'+app.taskId;
  await until(()=>api(grant.value,undefined,200,read),v=>v.status==='completed');
  await api(student,{action:'task',taskId:app.taskId},404);
  await api(student,write(student,{action:'open-revoke',ref:grant.grant.ref}));
  await api(grant.value,undefined,401,read);
  assert.equal(prompts.length,3);
  assert.equal((await state(teacher)).earnings[0].count,3);
 });
 await t.test('withdraw during generation with pricing offline rejects old shares, history and new dispatches',async()=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  inference=async()=>{entered.resolve();await release.promise};
  const last=await api(student,invoke(ref));
  try{
   await until(()=>status(last.taskId),v=>v.status==='running');
   await Promise.race([entered.promise,wait(60000,undefined,{ref:false}).then(()=>assert.fail('no inference'))]);
   offline=true;
   await api(teacher,write(teacher,{action:'withdraw',...ref,expectedRevision:2}));
   await api(null,{action:'detail',...ref},404);
   await api(student,{action:'task',taskId:first.taskId},404);
   await api(student,invoke(ref),404);
   assert.deepEqual((await state(student)).calls,[]);
  }finally{release.resolve();inference=undefined;offline=false}
  await until(()=>status(last.taskId),x=>x.status==='revoked');
  assert.equal(prompts.length,4);
  assert.equal((await value('SELECT count(*)::int n FROM teaching.market_accruals')).n,3);
  assert.equal(await raw(['GET','wallet:units:S001']),'4880000');
  assert.deepEqual((await reconcileWallet({pool,env,redis:raw})).issues,[]);
 });
 await t.test('a new approved version cannot be revived by an old receipt and avatar changes invalidate it',async()=>{
  const changed=await api(teacher,{...form,id,requestId:randomUUID(),expectedRevision:3});
  assert.equal(changed.version,2);
  await api(manager,{...approve,requestId:randomUUID(),version:2,expectedRevision:4});
  await api(null,{action:'detail',...ref},404);
  await api(null,{action:'detail',id,version:2});
  await executeAvatar(pool,teacher,randomUUID(),{kind:'save',avatarId,body:{...draft,name:'新分身',expectedRevision:1}});
  await api(student,invoke({id,version:2}),404);
  assert.deepEqual((await state()).items,[]);
 });
});
