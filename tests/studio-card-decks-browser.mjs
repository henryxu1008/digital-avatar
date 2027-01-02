import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {controlSchool} from '../server/teaching/school-controls.ts';
import {cardDeckFixture,material,kinds} from './studio-card-deck-fixture.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
// Upstream #143 uses the shorter visible name without rewriting the
// canonical kind stored in receipts or the historical cloud library.
const label=kind=>kind==='知识卡片与学习笔记'?'知识卡片':kind;
test('original Studio page creates both card deck types, restores a lost response on a second device, and explicitly creates another',{timeout:240000},async t=>{
 const f=await cardDeckFixture(t);
 const site=await createServer({cacheDir:'node_modules/.vite-school-card-decks',server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const submissions=[],devices=[],errors=[];let drop=false,listUnavailable=false;
 async function device(width=1280){
  const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block',acceptDownloads:true});
  devices.push(page);page.setDefaultTimeout(20000);
  page.on('pageerror',e=>errors.push(e.message));
  // Only the campus login is fixture-owned. Original frontend, teaching
  // routes, source downloads, gateway, queue, provider meter and wallet are real.
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'deck-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!path.startsWith('/api/teaching/')&&path!=='/api/skill-gateway')return route.fulfill({status:503,json:{}});
   const headers=r.headers();
   assert.equal(headers['x-school-session'],'deck-test');
   const body=path==='/api/skill-gateway'?r.postDataJSON():null;
   if(listUnavailable&&body?.action==='course-ai-studio-batch'&&body.op==='list')return route.fulfill({status:503,json:{error:'fixture list unavailable'}});
   const forwardedHeaders=Object.fromEntries(Object.entries(headers).filter(([k])=>['accept','content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256'].includes(k)));
   const response=await fetch(f.base+path+url.search,{method:r.method(),body:r.postDataBuffer()??undefined,redirect:'error',
    headers:{...forwardedHeaders,origin:f.env.PLATFORM_ORIGIN,authorization:f.authorization('S001')}});
   if(body?.action==='course-ai-studio-batch'&&body.op==='submit'){
    const result=await response.json();
    submissions.push(body);
    if(drop&&response.ok){drop=false;return route.abort()}
    return route.fulfill({status:response.status,json:result});
   }
   const bytes=Buffer.from(await response.arrayBuffer());
   return route.fulfill({status:response.status,headers:{'content-type':response.headers.get('content-type')||'application/json'},body:bytes});
  });
  await open(page,width);
  return page;
 }
 async function open(page,width=1280){
  await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
  await page.getByRole('heading',{name:'AI学习工作台',exact:true}).waitFor({timeout:60000});
  const sources=page.getByRole('button',{name:'学习来源',exact:true});
  if(await sources.isVisible())await sources.click();
  const source=page.locator('label').filter({hasText:material}).getByRole('checkbox').first();
  await source.waitFor({timeout:20000});
  if(!await source.isChecked())await source.check();
  const studio=button(page,width<600?'Studio创作':'Studio 创作');
  if(await studio.isVisible())await studio.click();
 }
 function row(page,kind){return page.locator('.studio-task-row').filter({has:page.getByText(label(kind),{exact:true})})}
 async function generate(page,kind){
  // Source selector is existing, never replaced with a preview page.
  await button(page,label(kind)).click();
  await button(page.getByRole('dialog',{name:'生成学习资源'}),'生成').click();
 }
 async function view(page,kind){
  const item=row(page,kind).first();
  await button(item,'查看').waitFor({timeout:45000});
  await button(item,'查看').click();
  const dialog=page.getByRole('dialog',{name:'学习产物详情'});
  if(kind==='知识信息图'){
   await dialog.getByRole('img',{name:/知识信息图/}).waitFor();
   await dialog.getByText('查看图中文字与来源',{exact:true}).click();
  }
  await dialog.getByText('训练验证',{exact:true}).waitFor();
  const reference=dialog.getByRole('button',{name:/来源：卡片原件\.docx/}).first();
  await reference.click();
  const original=page.getByRole('dialog',{name:'课程资料预览'});
  await original.locator('.document-preview-body').getByText(/训练误差与验证误差/).waitFor();
  assert.equal(await original.getByText(/未能定位引用/).count(),0);
  await button(original,'关闭预览').click();
  const [download]=await Promise.all([page.waitForEvent('download'),button(dialog,'下载文本').click()]);
  const content=await readFile(await download.path(),'utf8');
  assert.match(content,/原件知识点/);assert.match(content,/卡片原件.docx/);
  await button(dialog,'关闭产物').click();
 }
 try{
  const first=await device();
  await generate(first,kinds[0]);await view(first,kinds[0]);
  assert.equal(submissions.length,1);
  assert.equal(f.calls.length,1);
  // Completion must retire the original action claim, not reuse its ID.
  await generate(first,kinds[0]);await row(first,kinds[0]).filter({hasText:'已完成'}).nth(1).waitFor({timeout:45000});
  assert.equal(submissions.length,2);
  assert.notEqual(submissions[0].id,submissions[1].id);
  assert.equal(f.calls.length,2);
  drop=true;
  await generate(first,kinds[1]);
  await row(first,kinds[1]).waitFor();
  for(let i=0;drop&&i<150;i++)await new Promise(r=>setTimeout(r,100));
  assert.equal(drop,false,'submission must have reached the real queue before disconnecting');
  // A full reload discards the school projection, retaining only the
  // local IndexedDB action claim; the second device has no such claim.
  await first.reload();
  const second=await device(390);
  await button(second,'找回云端任务').click();
  const cloud=second.getByRole('region',{name:'云端生成记录'});
  const matching=cloud.locator('.studio-library-row').filter({hasText:kinds[1]});
  await matching.waitFor({timeout:35000});
  await button(matching,'找回').click();
  await view(second,kinds[1]);
  assert.equal(submissions.length,3);assert.equal(f.calls.length,3);
  assert.equal(Number(await f.redis(['GET',f.wallet])),994000);
  await open(first);
  await button(first,'找回云端任务').click();
  const one=first.getByRole('region',{name:'云端生成记录'}).locator('.studio-library-row').filter({hasText:kinds[1]});
  await button(one,'找回').click();
  await view(first,kinds[1]);
  await generate(first,kinds[1]);
  await row(first,kinds[1]).filter({hasText:'已完成'}).nth(1).waitFor({timeout:45000});
  assert.equal(submissions.length,4);assert.equal(f.calls.length,4);
  assert.deepEqual(submissions.map(r=>r.plan.kind),[kinds[0],kinds[0],kinds[1],kinds[1]]);
  assert.notEqual(submissions[2].id,submissions[3].id);
  assert.equal(Number(await f.redis(['GET',f.wallet])),992000);
  listUnavailable=true;
  // Trigger the ordinary workspace refresh; the actual school authority
  // heartbeat follows the successful /me response, not a test-only event.
  await second.evaluate(()=>window.dispatchEvent(new Event('school-refresh')));
  await row(second,kinds[1]).waitFor({state:'hidden'});
  listUnavailable=false;
  await button(second,'找回云端任务').click();
  const prior=second.getByRole('region',{name:'云端生成记录'}).locator('.studio-library-row').filter({hasText:kinds[1]}).last();
  await button(prior,'找回').click();await view(second,kinds[1]);
  await controlSchool(f.pool,f.env.SKILL_SESSION_ISSUER,{scope:'account',accountId:'S001',action:'suspend',ticket:'CARD-BROWSER'});
  await second.evaluate(()=>window.dispatchEvent(new Event('school-refresh')));
  await row(second,kinds[1]).waitFor({state:'hidden'});
  assert.equal(f.calls.length,4);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const p of devices)if(!p.isClosed())t.diagnostic((await p.locator('body').innerText()).slice(-2400));
  throw error;
 }
});
