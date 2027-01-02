import assert from 'node:assert/strict';
import test from 'node:test';
import {localModel,checkDelivery} from './p6-live.mjs';
import {loadRedis} from './p6-load-redis.mjs';
import {createConversationWorker} from '../server/conversation-worker.mjs';
import {once} from 'node:events';
import {Readable} from 'node:stream';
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
import {createMarket} from '../server/market.mjs';
import {createAccountCredits} from '../server/account-credits.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {readRoom,listRooms} from '../server/teaching/conversations.ts';

const issuer=base.SKILL_SESSION_ISSUER;
const teacher={iss:issuer,sub:'T001',role:'教师端',courseIds:[]};
const student={iss:issuer,sub:'S001',role:'学生端',courseIds:[]};
const manager={iss:issuer,sub:'A001',role:'管理端',permissions:['products:manage','credits:manage'],courseIds:[]};
const reviewer={...manager,sub:'A002',permissions:['credits:manage']};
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

const useModel=process.argv[2]==='--local-model';
test('P6 settlement guards reject disabled, paused and restricted deliveries and reserved manual grants',async()=>{
 const redis=async()=>assert.fail('Unexpected wallet operation');
 const credits=createAccountCredits({env:{...base,PLATFORM_ORIGIN:base.SKILL_ALLOWED_ORIGIN},redis});
 await assert.rejects(credits(request(manager.role,manager.sub,{},manager.permissions),
  {action:'grant',actorId:manager.sub,ids:[teacher.sub],amount:1,id:'settlement:'+randomUUID()}),e=>e.status===400);
 for(const flags of [{},{MARKET_SETTLEMENT_ENABLED:'true',MARKET_PAUSED:'true'},
  {MARKET_SETTLEMENT_ENABLED:'true',PILOT_DELIVERY_ID:'restricted'}]){
  const env={...base,TEACHING_DATABASE_URL:'isolated',...flags};
  const app=createMarket({env,redis:Object.assign(redis,{recover:async()=>{}}),teachingPool:async()=>({}),
   models:async()=>[],authenticate:()=>manager});
  const req=Readable.from([Buffer.from(JSON.stringify(write(manager,{action:'settlement-propose'})))]);
  req.method='POST';req.headers={authorization:'fixture','content-type':'application/json'};
  try{await assert.rejects(app.handle(req,{setHeader(){}},{pathname:'/api/market'}),e=>e.status===403)}
  finally{await app.close()}
 }
});
test(useModel?'P6 local inference and replay':'P5 real market delivery, P3 conversation, P4 journal and author accrual',async t=>{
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
 roster.accounts.push({role:reviewer.role,id:reviewer.sub,name:'复核员',enabled:true});
 await replaceRoster(pool,{...roster,iss:issuer});
 dir=await mkdtemp(join(tmpdir(),'market-'));
 for(const view of ['dist','dist-admin']){
  await mkdir(join(dir,view,'assets'),{recursive:true});
  await writeFile(join(dir,view,'index.html'),'<head></head><main>'+view+'</main>');
  await writeFile(join(dir,view,'assets','view.js'),view);
 }
 const env={...base,MARKET_ENABLED:'true',MARKET_SETTLEMENT_ENABLED:'true',TEACHING_DATABASE_URL:connectionString,
  PLATFORM_ORIGIN:base.SKILL_ALLOWED_ORIGIN,SERVICE_SHARING_DB:join(dir,'copies.sqlite')};
 const store=useModel?await loadRedis(t):undefined;
 const split=useModel&&process.argv.at(-1)==='--split';
 if(split)Object.assign(env,store.env,{TEACHING_CONVERSATION_MODE:'external'});
 const raw=store?.redis??await teachingTestWallet(t);
 let offline=false,lost=false,lostPayout=false,inference;
 const prompts=[];
 const redis=async cmd=>{
  if(offline&&cmd[0]==='EVAL'&&cmd[3]?.startsWith?.('market:v1:'))throw Error('pricing offline');
  if(lostPayout==='before'&&cmd[0]==='EVAL'&&cmd[1].includes('-- account-credit-award')){lostPayout=false;throw Error('grant unavailable')}
  const result=await raw(cmd);
  if(lost&&cmd[0]==='EVAL'&&cmd[1].includes('-- skill-settle')){lost=false;throw Error('lost acknowledgement')}
  if(lostPayout&&cmd[0]==='EVAL'&&cmd[1].includes('-- account-credit-award')){lostPayout=false;throw Error('lost grant acknowledgement')}
  return result;
 };
 const wallet=walletClient({pool,issuer,redis});
 const live=useModel?await localModel(t,dir,raw,issuer,...process.argv.slice(3,split?-1:undefined)):undefined;
 gateway=createSkillGateway({env,redis:wallet,teachingPool:()=>pool,fetcher:split?async()=>assert.fail('Web called model'):live?.fetcher??(async(url,opts)=>{
  prompts.push(opts.body);
  await inference?.();
  return stream();
 })});
 if(!live){
  const configure=body=>gateway(request(manager.role,manager.sub,body,['models:manage']));
  assert.equal((await configure({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'fixture-only'})).status,200);
  assert.equal((await configure({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',
   name:'gpt-5.4-mini-2026-03-17',inputRate:'1',outputRate:'2'}]})).status,200);
 }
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
 await t.test('admin, public share and campus pages use the upstream bundle and cannot load the archived app',async()=>{
  const page=async path=>(await fetch(origin+path)).text();
  const html=await page('/admin/');
  assert.match(html,/name="service-market" content="enabled"/);
  assert.match(html,/<main>dist<\/main>/);
  assert.equal((await fetch(origin+'/admin/assets/view.js')).status,404);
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
 if(live){
  const worker=split?await createConversationWorker({env,fetcher:live.fetcher}):undefined;
  try{return await checkDelivery(t,{form,api,teacher,manager,student,write,invoke,live,redis:raw,pool,env})}
  finally{await worker?.close()}
 }
 const categories=async()=> (await api(manager,{action:'state',workspace:true,actorId:manager.sub})).categories;
 const category=(expectedRevision,change)=>write(manager,{action:'ops-categories',expectedRevision,change});
 const add=category(0,{kind:'add',name:'学习辅导',enabled:true,parent:'经济学与管理学'});
 await t.test('catalog changes reauthorize stale and lost acknowledgements before accepting a named product category',async()=>{
  assert.equal((await categories()).revision,0);
  await api(teacher,{...add,actorId:teacher.sub},403);
  const same=await Promise.all([api(manager,add),api(manager,add)]);
  assert.deepEqual(same[0],same[1]);
  assert.equal((await categories()).rows.at(-1).parent,'经济学与管理学');
  await api(manager,category(0,{kind:'remove',name:'学习辅导'}),409);
  await api({...manager,permissions:['credits:manage']},add,403);
  await api(manager,category(1,{kind:'parent',name:'经济学与管理学',parent:'学习辅导'}),409);
  await api(teacher,{...form,category:'不存在',requestId:randomUUID()},409);
 });
 form.category='学习辅导';
 const submitted=await Promise.all([api(teacher,form),api(teacher,form)]);
 assert.deepEqual(submitted[0],submitted[1]);
 const {id,version}=submitted[0],ref={id,version};
 const approve=write(manager,{action:'approve',...ref,expectedRevision:1});
 await t.test('historical product references protect names and disabled ancestors block both submission and approval',async()=>{
  assert.equal(submitted[0].item.category,'学习辅导');
  assert.deepEqual((await categories()).references,[{name:'学习辅导',count:1}]);
  await api(manager,category(1,{kind:'rename',name:'学习辅导',value:'其他名称'}),409);
  await api(manager,category(1,{kind:'remove',name:'学习辅导'}),409);
  await api(manager,category(1,{kind:'toggle',name:'经济学与管理学',enabled:false}));
  await api(teacher,{...form,requestId:randomUUID()},409);
  await api(manager,approve,409);
  await api(manager,category(2,{kind:'toggle',name:'经济学与管理学',enabled:true}));
 });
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
  assert.equal(published.items[0].category,'学习辅导');
  assert.deepEqual(await api(manager,add),{id:'market-categories',revision:1});
  const visible=(await api(undefined,{action:'state',workspace:true})).categories;
  assert.equal(visible.revision,3);
  assert.equal(visible.references,undefined);
  assert.equal(published.items[0].avatarId,undefined);
  assert.equal((await api(manager,approve)).item.state,'live');
  await api(null,{},410,'/api/service-sharing');
  await api(student,{action:'market-ai-chat'},410,'/api/skill-gateway');
 });
 await t.test('explicit media operations and recognized media prompts never create a text charge',async()=>{
  const balance=await raw(['GET','wallet:units:S001']);
  const projection=await state(student);
  assert.match(projection.items.find(p=>p.id===ref.id).capabilityNotice,/仅支持文字输入与答复/);
  const before=await value('SELECT (SELECT count(*)::int FROM teaching.market_calls) AS calls,(SELECT count(*)::int FROM teaching.conversation_tasks) AS tasks');
  // Client locale cannot turn an unsupported structural operation into a text call.
  for(const [prompt,media] of [['Draw the class logo','image-generation'],['请制作视频','video-generation'],['Read this aloud','speech-synthesis']]){
   const command={...invoke(ref,prompt),media};
   await api(student,command,400);
  }
  for(const prompt of ['请生成一张图片：微积分图示','请朗读：入门','制作一个视频：课堂介绍']){
   const command=invoke(ref,prompt);
   await api(student,command,422);
   await api(student,command,422);
  }
  assert.equal((await state(student)).calls.length,0);
  assert.deepEqual(await value('SELECT (SELECT count(*)::int FROM teaching.market_calls) AS calls,(SELECT count(*)::int FROM teaching.conversation_tasks) AS tasks'),before);
  assert.equal(prompts.length,0);
  assert.equal(await raw(['GET','wallet:units:S001']),balance);
 });
 let first;
 await t.test('cross-device retry, in-flight Web shutdown and SSE continuation, one dispatch, charge and accrual',async()=>{
  const command=invoke(ref);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  inference=async()=>{entered.resolve();await release.promise};
  try{
   const receipts=await Promise.all([api(student,command),api(student,command),api(student,command)]);
   first=receipts[0];
   assert.deepEqual(receipts,[first,first,first]);
   await Promise.race([entered.promise,wait(60000,undefined,{ref:false}).then(()=>assert.fail('no inference'))]);
   server.close();
   assert.equal(server.listening,false);
  }finally{release.resolve();inference=undefined}
  await server.teachingClosed;
  assert.equal((await status(first.taskId)).status,'completed');
  await restart();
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
 let archivedReceipt;
 await t.test('market room preferences survive a lost reply and serialize across devices without changing billing or message versions',async()=>{
  const {conversationId}=first;
  const workspace=async()=> (await api(student,{action:'state',workspace:true})).calls[0];
  const {revision,total,preferenceRevision}=await workspace();
  assert.deepEqual([total,preferenceRevision],[2,1]);
  const history={action:'room-history',actorId:student.sub,...ref,conversationId,revision,start:0,size:1};
  assert.equal((await api(student,history)).messages[0].text,'微积分 如何复习？');
  assert.equal((await api(student,{...history,start:1})).messages[0].id,first.taskId);
  await api(student,{...history,revision:revision+1},409);
  await api(teacher,{...history,actorId:teacher.sub},404);
  assert.deepEqual((await api(student,{action:'room-search',actorId:student.sub,term:'如何复习'})).rooms,[conversationId]);
  archivedReceipt=write(student,{action:'room-preference',...ref,conversationId,preferenceRevision,title:'跨设备复习',archived:true});
  const [one,another]=await Promise.all([api(student,archivedReceipt),api(student,archivedReceipt)]);
  assert.deepEqual(one,another);
  await api(student,{...archivedReceipt,requestId:randomUUID(),title:'过期标题'},409);
  const archived=await workspace();
  assert.ok(archived.archivedAt);
  assert.equal(archived.title,'跨设备复习');
  assert.equal(archived.revision,revision);
  await api(student,{...invoke(ref),conversationId,expectedRevision:revision},404);
  await api(student,write(student,{action:'room-preference',...ref,conversationId,preferenceRevision:2,archived:false}));
  await api(student,archivedReceipt);
  assert.equal((await workspace()).archivedAt,null);
  assert.equal(await raw(['GET','wallet:units:S001']),'4960000');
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
  await api(student,{action:'request-status',actorId:student.sub,...ref,requestId:body.requestId},404);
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
   await api(student,archivedReceipt,404);
   assert.deepEqual((await api(student,{action:'room-search',actorId:student.sub,term:'如何复习'})).rooms,[]);
  }finally{release.resolve();inference=undefined;offline=false}
  await until(()=>status(last.taskId),x=>x.status==='revoked');
  assert.equal(prompts.length,4);
  assert.equal((await value('SELECT count(*)::int n FROM teaching.market_accruals')).n,3);
  const seller={action:'earnings',actorId:teacher.sub,admin:false,end:Date.now()+60000};
  const {summary}=await api(teacher,seller);
  const {rows}=await api(teacher,{...seller,offset:0,term:'复习'});
  assert.equal(rows.length,3);assert.equal(summary.calls,3);
  assert.ok(rows.every(r=>r.version===version&&r.settlement==='accrued'));
  assert.equal(summary.share,Number(rows.reduce((n,r)=>n+r.share,0).toFixed(4)));
  assert.ok(rows.every(r=>!r.buyerId&&!r.model&&r.points===null&&r.retained===null&&!r.question));
  assert.equal((await api(student,{...seller,actorId:student.sub})).summary.calls,0);
  await api(student,seller,403);
  await api(teacher,{...seller,admin:true},403);
  const finance={...seller,actorId:manager.sub,admin:true,offset:0};
  const creditsOnly=await api({...manager,permissions:['credits:manage']},{action:'state',workspace:true,actorId:manager.sub});
  assert.equal(creditsOnly.commissionRate,Number(env.MARKET_COMMISSION_RATE??20));
  assert.deepEqual(creditsOnly.reviews,[]);
  assert.equal((await api(manager,finance)).rows.length,3);
  await api({...manager,permissions:['products:manage']},finance,403);
  const history=await api(student,{action:'state',workspace:true});
  assert.equal(history.commissionRate,undefined);
  assert.equal(history.calls.length,0);assert.ok(history.charges.length>0);
  assert.ok(history.charges.every(r=>!r.question&&!r.answer&&r.points>0));
  const page={action:'charge-history',actorId:student.sub,page:1};
  const ledger=await api(student,page);
  assert.equal(ledger.total,history.charges.length);
  assert.deepEqual(ledger.charges.map(r=>r.requestId),history.charges.map(r=>r.requestId));
  assert.equal(+ledger.units,history.charges.reduce((sum,r)=>sum+Math.round(r.points*10000),0));
  assert.equal((await api(student,{...page,asOf:ledger.asOf,term:ledger.charges[0].requestId})).total,1);
  assert.ok(ledger.charges.every(r=>!r.question&&!r.answer&&!r.name));
  await api(teacher,page,403);
  assert.equal((await api(teacher,{action:'state',workspace:true})).mine.find(p=>p.id===id).state,'withdrawn');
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
 await t.test('official text listing uses the same paid conversation and credits no personal seller on replay',async()=>{
  const publish=write(manager,{action:'official-save',operation:'publish',expectedRevision:0,draft:{
   agent:{name:'官方课堂',intro:'复习指导',prompt:'先核对学习目标',knowledge:'',skillIds:[],knowledgeIds:[],modelId:17,welcome:'',
    personality:{identity:'助教',values:'独立思考',style:'清晰',boundaries:'尊重隐私',version:'1'}},
   modelRevision:1,category:'学习辅导',pricingMode:'product',inputRate:'2',outputRate:'4'}});
  const listed=await api(manager,publish);
  assert.deepEqual(await api(manager,publish),listed);
  const key={id:listed.id,version:listed.revision};
  const cmd=invoke(key),before=prompts.length;
  const [a,b]=await Promise.all([api(student,cmd),api(student,cmd)]);
  assert.equal(a.taskId,b.taskId);
  const answer=await done(a.taskId);
  assert.equal(answer.points,4);
  assert.equal(prompts.length,before+1);
  assert.match(prompts.at(-1),/先核对学习目标/);
  const {rows}=await pool.query('SELECT owner_id,charged_units::int,author_units::int,platform_units::int FROM teaching.market_accruals WHERE task_id=$1',[a.taskId]);
  assert.deepEqual(rows,[{owner_id:'platform',charged_units:40000,author_units:0,platform_units:40000}]);
  assert.equal((await api(student,cmd)).taskId,a.taskId);
  // Emulate a long conversation in the isolated PG fixture: 101 later
  // failed turns (no attempts or charges), so the real original completed
  // request is neither the room's last call nor in the recent 100.
  await pool.query(`WITH ids AS (
   SELECT generate_series(4,104) AS seq,gen_random_uuid() AS task,gen_random_uuid() AS req
  ), tasks AS (
   INSERT INTO teaching.conversation_tasks(iss,id,room_id,author_id,author_role,plan,message_seq,status)
    SELECT $1,task,$2,$3,$4,'{}',seq,'failed' FROM ids RETURNING id
  ), calls AS (
   INSERT INTO teaching.market_calls(iss,product_id,version,buyer_id,buyer_role,request_id,room_id,task_id,channel,created_at)
    SELECT $1,$5,$6,$3,$4,req,$2,task,'site',clock_timestamp() FROM ids JOIN tasks ON id=task RETURNING task_id
  )
  INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id)
   SELECT $1,$2,seq,'user',$3,'Later failed fixture '||seq,task FROM ids JOIN calls ON task_id=task`,
    [issuer,a.conversationId,student.sub,student.role,key.id,key.version]);
  await pool.query('UPDATE teaching.conversations SET revision=104 WHERE iss=$1 AND id=$2',[issuer,a.conversationId]);
  const snapshot=await api(student,{action:'state',workspace:true});
  assert.ok(!snapshot.calls.some(c=>c.requestId===cmd.requestId));
  const statusCommand={action:'request-status',actorId:student.sub,...key,requestId:cmd.requestId};
  const proofCounts=()=>value('SELECT (SELECT count(*)::int FROM teaching.market_receipts) AS receipts,(SELECT count(*)::int FROM teaching.conversation_tasks) AS tasks,(SELECT count(*)::int FROM teaching.market_accruals) AS accruals');
  const proof=await proofCounts(),balance=await raw(['GET','wallet:units:S001']);
  const originReceipt=await api(student,statusCommand);
  assert.deepEqual(originReceipt,{...key,requestId:cmd.requestId,taskId:a.taskId,conversationId:a.conversationId,
    status:'completed',revision:104,total:103,after:101});
  assert.deepEqual(await api(student,statusCommand),originReceipt);
  assert.equal((await api(student,{action:'room-history',actorId:student.sub,...key,conversationId:a.conversationId,revision:104,start:0,size:2})).messages[1].id,a.taskId);
  await api(teacher,{...statusCommand,actorId:teacher.sub},404);
  await api(student,{...statusCommand,actorId:teacher.sub},403);
  await api(student,{...statusCommand,requestId:randomUUID()},404);
  const membership=async value=>pool.query('UPDATE teaching.conversation_members SET removed_at=$4 WHERE iss=$1 AND room_id=$2 AND account_id=$3',
   [issuer,a.conversationId,student.sub,value]);
  await membership(new Date());
  try{await api(student,statusCommand,404)}finally{await membership(null)}
  const archive=async value=>pool.query('UPDATE teaching.conversation_members SET archived_at=$4 WHERE iss=$1 AND room_id=$2 AND account_id=$3',
   [issuer,a.conversationId,student.sub,value]);
  await archive(new Date());
  try{await api(student,statusCommand,404)}finally{await archive(null)}
  assert.deepEqual(await proofCounts(),proof);
  assert.equal(await raw(['GET','wallet:units:S001']),balance);
  assert.equal(prompts.length,before+1);
  await api(manager,write(manager,{action:'official-save',operation:'withdraw',id:key.id,expectedRevision:1}));
  await api(student,statusCommand,404);
  await api(student,cmd,404);
  assert.deepEqual((await reconcileWallet({pool,env,redis:raw})).issues,[]);
 });
 await t.test('P6 two-person settlement survives revocation, duplicate claims, a lost wallet response and restart',async()=>{
  const missing=write(manager,{action:'settlement-propose',id,version:1,digest:'0'.repeat(64)});
  assert.deepEqual((await state(manager)).settlements,{enabled:false,previews:[],batches:[]});
  await api(manager,missing,403);
  for(const a of [manager,reviewer]){
   await pool.query(`INSERT INTO teaching.school_identities(iss,account_id,subject_digest,active,permissions)
    VALUES($1,$2,$3,true,ARRAY['credits:manage'])`,[issuer,a.sub,createHash('sha256').update(a.sub).digest()]);
  }
  const {enabled,previews}=(await state(manager)).settlements;
  assert.equal(enabled,true);
  assert.equal(previews.length,1);
  const [{ownerId,version,units,count,digest}]=previews;
  assert.deepEqual([ownerId,version,units,count],[teacher.sub,1,96000,3]);
  const propose=write(manager,{action:'settlement-propose',id,version,digest});
  assert.deepEqual((await reconcileWallet({pool,env,redis:raw,record:true})).issues,[]);
  await api(teacher,{...propose,actorId:teacher.sub},403);
  await api(manager,{...propose,digest:'0'.repeat(64)},409);
  const [first,dup]=await Promise.all([api(manager,propose),api(manager,propose)]);
  assert.equal(first.batch,dup.batch);
  await api(manager,write(manager,propose),409);
  await api(manager,write(manager,{action:'settlement-approve',batch:first.batch,digest}),403);
  await api(reviewer,write(reviewer,{action:'settlement-reject',batch:first.batch,digest}));
  const {batch}=await api(manager,write(manager,propose));
  assert.notEqual(batch,first.batch);
  const approve=write(reviewer,{action:'settlement-approve',batch,digest});
  for(const account of [manager,reviewer]){
   const permissions=values=>pool.query('UPDATE teaching.school_identities SET permissions=$3 WHERE iss=$1 AND account_id=$2',
    [issuer,account.sub,values]);
   await permissions([]);
   try{await api(reviewer,approve,403)}finally{await permissions(['credits:manage'])}
  }
  for(const account of [manager,reviewer,teacher]){
   const toggle=enabled=>pool.query('UPDATE teaching.accounts SET enabled=$3 WHERE iss=$1 AND id=$2',[issuer,account.sub,enabled]);
   await toggle(false);
   try{await api(reviewer,approve,404)}finally{await toggle(true)}
  }
  assert.equal(await raw(['GET','wallet:units:T001']),null);
  const sellerRows=async()=> (await api(teacher,{action:'earnings',actorId:teacher.sub,admin:false,offset:0,end:Date.now()+60000})).rows;
  assert.ok((await sellerRows()).some(r=>r.settlement==='pending'));
  lostPayout='before';
  await api(reviewer,approve,500);
  assert.equal(lostPayout,false);
  assert.ok((await sellerRows()).some(r=>r.settlement==='approved'));
  await wallet.recover();
  const pending=await reconcileWallet({pool,env,redis:raw,record:true});
  assert.deepEqual(pending.issues,[{batch,accountId:teacher.sub,code:'settlement_credit_pending'}]);
  assert.deepEqual(pending.blockedAccounts,[]);
  assert.equal(Number(await raw(['GET','wallet:units:T001'])),0);
  const limited={...reviewer,permissions:['products:manage']};
  await api(limited,approve,403);
  await api(manager,write(manager,{...approve,action:'settlement-retry'}),403);
  lostPayout='after';
  await api(reviewer,approve,500);
  assert.equal(lostPayout,false);
  server.close();await server.teachingClosed;
  await wallet.recover();
  assert.deepEqual((await reconcileWallet({pool,env,redis:raw})).issues.map(i=>i.code),['settlement_receipt_pending']);
  env.MARKET_SETTLEMENT_ENABLED='false';
  await restart();
  assert.equal((await state(reviewer)).settlements.enabled,false);
  await api(reviewer,approve,403);
  env.MARKET_SETTLEMENT_ENABLED='true';
  await restart();
  const retry=write(reviewer,{...approve,action:'settlement-retry'});
  const receipts=await Promise.all([api(reviewer,approve),api(reviewer,approve),api(reviewer,retry)]);
  assert.ok(receipts.every(r=>r.status==='paid'&&r.attempt===receipts[0].attempt));
  assert.ok((await sellerRows()).some(r=>r.settlement==='paid'&&!r.buyerId));
  await api(reviewer,{...approve,action:'settlement-reject'},409);
  const report=(await state(teacher)).settlements;
  assert.deepEqual(report.previews,[]);
  assert.ok(report.batches.every(r=>!('reviewer' in r)&&!('proposer' in r)));
  assert.equal(report.batches[0].attempt,receipts[0].attempt);
  assert.equal(await raw(['GET','wallet:units:T001']),'96000');
  assert.equal(Number(await raw(['LLEN','account:ledger:T001'])),1);
  assert.equal((await value('SELECT count(*)::int n FROM teaching.market_settlement_claims')).n,3);
  assert.equal((await value('SELECT count(*)::int n FROM teaching.market_settlement_payments')).n,1);
  assert.deepEqual((await reconcileWallet({pool,env,redis:raw})).issues,[]);
 });
});
