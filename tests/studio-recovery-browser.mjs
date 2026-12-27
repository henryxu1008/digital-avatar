import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {createServer,preview} from 'vite';
import {legacySeedStore} from './legacy-demo-store.ts';
import {STORE_KEY} from '../src/identity.ts';

// Drop the HTTP reply after settlement. A new page cannot rely on a React ref
// or an in-memory Set to decide which slot was already paid for.
const production=process.argv.includes('--production');
const binding={host:'127.0.0.1',port:4669,strictPort:true};
const vite=production?await preview({preview:binding,build:{outDir:process.env.STUDIO_TEST_DIST||'dist'},logLevel:'error'}):
 await createServer({cacheDir:'node_modules/.vite-studio-recovery',server:{...binding,hmr:false},logLevel:'error',
  resolve:{alias:{'./studio-task-runner':fileURLToPath(new URL('./studio-recovery-gate.tsx',import.meta.url))}}});
let browser;
try{
 if(!production)await vite.listen();
 const origin='http://127.0.0.1:'+vite.httpServer.address().port;
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const store=legacySeedStore(),model=store.models[0];
 Object.assign(model,{name:'fixture',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
 const config={modelId:model.id,model:model.name,revision:1,enabled:true,...model.pointRates};
 const errors=[],requests=[],receipts=new Map(),lookups=[];
 let dropped=false,mode='';
 // Dev uses local credits. Inject the same wallet reconciliation as production
 // at a known React boundary, without sleeping or changing the request timeout.
 const refreshWallet=(balance,suspend)=>page.evaluate(({balance,suspend})=>new Promise(ready=>{
  window.dispatchEvent(new CustomEvent('test-wallet-refresh',{detail:{balance,suspend,ready}}));
 }),{balance,suspend});
 const digest=b=>createHash('sha256').update(JSON.stringify([b.action,b.modelId,b.revision,b.courseId,b.input])).digest('hex');
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>d.accept());
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/api/account-credits'&&req.method()==='GET')
   return route.fulfill({json:{accountId:'S001',balance:100-receipts.size*0.2,pending:false}});
  if(!url.pathname.startsWith('/api/'))return route.continue();
  if(url.pathname!=='/api/skill-gateway'||req.method()!=='POST')return route.abort();
  const b=req.postDataJSON();
  if(b.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[config]}});
  if(b.action==='course-ai-status')return route.fulfill({json:{config}});
  if(b.action==='course-ai-studio-receipt'){
   lookups.push(b);
   const result=receipts.get(b.id);
   if(mode==='pending')return route.fulfill({json:{state:'pending'}});
   if(mode==='mismatch')return route.fulfill({json:{state:'complete',result:{...result,digest:'0'.repeat(64)}}});
   if(result&&result.digest!==b.digest)return route.fulfill({status:409,json:{error:'mismatch'}});
   return route.fulfill({json:result?{state:'complete',result}:{state:'unknown'}});
  }
  if(!['course-ai-quiz','course-ai-studio'].includes(b.action))return route.abort();
  const journal=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).personal.S001.studioTasks
   .find(t=>t.status==='生成中')?.run?.pending,STORE_KEY);
  if(journal?.id!==b.id||journal?.digest!==digest(b))errors.push('missing durable request before generation');
  requests.push(b);
  if(mode==='before'){
   if(!production){
    const persisted=await refreshWallet(99,false);
    if(persisted!==99)errors.push('committed wallet was not persisted before async work resumed');
   }
   return route.abort();
  }
  const input=JSON.parse(b.input),source=input.sources[0],n=receipts.size+1;
  const element={source:source.id,evidence:source.text.slice(0,12)};
  const data=b.action==='course-ai-quiz'?{questions:[{...element,question:'知识应用题 '+n,options:['甲','乙','丙','丁'],correct:0,explanation:'依据原文判断。'}]}:
   {cards:[{...element,heading:'回忆问题 '+n,text:'按原文作答'}]};
  if(!receipts.has(b.id))receipts.set(b.id,{model:model.name,inputTokens:100,outputTokens:50,points:0.2,...model.pointRates,
   text:JSON.stringify(data),digest:digest(b)});
  if(!dropped&&n===2){
   dropped=true;
   if(!production)await refreshWallet(99.6,true);
   return route.abort();
  }
  if(mode==='conflict'){
   await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key));
    state.users.find(u=>u.id==='S001').name='保留并发编辑';
    localStorage.setItem(key,JSON.stringify(state));
   },STORE_KEY);
  }
  return route.fulfill({json:receipts.get(b.id)});
 });
 const stored=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),STORE_KEY);
 await page.goto(origin);
 await page.evaluate(({store,key})=>{localStorage.setItem(key,JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2','S001')},{store,key:STORE_KEY});
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
 const open=async()=>{await page.reload();await page.getByRole('button',{name:'Studio 创作',exact:true}).click()};
 await open();
 await page.getByRole('button',{name:'自测题',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'生成学习资源'});
 await dialog.getByLabel('自定义题量').fill('3');
 await dialog.getByRole('button',{name:'生成',exact:true}).click();
 const row=page.locator('.studio-task-row').filter({hasText:'自测题'}).first();
 const retry=row.getByRole('button',{name:'重试',exact:true});
 await retry.or(page.getByText(/生成记录未保存，请检查本地存储/)).first().waitFor();
 assert.equal(dropped,true);
 assert.equal(requests.length,2);
 assert.equal(receipts.size,2);
 const account=(await stored()).personal.S001;
 if(!production)assert.equal(account.points,99.8,'suspended refresh must not leak into a task save');
 const interrupted=account.studioTasks.find(t=>t.id+'-step-2'===requests[1].id);
 assert.equal(interrupted?.status,'失败','disconnect must be durable even during a wallet refresh');
 assert.equal(interrupted.partialQuiz.length,1);
 assert.equal(interrupted.run.pending.id,requests[1].id);
 assert.equal(interrupted.run.pending.digest,digest(requests[1]));
 assert.equal(interrupted.run.events.at(-1).type,'failed');
 await retry.waitFor();
 await open();
 mode='pending';
 await row.getByRole('button',{name:'重试',exact:true}).click();
 await row.getByText(/上次生成仍在处理/).waitFor();
 mode='mismatch';
 await row.getByRole('button',{name:'重试',exact:true}).click();
 await row.getByText(/生成回执与原任务不匹配/).waitFor();
 assert.equal(requests.length,2,'pending and incorrect receipts cannot start a model call');
 mode='';
 await row.getByRole('button',{name:'重试',exact:true}).click();
 await row.getByText(/已完成/).waitFor();
 assert.equal(receipts.size,3,'recovery must not bill the second question twice');
 assert.equal(requests.length,3);
 assert.deepEqual(lookups.map(r=>[r.id,r.digest]),Array(3).fill([requests[1].id,digest(requests[1])]));
 assert.equal(new Set(requests.map(r=>r.id)).size,3);
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).personal.S001.points===99.4,STORE_KEY);
 const saved=await stored(),task=saved.personal.S001.studioTasks.find(t=>t.id===interrupted.id);
 assert.equal(task?.status,'已完成');
 assert.equal(task.run.events.filter(e=>e.type==='recovered').length,1);
 assert.equal(saved.tokenUsage.filter(t=>t.id.includes(task.id)).length,3);
 const items=saved.personal.S001.learningArtifacts.filter(a=>a.taskId===task.id);
 assert.equal(items.length,1);
 assert.deepEqual(items[0].studio.quiz.map(q=>q.question),['知识应用题 1','知识应用题 2','知识应用题 3']);
 const flash=page.locator('.studio-task-row').filter({hasText:'记忆闪卡'}).first();
 async function generateCard(){
  await page.getByRole('button',{name:'记忆闪卡',exact:true}).click();
  await dialog.getByRole('spinbutton',{name:'闪卡数量',exact:true}).fill('1');
  await dialog.getByRole('button',{name:'生成',exact:true}).click();
 }
 mode='conflict';
 await generateCard();
 await page.getByText(/生成记录未保存，请检查本地存储/).first().waitFor();
 assert.equal((await stored()).personal.S001.studioTasks[0].run.pending.id,requests[3].id);
 mode='';
 await open();
 await flash.getByText(/已完成/).waitFor();
 assert.equal((await stored()).users.find(u=>u.id==='S001').name,'保留并发编辑');
 assert.equal(requests.length,4);
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).personal.S001.points===99.2,STORE_KEY);
 mode='before';
 await generateCard();
 await flash.getByRole('button',{name:'重试',exact:true}).waitFor();
 assert.equal(requests.length,5);
 const before=await stored();
 if(!production)assert.equal(before.personal.S001.points,99,'failure must keep a committed wallet refresh');
 assert.equal(before.personal.S001.studioTasks[0].run.pending.id,requests[4].id);
 await page.evaluate(key=>{
  const state=JSON.parse(localStorage.getItem(key));
  state.personal.S001.studioTasks[0].run.pending.startedAt-=86400001;
  localStorage.setItem(key,JSON.stringify(state));
 },STORE_KEY);
 mode='';
 await open();
 await flash.getByRole('button',{name:'重试',exact:true}).click();
 await flash.getByText(/超出生成回执保留时间/).waitFor();
 assert.equal(requests.length,5,'never re-submit an unknown payment outside receipt retention');
 assert.equal(receipts.size,4);
 await row.locator('summary').click();
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:844});
  if(width===390)await page.getByRole('button',{name:'Studio创作',exact:true}).click();
  const history=row.locator('.studio-run-history ol');
  await history.waitFor();
  assert.equal(await history.locator('li').first().getAttribute('data-event'),'completed');
  assert.equal(await history.evaluate(el=>el.clientWidth>0&&el.scrollWidth<=el.clientWidth),true);
  assert.equal(await row.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
 }
 assert.deepEqual(errors,[]);
 console.log('Studio paid step survives a lost response, page reload and retry');
}finally{await browser?.close();await vite.close()}
