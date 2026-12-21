import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';

const store=seedStore(),first=store.users.find(u=>u.id==='S001');
store.users.push({...first,id:'S901',name:'学生乙'});
store.classes.push({id:'C03',name:'第二实验班',orgId:'O01',teacherId:'T001',studentIds:['S901']});
const origin='http://127.0.0.1:4294',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4294','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},store);
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('教学驾驶舱'));await page.reload();
 await page.locator('.conversation-home').getByRole('button',{name:'小组讨论'}).click();
 const dialog=page.getByRole('dialog',{name:'创建小组讨论'}),classes=dialog.getByLabel('筛选讨论班级');
 const box=await dialog.boundingBox();assert.ok(box.width>=850&&box.height>=700);
 await dialog.getByLabel('讨论名称').fill('跨班讨论');
 await classes.selectOption('C01');await dialog.getByRole('checkbox',{name:/S001/}).check();
 await classes.selectOption('C03');assert.equal(await dialog.getByRole('checkbox',{name:/S001/}).count(),0);
 await dialog.getByRole('checkbox',{name:/S901/}).check();
 await dialog.getByLabel('仅显示已选').check();assert.equal(await classes.isDisabled(),true);
 assert.equal(await dialog.getByRole('checkbox',{name:/S001/}).isChecked(),true);
 assert.equal(await dialog.getByRole('checkbox',{name:/S901/}).isChecked(),true);
 await dialog.getByLabel('仅显示已选').uncheck();await dialog.getByRole('button',{name:'创建讨论'}).click();
 await page.locator('.conversation-home').getByRole('heading',{name:'跨班讨论'}).waitFor();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).discussionRooms[0]);
 assert.deepEqual(new Set(saved.studentIds),new Set(['T001','S001','S901']));
 await page.setViewportSize({width:390,height:844});
 await page.locator('.conversation-home').getByRole('button',{name:'小组讨论'}).click();
 const mobile=page.getByRole('dialog',{name:'创建小组讨论'}),mobileBox=await mobile.boundingBox();
 assert.ok(mobileBox.x>=0&&mobileBox.x+mobileBox.width<=390);
 await mobile.getByLabel('筛选讨论班级').selectOption('C03');await mobile.getByRole('button',{name:'取消'}).click();
 console.log('Teacher discussion class picker browser flow passed');
}finally{await browser?.close();server.kill()}
