import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';

const origin='http://127.0.0.1:4313';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4313','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(12000);
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);await seedPublishedProduct(page);await button('管理端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('A001');await page.getByPlaceholder('请输入密码').fill('Admin@2026');await button('登录').click();
 await button('退出登录').waitFor();
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 const row=page.getByRole('row').filter({hasText:'test-model'});await row.waitFor();
 assert.equal(await row.getByRole('button',{name:'配置'}).count(),1);await row.getByText('已启用',{exact:true}).waitFor();
 assert.equal(await row.evaluate(el=>getComputedStyle(el).display),'grid');
 if(process.env.MODEL_CATALOG_SCREENSHOT)await page.locator('.model-catalog').screenshot({path:process.env.MODEL_CATALOG_SCREENSHOT});
 await page.getByLabel('搜索模型').fill('不存在的模型');await page.getByText('没有符合筛选条件的模型。').waitFor();
 await button('清除筛选').click();await row.waitFor();
 await page.setViewportSize({width:390,height:800});await row.waitFor();
 assert.equal(await row.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
 await row.getByRole('button',{name:'配置'}).click();await page.getByRole('dialog',{name:'模型配置'}).waitFor();
 console.log('Model catalog layout and controls passed');
}finally{await browser?.close();server.kill()}
