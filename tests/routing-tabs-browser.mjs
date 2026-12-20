import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';

const origin='http://127.0.0.1:4314';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4314','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(12000);page.on('dialog',d=>d.accept());
 const button=name=>page.getByRole('button',{name,exact:true}),tab=name=>page.getByRole('tab',{name,exact:true});
 await page.goto(origin);await seedPublishedProduct(page);await button('管理端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('A001');await page.getByPlaceholder('请输入密码').fill('Admin@2026');await button('登录').click();
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('场景路由'));
 assert.equal(await page.getByRole('tab').count(),6);assert.equal(await page.getByRole('tabpanel').count(),1);
 await page.getByLabel('文本默认模型').selectOption({index:1});
 if(process.env.ROUTING_PREVIEW_SCREENSHOT)await page.locator('.model-allocation').screenshot({path:process.env.ROUTING_PREVIEW_SCREENSHOT});
 await tab('基础配置').focus();await page.keyboard.press('ArrowRight');assert.equal(await tab('智能选模').getAttribute('aria-selected'),'true');
 await tab('课程与商品').click();await button('设置').first().click();await page.getByRole('dialog',{name:'设置模型分配'}).getByRole('button',{name:'取消'}).click();
 await tab('教学场景').click();await page.getByLabel('课堂答疑').selectOption({index:1});
 await tab('安全限制').click();await tab('路由验证').click();
 await tab('基础配置').click();assert.notEqual(await page.getByLabel('文本默认模型').inputValue(),'');
 await button('保存配置').click();await page.getByText('模型分配已保存。',{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:800});await tab('安全限制').click();assert.equal(await page.getByRole('tabpanel').count(),1);
 await tab('安全限制').focus();await page.keyboard.press('End');assert.equal(await tab('路由验证').getAttribute('aria-selected'),'true');
 console.log('Routing tabs, draft persistence and mobile flow passed');
}finally{await browser?.close();server.kill()}
