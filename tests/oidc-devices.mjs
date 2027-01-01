import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {join} from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright';
import {Pool} from 'pg';
import {pilotRuntime} from './pilot-runtime.mjs';
import {serviceEvidence} from '../deploy/pilot-service.mjs';
import {setLimit} from '../server/teaching/ai-limits.ts';
import {pilotRelease} from '../server/deployment-config.mjs';
import {build} from 'vite';
import {parseExecutionConfig,parseWebConfig} from '../server/deployment-config.mjs';
import {initializePilotFiles,pilotStores} from '../server/pilot-isolation.mjs';
import {createProductionServer} from '../server/production.mjs';
import {createExecutionServer} from '../server/skill-execution-service.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {configureSchoolSync} from '../server/teaching/school-directory.ts';
import {runSchoolFeed} from '../server/teaching/school-feed.ts';
import {controlSchool} from '../server/teaching/school-controls.ts';
import {web} from './deployment-fixture.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {initializeScript} from '../server/wallet-scripts.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {listenLoopback,schoolProvider,schoolTLS} from './oidc-fixture.mjs';

assert.ok(process.send,'Run tests/oidc-browser.mjs');
const [{dir}]=await once(process,'message');
process.disconnect();
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const heading=(page,name)=>page.getByRole('heading',{name,exact:true});
const entry=page=>button(page,'登录');
const roleOf=id=>id.startsWith('A')?'管理端':id.startsWith('T')?'教师端':'学生端';
const route=(origin,id,page)=>origin+'/?teaching=campus#/'+encodeURIComponent(roleOf(id))+'/'+encodeURIComponent(page);
const title='学校登录跨设备练习';
const row=page=>page.locator('.assignment-table tr').filter({hasText:title});

