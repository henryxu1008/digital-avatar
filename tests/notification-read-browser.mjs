import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore,activeUser,publishNotice} from '../src/identity.ts';
import {saveAnnouncement} from '../src/service-linkage.ts';

const origin='http://127.0.0.1:4303';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4303','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 let store=seedStore();
 store=publishNotice(store,activeUser(store,'T001'),['C01'],'课堂安排','周五上课。');
 store=saveAnnouncement(store,activeUser(store,'A001'),{title:'平台更新',content:'更新内容',audience:'全部',status:'已发布'});
 browser=await chromium.launch();const page=await browser.newPage();
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},store);
 const route=async(role,home)=>{await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(home));await page.reload()};
 await route('学生端','学习驾驶仓');
 const trigger=page.getByRole('button',{name:'消息通知'});
 await trigger.locator('.notice-count').waitFor();assert.equal(await trigger.locator('.notice-count').innerText(),'2');
 await trigger.click();const dialog=page.getByRole('dialog',{name:'消息通知'});
 await dialog.getByRole('heading',{name:'平台更新'}).waitFor();
 await page.waitForFunction(()=>!!JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).notificationReads?.S001?.['platform:'+JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).platformAnnouncements[0].id]);
 await dialog.getByRole('button',{name:/教学通知/}).click();
 await dialog.getByText(/发布人 教师甲/).waitFor();
 await page.waitForFunction(()=>Object.keys(JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).notificationReads?.S001||{}).length===2);
 await page.keyboard.press('Escape');await page.reload();
 await trigger.waitFor();assert.equal(await trigger.locator('.notice-count').count(),0);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await route('教师端','教学驾驶舱');
 assert.equal(await trigger.locator('.notice-count').innerText(),'1');
 await trigger.click();await dialog.getByRole('button',{name:/教学通知/}).click();
 await dialog.getByText(/发布人 教师甲/).waitFor();
 await page.keyboard.press('Escape');
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key)),base=s.platformAnnouncements[0];
  s.platformAnnouncements=Array.from({length:15},(_,i)=>({...base,id:'extra-'+i,title:'公告 '+i,readRevision:'revision-'+i,content:'公告内容 '.repeat(100)}));
  localStorage.setItem(key,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001');
 });
 await route('学生端','学习驾驶仓');await trigger.click();
 const content=dialog.locator('.notification-content');
 await content.evaluate(el=>{el.scrollTop=500});
 await dialog.getByRole('button',{name:/教学通知/}).click();
 assert.equal(await content.evaluate(el=>el.scrollTop),0);
 await dialog.getByRole('button',{name:/平台公告/}).click();
 assert.equal(await content.evaluate(el=>el.scrollTop),0);
 await dialog.getByRole('button',{name:'全部标为已读'}).click();
 await dialog.getByRole('status').getByText('已将本分类标为已读').waitFor();
 await page.waitForFunction(()=>!document.querySelector('.notice-trigger .notice-count'));
 await page.keyboard.press('Escape');await page.reload();
 await trigger.waitFor();assert.equal(await trigger.locator('.notice-count').count(),0);
 console.log('Notification read state and teacher attribution passed');
}finally{await browser?.close();server.kill()}
