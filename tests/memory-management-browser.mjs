import {waitForProject} from './project-ready.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false},cacheDir:'node_modules/.vite-demo-memory-147',logLevel:'error'});
await server.listen();
const origin='http://127.0.0.1:'+server.httpServer.address().port;
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 const store=legacySeedStore();
 store.personal.T001.avatars=[{...store.personal.S001.avatars[0],id:1001,name:'教师甲的教学分身'}];
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});let p=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];
 const openMemory=async(role,id,s)=>{
  p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(({key,session,id,s})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(s));sessionStorage.setItem(session,id)},{key:STORE_KEY,session:SESSION_KEY,id,s});
  await p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('记忆管理'));await waitForProject(p);
 };
 await openMemory('教师端','T001',store);
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.getByRole('heading',{name:'记忆管理',exact:true}).waitFor();
 await p.getByRole('heading',{name:'分身互动记忆',exact:true}).waitFor();
 assert.equal(await p.getByLabel('按互动对象筛选').count(),1,'interaction memories can be filtered by person');
 assert.equal(await p.getByLabel('按会话类型筛选').count(),1,'interaction memories can be filtered by conversation type');
 assert.equal(await p.getByLabel('搜索互动记忆').count(),1,'interaction memories can be searched');
 assert.equal(await p.getByText(/还没有互动记忆/).count(),1,'empty state explains how memories are created');
 const semanticToggle=p.getByRole('switch',{name:'保存本人分身互动记忆'});
 if(await semanticToggle.getAttribute('aria-checked')!=='true')await semanticToggle.click();
 assert.equal(await semanticToggle.getAttribute('aria-checked'),'true','only own-source memory can be enabled');
 await semanticToggle.click();assert.equal(await semanticToggle.getAttribute('aria-checked'),'false');
 await p.close();p=await browser.newPage({viewport:{width:1440,height:900}});await openMemory('学生端','S001',legacySeedStore());
 await p.getByRole('heading',{name:'记忆管理',exact:true}).waitFor();await p.getByRole('heading',{name:'分身互动记忆',exact:true}).waitFor();
 assert.equal(await p.getByLabel('按互动对象筛选').count(),1,'students can inspect interaction memories');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('Teacher and student memory management shows interaction memory controls');
}finally{await browser?.close();await server.close()}
