import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:4318';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4318','--strictPort'],{stdio:'ignore'});
let browser;
try {
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1920,height:1000}});
 page.setDefaultTimeout(15000);
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);await button('管理端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('A001');await page.getByPlaceholder('请输入密码').fill('Admin@2026');await button('登录').click();await button('退出登录').waitFor();
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('商品管理'));
 const root=page.locator('.service-admin');await root.waitFor();
 for(const width of [1920,1366,768,390]){
  await page.setViewportSize({width,height:900});
  let reference;
  for(const [tab,selector] of [['官方智能分身','.official-panel'],['师生商品审核','.training-table'],['广场分类','.service-category-panel']]){
   await root.getByRole('button',{name:tab,exact:true}).click();
   const box=await root.locator(selector).boundingBox();assert.ok(box,tab+' visible');
   const canvas=await root.boundingBox();assert.ok(canvas);
   assert.ok(Math.abs(box.x-canvas.x)<2,tab+' left edge at '+width);
   assert.ok(Math.abs(box.width-canvas.width)<2,tab+' width at '+width);
   if(reference)assert.ok(Math.abs(box.width-reference.width)<2,'tab widths match at '+width);
   reference=box;
  }
 }
 console.log('Resource administration widths aligned across desktop and mobile');
} finally {await browser?.close();server.kill()}
