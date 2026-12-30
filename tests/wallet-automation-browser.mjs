import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {createProductionServer} from '../server/production.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';

test('P4 school administrator confirms a rule, loses the reply and closes the browser before server restart',async t=>{
 let server,browser;
 t.after(async()=>{
  await browser?.close();
  if(server?.listening){server.close();await server.teachingClosed}
 });
 const {pool,env,origin,login}=await teachingTestServer(t,{experiments:true,port:await getPort({host:'127.0.0.1'})});
 const redis=await teachingTestWallet(t);
 assert.ok((await reconcileWallet({pool,env,redis,record:true})).ok);
 const start=async()=>{
  server=createProductionServer({env,redis});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
 };
 await start();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage();
 await login(page.context(),'A001',{permissions:['credits:manage']});
 const errors=[],requests=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.route('**/api/account-credits',async route=>{
  const {action}=route.request().postDataJSON();
  requests.push(action);
  const response=await route.fetch({url:'http://127.0.0.1:'+server.address().port+'/api/account-credits'});
  if(!response.ok())errors.push([response.status(),await response.text()]);
  if(action==='automation-save'&&response.ok())return route.abort('failed');
  await route.fulfill({response});
 });
 await page.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded',timeout:60000});
 await page.getByRole('heading',{name:'自动积分发放'}).waitFor();
 const panel=page.getByRole('group',{name:'学生端'});
 await panel.getByLabel('注册赠送',{exact:true}).fill('1.25');
 await page.getByLabel('为生效日前已有账户补发一次注册赠送').check();
 await page.getByRole('button',{name:'核对发放预览'}).click();
 await page.getByRole('button',{name:'确认启用并保存'}).click();
 await page.getByText('请求结果待核对，请重新读取规则。').waitFor();
 page.once('dialog',dialog=>dialog.accept());
 await page.getByRole('button',{name:'重新读取规则'}).click();
 await page.getByText('规则已启用',{exact:true}).waitFor();
 assert.deepEqual(requests,['automation-status','automation-preview','automation-save','automation-status']);
 assert.deepEqual(errors,[]);
 await browser.close();
 server.close();await server.teachingClosed;
 await start();
 for(let i=0;i<100;i++){
  if((await pool.query('SELECT * FROM teaching.wallet_automation_awards')).rowCount===3)break;
  await delay(100);
 }
 assert.equal(await redis(['GET','wallet:units:S001']),'12500');
 assert.equal(await redis(['LLEN','account:ledger:S001']),1);
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_automation_awards')).rowCount,3);
});
