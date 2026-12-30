import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {chromium} from 'playwright';
import {createServer as createVite} from 'vite';
import {initializePilotDatabase,verifyPilotDatabase} from '../server/pilot-isolation.mjs';
import {schoolLogin} from '../server/school-login.mjs';
import {authenticate} from '../server/skill-gateway.mjs';
import {migrate} from '../server/teaching/db.ts';
import {teachingHttp} from '../server/teaching/http.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {web} from './deployment-fixture.mjs';
import {listenLoopback,schoolCertificate,schoolTLS} from './oidc-fixture.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {openClassroom} from './teaching-test-server.mjs';

// Only session issuance is synthetic. The two browser contexts use separate
// cookies, the school middleware, the web role and real PostgreSQL notifications.
for(const feature of ['我的分身','资源与挂载','会话与智能体'])
test('operator signout clears two stationary browser sessions before their next heartbeat · '+feature,{timeout:240000},async t=>{
 const cleanup=[],scope={after:close=>cleanup.unshift(close)};
 t.after(async()=>{for(const close of cleanup)await close()});
 const dir=await mkdtemp(join(tmpdir(),'school-revocation-'));
 scope.after(()=>rm(dir,{recursive:true,force:true}));
 await schoolCertificate(dir);
 const {tls,pin}=await schoolTLS(dir);
 const {pool,connectionString}=await teachingDatabase(scope);
 const site=createServer(tls),origin='https://127.0.0.1:'+await listenLoopback(scope,site);
 const roster=teachingSnapshot(),teacher=roster.accounts.find(a=>a.id==='T001');
 teacher.oidcSubject=randomUUID();
 const env={...web,PLATFORM_ORIGIN:origin,SKILL_ALLOWED_ORIGIN:origin,SKILL_SESSION_ISSUER:roster.iss,
  TEACHING_DATABASE_URL:connectionString,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'classroom',
  PILOT_BINDING_KEY:randomUUID(),SCHOOL_OIDC_ISSUER:origin+'/fixture',
  SCHOOL_OIDC_CLIENT_ID:'classroom',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};
 await migrate(pool);
 await initializePilotDatabase(env,pool);
 await replaceRoster(pool,roster);
 const runtime=await pilotRuntime(pool,connectionString);
 const teaching=teachingHttp(runtime,origin,req=>authenticate(req,env),undefined,undefined,
  client=>verifyPilotDatabase(env,client));
 scope.after(()=>teaching.close());
 const school=schoolLogin(env,()=>assert.fail('unexpected identity exchange'),async()=>teaching.accountingPool());
 scope.after(()=>school.close());
 // Use the same loopback TLS listener for Vite's client socket, without
 // watching the shared workspace or opening another development port.
 const vite=await createVite({envDir:dir,cacheDir:join(dir,'vite'),logLevel:'error',
  server:{middlewareMode:true,watch:null,hmr:{server:site,protocol:'wss',clientPort:site.address().port}},
  optimizeDeps:{entries:['!index.html','src/remote-teaching/App.tsx']},
  plugins:[{name:'school-entry',transformIndexHtml:()=>[{tag:'meta',attrs:{name:'school-login',content:'oidc'}}]}]});
 scope.after(()=>vite.close());
 await vite.transformRequest('/src/remote-teaching/App.tsx');
 await vite.waitForRequestsIdle();
 const errors=[],waiting=new Set();
 function json(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json'});
  res.end(JSON.stringify(data));
 }
 site.on('request',(req,res)=>{
  const url=new URL(req.url,origin);
  if(!url.pathname.startsWith('/api/'))return vite.middlewares(req,res);
  if(url.pathname==='/api/school/changes'){
   waiting.add(res);
   res.once('close',()=>waiting.delete(res));
  }
  void school.handle(req,res,url,json,()=>teaching.handle(req,res)).catch(error=>{
   errors.push(error.status??500);
   if(!res.destroyed)json(res,error.status??500,{});
  });
 });
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL,
  args:['--ignore-certificate-errors-spki-list='+pin]});
 scope.after(()=>browser.close());
 async function device(width){
  const context=await browser.newContext({viewport:{width,height:860},serviceWorkers:'block'});
  const {sessionId}=await createSchoolSession(teaching.accountingPool(),roster.iss,teacher.oidcSubject,600);
  await context.addCookies([{url:origin,name:'__Host-school-session',value:sessionId,secure:true,httpOnly:true,sameSite:'Lax'}]);
  await context.route('**/*',route=>{
   if(new URL(route.request().url()).origin===origin)return route.continue();
   errors.push('unexpected outbound request');
   return route.abort();
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  const path='/api/school/changes';
  const opened=page.waitForRequest(origin+path);
  await openClassroom(page,origin);
  await opened;
  assert.equal(await page.locator('[data-teaching-board]').count(),1);
  return page;
 }
 const pages=await Promise.all([device(1280),device(390)]);
 const avatarName='私人记录-'+randomUUID();
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const avatars=page=>page.getByRole('dialog',{name:feature,exact:true});
 const [desktop,mobile]=pages;
 const waitForAvatar=async page=>{
  const row=avatars(page).getByRole('heading',{name:avatarName,exact:true});
  const error=avatars(page).getByRole('alert').first();
  await row.or(error).first().waitFor();
  assert.equal(await row.isVisible(),true,await error.allTextContents().then(messages=>messages.join(' ')));
 };
 // Leave both the collection and an open editor on screen during signout.
 const resource=feature==='资源与挂载';
 const label=resource?'资源标题':'分身名称';
 await button(desktop,feature).click();
 if(feature==='会话与智能体'){
  await button(avatars(desktop),'新建会话').click();
  await avatars(desktop).getByLabel('会话名称').fill(avatarName);
  await button(avatars(desktop),'创建会话').click();
  await waitForAvatar(desktop);
  await button(mobile,feature).click();
  await avatars(mobile).getByText(avatarName,{exact:true}).click();
  await waitForAvatar(mobile);
  await avatars(mobile).getByLabel('消息内容').fill(avatarName+' 草稿');
 }else{
 await button(avatars(desktop),resource?'新建资源':'新建分身').click();
 if(resource){
  await avatars(desktop).getByLabel('资源类型',{exact:true}).selectOption('note');
  await avatars(desktop).getByLabel('正文与说明',{exact:true}).fill(avatarName+' 原始笔记');
 }
 await avatars(desktop).getByLabel(label,{exact:true}).fill(avatarName);
 await button(avatars(desktop),resource?'保存资源':'保存分身').click();
 await waitForAvatar(desktop);
 await button(mobile,feature).click();
 await waitForAvatar(mobile);
 await button(avatars(mobile),'编辑').click();
 assert.equal(await avatars(mobile).getByLabel(label,{exact:true}).inputValue(),avatarName);
 }
 await Promise.all(pages.map(page=>page.evaluate(()=>{
  window.wakeEvents=[];
  for(const name of ['focus','click','online','visibilitychange'])
   window.addEventListener(name,()=>window.wakeEvents.push(name),true);
 })));
 assert.equal(waiting.size,2);
 const start=performance.now();
 const observed=pages.map(async page=>{
  const wake=await page.waitForResponse(origin+'/api/school/changes',{timeout:15000});
  assert.equal(wake.status(),200);
  assert.deepEqual(await wake.json(),{changed:true});
  await page.getByRole('link',{name:'使用学校账号登录',exact:true}).waitFor({timeout:15000});
  assert.equal(await page.locator('[data-teaching-board]').count(),0);
  // Check removal, including hidden nodes and form values left outside the board.
  assert.equal(await page.locator('dialog').count(),0);
  assert.equal(await page.evaluate(name=>document.body.textContent.includes(name)||
   [...document.querySelectorAll('input,textarea')].some(el=>el.value.includes(name)),avatarName),false);
  assert.deepEqual(await page.evaluate(()=>window.wakeEvents),[]);
  return Math.round(performance.now()-start);
 });
 const signout=promisify(execFile)(process.execPath,
  ['--experimental-strip-types','server/teaching/manage.ts','signout',teacher.id],
  {env:{...process.env,...env},windowsHide:true,timeout:15000});
 const [{stdout},...times]=await Promise.all([signout,...observed]);
 assert.deepEqual(JSON.parse(stdout),{revoked:2});
 t.diagnostic('Operator launch to signed-out UI in milliseconds: '+times.join(', '));
 assert.ok(times.every(ms=>ms<15000));
 assert.deepEqual(errors,[]);
});
