import {waitForProject} from './project-ready.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:4299';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4299','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 const store=legacySeedStore();
 store.personal.T001.avatars=[{...store.personal.S001.avatars[0],id:1001,name:'教师甲的教学分身'}];
 browser=await chromium.launch();let p=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];
 const openMemory=async(role,id,s)=>{
  p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(({key,session,id,s})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(s));sessionStorage.setItem(session,id)},{key:STORE_KEY,session:SESSION_KEY,id,s});
  await p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('记忆管理'));await waitForProject(p);
 };
 await openMemory('教师端','T001',store);
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.getByRole('heading',{name:'个人记忆',exact:true}).waitFor();
 assert.equal(await p.getByLabel('记忆类型').count(),0,'memory page does not expose unused type filtering');
 assert.equal((await p.locator('.memory-records thead th').allTextContents()).includes('类型'),false,'single memory type does not need a table column');
 assert.equal(await btn('新增记忆').count(),0,'manual memory creation remains removed');
 assert.equal(await p.locator('.memory-howto').getByText(/请记住/).count(),0,'memory workflow does not require a command phrase');
 const card=p.locator('.memory-setting-item').filter({hasText:'教师甲的教学分身'});
 const toggle=card.getByRole('switch');if(!(await toggle.isChecked()))await toggle.check();
 await card.getByRole('button',{name:/与此分身对话/}).click();
 await p.getByRole('heading',{name:'教学工作台',exact:true}).waitFor();
 await p.getByRole('button',{name:'自由模式',exact:true}).waitFor();
 assert.equal(await p.getByRole('button',{name:'自由模式',exact:true}).getAttribute('aria-pressed'),'true');
 assert.equal(await p.getByLabel('目标分身').inputValue(),'1001','teacher avatar is preselected');
 await p.close();p=await browser.newPage({viewport:{width:1440,height:900}});await openMemory('学生端','S001',legacySeedStore());
 const studentCard=p.locator('.memory-setting-item').filter({hasText:'甲的学习伙伴'});const studentToggle=studentCard.getByRole('switch');if(!(await studentToggle.isChecked()))await studentToggle.check();await studentCard.getByRole('button',{name:/与此分身对话/}).click();
 await p.getByRole('heading',{name:'AI学习工作台',exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'自由对话',exact:true}).getAttribute('aria-pressed'),'true','student enters free mode');assert.equal(await p.getByLabel('目标分身').inputValue(),'101','student avatar is preselected');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('Teacher and student memory entries route to free mode with the selected avatar');
}finally{await browser?.close();server.kill()}
