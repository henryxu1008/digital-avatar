import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4331';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4331','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1360,height:850}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(async()=>{const i=await import('/src/identity.ts');localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2','A001')});
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('技能管理'));await page.reload();
 const button=name=>page.getByRole('button',{name,exact:true});
 await button('分类管理').click();
 const dialog=page.getByRole('dialog',{name:'技能分类管理'});
 await dialog.getByLabel('新增分类').fill('实践指导');await dialog.getByRole('button',{name:'添加分类'}).click();
 const row=dialog.locator('.skill-category-row').filter({hasText:'实践指导'});
 await row.getByRole('button',{name:'编辑'}).click();await dialog.getByLabel('编辑分类名称').fill('实训指导');
 await dialog.getByRole('button',{name:'保存名称'}).click();
 await dialog.locator('.skill-category-row').filter({hasText:'实训指导'}).getByRole('button',{name:'停用'}).click();
 await dialog.locator('.skill-category-row').filter({hasText:'实训指导'}).getByRole('button',{name:'启用'}).click();
 await dialog.getByRole('button',{name:'完成'}).click();
 await button('创建技能').click();await button('手动填写').click();
 await page.getByLabel('能力分类').selectOption('实训指导');
 assert.equal(await page.getByLabel('能力分类').inputValue(),'实训指导');
 assert.deepEqual(errors,[]);console.log('Skill category management browser flow passed');
}finally{await browser?.close();server.kill()}
