import {fork} from 'node:child_process';
import {createServer as http} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import getPort from 'get-port';
import {createServer,preview} from 'vite';
import {chromium} from 'playwright';
import {GenericContainer,Wait} from 'testcontainers';
import {teachingTestServer} from './teaching-test-server.mjs';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {walletClient} from '../server/wallet-transactions.mjs';
import {initializeScript} from '../server/wallet-scripts.mjs';
import {studioReport} from '../server/teaching/studio-report.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {readPersistedStore,waitForStored,seedPersistedStore} from './persisted-store.mjs';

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
 const allowMap=Promise.withResolvers(),startDeck=Promise.withResolvers();
 let deckId,splitReceipt=false;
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
   if(input.outlineVersion===2){
    const source=input.sources.find(s=>s.text.trim().length>12);
    const outline=['课程目标','主要概念','应用场景'].map((heading,i)=>({
     id:'K'+(i+1),parent:[null,'K1','K2'][i],heading,text:'复习'+heading,
     source:source.id,evidence:source.text.slice(0,48)
    }));
    const nodes=outline.map(({id,heading,text})=>({topic:id,heading,text}));
    const slides=['objective','concept','example','summary'].map((type,i)=>({
     topic:['K1','K2','K3','K1'][i],heading:['学习目标','核心概念','课堂例子','总结'][i],type,
     bullets:['结合原文复习课程内容']
    }));
    if(input.kind==='思维导图')await allowMap.promise;
    else await startDeck.promise;
    const content=JSON.stringify(input.kind==='思维导图'?{outline,nodes}:{slides});
    res.end(JSON.stringify({choices:[{message:{content}}],usage:{prompt_tokens:100,completion_tokens:50}}));
    return;
   }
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
 // P1 wallet admission checks both the Redis balance and its PostgreSQL
 // journal head. Seed the disposable fixture via the real initialization
 // transaction instead of creating an unjournaled wallet.
 const wallet=walletClient({pool,issuer:env.SKILL_SESSION_ISSUER,redis:command});
 const opening={id:'initialize:S001',actor:'A001',accountId:'S001',units:1000000,kind:'initialize',time:new Date().toISOString()};
 assert.equal(await wallet(['EVAL',initializeScript,6,'wallet:units:S001','skill:hold:S001','skill:usage:S001',
  'voice:usage:S001','payment:ledger:S001','account:ledger:S001',opening.units,JSON.stringify(opening)]),1);
 const production=process.argv.includes('--production');
 const binding={host:'127.0.0.1',port:await getPort({host:'127.0.0.1'}),strictPort:true};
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
   if(body.op==='submit'&&body.plan?.kind==='课件PPT'){
    deckId=body.id;
    // Lose the HTTP acknowledgement after the real database transaction.
    return route.fulfill({status:503,json:{error:'提交回包中断'}});
   }
   if(deckId&&body.id===deckId&&body.op==='read'){
    startDeck.resolve();
    if(json.state==='completed'){
     // SSE can advance past the receipt before the archive commit. Exercise
     // that ordering deterministically with the worker's actual response.
     assert.equal(body.from,0);
     const frame=(event,data)=>'event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n';
     splitReceipt=true;
     return route.fulfill({contentType:'text/event-stream',body:
      frame('progress',{...json,from:0,state:'running',events:json.events.slice(0,-1)})+
      frame('done',{...json,from:1,steps:[]})});
    }
   }
   if(body.action==='course-ai-studio-batch'&&calls.length===4&&commands.includes('resume')&&json.steps?.length===1)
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
  page.setDefaultNavigationTimeout(120000);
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
 await waitForStored(page,s=>s.personal.S001.studioTasks?.some(t=>t.run?.queued));
 await page.close();
 allowAnswer.resolve();
 await timeout(firstSettled.promise,20000,'first payment was never committed').catch(async error=>{
  console.error('Studio fixture dispatch state',{calls:calls.length,commands,errors,jobs:(await pool.query("SELECT state,data->>'error' error,data->'events' events FROM teaching.studio_batches")).rows,report:await studioReport(pool,env.SKILL_SESSION_ISSUER)});
  throw error;
 });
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
 await details.getByRole('button',{name:'翻开答案',exact:true}).click();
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
 const saved=await waitForStored(restored,s=>s.personal.S001.points===99.6);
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
 const failed=await readPersistedStore(restored),interrupted=failed.personal.S001.studioTasks[0];
 assert.ok(interrupted.run.failedAttempt,'missing failed server generation');
 interrupted.status='生成中';
 await seedPersistedStore(restored,failed);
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
 await waitForStored(again,s=>s.personal.S001.points===99.4);
 await rejected.locator('.studio-run-history summary').click();
 const checks=rejected.locator('.studio-quality');
 assert.match(await checks.innerText(),/独立语义复核.*0\/1/);
 assert.match(await checks.innerText(),/独立复核未完成，请人工检查/);
 assert.doesNotMatch(await checks.innerText(),/未检出常见问题|原文内容|estimated_usd/);
 assert.equal((await readPersistedStore(again)).personal.S001.learningArtifacts[0].studio.cards[0].review,'unavailable');
 assert.equal(commands.filter(op=>op==='resume').length,1);
 assert.equal(commands.filter(op=>op==='submit').length,2);
 assert.equal(calls.length,4);
 assert.equal(await command(['LLEN','skill:usage:S001']),3);
 const complete=await report();
 assert.deepEqual([complete.attempts,complete.confirmed_items,complete.rejected,complete.local_calls],[4,3,1,4]);
 assert.equal(complete.estimated_usd,null);
 assert.deepEqual(errors,[]);
 console.log('Studio resumed a rejected task only after the user retried.');

 // One document is one queue step irrespective of its number of nodes or
 // pages. No browser or progress subscriber is present for the map commit.
 const button=(page,name)=>page.getByRole('button',{name,exact:true});
 async function generate(page,kind){
  await button(page.locator('.wb-studio'),kind).click();
  const dialog=page.getByRole('dialog',{name:'生成学习资源'});
  await button(dialog,'生成').click();
 }
 await generate(again,'思维导图');
 const beforeClose=await waitForStored(again,s=>s.personal.S001.studioTasks.some(t=>t.kind==='思维导图'&&t.run?.queued));
 const map=beforeClose.personal.S001.studioTasks.find(t=>t.kind==='思维导图'&&t.run?.queued);
 assert.ok(map.pendingOutline?.sourceDigest);
 assert.equal(map.run.backend,'queue');
 await again.close();
 allowMap.resolve();
 const deadline=Date.now()+30000;
 for(;;){
  const {rows:[job]}=await pool.query('SELECT state,output FROM teaching.studio_batches WHERE task_id=$1',[map.id]);
  if(job.state==='completed'){
   assert.equal(job.output.nodes.length,3);
   break;
  }
  assert.ok(job.state!=='failed'&&Date.now()<deadline,JSON.stringify({job,errors}));
  await delay(200);
 }
 const reopened=await open();
 const rowFor=kind=>reopened.locator('.studio-task-row').filter({hasText:kind}).first();
 await rowFor('思维导图').getByText(/已完成/).first().waitFor();
 assert.ok(commands.includes('restore'));
 const savedMap=(await readPersistedStore(reopened)).personal.S001.learningArtifacts.find(a=>a.taskId===map.id);
 assert.equal(savedMap.studio.sourceDigest,map.pendingOutline.sourceDigest);
 assert.deepEqual(savedMap.studio.cards.map(c=>c.parent),[null,0,1]);
 await generate(reopened,'课件PPT');
 await rowFor('课件PPT').getByText(/已完成/).first().waitFor();
 const after=await waitForStored(reopened,s=>s.personal.S001.points===99&&s.personal.S001.learningArtifacts.some(a=>a.taskId===deckId));
 assert.ok(splitReceipt);
 assert.equal(calls.length,6);
 assert.deepEqual(calls[5].outline,savedMap.studio.outline);
 assert.equal(calls[5].coverage,undefined);
 for(const id of [map.id,deckId]){
  const finished=after.personal.S001.studioTasks.find(t=>t.id===id);
  assert.equal(finished.status,'已完成');
  assert.equal(finished.pendingOutline,undefined);
  assert.equal(finished.artifactId,id);
  assert.equal(after.personal.S001.learningArtifacts.filter(a=>a.taskId===id).length,1);
  assert.equal(after.tokenUsage.filter(t=>t.id==='studio-cards-'+id).length,1);
 }
 assert.equal(after.personal.S001.learningArtifacts.find(a=>a.taskId===deckId).studio.slides.length,4);
 assert.equal(commands.filter(op=>op==='submit').length,4);
 assert.equal(commands.filter(op=>op==='resume').length,1);
 assert.equal(await command(['LLEN','skill:usage:S001']),5);
 assert.equal(await command(['GET','wallet:units:S001']),'990000');
 assert.deepEqual(errors,[]);
 console.log('Studio archived a map offline and reused its outline for slides despite a lost reply and split SSE receipt.');
}finally{
 await stop();
 for(const close of cleanup.reverse())await close();
}
