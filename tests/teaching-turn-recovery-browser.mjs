import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer,preview} from 'vite';
import {chromium} from 'playwright';
import {seedStore,STORE_KEY} from '../src/identity.ts';
import {teachingRequestKey} from '../src/teaching-turn-recovery.ts';
import {readPersistedStore,editPersistedStore,waitForStored} from './persisted-store.mjs';

// The transport below records the gateway's settlement independently of
// delivery. No provider, remote gateway or real account is used.
// Pass --production after a non-static npm run build to exercise the shared
// account path. Dev mode checks the demo ledger using the same interactions.
const production=process.argv.includes('--production');
const binding={host:'127.0.0.1',port:4593,strictPort:true};
const server=production?await preview({preview:binding,logLevel:'error'}):
 await createServer({server:{...binding,hmr:false},logLevel:'error'});
let browser;
try{
 if(!production)await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const s=seedStore(),model=s.models[0];
 Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 s.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
 const requests=[],lookups=[],errors=[],receipts=new Map(),journalKey=teachingRequestKey('T001',1);
 let failure='',processing=false;
 const digest=b=>createHash('sha256').update(JSON.stringify([b.action,b.modelId,b.revision,b.courseId,b.input])).digest('hex');
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>d.accept());
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/api/account-credits'&&req.method()==='GET')
   return route.fulfill({json:{accountId:'T001',balance:1000-receipts.size*0.2,pending:false}});
  if(url.pathname.startsWith('/api/')&&url.pathname!=='/api/skill-gateway')return route.abort();
  if(req.method()==='GET')return route.continue();
  if(url.pathname!=='/api/skill-gateway')return route.abort();
  const b=req.postDataJSON();
  if(b.action==='course-ai-status')return route.fulfill({json:{config:{modelId:model.id,model:model.name,revision:1,enabled:true,inputRate:'1',outputRate:'2'}}});
  if(b.action==='course-ai-teaching-receipt'){
   lookups.push(b);
   const result=receipts.get(b.id);
   if(result&&b.digest!==result.digest)return route.fulfill({status:409,json:{error:'request mismatch'}});
   return route.fulfill({json:processing?{state:'pending'}:result?{state:'complete',result}:{state:'unknown'}});
  }
  if(b.action!=='course-ai-teaching')return route.abort();
  const savedId=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)||'null')?.id,journalKey);
  if(savedId!==b.id)errors.push('request sent before its ID was durable');
  requests.push(b);
  if(failure==='before')return route.abort();
  if(!receipts.has(b.id))receipts.set(b.id,{model:model.name,inputTokens:100,outputTokens:50,points:0.2,
   text:JSON.stringify({answer:'模拟教学回答第'+(receipts.size+1)+'条',sources:[]}),digest:digest(b)});
  if(failure==='after')return route.abort();
  if(failure==='conflict')await editPersistedStore(page,s=>{s.users.find(u=>u.id==='S001').name='保留另一页面的修改'});
  return route.fulfill({json:receipts.get(b.id)});
 });
 await page.goto(origin);
 await page.evaluate(({s,key})=>{localStorage.setItem(key,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},{s,key:STORE_KEY});
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('学情分析'));await page.reload();
 await page.getByRole('button',{name:'班级学习情况',exact:true}).click();
 const classRow=page.getByRole('row').filter({hasText:s.classes.find(c=>c.id===s.courses.find(c=>c.id===1).classId).name});
 await classRow.getByRole('button',{name:'班级明细',exact:true}).click();
 await page.getByRole('button',{name:/打开 AI 学情分析/}).click();
 const wb=page.locator('.teach-workspace'),input=wb.getByLabel('教学问题');
 const button=name=>wb.getByRole('button',{name,exact:true});
 const send=()=>button('发送').click(),recover=()=>button('核对上次请求').click();
 const stored=()=>readPersistedStore(page);
 const synced=n=>waitForStored(page,current=>current.personal.T001.points===s.personal.T001.points-n*0.2);
 const feedback=pattern=>wb.locator('.teach-feedback').filter({hasText:pattern}).waitFor();
 const answer=n=>wb.locator('.teach-answer').filter({hasText:'模拟教学回答第'+n+'条'}).waitFor();
 // The handoff populates the textarea in a React effect after it mounts.
 await page.waitForFunction(()=>document.querySelector('.teach-workspace textarea[aria-label="教学问题"]')?.value.includes('匿名课程学情数据：'));
 assert.match(await input.inputValue(),/匿名课程学情数据/);
 await input.fill('');await input.fill('近七天有六人提问，怎样改进课堂？');await send();
 await feedback(/已保存到课程对话/);
 if(production)await synced(1);
 let saved=await stored();
 assert.equal(saved.personal.T001.points,s.personal.T001.points-0.2);
 assert.equal(await wb.locator('.teach-answer').filter({hasText:'模拟教学回答第1条'}).count(),1,'a settled manual question must be visible');
 assert.equal(saved.teachingUsage[0].id,requests[0].id);
 await page.reload();await answer(1);

 // The first response disappears after settlement. Even after a reload,
 // read back the receipt, never regenerate the answer.
 failure='after';await input.fill('这项安排还有哪些替代方式？');await send();await feedback(/连接中断/);
 await page.reload();await input.waitFor();failure='';
 if(production){
  await synced(2);
  assert.equal((await stored()).teachingUsage.length,1,'the shared balance already includes the lost response');
 }
 processing=true;await recover();await feedback(/处理中/);assert.equal(requests.length,2);
 processing=false;await recover();await answer(2);
 assert.equal(requests.length,2);assert.equal(lookups.at(-1).id,requests[1].id);
 assert.equal(lookups.at(-1).digest,digest(requests[1]));
 saved=await stored();assert.equal(saved.teachingUsage.length,2);assert.equal(saved.teachingUsage[0].id,requests[1].id);
 assert.equal(saved.personal.T001.points,s.personal.T001.points-0.4);

 // No receipt was created. Only the identical, explicitly confirmed retry
 // may use the original request and body.
 failure='before';await input.fill('还可以怎样改进？');await send();await feedback(/连接中断/);failure='';
 await send();await answer(3);if(production)await synced(3);
 assert.equal(requests.length,4);assert.equal(requests[2].id,requests[3].id);
 assert.equal(requests[2].input,requests[3].input);
 assert.equal(lookups.at(-1).id,requests[2].id);

 // A competing write prevents local persistence after a successful reply.
 // Recover against the new store and retain that other writer's update.
 failure='conflict';await input.fill('还可以怎样改进？');await send();await feedback(/其他页面|其他标签页/);
 assert.notEqual(requests[4].id,requests[3].id,'a new turn after a successful save must use a fresh ID');
 assert.equal((await stored()).teachingUsage.length,3);
 failure='';await page.reload();if(production)await synced(4);await recover();await answer(4);saved=await stored();
 assert.equal(saved.users.find(u=>u.id==='S001').name,'保留另一页面的修改');
 assert.equal(requests.length,5);assert.equal(receipts.size,4);
 assert.equal(saved.teachingUsage.length,4);assert.equal(saved.personal.T001.points,s.personal.T001.points-0.8);
 assert.deepEqual(new Set(saved.teachingUsage.map(t=>t.id)),new Set(receipts.keys()));
 assert.equal(await button('核对上次请求').count(),0);

 // A successful retry with a lost response invalidates the earlier "unknown"
 // check. Clearing the unconfirmed request must not be possible.
 failure='before';await input.fill('另一次重试');await send();await feedback(/连接中断/);
 await recover();await feedback(/暂未查到/);await button('清除已核对记录').waitFor();
 failure='after';await send();await feedback(/连接中断/);
 assert.equal(requests[5].id,requests[6].id);
 assert.equal(await button('清除已核对记录').count(),0);
 await recover();await answer(5);if(production)await synced(5);assert.equal(requests.length,7);

 // Refuse the external handoff when the browser cannot preserve an ID.
 await page.evaluate(key=>{
  const put=Storage.prototype.setItem;
  Storage.prototype.setItem=function(k,v){if(k===key)throw Error('模拟请求记录写入失败');return put.call(this,k,v)};
 },journalKey);
 failure='';await input.fill('模拟存储不足');await send();await feedback(/模拟请求记录写入失败/);
 assert.equal(requests.length,7);assert.equal((await stored()).teachingUsage.length,5);
 assert.equal(await input.inputValue(),'模拟存储不足');assert.deepEqual(errors,[]);
 console.log(production?'Shared wallet':'Demo wallet','manual study turn, lost response, reload, pending, same-ID retry and local write conflict passed');
}finally{await browser?.close();await server.close()}
