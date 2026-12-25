import {skillMenu} from './skill-management-navigation.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4302';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4302','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts');const s=i.seedStore();
  s.personal.S001.skillBindings={'builtin-official-knowledge-explain':[s.personal.S001.avatars[0].id]};
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem(i.SESSION_KEY,'A001');
 });
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('技能管理'));await page.reload();
 await skillMenu(page,'知识点讲解','删除已发布技能');
 let dialog=page.locator('.sdialog');
 assert.match(await dialog.textContent(),/分身/);
 assert.ok(await dialog.getByRole('button',{name:'确认'}).isDisabled());
 await dialog.getByRole('button',{name:'取消'}).click();
 await skillMenu(page,'练习题生成','删除已发布技能');
 await dialog.getByRole('button',{name:'确认'}).click();
 await page.getByRole('heading',{name:'练习题生成',exact:true}).waitFor({state:'detached'});await page.reload();
 assert.equal(await page.getByRole('heading',{name:'练习题生成',exact:true}).count(),0);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能库'));await page.reload();
 await page.getByRole('heading',{name:'技能库'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'查看技能 练习题生成'}).count(),0);
 console.log('Platform skill deletion, references and persistence passed');
}finally{await browser?.close();server.kill()}

