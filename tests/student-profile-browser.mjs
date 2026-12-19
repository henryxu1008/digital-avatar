import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
const origin='http://127.0.0.1:4241';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4241','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();
 await p.goto(origin);
 await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},seedStore());
 const route=(role,page)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page);
 await p.goto(route('学生端','个人设置'));await p.reload();
 await p.getByRole('button',{name:'编辑个人信息'}).click();
 const d=p.getByRole('dialog',{name:'编辑个人信息'});
 await d.getByLabel('姓名',{exact:true}).fill('学生测试姓名');
 await d.getByLabel('学号',{exact:true}).fill('2026000123');
 await d.getByLabel('入学年份').fill('2026');await d.getByLabel('专业方向').fill('经济学');
 await d.getByRole('button',{name:'保存'}).click();await d.waitFor({state:'hidden'});
 await p.getByText('2026000123',{exact:true}).waitFor();await p.reload();
 await p.getByText('2026000123',{exact:true}).waitFor();
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await p.goto(route('教师端','班级与学生'));await p.reload();
 await p.getByRole('article').filter({hasText:'人工智能实验班甲'}).getByRole('button',{name:'管理学生'}).click();
 const roster=p.getByRole('dialog',{name:'管理学生'});
 await roster.getByPlaceholder('姓名、学号、账号或手机号').fill('2026000123');
 await roster.getByLabel('学生测试姓名 · 2026000123').waitFor();
 assert.equal(await roster.getByLabel('学生测试姓名 · 2026000123').isChecked(),true);
 console.log('Student profile and roster number browser flow passed');
}finally{await browser?.close();server.kill()}
