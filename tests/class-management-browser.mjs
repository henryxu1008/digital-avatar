import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {seedStore} from '../src/identity.ts';
const origin='http://127.0.0.1:4225',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4225','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(origin);await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},seedStore());
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await page.goto(route('管理端','课程与班级'));await page.reload();
 const card=name=>page.locator('article').filter({hasText:name});
 assert.equal(await card('人工智能实验班甲').getByRole('button',{name:'删除'}).isDisabled(),true);
 await page.getByRole('button',{name:'新增班级'}).click();let dlg=page.getByRole('dialog',{name:'新增班级'});
 await dlg.getByLabel('班级名称').fill('空测试班');await dlg.getByRole('button',{name:'创建班级'}).click();
 await card('空测试班').getByRole('button',{name:'删除'}).click();await page.getByRole('dialog',{name:'删除班级'}).getByRole('button',{name:'确认删除'}).click();
 assert.equal(await card('空测试班').count(),0);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','班级与学生'));await page.reload();
 await card('人工智能实验班甲').getByRole('button',{name:'管理学生'}).click();
 dlg=page.getByRole('dialog',{name:'管理学生'});await dlg.getByLabel('学生甲 · S001').uncheck();
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.classes=s.classes.map(c=>c.id==='C01'?{...c,studentIds:[]}:c);const value=JSON.stringify(s);localStorage.setItem(key,value);window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))});
 await dlg.getByRole('button',{name:'保存名单'}).click();
 await dlg.getByText('学生名单已被其他操作更新，请重新加载后编辑。').waitFor();
 await dlg.getByRole('button',{name:'重新加载名单'}).click();
 await dlg.getByLabel('学生甲 · S001').check();await dlg.getByRole('button',{name:'保存名单'}).click();await dlg.waitFor({state:'hidden'});
 await card('人工智能实验班甲').getByRole('button',{name:'管理学生'}).click();
 dlg=page.getByRole('dialog',{name:'管理学生'});await dlg.getByLabel('学生甲 · S001').uncheck();await dlg.getByRole('button',{name:'保存名单'}).click();await dlg.waitFor({state:'hidden'});
 await card('人工智能实验班甲').getByRole('button',{name:'管理学生'}).click();
 dlg=page.getByRole('dialog',{name:'管理学生'});await dlg.getByLabel('学生甲 · S001').check();await dlg.getByRole('button',{name:'保存名单'}).click();await dlg.waitFor({state:'hidden'});
 assert.equal(await page.getByRole('button',{name:'新增班级'}).count(),0);
 assert.equal(await card('人工智能实验班甲').getByRole('button',{name:'删除'}).count(),0);
 assert.deepEqual(errors,[]);console.log('Class management browser flow passed');
}finally{await browser?.close();server.kill()}
