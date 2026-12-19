import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4231';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4231','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 for(const [role,id,password] of [['学生端','S001','Student@2026'],['教师端','T001','Teacher@2026']]){
  const page=await browser.newPage(),button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(origin);await button(role).click();await button('校园账号').click();
  await page.getByLabel('校园账号',{exact:true}).fill(id);await page.getByPlaceholder('请输入密码').fill(password);await button('登录').click();
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('个人设置'));
  await button('编辑个人信息').click();const dialog=page.getByRole('dialog',{name:'编辑个人信息'});
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=32;c.height=24;const ctx=c.getContext('2d');ctx.fillStyle='#7654de';ctx.fillRect(0,0,32,24);return c.toDataURL('image/png').split(',')[1]});
  await dialog.locator('input[type=file]').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await dialog.getByRole('button',{name:'更换头像'}).waitFor();await dialog.getByRole('button',{name:'保存',exact:true}).click();
  await page.locator('.personal-profile-heading img').waitFor();await page.reload();await page.locator('.personal-profile-heading img').waitFor();
  await button('编辑个人信息').click();await dialog.getByRole('button',{name:'移除头像'}).click();await dialog.getByRole('button',{name:'保存',exact:true}).click();
  assert.equal(await page.locator('.personal-profile-heading img').count(),0);
  await page.close();
 }
 console.log('Student and teacher profile photo flows passed');
}finally{await browser?.close();server.kill()}
