import {legacySeedStore} from './legacy-demo-store.ts';
import {STORE_KEY} from '../src/identity.ts';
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
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));await p.goto(origin);
 await p.evaluate(({key,s})=>{localStorage.setItem(key,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},{key:STORE_KEY,s:store});
 await p.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('记忆管理'));await p.reload();
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.getByRole('heading',{name:'记忆管理',exact:true}).waitFor();
 await p.getByRole('heading',{name:'分身互动记忆',exact:true}).waitFor();
 assert.equal(await p.getByLabel('按互动对象筛选').count(),1,'interaction memories can be filtered by person');
 assert.equal(await p.getByLabel('按会话类型筛选').count(),1,'interaction memories can be filtered by conversation type');
 assert.equal(await p.getByLabel('搜索互动记忆').count(),1,'interaction memories can be searched');
 assert.equal(await p.getByText(/还没有互动记忆/).count(),1,'empty state explains how memories are created');
 const semanticToggle=p.getByRole('switch');
 if(await semanticToggle.getAttribute('aria-checked')!=='true')await semanticToggle.click();
 assert.equal(await semanticToggle.getAttribute('aria-checked'),'true','semantic distillation can be enabled from memory management');
 const studentStore=legacySeedStore();await p.goto(origin);await p.evaluate(({key,s})=>{localStorage.setItem(key,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},{key:STORE_KEY,s:studentStore});await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('记忆管理'));await p.reload();
 await p.getByRole('heading',{name:'记忆管理',exact:true}).waitFor();await p.getByRole('heading',{name:'分身互动记忆',exact:true}).waitFor();
 assert.equal(await p.getByLabel('按互动对象筛选').count(),1,'students can inspect interaction memories');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('Teacher and student memory management shows interaction memory controls');
}finally{await browser?.close();server.kill()}
