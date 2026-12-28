import {openDemoPage,startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore,SESSION_KEY,STORE_KEY} from '../src/identity.ts';
const server=await startDemoServer('student-profile'),{origin}=server;
let browser;
try{
 browser=await chromium.launch();const p=await browser.newPage();
 await p.addInitScript(key=>{if(sessionStorage.getItem(key)===null)sessionStorage.setItem(key,'S001')},SESSION_KEY);
 const route=(role,page)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page);
 await openDemoPage(p,route('学生端','个人设置'),p.getByRole('button',{name:'编辑个人信息'}),{key:STORE_KEY,store:seedStore()});
 await p.getByRole('button',{name:'编辑个人信息'}).click();
 const d=p.getByRole('dialog',{name:'编辑个人信息'});
 await d.getByLabel('姓名',{exact:true}).fill('学生测试姓名');
 await d.getByLabel('学号',{exact:true}).fill('2026000123');
 await d.getByLabel('入学年份').fill('2026');await d.getByLabel('专业方向').fill('经济学');
 await d.getByRole('button',{name:'保存'}).click();await d.waitFor({state:'hidden'});
 await p.getByText('2026000123',{exact:true}).waitFor();await p.reload();
 await p.getByText('2026000123',{exact:true}).waitFor();
 await p.evaluate(key=>sessionStorage.setItem(key,'T001'),SESSION_KEY);
 // Reopen as the teacher without racing a hash change against a reload.
 await p.evaluate(url=>history.replaceState(null,'',url),route('教师端','班级与学生'));
 await p.reload();
 await p.getByRole('article').filter({hasText:'人工智能实验班甲'}).getByRole('button',{name:'管理学生'}).click();
 const roster=p.getByRole('dialog',{name:'管理学生'});
 await roster.getByPlaceholder('姓名、学号、账号或手机号').fill('2026000123');
 await roster.getByLabel('学生测试姓名 · 2026000123').waitFor();
 assert.equal(await roster.getByLabel('学生测试姓名 · 2026000123').isChecked(),true);
 console.log('Student profile and roster number browser flow passed');
}finally{await browser?.close();await server.close()}
