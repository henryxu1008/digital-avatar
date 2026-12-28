import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const origin='http://127.0.0.1:4187';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4187','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000);
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);await button('教师端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('T001');await page.getByPlaceholder('请输入密码').fill('Teacher@2026');await button('登录').click();await button('退出登录').waitFor();
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.classes.push({id:'C99',name:'测试三班',orgId:s.classes[0].orgId,teacherId:'T001',studentIds:[]});localStorage.setItem(key,JSON.stringify(s))});
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('课程管理'));await page.reload();
 await button('班级教学计划').first().click();const dialog=page.getByRole('dialog',{name:'班级教学计划'});
 await dialog.getByPlaceholder('输入班级名称、编号或组织').fill('C99');await dialog.getByRole('checkbox').check();
 await dialog.getByLabel('计划开课').fill('2027-03-01');await dialog.getByLabel('计划结课').fill('2027-06-30');
 page.once('dialog',d=>d.dismiss());await button('取消').click();assert.ok(await dialog.isVisible());
 await button('保存教学计划').click();await dialog.waitFor({state:'hidden'});
 await button('课程详情').first().click();const select=page.getByLabel('切换授课班级');await select.selectOption({value:await select.getByRole('option',{name:/测试三班/}).getAttribute('value')});
 assert.ok(await page.getByText('2027-03-01',{exact:true}).isVisible());
 await page.reload();await button('班级教学计划').first().click();await dialog.getByPlaceholder('输入班级名称、编号或组织').fill('C99');
 assert.equal(await dialog.getByLabel('计划开课').inputValue(),'2027-03-01');
 await dialog.getByLabel('计划开课').fill('2027-05-01');
 // Pause the asynchronous switch to the other tab's committed projection.
 // A save during this window must keep the draft and reject the stale root.
 await page.evaluate(()=>new Promise(resolve=>{
  window.reloading=navigator.locks.request('digital-avatar-learning-v1:migration',()=>new Promise(release=>{
   window.release=release;resolve();
  }));
 }));
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.courses.find(c=>c.classId==='C99').teachingStartDate='2027-04-01';const value=JSON.stringify(s);localStorage.setItem(key,value);window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))});
 try{
  await button('保存教学计划').click();
  await dialog.getByRole('alert').filter({hasText:'数据已在其他页面更新'}).waitFor();
  assert.equal(await dialog.getByLabel('计划开课').inputValue(),'2027-05-01');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).courses.find(c=>c.classId==='C99').teachingStartDate),'2027-04-01');
 }finally{await page.evaluate(()=>{window.release();return window.reloading})}
 await page.waitForFunction(async()=>{
  const {currentProject}=await import('/src/local-persistence.ts');
  try{return currentProject().courses.some(c=>c.classId==='C99'&&c.teachingStartDate==='2027-04-01')}
  catch(e){const {StoreConflict}=await import('/src/history-storage.ts');if(e instanceof StoreConflict)return false;throw e}
 });
 // Once the new view has arrived, the dialog still checks its original baseline.
 await button('保存教学计划').click();await dialog.getByRole('alert').filter({hasText:'课程计划或授权可能已变更'}).waitFor();
 page.once('dialog',d=>d.accept());await button('取消').click();await dialog.waitFor({state:'hidden'});
 await button('班级教学计划').first().click();await dialog.getByPlaceholder('输入班级名称、编号或组织').fill('C99');assert.equal(await dialog.getByLabel('计划开课').inputValue(),'2027-04-01');
 await page.setViewportSize({width:375,height:812});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 page.once('dialog',d=>d.accept());await button('解除关联').click();await dialog.waitFor({state:'hidden'});
 await page.setViewportSize({width:1440,height:900});await button('班级教学计划').first().click();await dialog.getByPlaceholder('输入班级名称、编号或组织').fill('C99');
 await dialog.getByRole('checkbox').check();await dialog.getByText('将关联已有课程',{exact:true}).waitFor();
 page.once('dialog',d=>d.accept());await button('保存教学计划').click();await dialog.waitFor({state:'hidden'});
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.courses.find(c=>c.classId==='C99').teachingStartDate='2000-01-01';const value=JSON.stringify(s);localStorage.setItem(key,value);window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))});
 // A synthetic storage event only starts the async project reload. Opening
 // before it finishes freezes the previous date as the dialog's baseline.
 await page.waitForFunction(async()=>{
  const {currentProject}=await import('/src/local-persistence.ts');
  try{return currentProject().courses.some(c=>c.classId==='C99'&&c.teachingStartDate==='2000-01-01')}
  catch{return false}
 });
 await button('班级教学计划').first().click();
 const classRow=dialog.locator('.teaching-plan-row').filter({hasText:'测试三班'});
 const plannedStart=classRow.getByLabel('计划开课');
 assert.equal(await plannedStart.inputValue(),'2000-01-01');
 await plannedStart.fill('2001-01-01');
 assert.ok(await classRow.getByRole('button',{name:'不再提醒'}).isDisabled());
 await plannedStart.fill('2000-01-01');
 page.once('dialog',d=>d.accept());await classRow.getByRole('button',{name:'不再提醒'}).click();
 await classRow.getByRole('button',{name:'恢复开课提醒'}).click();
 await classRow.getByRole('button',{name:'明天提醒'}).click();
 await classRow.getByRole('button',{name:'明天提醒'}).waitFor({state:'hidden'});
 await button('取消').click();await dialog.waitFor({state:'hidden'});
 await button('班级教学计划').first().click();assert.ok(await button('保存教学计划').isDisabled());
 await dialog.getByRole('button',{name:/仅看已选/}).click();assert.equal(await dialog.getByRole('checkbox').count(),2);
 await dialog.locator('.teaching-plan-row').filter({hasText:'测试三班'}).getByRole('button',{name:'查看本班课程'}).click();
 await page.getByLabel('切换授课班级').waitFor();assert.match(await page.getByLabel('切换授课班级').locator('option:checked').textContent(),/测试三班/);
 await button('开课').click();const opening=page.getByRole('dialog',{name:'确认开课'});await opening.getByText(/测试三班/).waitFor();
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.courses.find(c=>c.classId==='C99').teachingStatus='进行中';const value=JSON.stringify(s);localStorage.setItem(key,value);window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))});
 const changed=page.getByRole('dialog',{name:'教学状态已变更'});await changed.getByRole('alert').waitFor();assert.equal(await changed.getByRole('button',{name:'确认结课'}).count(),0);await changed.getByText('关闭',{exact:true}).click();
 await page.locator('.teacher-course-links').getByRole('button',{name:/教材与资料/}).click();
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key)),c=s.classes.find(c=>c.id==='C99');c.teacherId='T002';c.teacherIds=['T002'];const value=JSON.stringify(s);localStorage.setItem(key,value);window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))});
 await page.getByRole('alert').getByText('该班课程已失去授权或已删除').waitFor();await button('返回课程管理').click();await button('课程详情').first().click();
 await button('更多课程操作').first().click();await button('编辑信息').click();assert.ok(await page.getByLabel('课程名称').isDisabled());
 await page.getByLabel('计划开课日期（选填）').fill('2026-09-01');await button('保存课程信息').click();
 await page.getByText('2026-09-01',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);console.log('Course teaching plan browser flow passed');
}finally{await browser?.close();server.kill()}
