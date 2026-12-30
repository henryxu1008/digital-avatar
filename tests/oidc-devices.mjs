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
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {listenLoopback,schoolProvider,schoolTLS} from './oidc-fixture.mjs';

assert.ok(process.send,'Run tests/oidc-browser.mjs');
const [{dir}]=await once(process,'message');
process.disconnect();
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const heading=(page,name)=>page.getByRole('heading',{name,exact:true});
const entry=page=>page.getByRole('link',{name:'使用学校账号登录',exact:true});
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
 await redis(['SET','wallet:units:T001',100000]);
 return {site,idp,origin,pin,disable,courses,restartOffline,suspend,redis};
}

async function campusCredits(page,origin,courses,redis,login,logout){
 const [courseId]=courses;
 const endpoint=origin+'/api/account-credits',sent=[],statuses=[];
 await page.route(endpoint,async route=>{
  if(route.request().method()!=='POST')return route.continue();
  const command=route.request().postDataJSON();
  sent.push(command);
  if(command.action!=='transfer')return route.continue();
  // First disconnect before dispatch, then drop a committed response.
  if(sent.length>1)statuses.push((await route.fetch()).status());
  return route.abort('failed');
 });
 const dialog=page.getByRole('dialog',{name:'课程积分发放'});
 await page.getByLabel('当前教学班',{exact:true}).selectOption(String(courseId));
 await button(page,'课程积分发放').click();
 await dialog.getByRole('checkbox',{name:'学生甲 · S001'}).check();
 assert.equal(await dialog.getByRole('checkbox').count(),2);
 await dialog.getByLabel('每人积分').fill('1.25');
 await button(dialog,'核对发放').click();
 await dialog.getByText('共 1 人，每人 1.25 积分，合计扣除 1.25 积分',{exact:true}).waitFor();
 await button(dialog,'确认发放').click();
 await button(dialog,'核对回执').click();
 await button(dialog,'按原编号重试').click();
 await dialog.getByText(/连接中断/).waitFor();
 assert.deepEqual(statuses,[200]);
 // A second teacher in the same class must not inherit the unresolved
 // transfer when using this browser. Its owner can resume after a reload.
 await button(dialog,'关闭').click();
 await logout(page);
 await login(page,'T002',[courseId]);
 await button(page,'课程积分发放').click();
 await dialog.getByRole('checkbox',{name:'学生甲 · S001'}).waitFor();
 assert.equal(await button(dialog,'核对回执').count(),0);
 await button(dialog,'关闭').click();
 await logout(page);
 await login(page,'T001',courses);
 await page.reload();
 await page.getByLabel('当前教学班',{exact:true}).selectOption(String(courseId));
 await button(page,'课程积分发放').click();
 await button(dialog,'核对回执').click();
 await dialog.getByText('课程积分发放已确认。',{exact:true}).waitFor();
 await button(dialog,'关闭').click();
 await page.unroute(endpoint);
 assert.deepEqual(sent.map(r=>r.action),['transfer','transfer-status','transfer','transfer-status']);
 assert.equal(new Set(sent.map(r=>r.id)).size,1);
 assert.equal(sent[0].courseId,courseId);
 assert.equal(sent[0].actorId,'T001');
 assert.deepEqual(sent[0].ids,['S001']);
 assert.deepEqual(await redis(['MGET','wallet:units:T001','wallet:units:S001']),['87500','12500']);
 assert.equal(await redis(['LLEN','account:ledger:T001']),1);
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
  assert.ok(await heading(page,'校园统一登录').isVisible());
  assert.equal(await page.locator('.campus,.rt-top,.assignment-table').count(),0);
 }
 async function failure(page,reason){
  await page.waitForURL(url=>url.origin===origin&&url.searchParams.get('schoolError')===reason);
  await anonymous(page);
  await page.getByRole('alert').filter({hasText:reason==='denied'?'学校未授予教学访问权限':'学校登录服务暂时不可用'}).waitFor();
 }
 async function login(page,id,expectedCourses){
  await entry(page).click();
  if(!expectedCourses){
   await idp.signIn(page,id);
   await failure(page,'denied');
   return;
  }
  const [response]=await Promise.all([
   page.waitForResponse(r=>r.url()===origin+'/api/teaching/v1/me'&&r.ok()),
   idp.signIn(page,id)
  ]);
  const me=await response.json();
  assert.equal(me.userId,id);
  assert.deepEqual(me.courses.map(c=>c.id).sort(),[...expectedCourses].sort());
  if(id==='A001'){
   await page.locator('.rt-top').filter({hasText:id}).waitFor();
   await page.waitForURL(url=>url.pathname.endsWith('/experiments'));
  }else await campus(page,id);
 }
 async function campus(page,id){
  await heading(page,'作业与测验').waitFor();
  await page.locator('.campus .top-right').filter({hasText:id}).waitFor();
  assert.equal(new URL(page.url()).pathname,id.startsWith('T')?'/teacher/assignments':'/student/assignments');
 }
 async function logout(page,all=false){
  if(all)page.once('dialog',dialog=>dialog.accept());
  const [response]=await Promise.all([
   page.waitForResponse(r=>r.url()===origin+'/api/school/logout'+(all?'-all':'')),
   button(page,all?'退出全部设备':'退出本设备').click()
  ]);
  assert.equal(response.status(),204);
  await anonymous(page);
  await page.getByText('已退出本站，学校账号可能仍保持登录。',{exact:true}).waitFor();
 }

 const teacher=await device();
 await entry(teacher).click();
 await button(teacher,'拒绝授权').click();
 await failure(teacher,'denied');
 await login(teacher,'UNLISTED');
 await login(teacher,'T001',courses);
 await campusCredits(teacher,origin,courses,redis,login,logout);
 await teacher.goto(origin+'/teaching');
 await heading(teacher,'作业列表').waitFor();
 await button(teacher,'布置作业').click();
 await teacher.getByLabel('作业标题',{exact:true}).fill(title);
 await teacher.getByLabel('第 1 题来源',{exact:true}).selectOption({label:'题库 · 判断模型泛化能力应优先使用哪类数据？'});
 await button(teacher,'发布作业').click();
 await teacher.getByText('布置作业已确认。',{exact:true}).waitFor();

 const laptop=await device(),phone=await device(390);
 await login(laptop,'S001',[courses[0]]);
 assert.equal(await button(laptop,'课程积分发放').count(),0);
 await login(phone,'S001',[courses[0]]);
 await button(row(phone),'去作答').click();
 await phone.getByRole('radio',{name:'独立测试集',exact:true}).check();
 await button(phone,'提交作业').click();
 await phone.getByText('提交作业已确认。',{exact:true}).waitFor();
 await laptop.reload();
 await button(row(laptop),'查看提交').waitFor();
 await teacher.goto(origin);
 await button(row(teacher).filter({hasText:'S001'}),'教师批阅').click();
 await teacher.getByLabel('第 1 题得分',{exact:true}).fill('92.5');
 await teacher.getByLabel('第 1 题评语',{exact:true}).fill('请说明独立测试集的作用');
 await teacher.getByLabel('总评',{exact:true}).fill('教师已核对');
 await button(teacher,'保存批阅').click();
 await teacher.getByText('保存批阅已确认。',{exact:true}).waitFor();

 async function readWork(page,action){
  await page.goto(origin);
  const [response]=await Promise.all([
   page.waitForResponse(r=>/\/api\/teaching\/v1\/works\/\d+$/.test(r.url())&&r.ok()),
   button(row(page),action).click()
  ]);
  return response.json();
 }
 const saved=await readWork(laptop,'查看提交');
 assert.equal(saved.status,'待发布');
 assert.doesNotMatch(JSON.stringify(saved),/score|awarded|comment|referenceAnswer/);
 teacher.once('dialog',dialog=>dialog.accept());
 await button(teacher,'发布成绩').click();
 await teacher.getByText('发布成绩已确认。',{exact:true}).waitFor();
 for(const page of [laptop,phone]){
  const published=await readWork(page,'查看成绩');
  assert.equal(published.id,saved.id);
  assert.equal(published.score,92.5);
  await page.getByText('总分 92.5 / 100',{exact:true}).waitFor();
  await page.getByText(/评语.*请说明独立测试集的作用/).waitFor();
 }

 const secondTab=await laptop.context().newPage();
 await secondTab.goto(origin+'/teaching');
 await secondTab.locator('.rt-top').filter({hasText:'S001'}).waitFor();
 await logout(laptop);
 await anonymous(secondTab);
 await laptop.reload();
 await anonymous(laptop);
 await phone.goto(origin);
 await campus(phone,'S001');
 await login(laptop,'S003',[courses[1]]);
 await secondTab.locator('.rt-top').filter({hasText:'S003'}).waitFor();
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
});
