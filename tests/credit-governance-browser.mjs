import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4201';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4201','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();
 const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
 async function login(role,id,pw){await btn(p,role).click();await btn(p,'校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(pw);await btn(p,'登录').click()}
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 await p.goto(origin);await login('管理端','A001','Admin@2026');await route('管理端','额度与兑换码');
 await btn(p,'兑换码').click();await btn(p,'创建兑换码').click();
 const dialog=p.getByRole('dialog',{name:'创建兑换码'});
 await dialog.getByLabel('兑换码',{exact:true}).fill('CAMPUS-25');await dialog.getByLabel('积分数量').fill('25');await dialog.getByLabel('可兑换人数').fill('1');
 await dialog.getByLabel('截止时间').fill(new Date(Date.now()+86400000).toISOString().slice(0,16));await btn(dialog,'创建兑换码').click();await p.getByText('CAMPUS-25',{exact:true}).waitFor();
 await btn(p,'创建兑换码').click();await btn(dialog,'生成兑换码').click();
 assert.match(await dialog.getByLabel('兑换码',{exact:true}).inputValue(),/^[A-F0-9]{20}$/);
 await dialog.getByLabel('兑换码',{exact:true}).fill('CAMPUS-25');await dialog.getByLabel('积分数量').fill('25');
 await dialog.getByLabel('可兑换人数').fill('1');await dialog.getByLabel('截止时间').fill(new Date(Date.now()+86400000).toISOString().slice(0,16));
 await btn(dialog,'创建兑换码').click();await dialog.getByRole('alert').getByText(/已存在/).waitFor();await btn(dialog,'取消').click();
 const row=p.getByRole('row').filter({hasText:'CAMPUS-25'});await btn(row,'停用').click();
 const confirm=p.getByRole('dialog',{name:'确认兑换码状态'});await btn(confirm,'取消').click();
 await btn(row,'停用').click();await btn(confirm,'确认停用').click();await btn(row,'启用').click();await btn(confirm,'确认启用').click();
 await btn(p,'规则与预算').click();await p.locator('.cw-advanced > summary').click();
 await btn(p,'设置上限').first().click();const budget=p.getByRole('dialog',{name:'课程发放额度'});await budget.getByLabel('月度上限').fill('100');await btn(budget,'保存额度').click();await budget.waitFor({state:'hidden'});
 await btn(p,'调整上限').first().click();await btn(budget,'移除上限').click();await btn(budget,'返回').click();
 await btn(budget,'移除上限').click();await btn(budget,'确认移除').click();await budget.waitFor({state:'hidden'});
 await btn(p,'退出登录').click();await login('学生端','S001','Student@2026');await route('学生端','实验积分');
 await p.getByRole('tab',{name:'兑换码'}).click();await p.getByRole('textbox',{name:'兑换码',exact:true}).fill('CAMPUS-25');await btn(p,'核对兑换').click();await btn(p.getByRole('dialog',{name:'确认兑换'}),'确认到账').click();
 assert.equal(await p.locator('.wallet-total strong').innerText(),'125.0000');
 await btn(p,'退出登录').click();await login('管理端','A001','Admin@2026');await route('管理端','额度与兑换码');await btn(p,'兑换码').click();await p.getByText('CAMPUS-25',{exact:true}).waitFor();
 await route('管理端','对账管理');await p.getByRole('heading',{name:'账本差异核查'}).waitFor();
 console.log('Credit code and reconciliation browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
