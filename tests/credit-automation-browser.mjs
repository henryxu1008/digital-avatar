import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4239';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4239','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},legacySeedStore());
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await page.reload();
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 await page.getByRole('button',{name:'发放规则',exact:true}).click();
 await page.locator('.ca-sub').nth(1).getByLabel('每月基础赠送').fill('12.5');
 await page.getByLabel('启用自动发放规则').check();
 await page.getByRole('button',{name:'保存规则',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'确认启用自动发放'});
 await dialog.getByRole('button',{name:'确认启用并保存'}).click();
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditAutomationAwards?.some(a=>a.role==='学生端'&&a.amount===12.5),null,{timeout:15000});
 await page.getByRole('button',{name:'执行记录',exact:true}).click();
 await page.getByText('每月基础赠送',{exact:false}).first().waitFor();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 const ids=saved.creditAutomationAwards.map(a=>a.id);
 assert.equal(new Set(ids).size,ids.length);
 for(const a of saved.creditAutomationAwards.filter(a=>a.role==='学生端')){
  assert.ok(saved.personal[a.accountId].ledger.some(l=>l.allocationId===a.id&&l.amount===a.amount));
 }
 assert.deepEqual(errors,[]);
 console.log('自动积分页面及本地入账检查通过');
}finally{await browser?.close();server.kill()}
