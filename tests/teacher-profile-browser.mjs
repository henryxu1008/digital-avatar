import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';

const origin='http://127.0.0.1:4242';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4242','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const context=await browser.newContext(),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const store=seedStore();store.users.push({...store.users.find(u=>u.id==='T001'),id:'T-OTHER',name:'教师乙',phone:'19900009998',employeeNumber:'E-OTHER'});
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await context.addInitScript(s=>{
  if(!localStorage.getItem('teacher-profile-test-seeded')){
   localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));
   localStorage.setItem('teacher-profile-test-seeded','1');
  }
 },store);
 await page.goto(origin);await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','个人设置'));await page.reload();
 await page.getByText('工号',{exact:true}).waitFor();
 await page.getByRole('button',{name:'编辑个人信息'}).click();
 const dialog=page.getByRole('dialog',{name:'编辑个人信息'});
 await dialog.getByLabel('工号').fill('e-other');await dialog.getByRole('button',{name:'保存'}).click();
 await dialog.getByRole('alert').getByText('该工号已被其他教师使用。').waitFor();
 await dialog.getByLabel('工号').fill(' e-100 ');await dialog.getByLabel('姓名').fill('教师新名');
 await dialog.getByRole('button',{name:'保存'}).click();await dialog.waitFor({state:'hidden'});
 await page.getByText('E-100',{exact:true}).waitFor();
 await page.evaluate(async()=>{await (await import('/src/local-persistence.ts')).flushLearningWrites()});
 await page.reload();await page.getByText('E-100',{exact:true}).waitFor();
 const teacherTab=await context.newPage();await teacherTab.goto(origin);
 await teacherTab.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await teacherTab.goto(route('教师端','个人设置'));await teacherTab.reload();
 await teacherTab.getByRole('button',{name:'编辑个人信息'}).click();
 const stale=teacherTab.getByRole('dialog',{name:'编辑个人信息'});await stale.getByLabel('工号').fill('E-STALE');
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(route('管理端','用户管理'));await page.reload();
 await page.getByLabel('搜索用户').fill('E-100');
 const row=page.getByRole('row').filter({hasText:'教师新名'});await row.waitFor();
 await row.getByRole('button',{name:'详情'}).click();
 await page.getByRole('dialog',{name:'账号详情'}).getByText('E-100',{exact:true}).first().waitFor();
 await page.getByRole('dialog',{name:'账号详情'}).getByRole('button',{name:'关闭'}).first().click();
 await row.getByRole('button',{name:'编辑'}).click();
 const adminEdit=page.getByRole('dialog',{name:'编辑用户'});
 // Hold both the commit and any peer replay until the pending pointer
 // is visible. A synchronous read while it is changing must fail closed.
 await teacherTab.evaluate(async()=>{
  const {currentProject}=await import('/src/local-persistence.ts');
  const {StoreConflict}=await import('/src/learning-database.ts');
  window.readTeacher=currentProject;
  window.hasConflict=()=>{try{currentProject();return false}catch(error){if(error instanceof StoreConflict)return true;throw error}};
  await new Promise(ready=>{
   window.held=navigator.locks.request('digital-avatar-learning-v1:migration',()=>new Promise(release=>{
    window.resume=release;
    ready();
   }));
  });
 });
 await adminEdit.getByLabel('工号').fill('E-101');await adminEdit.getByRole('button',{name:'保存'}).click();await adminEdit.waitFor({state:'hidden'});
 await teacherTab.waitForFunction(()=>window.hasConflict());
 assert.equal(await stale.getByLabel('工号').inputValue(),'E-STALE');
 await teacherTab.evaluate(()=>{window.resume();return window.held});
 // The peer may still be processing the notification after the writer
 // confirms the transaction. Keep the stale draft open throughout.
 await page.evaluate(async()=>await (await import('/src/local-persistence.ts')).flushLearningWrites());
 await teacherTab.waitForFunction(()=>window.readTeacher().users.find(u=>u.id==='T001')?.employeeNumber==='E-101');
 assert.equal(await stale.getByLabel('工号').inputValue(),'E-STALE');
 await stale.getByRole('button',{name:'保存'}).click();
 await stale.getByText('个人信息已被其他操作更新，请重新加载后编辑。').waitFor();
 teacherTab.once('dialog',d=>d.accept());await stale.getByRole('button',{name:'重新加载个人信息'}).click();
 assert.equal(await stale.getByLabel('工号').inputValue(),'E-101');
 await page.getByLabel('搜索用户').fill('E-101');await page.getByRole('row').filter({hasText:'教师新名'}).waitFor();
 await page.goto(route('管理端','课程与班级'));
 await page.getByLabel('搜索班级').fill('E-101');await page.getByRole('article').filter({hasText:'人工智能实验班甲'}).waitFor();
 await page.getByRole('button',{name:'编辑班级'}).first().click();
 const cls=page.getByRole('dialog',{name:'编辑班级'});await cls.getByRole('button',{name:'选择授课教师'}).click();await cls.getByLabel('搜索授课教师').fill('E-101');
 assert.equal(await cls.getByRole('checkbox',{name:/教师新名.*E-101/}).isChecked(),true);
 assert.deepEqual(errors,[]);console.log('Teacher profile browser flow passed');
}finally{await browser?.close();server.kill()}
