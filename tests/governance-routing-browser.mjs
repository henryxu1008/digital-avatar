import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4200';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4200','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();
 const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
 async function login(role,id,pw){await btn(p,role).click();await btn(p,'校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(pw);await btn(p,'登录').click()}
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 await p.goto(origin);await login('学生端','S001','Student@2026');
 await p.evaluate(()=>{const k='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(k));s.personal.S001.avatars[0].visibility='公开';localStorage.setItem(k,JSON.stringify(s))});await p.reload();
 await btn(p,'退出登录').click();await login('管理端','A001','Admin@2026');
 await route('管理端','分身管理');await btn(p,'限制访问').first().click();let d=p.getByRole('dialog',{name:'分身访问治理'});await d.getByLabel('操作原因').fill('审核复核');await btn(d,'确认').click();await btn(p,'恢复访问').waitFor();
 await route('管理端','场景路由');await p.getByLabel('默认模型').selectOption({index:1});await btn(p,'保存配置').click();await btn(p,'验证路由').click();await p.getByText(/配置命中/).waitFor();
 await p.getByLabel('敏感课程仅使用本地模型').count().catch(()=>0);
 assert.equal(await p.getByLabel('测试用户').inputValue(),'S001');console.log('Governance and routing browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
