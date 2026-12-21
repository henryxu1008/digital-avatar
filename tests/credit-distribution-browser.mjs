import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4239';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4239','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 const s=seedStore(),student=s.users.find(u=>u.id==='S001');
 for(let i=0;i<2100;i++)s.users.push({...student,id:'B'+i,name:'学生'+i,studentNumber:'N'+i});
 browser=await chromium.launch();const p=await browser.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));await p.goto(origin);
 await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},s);
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await p.reload();
 await p.getByRole('button',{name:'学生',exact:true}).click();
 await p.getByText('所属组织',{exact:true}).check();
 await p.getByLabel('选择组织').selectOption(student.orgId);
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('2.5');
 await p.getByRole('button',{name:'核对发放范围'}).click();
 const dialog=p.getByRole('dialog',{name:'确认批量发放'});
 await dialog.getByRole('button',{name:'取消'}).click();
 await p.getByRole('button',{name:'核对发放范围'}).click();
 await dialog.getByRole('button',{name:'确认发放'}).click();
 await p.waitForFunction(()=>{const j=JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditDistributionJobs?.[0];return j&&j.recipients.every(r=>r.status==='success')},{},{timeout:30000});
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.ok(saved.creditDistributionJobs[0].recipients.length>=2101);
 assert.equal(saved.creditDistributionJobs[0].batchIds.length,3);
 assert.equal(saved.personal.B2099.points,2.5);
 await p.getByRole('button',{name:'发放记录',exact:true}).click();
 await p.getByRole('button',{name:'查看任务'}).click();
 const details=p.getByRole('dialog',{name:'发放任务详情'});
 await details.getByLabel('账户状态').selectOption('failed');
 assert.equal(await details.locator('.cw-preview-names > div').count(),0);
 await details.getByRole('button',{name:'关闭'}).click();
 assert.deepEqual(errors,[]);console.log('Large scope distribution browser flow passed');
}finally{if(browser)await browser.close();server.kill()}
