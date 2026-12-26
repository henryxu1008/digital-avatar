import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4318';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4318','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();await page.goto(origin,{waitUntil:'commit'});
 await page.waitForFunction(()=>localStorage.getItem('digital-avatar-demo-v2')!==null,undefined,{timeout:60000});
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts');let s=i.seedStore();const teacher=i.activeUser(s,'T001');
  for(let n=1;n<=4;n++)s=i.publishNotice(s,teacher,['C01'],'通知 '+n,'通知正文 '+n);
  const w=s.works.find(w=>w.studentId==='S001'&&w.status==='待提交');
  if(!w)throw Error('缺少待提交作业');
  for(let n=1;n<=6;n++)s.works.push({...w,id:900+n,title:'待办 '+n});
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001');
 });
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));await page.reload();
 const tasks=page.locator('.home-priority-tasks'),button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const rows=tasks.locator('.home-task-row');
 await rows.nth(2).waitFor();
 assert.equal(await rows.count(),3);
 await button(tasks,'查看全部事项 →').click();
 await rows.nth(4).waitFor();
 assert.equal(await rows.count(),5);
 await button(tasks,'下一页').click();assert.equal(await button(tasks,'下一页').isDisabled(),true);
 await button(tasks,'收起事项').click();await button(tasks,'去作答').first().click();
 await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));
 const notices=page.locator('.home-priority-notices');await button(notices,'查看全部 →').click();
 const dialog=page.getByRole('dialog',{name:'消息通知'});await dialog.waitFor();
 assert.equal(await dialog.getByRole('button',{name:/教学通知/}).getAttribute('aria-pressed'),'true');
 await page.keyboard.press('Escape');await button(notices,'查看全部 →').click();
 assert.equal(await dialog.getByRole('button',{name:/教学通知/}).getAttribute('aria-pressed'),'true');
 console.log('Student dashboard tasks and notifications passed');
}finally{await browser?.close();server.kill()}
