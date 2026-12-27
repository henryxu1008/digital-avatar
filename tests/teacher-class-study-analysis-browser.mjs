import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4267';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4267','--strictPort'],{stdio:'ignore'});
let browser;
try{
 let ready=false;for(let i=0;i<80;i++){try{if((await fetch(origin)).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,250))}
 assert.ok(ready,'isolated test server ready');
 const s=legacySeedStore(),cls=s.classes.find(c=>c.teacherId==='T001');
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},s);
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('学情分析'));await page.reload();
 await page.getByRole('heading',{name:'学习数据概览'}).waitFor();
 const scope=page.getByRole('group',{name:'学情查看范围'});
 await scope.getByRole('button',{name:'班级学习情况',exact:true}).click();
 assert.equal(await scope.getByRole('button',{name:'班级学习情况'}).getAttribute('aria-pressed'),'true');
 await page.getByRole('table').getByText(cls.name,{exact:true}).waitFor();
 await page.getByRole('table').getByText(s.courses.find(c=>c.classId===cls.id).name,{exact:false}).waitFor();
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),'class overview should fit mobile viewport');
 await scope.getByRole('button',{name:'学生学习概况',exact:true}).click();
 await page.getByLabel('搜索学生学情').fill('S001');
 await page.getByRole('button',{name:'查看学情'}).first().click();
 const detail=page.getByRole('dialog',{name:'学生学情详情'});await detail.waitFor();
 assert.equal(await detail.getByRole('heading',{name:/学生/}).count(),1);
 await detail.getByRole('button',{name:'关闭学情详情'}).click();
 await detail.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 console.log('Integrated student/class study overview and mobile layout passed');
}finally{await browser?.close();server.kill()}
