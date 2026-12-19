import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:4198',key='digital-avatar-demo-v2';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4198','--strictPort'],{stdio:'ignore'});let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const quota=await browser.newContext();await quota.addInitScript(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(window.failWrites&&k==='digital-avatar-demo-v2')throw new DOMException('quota','QuotaExceededError');return original.call(this,k,v)};window.failWrites=true});
 const p=await quota.newPage();await p.goto(origin);await p.getByRole('alert').getByText(/浏览器存储失败/).waitFor();
 await p.evaluate(()=>window.failWrites=false);await p.getByRole('button',{name:'重试保存'}).click();await p.getByRole('alert').waitFor({state:'hidden'});
 assert.ok(await p.evaluate(k=>localStorage.getItem(k),key));await quota.close();
 const conflict=await browser.newContext();await conflict.addInitScript(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(window.failWrites&&k==='digital-avatar-demo-v2')throw Error('quota');return original.call(this,k,v)};window.failWrites=true});
 const c=await conflict.newPage();await c.goto(origin);await c.getByRole('alert').getByText(/浏览器存储失败/).waitFor();
 const other=await conflict.newPage();await other.goto(origin);const external=seedStore();external.users[0].name='另一标签页';
 await other.evaluate(({key,data})=>{window.failWrites=false;localStorage.setItem(key,JSON.stringify(data))},{key,data:external});
 await c.getByRole('alert').getByText(/其他标签页的数据发生变化/).waitFor();c.once('dialog',d=>d.dismiss());await c.getByRole('button',{name:'确认后覆盖保存'}).click();
 assert.equal(JSON.parse(await c.evaluate(k=>localStorage.getItem(k),key)).users[0].name,'另一标签页');await conflict.close();
 const corrupt=await browser.newContext(),q=await corrupt.newPage();await q.goto(origin);
 await q.evaluate(k=>localStorage.setItem(k,'{broken'),key);await q.reload();await q.getByRole('alert').getByText(/数据无法读取/).waitFor();
 assert.equal(await q.evaluate(k=>localStorage.getItem(k),key),'{broken');
 q.once('dialog',d=>d.dismiss());await q.getByRole('button',{name:'确认后覆盖保存'}).click();assert.equal(await q.evaluate(k=>localStorage.getItem(k),key),'{broken');
 await q.locator('input[type=file]').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{bad')});await q.getByText('备份格式无效，未恢复。').waitFor();
 q.once('dialog',d=>d.accept());await q.locator('input[type=file]').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(seedStore()))});
 await q.getByRole('alert').waitFor({state:'hidden'});
 await q.evaluate(k=>localStorage.setItem(k,'{broken'),key);await q.reload();await q.getByRole('alert').getByText(/数据无法读取/).waitFor();
 q.once('dialog',d=>d.accept());await q.getByRole('button',{name:'确认后覆盖保存'}).click();await q.getByRole('alert').waitFor({state:'hidden'});
 assert.ok(JSON.parse(await q.evaluate(k=>localStorage.getItem(k),key)).users.length);await corrupt.close();
 console.log('Persistence recovery browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
