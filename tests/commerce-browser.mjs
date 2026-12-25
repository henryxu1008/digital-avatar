import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:4191';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4191','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 const route=async(role,name)=>page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));
 const login=async(role,id)=>{await page.getByRole('button',{name:role,exact:true}).click();await page.getByRole('button',{name:'校园账号',exact:true}).click();await page.getByLabel('校园账号',{exact:true}).fill(id);await page.getByPlaceholder('请输入密码').fill(id.startsWith('S')?'Student@2026':'Teacher@2026');await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByRole('button',{name:'退出登录'}).waitFor()};
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 await page.goto(origin);
 // The official catalogue is empty by default. Seed only the E20 integration fixture for this test.
 await page.evaluate(async()=>{
  const identity=await import('/src/identity.ts'),experiments=await import('/src/experiments.ts');
  const store=experiments.clearLegacyOfficialExperiments(identity.seedStore());
  store.experimentTemplates=[{...experiments.officialExperiments.find(t=>t.id==='E20'),teacherOnly:true}];
  localStorage.setItem(identity.STORE_KEY,JSON.stringify(store));
 });
 await page.reload();await login('教师端','T001');await route('教师端','实验安排');
 await button(page,'＋ 安排实验').click();const arrange=page.getByRole('dialog',{name:'安排实验'});
 await arrange.getByLabel('课程',{exact:true}).selectOption('1');await arrange.getByLabel('实验项目',{exact:true}).selectOption('E20');await arrange.getByLabel('截止日期').fill('2027-01-16');
 await arrange.locator('.ea-class-option').first().locator('input[type=checkbox]').check();await button(arrange,'全选本班').click();await button(arrange,'确认发布').click();
 await page.getByRole('button',{name:'退出登录'}).click();await login('学生端','S001');await route('学生端','实验项目');
 await page.getByLabel('搜索实验').fill('E20');const card=page.locator('.experiment-library-card').filter({hasText:'E20'});await button(card,'开始实验').click();await button(card,'查看实验').click();
 const detail=page.getByRole('dialog',{name:'实验详情'});await detail.waitFor();
 await detail.getByRole('tab',{name:'实验操作'}).click();
 console.log('AFTER TAB',await detail.innerText());
 await button(detail,'填入实验成果').waitFor();assert.equal(await button(detail,'填入实验成果').isEnabled(),false);
 await button(detail,'创建模拟订单').click();await button(detail,'重放下单事件').click();await button(detail,'确认并执行').click();await button(detail,'模拟成功交付').click();
 await button(detail,'创建模拟订单').click();await button(detail,'确认并执行').click();await button(detail,'模拟失败退款').click();await button(detail,'重放完成事件').last().click();
 await detail.getByText('账本核对 · 一致',{exact:true}).waitFor();await button(detail,'填入实验成果').click();
 const submit=page.getByRole('dialog',{name:'提交实验成果'});await submit.waitFor();assert.match(await submit.getByLabel('操作记录与成果说明').inputValue(),/E20 本地隔离模拟账本/);
 await button(submit,'提交审核').click();await page.getByText('成果已提交',{exact:true}).waitFor();console.log('E20 browser flow passed');
}finally{if(browser)await browser.close();server.kill()}
