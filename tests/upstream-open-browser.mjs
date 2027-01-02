import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {createServer} from 'vite';

test('existing open console reconciles a dropped revoke and queries usage without issuing or storing credentials',{timeout:100000},async t=>{
 const site=await createServer({cacheDir:'node_modules/.vite-upstream-open',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const page=await browser.newPage({serviceWorkers:'block'});
 page.setDefaultTimeout(12000);
 page.setDefaultNavigationTimeout(60000);
 const errors=[],calls=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',dialog=>dialog.accept());
 const me={school:'fixture',userId:'A001',name:'开放平台管理员',role:'管理端',permissions:['open:manage'],courses:[]};
 const grant={ref:randomUUID(),requestId:randomUUID(),buyer:'S001',version:8,id:'course-helper',name:'作业答疑',
  expires:Date.now()+86400000,revoked:null,suffix:'1133',limit:8,used:3,value:'must-never-appear'};
 await page.route('**/*',async route=>{
  const r=route.request(),url=new URL(r.url()),path=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(r.isNavigationRequest()){
   const response=await route.fetch(),html=await response.text();
   return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
  }
  if(!path.startsWith('/api/'))return route.continue();
  if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'open-test',expiresAt:Math.floor(Date.now()/1000)+180}});
  if(r.headers()['x-school-session']!=='open-test'||r.headers().authorization)errors.push('wrong identity '+path);
  if(path==='/api/school/changes')return route.fulfill({status:204});
  if(path==='/api/teaching/v1/me')return route.fulfill({json:me});
  if(path!=='/api/market')return route.fulfill({status:503,json:{}});
  const body=r.postDataJSON();
  calls.push(body);
  if(body.actorId!==me.userId)errors.push('wrong actor');
  if(body.action==='open-admin-list')return route.fulfill({json:{grants:[grant]}});
  if(body.action==='open-admin-evidence')return route.fulfill({json:{finance:false,summary:{sampledAt:new Date().toISOString(),grants:1,active:0,today:0,total:3},
   events:[{ref:grant.ref,name:grant.name,product:grant.id,version:grant.version,trace:grant.requestId,at:Date.now(),task:grant.ref,taskState:'completed',deliveryState:'completed',lastSeq:4,acknowledged:4}] }});
  if(body.ref!==grant.ref)errors.push('wrong grant');
  if(body.action==='open-admin-usage')return route.fulfill({json:{grant}});
  if(body.action==='open-admin-revoke'){
   grant.revoked=Date.now();
   return route.abort();
  }
  errors.push(body.action);
  return route.fulfill({status:403,json:{}});
 });
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('应用管理'));
 try{
  await button('管理密钥').click({timeout:40000});
  assert.equal(await button('生成应用密钥').count(),0);
  assert.equal(await button('创建应用').count(),0);
  assert.match(await page.locator('main').innerText(),/3 \/ 8/);
  await button('撤销').click();
  await page.locator('.oform .obar').filter({hasText:'已撤销'}).waitFor();
  assert.equal(calls.filter(c=>c.action==='open-admin-revoke').length,1);
  assert.ok(calls.some(c=>c.action==='open-admin-usage'));
  await button('前往在线调试').click();
  await page.getByRole('combobox',{name:/选择应用/}).selectOption(grant.ref);
  await button('发送用量查询请求').click();
  await page.locator('pre[role=status]').filter({hasText:grant.requestId}).waitFor();
  assert.equal(await page.locator('main input[type=password]').count(),0);
  assert.ok(!(await page.locator('body').innerText()).includes(grant.value));
  assert.ok(!(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).includes(grant.value));
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{location.hash='/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('开放平台概览')});
  await page.getByRole('heading',{name:'本校开放调用回执'}).waitFor();
  await page.getByRole('main').getByRole('button',{name:'调用与审计',exact:true}).click();
  await page.getByRole('textbox',{name:'搜索开放调用回执'}).fill(grant.requestId);
  const row=page.getByRole('row').filter({hasText:grant.name});
  assert.match(await row.innerText(),/已完成/);assert.match(await row.innerText(),/4\/4/);
  assert.equal(await page.getByRole('columnheader',{name:'已确认扣分'}).count(),0);
  assert.deepEqual(errors,[]);
 }catch(error){
  t.diagnostic(JSON.stringify({errors,calls,body:(await page.locator('body').innerText()).slice(-540)}));
  throw error;
 }
});