async function school(t){
 const dist=join(dir,'dist');
 await build({envDir:dir,cacheDir:join(dir,'vite'),logLevel:'error',build:{outDir:dist}});
 const {tls,pin}=await schoolTLS(dir);
 const site=createServer(tls);
 const origin='https://localhost:'+await listenLoopback(t,site);
 const roster=experimentSnapshot();
 const idp=await schoolProvider(t,tls,origin,roster.accounts.map(a=>a.id));
 for(const a of roster.accounts){
  a.oidcSubject=idp.subject(a.id);
  if(a.role==='管理端')a.oidcPermissions=['experiments:manage','experiments:finalize'];
 }
 const {pool,connectionString}=await teachingDatabase(t);
 const redis=await teachingTestWallet(t);
 const identity={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'classroom',PILOT_BINDING_KEY:randomUUID(),
  PLATFORM_ORIGIN:origin,SKILL_SESSION_ISSUER:roster.iss,PILOT_RELEASE:'a'.repeat(40),
  PILOT_TARGET:'isolated',PILOT_CONFIG_VERSION:'test-1',PILOT_ENVIRONMENT:'simulation',
  PILOT_ENDS_AT:new Date(Date.now()+3600000).toISOString(),PILOT_DELIVERY_ID:'b'.repeat(64)};
 const execution={...identity,SKILL_EXECUTION_DB:join(dir,'execution.sqlite'),
  SKILL_EXECUTION_TOKENS:JSON.stringify({S001:randomUUID()})};
 initializePilotFiles(execution,'execution');
 const executor=createExecutionServer({...parseExecutionConfig(execution).options,runner:()=>assert.fail()});
 const env={...web,...identity,...idp.config,SKILL_SESSION_SECRET:randomUUID(),SKILL_ALLOWED_ORIGIN:origin,
  SKILL_REDIS_TOKEN:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),TEACHING_DATABASE_URL:connectionString,
  SKILL_EXECUTION_URL:'http://127.0.0.1:'+await listenLoopback(t,executor)};
 parseWebConfig(env,'campus');
 await migrate(pool);
 await pilotStores(env,{pool,redis,initialize:true});
 const ids=await replaceRoster(pool,roster);
 const feed={SKILL_SESSION_ISSUER:roster.iss,SCHOOL_FEED_FILE:join(dir,'directory.json')};
 async function publish(data){
  const input={...data,iss:roster.iss,revision:++roster.revision,issuedAt:new Date().toISOString()};
  await writeFile(feed.SCHOOL_FEED_FILE,JSON.stringify(input));
  assert.deepEqual(await runSchoolFeed(pool,feed),{status:'applied',revision:input.revision});
 }
 await configureSchoolSync(pool,roster.iss,{maxAgeSeconds:600,ticket:'school-setup'});
 await publish({kind:'snapshot',accounts:roster.accounts,classes:roster.classes,
  courses:roster.courses.map(({questions,resources,faqs,materials,...section})=>section)});
 // Separate the application from the owner used for synthetic fixtures.
 // Real session issuance, grade workflows and the preflight use this login.
 await assert.rejects(pilotStores(env,{pool,redis,startup:true}),/dedicated/);
 env.TEACHING_DATABASE_URL=await pilotRuntime(pool,connectionString);
 const appPool=new Pool({connectionString:env.TEACHING_DATABASE_URL});
 t.after(()=>appPool.end());
 await assert.rejects(pilotStores(env,{pool:appPool,redis}),/dispatch policy/);
 const evidence=()=>serviceEvidence('web',env,parseWebConfig(env,'campus'),'campus');
 await assert.rejects(evidence(),/dispatch policy/);
 await setLimit(pool,roster.iss,{scope:'school',subject:'*',dailyNanoUSD:0});
 await assert.rejects(evidence(),/dispatch policy/);
 await setLimit(pool,roster.iss,{scope:'school',subject:'*',dailyCalls:0});
 await assert.rejects(evidence(),/dispatch policy/);
 await setLimit(pool,roster.iss,{scope:'school',subject:'*',dailyCalls:0,dailyNanoUSD:0,concurrency:0});
 await pilotStores(env,{pool:appPool,redis});
 const controlled=await evidence();
 assert.equal(controlled.release,env.PILOT_RELEASE);
 assert.equal(controlled.binding,pilotRelease(env).scope.binding);
 assert.equal(controlled.deliveryId,env.PILOT_DELIVERY_ID);
 assert.equal(controlled.dispatchStopped,true);
 await setLimit(pool,roster.iss,{scope:'school',subject:'*',dailyCalls:10});
 for(const ready of [true,false])
  await assert.rejects(pilotStores(env,{pool:appPool,redis,ready}),/dispatch policy/);
 await setLimit(pool,roster.iss,{scope:'school',subject:'*',dailyCalls:0,dailyNanoUSD:0,concurrency:0});
 assert.equal(controlled.login,'campus_runtime');
 assert.ok(!JSON.stringify(controlled).includes(env.SCHOOL_OIDC_CLIENT_SECRET));
 await pool.query('GRANT UPDATE(linked) ON teaching.courses TO campus_runtime');
 await assert.rejects(pilotStores(env,{pool:appPool,redis}),/Web directory grants must match required row locks/);
 await assert.rejects(pilotStores(env,{pool:appPool,redis,ready:false}),/Web directory grants must match required row locks/);
 await pool.query('REVOKE UPDATE(linked) ON teaching.courses FROM campus_runtime');
 const application=createProductionServer({env,dist,redis});
 await listenLoopback(t,application);
 // The normal production handler processes the original TLS request,
 // including Host, Origin, Set-Cookie and redirects.
 let active=application;
 site.on('request',(req,res)=>active.emit('request',req,res));
 async function restartOffline(){
  // A cold restart must still check the bound stores. An unavailable IdP
  // blocks readiness and new logins, but not health checks or local logout.
  await pilotStores(env,{pool:appPool,redis,startup:true});
  await assert.rejects(pilotStores(env,{pool:appPool,redis}),/OIDC/);
  const next=createProductionServer({env,dist,redis});
  await listenLoopback(t,next);
  active=next;
 }
 async function disable(id){
  await publish({kind:'delta',baseRevision:roster.revision,accounts:[{...roster.accounts.find(a=>a.id===id),enabled:false}],
   classes:[],courses:[],remove:{accounts:[],classes:[],courses:[]}});
 }
 const suspend=()=>controlSchool(pool,roster.iss,{scope:'school',action:'suspend',ticket:'outage-1'});
 const courses=roster.courses.map(c=>ids.get(c.externalId));
 // Seed both the immutable journal and the Redis balance. A raw SET leaves
 // an unexplained opening balance, which correctly freezes every transfer.
 const wallet=walletClient({pool:appPool,issuer:roster.iss,redis});
 const entry=JSON.stringify({id:'initialize:T001',actor:'A001',accountId:'T001',units:100000,
  kind:'initialize',time:new Date().toISOString()});
 assert.equal(Number(await wallet(['EVAL',initializeScript,6,'wallet:units:T001','skill:hold:T001',
  'skill:usage:T001','voice:usage:T001','payment:ledger:T001','account:ledger:T001',100000,entry])),1);
 return {site,idp,origin,pin,disable,courses,restartOffline,suspend,redis};
}

