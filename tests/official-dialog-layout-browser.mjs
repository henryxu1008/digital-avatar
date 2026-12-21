import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4329';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4329','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);
 await page.evaluate(async()=>{const i=await import('/src/identity.ts');localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2','A001')});
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('商品管理'));await page.reload();
 await page.getByRole('button',{name:'创建官方分身'}).click();
 const dialog=page.getByRole('dialog',{name:'官方智能分身配置'});
 const size=await dialog.boundingBox();assert.ok(size.width>=1000&&size.width>size.height,'desktop should be wide');
 const nav=dialog.getByRole('navigation',{name:'分身配置分区'});const n=await nav.boundingBox();
 const body=await dialog.locator('.official-dialog-body').boundingBox();assert.ok(n.x+n.width<=body.x+2,'navigation should be beside form');
 if(process.env.OFFICIAL_DIALOG_SCREENSHOT)await page.screenshot({path:process.env.OFFICIAL_DIALOG_SCREENSHOT});
 await dialog.getByRole('button',{name:'保存并发布'}).click();await dialog.getByRole('alert').getByText('请填写分身名称。').waitFor();
 const upload=dialog.locator('input[type=file]');
 await upload.setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('invalid')});
 await dialog.getByRole('alert').getByText(/PNG、JPG 或 WebP/).waitFor();
 const image=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=100;c.height=100;return c.toDataURL('image/png').split(',')[1]});
 await upload.setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
 await dialog.getByAltText('分身头像预览').waitFor();
 await dialog.getByRole('button',{name:'移除头像'}).click();
 assert.equal(await dialog.getByAltText('分身头像预览').count(),0);
 await dialog.getByLabel('分身名称').fill('横向测试分身');await nav.getByRole('button',{name:'人格工程'}).click();
 await dialog.getByLabel('身份设定').fill('教学助手');await nav.getByRole('button',{name:'基本信息'}).click();
 assert.equal(await dialog.getByLabel('分身名称').inputValue(),'横向测试分身');
 await dialog.getByRole('button',{name:'保存草稿'}).click();await dialog.waitFor({state:'hidden'});
 await page.getByRole('article').filter({hasText:'横向测试分身'}).getByRole('button',{name:'编辑分身'}).click();
 await page.setViewportSize({width:390,height:740});
 const mobile=await dialog.boundingBox();assert.ok(mobile.x>=0&&mobile.x+mobile.width<=391);
 await nav.getByRole('button',{name:'发布设置'}).click();await dialog.getByLabel('计费方式').waitFor();
 await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);console.log('Official dialog wide and mobile flow passed');
}finally{await browser?.close();server.kill()}
