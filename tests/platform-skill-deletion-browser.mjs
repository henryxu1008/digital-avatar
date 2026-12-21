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
 await page.getByRole('button',{name:'高级管理',exact:true}).click();
 const card=page.locator('.cap-skill-card').filter({hasText:'知识点讲解'});
 await card.getByRole('button',{name:'删除',exact:true}).click();
 let dialog=page.getByRole('dialog',{name:'删除内置技能'});
 assert.match(await dialog.getByRole('alert').textContent(),/分身/);
 assert.ok(await dialog.getByRole('button',{name:'确认删除'}).isDisabled());
 await dialog.getByRole('button',{name:'取消'}).click();
 const unlinked=page.locator('.cap-skill-card').filter({hasText:'练习题生成'});
 await unlinked.getByRole('button',{name:'删除',exact:true}).click();
 dialog=page.getByRole('dialog',{name:'删除内置技能'});
 await dialog.getByRole('button',{name:'确认删除'}).click();
 await unlinked.waitFor({state:'detached'});await page.reload();
 await page.getByRole('button',{name:'高级管理',exact:true}).click();
 assert.equal(await unlinked.count(),0);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能库'));await page.reload();
 await page.getByRole('heading',{name:'技能库'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'查看技能 练习题生成'}).count(),0);
 console.log('Platform skill deletion, references and persistence passed');
}finally{await browser?.close();server.kill()}

