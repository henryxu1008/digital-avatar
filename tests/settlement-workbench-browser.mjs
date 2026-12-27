import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4239',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4239','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch({acceptDownloads:true});const page=await browser.newPage();page.setDefaultTimeout(10000);await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts');const s=i.seedStore(),time=new Date().toISOString();
  const row={sessionId:'session-1',productId:'p',productName:'学习提纲服务',version:'v1',buyerId:'S001',ownerId:'T001',inputRate:'1',outputRate:'2',inputTokens:100,outputTokens:50,points:3,authorShare:2,platformRetained:1,time,estimated:false,modelName:'测试模型'};
  s.serviceUsage=[row,{...row,id:'r2',productName:'历史服务',authorShare:undefined,platformRetained:undefined}];s.serviceUsage[0].id='r1';
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });
 await page.reload();
 const btn=name=>page.getByRole('button',{name,exact:true});
 async function login(role,id,password){await btn(role).click();if(role!=='管理端')await btn('校园账号').click();await page.getByLabel('校园账号',{exact:true}).fill(id);await page.getByPlaceholder('请输入密码').fill(password);await btn('登录').click();await btn('退出登录').waitFor().catch(async e=>{console.error((await page.locator('body').innerText()).slice(-1800));throw e})}
 const route=(role,name)=>page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));
 await login('管理端','A001','Admin@2026');await route('管理端','服务结算');
 await page.getByRole('heading',{name:'服务结算',exact:true}).waitFor();
 await page.locator('.sw-table tbody tr').nth(1).waitFor();
 assert.equal(await page.locator('.sw-table tbody tr').count(),2);
 if(process.env.SETTLEMENT_SCREENSHOT)await page.screenshot({path:process.env.SETTLEMENT_SCREENSHOT,fullPage:true});
 await btn('查看详情').first().click();await page.getByRole('dialog',{name:'结算详情'}).waitFor();await page.keyboard.press('Escape');
 await page.getByRole('tab',{name:'异常记录'}).click();await page.locator('.sw-table tbody tr').filter({hasText:'历史服务'}).waitFor();assert.equal(await page.locator('.sw-table tbody tr').count(),1);
 await page.getByRole('tab',{name:'调用记录'}).click();await page.getByLabel('搜索结算记录').fill('学习提纲');
 await page.locator('.sw-table tbody tr').filter({hasText:'学习提纲服务'}).waitFor();
 assert.equal(await page.locator('.sw-table tbody tr').count(),1);
 const download=page.waitForEvent('download');await btn('导出明细').click();assert.equal((await download).suggestedFilename(),'服务结算记录.csv');
 await btn('退出登录').click();await login('学生端','S001','Student@2026');await route('学生端','服务结算');
 await page.getByRole('heading',{name:'服务结算',exact:true}).waitFor();
 await page.locator('.sw-empty').waitFor();
 assert.equal(await page.locator('.sw-table tbody tr').count(),0);
 assert.equal(await page.getByRole('tab',{name:'异常记录'}).count(),0);
 console.log('结算工作台浏览器测试通过');
}finally{await browser?.close();server.kill()}
