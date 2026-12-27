import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore} from './persisted-store.mjs';

const origin='http://127.0.0.1:4239';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4239','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install();
 // Simulate an HTTP intranet browser without Web Locks.
 await page.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined,configurable:true}));
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},legacySeedStore());
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await page.reload();
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 await page.getByRole('heading',{name:'先设置发放规则'}).waitFor();
 const layout=page.locator('.ca-settings-layout');
 await page.setViewportSize({width:1800,height:1000});
 const desktop=await layout.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
 assert.equal(desktop,3);
 const schedule=page.locator('.ca-schedule-fields');
 const dateBox=await schedule.locator('input[type=date]').boundingBox();
 const dayBox=await schedule.locator('select').boundingBox();
 assert.ok(dateBox&&dayBox);
 assert.equal(dateBox.y,dayBox.y,'schedule controls should share a top edge');
 assert.equal(dateBox.height,dayBox.height,'schedule controls should have equal heights');
 await page.setViewportSize({width:760,height:900});
 assert.equal(await layout.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
 await page.setViewportSize({width:390,height:844});
 const mobileDate=await schedule.locator('input[type=date]').boundingBox();
 const mobileDay=await schedule.locator('select').boundingBox();
 assert.ok(mobileDate&&mobileDay&&mobileDay.y>mobileDate.y,'schedule controls should stack on narrow screens');
 await page.setViewportSize({width:1440,height:900});
 await page.getByRole('button',{name:'发放记录',exact:true}).click();
 await page.getByText('暂无符合条件的发放记录。',{exact:true}).waitFor();
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 await page.getByRole('button',{name:'自动发放',exact:true}).waitFor();
 await page.locator('.ca-sub').nth(1).getByLabel('每月基础赠送').waitFor();
 for(const name of ['教学积分']){
  const section=page.locator('details.ca-expand').filter({has:page.locator('summary').filter({hasText:name})});
  assert.equal(await section.evaluate(el=>el.open),true,name+' should be open initially');
 }
 for(const name of ['专项补贴','预算限制','服务端调度'])
  assert.equal(await page.locator('.ca-expand > summary').filter({hasText:name}).count(),0,name+' should be hidden without existing configuration');
 const expand=async name=>{
  const summary=page.locator('.ca-expand > summary').filter({hasText:name});
  if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
 };
 const teaching=page.locator('.ca-expand > summary').filter({hasText:'教学积分'});
 await teaching.click();
 assert.equal(await teaching.evaluate(el=>el.parentElement.open),false);
 await page.getByRole('button',{name:'发放记录',exact:true}).click();
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 assert.equal(await teaching.evaluate(el=>el.parentElement.open),false,'manual collapse should survive tab switching');
 await expand('教学积分');
 const teachingCard=await teaching.boundingBox();
 assert.ok(teachingCard);
 const teacherStudent=await page.getByLabel('教师 · 每名课程学生',{exact:true}).boundingBox();
 const studentCourse=await page.getByLabel(/学生 · 每门修读课程/).boundingBox();
 assert.ok(teacherStudent&&studentCourse);
 assert.equal(teacherStudent.y,studentCourse.y,'teaching inputs should align despite the hint');
 assert.equal(teacherStudent.height,studentCourse.height,'teaching inputs should have equal heights');
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.locator('.ca-teaching-details').count(),0);
 await page.setViewportSize({width:1440,height:900});
 assert.equal(await page.getByText('特殊积分规则',{exact:true}).count(),0);
 assert.equal(await page.getByText('计算预览',{exact:true}).count(),0);
 await page.locator('.ca-sub').nth(1).getByLabel('每月基础赠送').fill('987');
 await page.getByRole('button',{name:'放弃修改'}).click();
 await page.getByRole('dialog',{name:'确认放弃修改'}).getByRole('button',{name:'确认放弃'}).click();
 assert.equal(await page.getByRole('button',{name:/移除课程预算/}).count(),0);
 await page.waitForFunction(()=>document.querySelector('.ca-overview h3')?.textContent==='先设置发放规则');
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.ca-sub'))[1]?.querySelectorAll('input')[1]?.value==='0');
 await page.locator('.ca-sub').nth(1).getByLabel('每月基础赠送').fill('987');
 await page.getByRole('heading',{name:'草稿预览'}).waitFor();
 const leavePrompt=page.waitForEvent('dialog');
 const logout=page.getByRole('button',{name:'退出登录'}).click();
 const prompt=await leavePrompt;assert.match(prompt.message(),/未保存/);await prompt.dismiss();await logout;
 await page.getByRole('button',{name:'自动发放',exact:true}).waitFor();
 await page.locator('.ca-sub').nth(1).getByLabel('每月基础赠送').fill('12.5');
 await page.getByLabel('启用自动发放规则').check();
 await page.getByRole('button',{name:'保存规则',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'确认启用自动发放'});
 await dialog.getByRole('button',{name:'确认启用并保存'}).click();
 // Advance the local scheduler's one-minute interval without waiting in real time.
 await page.clock.fastForward(60000);
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditAutomationAwards?.some(a=>a.role==='学生端'&&a.amount===12.5),null,{timeout:15000});
 await page.getByRole('button',{name:'发放记录',exact:true}).click();
 await page.getByLabel('发放来源').waitFor();
 await page.getByPlaceholder('姓名、账号、批次或备注').fill('不存在的账户');
 await page.getByText('暂无符合条件的发放记录。',{exact:true}).waitFor();
 await page.getByRole('button',{name:'清除筛选'}).click();
 await page.getByLabel('发放来源').selectOption('auto');
 await page.getByRole('button',{name:'查看详情'}).first().click();
 await page.getByRole('dialog',{name:'发放详情'}).getByText('系统自动').waitFor();
 await page.getByRole('dialog',{name:'发放详情'}).getByRole('button',{name:'关闭'}).click();
 const downloadPromise=page.waitForEvent('download');
 await page.getByRole('button',{name:'导出筛选结果'}).click();
 assert.equal((await downloadPromise).suggestedFilename(),'积分发放记录.csv');
 await page.getByRole('button',{name:'清除筛选'}).click();
 const saved=await readPersistedStore(page);
 const ids=saved.creditAutomationAwards.map(a=>a.id);
 assert.equal(new Set(ids).size,ids.length);
 for(const a of saved.creditAutomationAwards.filter(a=>a.role==='学生端')){
  assert.ok(saved.personal[a.accountId].ledger.some(l=>l.allocationId===a.id&&l.amount===a.amount));
 }
 const example=saved.creditAutomationAwards.find(a=>a.role==='学生端');
 let remote={configured:true,revision:'r1',enabled:true,issues:[],awards:[{...example,id:'auto:special:browser:'+example.accountId,kind:'special',amount:3,lines:[{label:'测试补贴',amount:3}]}]};
 await page.route('**/api/credit-automation',async route=>{
  if(route.request().method()==='POST'){
   const body=route.request().postDataJSON();
   assert.equal(body.action,'pause');remote={...remote,revision:'r3',enabled:false};
  }
  await route.fulfill({json:remote});
 });
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 // Existing remote schedules remain accessible for safe pause and reconciliation.
 await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('digital-avatar-demo-v2'));s.creditAutomationRemote={revision:'r1',enabled:true};localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s))});
 await page.reload();
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 assert.equal(await page.locator('.ca-expand > summary').filter({hasText:'服务端调度'}).count(),0);
 await page.getByRole('button',{name:'核对历史调度'}).click();
 const recovery=page.getByRole('dialog',{name:'历史调度核对'});
 await recovery.waitFor();
 await page.getByLabel('调度管理令牌').fill('test-token');
 await page.getByRole('button',{name:'清除令牌'}).click();
 assert.equal(await page.getByLabel('调度管理令牌').inputValue(),'');
 await page.getByLabel('调度管理令牌').fill('test-token');
 await page.getByRole('button',{name:'连接并读取状态'}).click();
 await page.getByRole('button',{name:'核对并同步钱包'}).click();
 await page.getByRole('dialog',{name:'确认同步钱包'}).getByRole('button',{name:'确认同步'}).click();
 assert.equal(await page.getByRole('button',{name:'发布规则与名单'}).count(),0);
 await page.getByRole('button',{name:'暂停服务端调度'}).waitFor();
 await page.getByRole('button',{name:'暂停服务端调度'}).click();
 await page.getByRole('dialog',{name:'确认暂停调度'}).getByRole('button',{name:'确认暂停'}).click();
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditAutomationRule?.enabled===false);
 assert.deepEqual(errors,[]);
 console.log('自动积分页面及本地入账检查通过');
}finally{await browser?.close();server.kill()}