async function campusCredits(page,origin,courses,redis,login,logout){
 const [courseId]=courses;
 const endpoint=origin+'/api/account-credits',sent=[],statuses=[],reads=[];
 const committed=Promise.withResolvers();
 await page.route(endpoint,async route=>{
  const req=route.request();
  if(req.method()!=='POST')return route.continue();
  const command=req.postDataJSON();
  if(command.action==='course-receipts')reads.push(command.actorId);
  if(command.action!=='course-transfer')return route.continue();
  sent.push(command);
  // Fail once before dispatch, then lose the committed response. The
  // upstream confirmation stays open until the server recovers its receipt.
  if(sent.length>1){
   const response=await route.fetch();
   statuses.push(response.status());
   committed.resolve(response.ok()?undefined:(await response.json()).error);
  }
  return route.abort('failed');
 });
 const open=async id=>{
  await page.goto(route(origin,id,'课程积分发放'));
  await heading(page,'课程积分发放').waitFor();
 };
 await open('T001');
 await page.locator('.tc-course-bar select').selectOption('group:AI101-2026-1');
 await page.locator('.tc-class-list label').filter({hasText:'人工智能一班'}).locator('input').check();
 await page.locator('.tc-list label').filter({hasText:'S001'}).locator('input').check();
 assert.equal(await page.locator('.tc-list input').count(),2);
 await page.locator('.tc-list label').filter({hasText:'S002'}).locator('input').uncheck();
 await page.locator('.tc-amount-panel input').fill('1.25');
 await button(page,'核对发放').click();
 const dialog=page.getByRole('dialog');
 await dialog.locator('.tc-detail-list').getByText('学生甲',{exact:true}).waitFor();
 await button(dialog,'确认发放').click();
 await dialog.getByRole('alert').last().waitFor();
 await button(dialog,'确认发放').click();
 assert.equal(await Promise.race([committed.promise,new Promise(resolve=>setTimeout(()=>resolve('原发放回执超时'),20000).unref())]),undefined);
 await heading(page,'我的发放记录').waitFor();
 await page.locator('.teacher-credit tbody tr').waitFor();
 assert.deepEqual(statuses,[200]);
 await logout(page);
 await login(page,'T002',[courseId]);
 await open('T002');
 await button(page,'发放记录').click();
 await heading(page,'我的发放记录').waitFor();
 assert.equal(await page.locator('.teacher-credit tbody tr').count(),0);
 await logout(page);
 await login(page,'T001',courses);
 await open('T001');
 await page.reload();
 await heading(page,'我的发放记录').waitFor();
 await page.locator('.teacher-credit tbody tr').waitFor();
 await page.unroute(endpoint);
 assert.ok(reads.includes('T002')&&reads.filter(id=>id==='T001').length>=3);
 assert.equal(sent.length,2);
 assert.deepEqual(sent[0],sent[1]);
 assert.equal(sent[0].batches[0].courseId,courseId);
 assert.equal(sent[0].actorId,'T001');
 assert.deepEqual(sent[0].batches[0].ids,['S001']);
 assert.deepEqual(await redis(['MGET','wallet:units:T001','wallet:units:S001']),['87500','12500']);
 const entries=(await redis(['LRANGE','account:ledger:T001',0,-1])).map(row=>JSON.parse(row));
 assert.deepEqual(entries.map(e=>e.kind).sort(),['initialize','transfer-out']);
 assert.equal(await redis(['LLEN','account:ledger:S001']),1);
}

