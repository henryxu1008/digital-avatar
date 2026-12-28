import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:5175';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5175','--strictPort'],{stdio:'ignore'});
const browser=await chromium.launch();
try{
 const page=await browser.newPage();
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 await page.goto(origin+'/');
 await page.evaluate(async()=>{
  const {legacySeedStore}=await import('/tests/legacy-demo-store.ts');
  const s=legacySeedStore();s.personal.S001.avatars[0].visibility='公开';
  localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.clear();
 });
 await page.goto(origin+'/#/avatar/S001/101');
 await page.waitForURL(origin+'/avatar/S001/101');
 await page.reload();
 await page.getByText('学生分身',{exact:true}).waitFor();
 await page.getByRole('button',{name:'开始对话'}).click();
 await page.getByRole('heading',{name:'注册访客账号'}).waitFor();
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('visitor-avatar-return')),'#/avatar/S001/101');
 console.log('5175 avatar role and registration verified');
}finally{await browser.close();server.kill()}

