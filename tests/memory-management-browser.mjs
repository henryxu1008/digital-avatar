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
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 // Seed before bootstrap. Replacing the root during the first IndexedDB
 // migration races the original page's writes and invalidates this session.
 await p.addInitScript(({key,session,s})=>{
  if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(s));
  sessionStorage.setItem(session,'S001');
 },{key:STORE_KEY,session:SESSION_KEY,s:legacySeedStore()});
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('记忆管理'));
 const booted=()=>p.locator('#root > *').first().waitFor({state:'attached',timeout:30000});
 await booted();
 p.setDefaultNavigationTimeout(30000);
 p.setDefaultTimeout(8000);
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.getByRole('heading',{name:'记忆管理',exact:true}).waitFor();
 const toggle=p.locator('.memory-setting-item').filter({hasText:'个人分身'}).getByRole('switch');
 const sw=p.locator('.memory-settings-panel').getByRole('switch').first();
 if(!(await sw.isChecked()))await sw.check();
 await btn('新增记忆').click();const dialog=p.getByRole('dialog',{name:'新增记忆'});
 await dialog.getByLabel('记忆标题').fill('学习偏好');await dialog.getByLabel('记忆内容').fill('我喜欢案例学习');
 await dialog.getByRole('button',{name:'保存记忆'}).click();await dialog.waitFor({state:'hidden'});
 const row=p.getByRole('row').filter({hasText:'我喜欢案例学习'});await row.waitFor();
 await row.getByRole('button',{name:'编辑'}).click();const edit=p.getByRole('dialog',{name:'编辑记忆'});
 await edit.getByLabel('记忆内容').fill('我喜欢图表学习');await edit.getByRole('button',{name:'保存'}).click();
 await edit.waitFor({state:'hidden'});
 await p.reload();await booted();const updated=p.getByRole('row').filter({hasText:'我喜欢图表学习'});await updated.waitFor();
 await updated.getByRole('button',{name:'删除'}).click();await p.getByRole('dialog',{name:'删除记忆'}).getByRole('button',{name:'确认删除'}).click();
 await p.getByRole('dialog',{name:'删除记忆'}).waitFor({state:'hidden'});
 assert.equal(await updated.count(),0);
 await p.getByText('课程学习记忆',{exact:true}).click();
 const courseSwitch=p.locator('.memory-course-settings').getByRole('switch').first();await courseSwitch.setChecked(true);
 await courseSwitch.setChecked(false);assert.deepEqual(errors,[]);
 console.log('Memory settings, create, edit, persistence, delete and course switches passed');
}finally{await browser?.close();server.kill()}
