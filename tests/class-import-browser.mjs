import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const origin='http://127.0.0.1:4199';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4199','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();p.on('dialog',d=>d.accept());const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
 await p.goto(origin);
 await p.evaluate(async()=>{const i=await import('/src/identity.ts');let s=i.seedStore(),admin=i.activeUser(s,'A001');s=i.saveUser(s,admin,{id:'S-IMPORT01',name:'导入测试学生',phone:'19900008888',role:'学生端',orgId:'O02',status:'启用',access:'普通'});s=i.saveClass(s,admin,{...s.classes.find(c=>c.id==='C02'),teacherId:'T001'});localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem(i.SESSION_KEY,'A001')});await p.reload();
 const route=(role,page)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page);
 await p.goto(route('管理端','课程与班级'));
 await p.getByRole('article').filter({hasText:'智能体实训班乙'}).getByRole('button',{name:'查看详情',exact:true}).click();
 let d=p.getByRole('dialog',{name:'班级详情'});assert.equal(await btn(d,'管理学生').count(),0);
 await btn(d,'关闭').click();
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));await p.goto(route('教师端','班级与学生'));await p.reload();
 await p.getByRole('article').filter({hasText:'智能体实训班乙'}).getByRole('button',{name:'管理学生'}).click();
 d=p.getByRole('dialog',{name:'管理学生'});await d.getByText('批量添加学生').click();
 const downloadPromise=p.waitForEvent('download');await btn(d,'下载名单模板（CSV）').click();
 const download=await downloadPromise;assert.equal(download.suggestedFilename(),'班级学生名单模板.csv');
 const template=await readFile(await download.path(),'utf8');assert.equal(template.replace(/^\uFEFF/,'').trim(),'学号');
 await d.getByLabel('学生名单').fill('S-IMPORT01');
 await d.locator('input[type=file]').setInputFiles({name:'名单.csv',mimeType:'text/csv',buffer:Buffer.from([0xff,0xfe,0x41])});
 await d.getByText(/请使用 UTF-8 编码/).waitFor();assert.equal(await d.getByLabel('学生名单').inputValue(),'S-IMPORT01');
 await d.locator('input[type=file]').setInputFiles({name:'名单.csv',mimeType:'text/csv',buffer:Buffer.from(template+'S-IMPORT01\r\n')});
 await d.getByText('文件已读取，请校验名单。',{exact:true}).waitFor();
 await btn(d,'校验名单').click();await d.getByText('可添加',{exact:true}).waitFor();
 await d.getByLabel('学生名单').fill('S-IMPORT01\nS-IMPORT01\n不存在');await btn(d,'校验名单').click();
 await d.getByText(/名单内重复/).waitFor();await btn(d,'加入待保存名单').click();
 await d.getByText(/1 行待处理/).waitFor();await d.getByText('批量添加学生').click();
 assert.equal(await d.getByLabel('学生名单').inputValue(),'不存在');
 await btn(d,'保存名单').click();await d.waitFor({state:'hidden'});
 await p.getByRole('article').filter({hasText:'智能体实训班乙'}).getByRole('button',{name:'查看详情'}).click();
 await p.getByRole('dialog',{name:'班级详情'}).getByText(/导入测试学生/).waitFor();
 console.log('Teacher roster bulk import browser flow passed');
}finally{await browser?.close();server.kill()}
