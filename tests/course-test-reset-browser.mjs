import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {readPersistedStore} from './persisted-store.mjs';

const origin='http://127.0.0.1:4187';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4187','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);await button('管理端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('A001');
 await page.getByPlaceholder('请输入密码').fill('Admin@2026');await button('登录').click();
 await button('系统运维').click();await button('备份与恢复').click();await button('测试数据重置').click();
 await page.getByRole('heading',{name:'课程测试数据'}).waitFor();
 const read=()=>readPersistedStore(page);
 const before=await read();assert.ok(before.courses.length>0);
 await button('重置课程数据').click();assert.equal(await button('确认重置').isDisabled(),true);
 await button('取消').click();assert.equal((await read()).courses.length,before.courses.length);
 await button('重置课程数据').click();await page.getByLabel('输入重置课程确认').fill('重置课程');await button('确认重置').click();
 await page.getByText('课程测试数据已重置。',{exact:true}).waitFor();
 await page.reload();const after=await read();assert.equal(after.courses.length,0);
 assert.deepEqual(after.users,before.users);assert.deepEqual(after.orgs,before.orgs);assert.deepEqual(after.classes,before.classes);
 assert.deepEqual(after.personal.S001.ledger,before.personal.S001.ledger);
 console.log('课程重置浏览器测试通过');
}finally{await browser?.close();server.kill()}
