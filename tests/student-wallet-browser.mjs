import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {createCreditCode} from '../src/credit-governance.ts';
const origin='http://127.0.0.1:4193';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4193','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();await p.goto(origin);
 let store=seedStore();store=createCreditCode(store,activeUser(store,'A001'),{code:'WALLET-SUB-50',amount:50,kind:'订阅',limit:5,expiresAt:new Date(Date.now()+86400000).toISOString()});
 await p.evaluate(value=>localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(value)),store);await p.reload();
 await p.getByRole('button',{name:'学生端',exact:true}).click();await p.getByRole('button',{name:'校园账号',exact:true}).click();
 await p.getByLabel('校园账号',{exact:true}).fill('S001');await p.getByPlaceholder('请输入密码').fill('Student@2026');await p.getByRole('button',{name:'登录',exact:true}).click();await p.getByRole('button',{name:'退出登录',exact:true}).waitFor();
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('实验积分'));
 assert.equal(await p.getByRole('tab',{name:'课程额度'}).count(),0);
 await p.getByText('可用于课程学习和智能服务',{exact:true}).waitFor();
 await p.getByRole('tab',{name:'兑换码'}).click();await p.getByRole('textbox',{name:'兑换码',exact:true}).fill('WALLET-SUB-50');
 await p.getByRole('button',{name:'核对兑换',exact:true}).click();await p.getByRole('dialog',{name:'确认兑换'}).getByRole('button',{name:'确认到账'}).click();
 await p.getByText('教学兑换码兑换',{exact:true}).waitFor();assert.equal(await p.locator('.wallet-total strong').innerText(),'150.0000');
 await p.getByRole('tab',{name:'兑换码'}).click();await p.getByRole('textbox',{name:'兑换码',exact:true}).fill('WALLET-SUB-50');
 assert.equal(await p.getByRole('button',{name:'核对兑换',exact:true}).isEnabled(),false);await p.getByText('此兑换码已使用。',{exact:true}).waitFor();
 assert.equal(await p.getByRole('dialog',{name:'确认兑换'}).count(),0);
 await p.reload();await p.locator('.wallet-total strong').waitFor();assert.equal(await p.locator('.wallet-total strong').innerText(),'150.0000');
 console.log('Student wallet browser flow passed');
}finally{if(browser)await browser.close();server.kill()}
