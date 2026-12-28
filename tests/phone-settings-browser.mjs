import {blockNextDirectoryCommit,readPersistedStore,reloadBeforeCommit} from './persisted-store.mjs';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {activeUser} from '../src/identity.ts';
const origin='http://127.0.0.1:4216',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4216','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();const store=seedStore(),user=activeUser(store,'S001');
 await page.goto(origin);await page.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store,id:user.id});
 await page.goto(origin+'/#/'+encodeURIComponent(user.role)+'/'+encodeURIComponent('个人设置'));await page.reload();
 await page.getByText('199****0001',{exact:true}).waitFor();
 await page.getByRole('button',{name:'更换手机号'}).click();
 const dialog=page.getByRole('dialog',{name:'手机号设置'});
 await dialog.getByRole('button',{name:'获取验证码'}).click();
 const readCode=async()=>{const status=dialog.getByRole('status');await status.waitFor();return (await status.textContent()).match(/\d{6}/)[0]};
 await dialog.locator('input').fill(await readCode());
 await dialog.getByRole('button',{name:'验证并继续'}).click();
 await dialog.getByLabel('新手机号').fill(store.users.find(u=>u.id==='T001').phone);
 await dialog.getByRole('button',{name:'获取验证码'}).click();await dialog.getByRole('alert').waitFor();
 await dialog.getByLabel('新手机号').fill('19900009999');await dialog.getByRole('button',{name:'获取验证码'}).click();
 await blockNextDirectoryCommit(page);
 await dialog.locator('input').last().fill(await readCode());await dialog.getByRole('button',{name:'验证并保存'}).click();
 await page.getByText('199****9999',{exact:true}).waitFor();
 await reloadBeforeCommit(page);
 await page.getByText('199****9999',{exact:true}).waitFor();
 const saved=await readPersistedStore(page);
 assert.equal(saved.users.find(u=>u.id===user.id).phone,'19900009999');
 console.log('Phone settings browser flow passed');
}finally{await browser?.close();server.kill()}
