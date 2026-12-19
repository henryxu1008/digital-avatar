import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4198';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4198','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);await button('学生端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('S001');await page.getByPlaceholder('请输入密码').fill('Student@2026');await button('登录').click();
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('我的分身'));await button('＋ 创建分身').click();
 const dialog=page.getByRole('dialog',{name:'创建分身'});assert.equal(await dialog.getByText('公开至资源广场').count(),0);
 const image=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=600;c.height=400;const ctx=c.getContext('2d');ctx.fillStyle='#764bff';ctx.fillRect(0,0,600,400);return c.toDataURL('image/png').split(',')[1]});
 await dialog.getByLabel('上传分身头像文件').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
 await dialog.getByAltText('分身头像预览').waitFor();
 await dialog.getByLabel('分身名称').fill('头像测试分身');await dialog.getByLabel('分身简介').fill('测试简介');
 await dialog.getByRole('button',{name:'使用默认头像'}).click();assert.equal(await dialog.getByAltText('分身头像预览').count(),0);
 await dialog.getByLabel('上传分身头像文件').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
 await dialog.getByAltText('分身头像预览').waitFor();await dialog.getByRole('button',{name:'创建并配置'}).click();
 await page.getByRole('heading',{name:'头像测试分身'}).waitFor();
 assert.ok(await page.locator('.avatar-config-head img').count());
 await button('主页与分享').click();await button('创建授权链接').click();
 const share=page.getByRole('dialog',{name:'创建授权链接'});await share.getByRole('button',{name:'生成授权链接'}).click();
 await page.getByRole('dialog',{name:'创建授权链接'}).getByLabel('授权链接').waitFor();
 await page.getByRole('dialog',{name:'创建授权链接'}).getByRole('button',{name:'完成'}).click();
 assert.deepEqual(errors,[]);
 console.log('Avatar creation and image preview passed');
}finally{if(browser)await browser.close();server.kill()}
