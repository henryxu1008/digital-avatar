import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:5493';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5493','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 await page.goto(origin);await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('技能管理'));await page.reload();
 await page.getByRole('heading',{name:'技能管理',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'高级管理',exact:true}).count(),0);
 await page.getByPlaceholder('搜索技能名称或用途').fill('不存在的技能名称');
 await page.getByRole('heading',{name:'没有匹配的技能'}).waitFor();
 await page.getByRole('button',{name:'清除筛选'}).click();
 assert.ok(await page.locator('.scard').count()>0);
 await page.setViewportSize({width:1600,height:900});
 const first=page.locator('.scard').first(),original=await first.boundingBox(),name=await first.locator('h3').innerText();
 await page.getByPlaceholder('搜索技能名称或用途').fill(name);
 await page.locator('.scard').first().waitFor();
 const filtered=await page.locator('.scard').first().boundingBox();
 assert.ok(original&&filtered&&Math.abs(original.width-filtered.width)<1,'Filtering must not stretch skill cards');
 await page.getByPlaceholder('搜索技能名称或用途').fill('');

 await page.getByRole('button',{name:'列表视图'}).click();assert.ok(await page.locator('.sgrid.rows').count());
 await page.setViewportSize({width:390,height:760});
 assert.equal(await page.getByRole('button',{name:'助手设置'}).count(),0);
 assert.equal(await page.getByRole('button',{name:'高级管理',exact:true}).count(),0);
 await page.getByRole('button',{name:'创建技能',exact:true}).click();
 await page.getByRole('heading',{name:'创建技能',exact:true}).waitFor();
 console.log('Skill catalogue layout, filtering, settings and mobile navigation passed');
}finally{await browser?.close();server.kill()}
