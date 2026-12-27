import {fork} from 'node:child_process';
import {createServer as http} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {createServer,preview} from 'vite';
import {chromium} from 'playwright';
import {GenericContainer,Wait} from 'testcontainers';
import {teachingTestServer} from './teaching-test-server.mjs';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {studioReport} from '../server/teaching/studio-report.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';

// Real browser, HTTP, BullMQ, PostgreSQL and Redis. Only inference and the
// REST transport to the disposable Redis instance are provided by this test.
const cleanup=[];
let worker,origin,serverURL;
async function stop(){
 if(worker?.exitCode===null&&worker.signalCode===null){
  const exited=once(worker,'exit');worker.kill();await exited;
 }
}
const timeout=(p,ms,what)=>Promise.race([p,delay(ms,null,{ref:false}).then(()=>assert.fail(what))]);
try{
 const {pool,env,authorization,courseId}=await teachingTestServer({after:fn=>cleanup.push(fn)},{browser:false});
 await migrateStudio(pool);
 const redis=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 cleanup.push(()=>redis.stop());
 async function command(args){
  const {output,exitCode}=await redis.exec(['redis-cli','--json',...args.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 }
 const firstSettled=Promise.withResolvers(),secondSettled=Promise.withResolvers(),allowAnswer=Promise.withResolvers();
 const errors=[],calls=[],commands=[];
 let kills=0,invalidCard=false;
 const transport=http(async(req,res)=>{
  try{
   req.setEncoding('utf8');
   let raw='';for await(const chunk of req)raw+=chunk;
   const body=JSON.parse(raw);
   res.setHeader('content-type','application/json');
   if(req.url==='/redis'){
    const result=await command(body);
    if(body[0]==='EVAL'&&body[1].includes('-- skill-settle')){
     if(!kills){
      kills++;
      // Kill the app *after* Redis committed, before the worker receives
      // the HTTP reply or can checkpoint this item in PostgreSQL.
      await stop();firstSettled.resolve();return;
     }
     secondSettled.resolve();
    }
    res.end(JSON.stringify({result}));return;
   }
   assert.equal(req.url,'/v1/chat/completions');
   const input=JSON.parse(body.messages.at(-1).content);
   calls.push(input);
   await allowAnswer.promise;
   const cards=invalidCard?[]:[{heading:'概念 '+(input.previous.length+1),text:'回忆原文内容',source:input.sources[0].id}];
   res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({cards})}}],usage:{prompt_tokens:100,completion_tokens:50}}));
  }catch(e){errors.push(String(e));res.writeHead(500);res.end()}
 });
 transport.listen(0,'127.0.0.1');await once(transport,'listening');
 cleanup.push(()=>{transport.close();transport.closeAllConnections()});
 const transportOrigin='http://127.0.0.1:'+transport.address().port;
 const config={kind:'local-compatible',endpoint:transportOrigin+'/v1',model:'fixture',
  revision:1,enabled:true,inputRate:'1',outputRate:'2'};
 await command(['SET','course-ai:config:9',JSON.stringify(config)]);
 await command(['SET','wallet:units:S001',1000000]);
 const production=process.argv.includes('--production');
 const binding={host:'127.0.0.1',port:4670,strictPort:true};
 const vite=production?await preview({preview:binding,build:{outDir:process.env.STUDIO_TEST_DIST||'dist'},logLevel:'error'}):
  await createServer({cacheDir:'node_modules/.vite-studio-queue',server:{...binding,hmr:false},logLevel:'error'});
 cleanup.push(()=>vite.close());
 if(!production)await vite.listen();
 origin='http://127.0.0.1:'+vite.httpServer.address().port;
 const start=async()=>{
  worker=fork(new URL('./teaching-http-child.mjs',import.meta.url),[],{execArgv:['--experimental-strip-types']});
  const ready=once(worker,'message');
  worker.send({port:0,env:{...env,STUDIO_BATCH_ENABLED:'true',SKILL_ALLOWED_ORIGIN:origin,
   SKILL_REDIS_URL:transportOrigin+'/redis',SKILL_REDIS_TOKEN:'fixture-only'}});
  serverURL='http://127.0.0.1:'+(await timeout(ready,30000,'production server startup'))[0];
 };
 await start();
 const store=legacySeedStore(),course=store.courses[0];
 assert.equal(course.id,courseId);
 const asset=course.materialAssets[course.materials[0]];
 course.materials=['第一章.pdf'];course.materialAssets={'第一章.pdf':{...asset,originalName:'第一章.pdf'}};
 store.models=[{id:9,provider:'fixture',name:'fixture',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},
  pointRates:{inputRate:'1',outputRate:'2'}}];
 store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{[courseId]:9}};
 const browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 cleanup.push(()=>browser.close());
 const context=await browser.newContext({viewport:{width:1440,height:900}});
 const admitted=Promise.withResolvers();
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(!url.pathname.startsWith('/api/'))return route.continue();
  if(url.pathname==='/api/account-credits'&&req.method()==='GET')
   return route.fulfill({json:{accountId:'S001',balance:100-(await command(['LLEN','skill:usage:S001']))*0.2,pending:false}});
  if(url.pathname!=='/api/skill-gateway'||req.method()!=='POST')return route.abort();
  const body=req.postDataJSON();
  if(body.action==='course-ai-studio-batch')commands.push(body.op);
  try{
   const result=await fetch(serverURL+url.pathname,{method:'POST',headers:{authorization:authorization('S001'),origin,
    'content-type':'application/json'},body:JSON.stringify(body)});
   const json=await result.json();
   if(!result.ok)errors.push(JSON.stringify(json));
   // Exercise the client projection on the single-item retry. The local
   // fixture never invokes a judge. Real verdicts and billing are covered
   // separately at the gateway in studio-review.test.mjs.
   if(body.action==='course-ai-studio-batch'&&commands.includes('resume')&&json.steps?.length===1)
    json.steps[0].review='unavailable';
   await route.fulfill({status:result.status,json});
   if(body.op==='submit')admitted.resolve();
  }catch(e){
   if(!req.frame().page().isClosed())errors.push(e.message);
   await route.abort().catch(()=>{});
  }
 });
 async function open(seed){
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);
  await page.evaluate(({seed,key,session})=>{
   if(seed)localStorage.setItem(key,JSON.stringify(seed));
   sessionStorage.setItem(session,'S001');
  },{seed,key:STORE_KEY,session:SESSION_KEY});
  await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
  await page.reload();
  await page.getByRole('button',{name:'Studio 创作',exact:true}).click();
  return page;
 }
 const page=await open(store);
 await page.getByRole('button',{name:'记忆闪卡',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'生成学习资源'});
 await dialog.getByRole('spinbutton',{name:'闪卡数量',exact:true}).fill('2');
 await dialog.getByRole('button',{name:'生成',exact:true}).click();
 await timeout(admitted.promise,30000,'batch did not enter queue').catch(async e=>{
  console.error(errors,await page.locator('.studio-task-row').allTextContents());throw e;
 });
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).personal.S001.studioTasks.some(t=>t.run?.queued),STORE_KEY);
 await page.close();
 allowAnswer.resolve();
 await timeout(firstSettled.promise,20000,'first payment was never committed');
 await start();
 // The replacement worker must complete without a browser, polling or
 // another submit. Allow the actual BullMQ stall detection interval.
 await timeout(secondSettled.promise,110000,'stalled job did not recover');
 const restored=await open();
 const row=restored.locator('.studio-task-row').filter({hasText:'记忆闪卡'}).first();
 await row.getByText(/已完成/).waitFor();
 await row.locator('summary').click();
 await row.getByText('已找回原回执',{exact:true}).waitFor();
 assert.equal(await row.getByText('结果已保存',{exact:true}).count(),2);
 await row.getByText('教学质量初筛',{exact:true}).waitFor();
 assert.match(await row.locator('.studio-quality').innerText(),/建议复核 1\/2/);
 assert.match(await row.locator('.studio-quality').innerText(),/#2 ↔ #1/);
 assert.doesNotMatch(await row.innerText(),/回忆原文内容|studioInvocation|estimated_usd/);
 const report=async()=>(await studioReport(pool,env.SKILL_SESSION_ISSUER)).rows[0];
 const recovered=await report();
 assert.deepEqual([recovered.attempts,recovered.confirmed_items,recovered.review_suggested],[2,2,1]);
 assert.deepEqual(calls.map(c=>c.previous),[[],['概念 1']]);
 await row.getByRole('button',{name:'查看',exact:true}).click();
 const details=restored.getByRole('dialog',{name:'学习产物详情'});
 const excerpt=details.locator('.flash-evidence blockquote');
 assert.equal(await excerpt.count(),0);
 await details.locator('.flash').click();
 await excerpt.waitFor();
 const quote=await excerpt.textContent();
 assert.ok(quote&&calls[0].sources[0].text.includes(quote));
 await details.getByRole('button',{name:'下一张',exact:true}).click();
 assert.equal(await excerpt.count(),0);
 await details.getByRole('button',{name:'关闭产物',exact:true}).click();
 assert.equal(commands.filter(c=>c==='submit').length,1);
 assert.ok(commands.includes('read'));
 assert.equal(await command(['LLEN','skill:usage:S001']),2);
 assert.equal(await command(['GET','wallet:units:S001']),'996000');
 await restored.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).personal.S001.points===99.6,STORE_KEY);
 const saved=await restored.evaluate(key=>JSON.parse(localStorage.getItem(key)),STORE_KEY);
 const task=saved.personal.S001.studioTasks.find(t=>t.run?.backend==='queue');
 const artifacts=saved.personal.S001.learningArtifacts.filter(a=>a.taskId===task.id);
 assert.equal(artifacts.length,1);
 assert.deepEqual(artifacts[0].studio.cards.map(c=>c.heading),['概念 1','概念 2']);
 assert.equal(saved.personal.S001.points,99.6);
 assert.deepEqual(errors,[]);
 console.log('Studio recovered the paid step after a worker crash and finished while the browser was closed.');

 // A rejected model response must not be retried just because a tab
 // reopens while it is reconciling the failed server view.
 invalidCard=true;
 await restored.getByRole('button',{name:'记忆闪卡',exact:true}).click();
 const nextDialog=restored.getByRole('dialog',{name:'生成学习资源'});
 await nextDialog.getByRole('spinbutton',{name:'闪卡数量',exact:true}).fill('1');
 await nextDialog.getByRole('button',{name:'生成',exact:true}).click();
 await row.getByRole('button',{name:'重试',exact:true}).waitFor();
 assert.equal(calls.length,3);
 assert.equal(await command(['LLEN','skill:usage:S001']),2);
 await restored.evaluate(key=>{
  const store=JSON.parse(localStorage.getItem(key)),task=store.personal.S001.studioTasks[0];
  if(!task.run.failedAttempt)throw Error('missing failed server generation');
  task.status='生成中';
  localStorage.setItem(key,JSON.stringify(store));
 },STORE_KEY);
 invalidCard=false;
 await restored.close();
 const again=await open();
 const rejected=again.locator('.studio-task-row').filter({hasText:'记忆闪卡'}).first();
 const retry=rejected.getByRole('button',{name:'重试',exact:true});
 await retry.waitFor();
 assert.equal(commands.filter(op=>op==='resume').length,0);
 assert.equal(calls.length,3);
 await retry.click();
 await rejected.getByText(/已完成/).waitFor();
 await again.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).personal.S001.points===99.4,STORE_KEY);
 await rejected.locator('.studio-run-history summary').click();
 const checks=rejected.locator('.studio-quality');
 assert.match(await checks.innerText(),/独立语义复核.*0\/1/);
 assert.match(await checks.innerText(),/独立复核未完成，请人工检查/);
 assert.doesNotMatch(await checks.innerText(),/未检出常见问题|原文内容|estimated_usd/);
 assert.equal(await again.evaluate(key=>JSON.parse(localStorage.getItem(key))
  .personal.S001.learningArtifacts[0].studio.cards[0].review,STORE_KEY),'unavailable');
 assert.equal(commands.filter(op=>op==='resume').length,1);
 assert.equal(commands.filter(op=>op==='submit').length,2);
 assert.equal(calls.length,4);
 assert.equal(await command(['LLEN','skill:usage:S001']),3);
 const complete=await report();
 assert.deepEqual([complete.attempts,complete.confirmed_items,complete.rejected,complete.local_calls],[4,3,1,4]);
 assert.equal(complete.estimated_usd,null);
 assert.deepEqual(errors,[]);
 console.log('Studio resumed a rejected task only after the user retried.');
}finally{
 await stop();
 for(const close of cleanup.reverse())await close();
}
