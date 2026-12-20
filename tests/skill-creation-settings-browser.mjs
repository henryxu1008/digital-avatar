import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4301';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4301','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 const btn=name=>page.getByRole('button',{name,exact:true});
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await page.goto(origin);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(route('管理端','技能管理'));await page.reload();
 await btn('配置助手').click();let dialog=page.getByRole('dialog',{name:'技能创建助手配置'});
 await dialog.getByLabel('助手系统指令').fill('按课程要求编写技能草稿。');
 await dialog.getByLabel('指令示例').fill('整理教学案例\n设计练习');
 await dialog.getByLabel('学生端').uncheck();await dialog.getByRole('button',{name:'保存配置'}).click();
 await page.getByText('开放范围 · 教师端',{exact:true}).waitFor();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(route('学生端','技能库'));await page.reload();
 await page.getByRole('heading',{name:'技能库'}).waitFor();assert.equal(await btn('技能创建助手').count(),0);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','技能库'));await page.reload();
 await btn('技能创建助手').click();dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByRole('button',{name:'整理教学案例'}).click();
 assert.equal(await dialog.getByLabel('技能创建指令').inputValue(),'整理教学案例');
 await dialog.getByRole('button',{name:'按原指令创建'}).click();
 await dialog.getByLabel('技能名称').waitFor();
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByText('整理教学案例',{exact:true}).first().waitFor();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(route('管理端','技能管理'));await page.reload();
 await btn('配置助手').click();dialog=page.getByRole('dialog',{name:'技能创建助手配置'});
 await dialog.getByLabel('启用技能创建助手').uncheck();await dialog.getByRole('button',{name:'保存配置'}).click();
 await page.getByText('已停用',{exact:true}).first().waitFor();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','技能库'));await page.reload();
 await page.getByRole('heading',{name:'技能库'}).waitFor();assert.equal(await btn('技能创建助手').count(),0);
 console.log('Skill creation administration and role access passed');
}finally{await browser?.close();server.kill()}