test('school OIDC controls campus and teaching access across tabs, devices and roster changes',
 {timeout:240000},async t=>{
 const cleanup=[];
 t.after(async()=>{for(const close of cleanup)await close()});
 const {site,idp,origin,pin,disable,courses,restartOffline,suspend,redis}=await school({after:fn=>cleanup.unshift(fn)});
 assert.equal((await fetch(origin+'/readyz')).status,200);
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL,
  args:['--ignore-certificate-errors-spki-list='+pin]});
 cleanup.unshift(()=>browser.close());
 const errors=[];
 async function device(width=1280){
  const context=await browser.newContext({viewport:{width,height:860},serviceWorkers:'block'});
  context.setDefaultTimeout(20000);
  await context.route('**/*',route=>{
   const url=new URL(route.request().url());
   if([origin,idp.config.SCHOOL_OIDC_ISSUER].includes(url.origin))return route.continue();
   errors.push('Unexpected outbound request');
   return route.abort();
  });
  context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
  context.on('request',request=>{
   if(/^\/api\/(teaching\/v1\/|account-credits|skill-gateway|school\/logout)/.test(new URL(request.url()).pathname)
    &&!request.headers()['x-school-session'])errors.push('Missing school session binding');
  });
  const page=await context.newPage();
  await page.goto(origin);
  await anonymous(page);
  return page;
 }
 async function anonymous(page){
  await entry(page).waitFor();
  await page.locator('.auth-screen').getByText('请使用学校统一身份认证登录。',{exact:true}).waitFor();
  assert.equal(await page.locator('.menu-scroll,.assignment-table,.identity-chip,input[type="password"]').count(),0);
 }
 async function failure(page,reason){
  await page.waitForURL(url=>url.origin===origin&&url.searchParams.get('schoolError')===reason);
  await anonymous(page);
  await page.getByRole('status').filter({hasText:reason==='denied'?'学校未授予教学访问权限':'学校登录服务暂时不可用'}).waitFor();
 }
 async function login(page,id,expectedCourses){
  await entry(page).click();
  if(!expectedCourses){
   await idp.signIn(page,id);
   await failure(page,'denied');
   return;
  }
  const [response]=await Promise.all([
   page.waitForResponse(r=>r.url()===origin+'/api/teaching/v1/me?workspace=upstream'&&r.ok()),
   idp.signIn(page,id)
  ]);
  const me=await response.json();
  assert.equal(me.userId,id);
  assert.deepEqual(me.courses.map(c=>c.id).sort(),[...expectedCourses].sort());
  if(id==='A001'){
   assert.ok(me.permissions.includes('experiments:manage'));
   await page.locator('.identity-chip').filter({hasText:id}).waitFor();
  }else await campus(page,id);
 }
 async function campus(page,id){
  await page.goto(route(origin,id,'作业与测验'));
  await page.locator('.assignment-workspace').waitFor();
  await page.locator('.identity-chip').filter({hasText:id}).waitFor({state:'attached'});
  assert.equal(await page.locator('nav[aria-label="'+roleOf(id)+'导航"]').count(),1);
 }
 async function logout(page,all=false){
  if(all){
   // The upstream account menu only signs out the current device. Exercise
   // the original all-device endpoint without adding a UI-only control.
   assert.equal(await page.evaluate(async()=>{
    const {sessionTag}=await (await fetch('/api/school/session',{cache:'no-store'})).json();
    return (await fetch('/api/school/logout-all',{method:'POST',headers:{'X-School-Session':sessionTag}})).status;
   }),204);
   await page.reload();
  }else{
   const [response]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+'/api/school/logout'),
    button(page,'退出登录').click()
   ]);
   assert.equal(response.status(),204);
  }
  await anonymous(page);
 }
 let completed=false;
 cleanup.unshift(async()=>{
  if(!completed)for(const context of browser.contexts())for(const page of context.pages()){
   if(!page.isClosed()&&new URL(page.url()).origin===origin)
    t.diagnostic((await page.locator('body').innerText({timeout:1000}).catch(()=>'')).slice(-480));
  }
  if(errors.length)t.diagnostic(JSON.stringify(errors));
 });
 const teacher=await device();
 await entry(teacher).click();
 await button(teacher,'拒绝授权').click();
 await failure(teacher,'denied');
 await login(teacher,'UNLISTED');
 await login(teacher,'T001',courses);
 await campusCredits(teacher,origin,courses,redis,login,logout);
 await campus(teacher,'T001');
 await button(teacher,'＋ 发布作业与测验').click();
 const editor=teacher.getByRole('dialog',{name:'发布作业与测验'});
 await editor.getByLabel('作业标题').fill(title);
 await editor.getByRole('checkbox',{name:/人工智能一班/}).check();
 await editor.getByRole('checkbox',{name:/人工智能二班/}).uncheck();
 await button(editor,'＋ 从题库添加题目').click();
 const picker=editor.getByRole('dialog',{name:'选择作业题目'});
 await picker.getByRole('checkbox',{name:/判断模型泛化能力/}).check();
 await picker.getByRole('button',{name:/添加所选题目/}).click();
 await button(editor,'发布作业 · 1 个班级').click();
 await editor.waitFor({state:'hidden'});

 const laptop=await device(),phone=await device(390);
 await login(laptop,'S001',[courses[0]]);
 assert.equal(await button(laptop,'课程积分发放').count(),0);
 await login(phone,'S001',[courses[0]]);
 await button(row(phone),'去作答').click();
 await phone.getByRole('radio',{name:'独立测试集'}).check();
 await button(phone,'提交作答').click();
 await button(phone,'确认提交').click();
 await button(phone,'查看提交').waitFor();
 await laptop.reload();
 await button(row(laptop),'查看提交').waitFor();
 await teacher.reload();
 await button(teacher,'教师批阅').click();
 await teacher.getByLabel('教师确认分数',{exact:true}).fill('92.5');
 await teacher.getByLabel('第1题评语',{exact:true}).fill('请说明独立测试集的作用');
 await teacher.getByLabel('评语',{exact:true}).fill('教师已核对');
 await button(teacher,'保存批阅').click();
 await button(teacher,'发布成绩').waitFor();

 async function readWork(page,action){
  await page.reload();
  const [response]=await Promise.all([
   page.waitForResponse(r=>/\/api\/teaching\/v1\/works\/\d+$/.test(new URL(r.url()).pathname)&&r.ok()),
   button(row(page),action).click()
  ]);
  return response.json();
 }
 const saved=await readWork(laptop,'查看提交');
 assert.equal(saved.status,'待发布');
 assert.doesNotMatch(JSON.stringify(saved),/score|awarded|comment|referenceAnswer/);
 teacher.once('dialog',dialog=>dialog.accept());
 await button(teacher,'发布成绩').click();
 await teacher.getByText('成绩已发布',{exact:true}).first().waitFor();
 for(const page of [laptop,phone]){
  const published=await readWork(page,'查看成绩');
  assert.equal(published.id,saved.id);
  assert.equal(published.score,92.5);
  await page.getByText('教师已核对',{exact:true}).waitFor();
  await page.getByText('请说明独立测试集的作用',{exact:true}).waitFor();
  await page.locator('.assessment-score').filter({hasText:'92.5/100'}).waitFor();
  await button(page,'关闭').click();
  await page.locator('.assessment-detail').waitFor({state:'hidden'});
 }

 const secondTab=await laptop.context().newPage();
 await campus(secondTab,'S001');
 await logout(laptop);
 await secondTab.bringToFront();
 await anonymous(secondTab);
 await laptop.reload();
 await anonymous(laptop);
 await phone.goto(origin);
 await campus(phone,'S001');
 await login(laptop,'S003',[courses[1]]);
 // A revoked document cannot adopt another account's replacement cookie.
 await anonymous(secondTab);
 await secondTab.reload();
 await campus(secondTab,'S003');
 assert.equal(await secondTab.getByText(title).count(),0);
 await disable('S003');
 await laptop.reload();
 await anonymous(laptop);
 await secondTab.reload();
 await anonymous(secondTab);
 await login(laptop,'S003');

 await login(laptop,'S001',[courses[0]]);
 await logout(laptop,true);
 await phone.reload();
 await anonymous(phone);
 await teacher.reload();
 await campus(teacher,'T001');
 const admin=await device();
 const emergencyDevice=await device();
 await login(emergencyDevice,'S001',[courses[0]]);
 await login(admin,'A001',courses);
 await logout(admin);
 // Stop the local IdP after its response but before the app exchanges
 // the authorization code. Keep the genuine callback and network error.
 await entry(admin).click();
 site.prependListener('request',req=>{
  if(req.url.startsWith('/api/school/callback?'))void idp.stop();
 });
 await idp.signIn(admin,'A001');
 await failure(admin,'unavailable');
 await restartOffline();
 assert.equal((await fetch(origin+'/healthz')).status,200);
 assert.equal((await fetch(origin+'/readyz')).status,503);
 await teacher.reload();
 await campus(teacher,'T001');
 await logout(teacher);
 await suspend();
 await emergencyDevice.reload();
 await anonymous(emergencyDevice);
 assert.deepEqual(errors,[]);
 completed=true;
});
