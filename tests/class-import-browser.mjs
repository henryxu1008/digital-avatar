import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const origin='http://127.0.0.1:4199';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4199','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();
 const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
 await p.goto(origin);await btn(p,'管理端').click();await btn(p,'校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill('A001');await p.getByPlaceholder('请输入密码').fill('Admin@2026');await btn(p,'登录').click();
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('课程与班级'));
 await btn(p,'查看详情').first().click();const d=p.getByRole('dialog',{name:'班级详情'});
 await d.getByText('批量导入与审批').click();await d.getByLabel('导入名单').fill('S002\nS002\n不存在');await btn(d,'校验名单').click();
 await d.getByText('名单内重复').waitFor();await btn(d,'提交有效名单').click();
 await d.getByLabel('审批说明').fill('核对身份');await btn(d,'通过').click();await d.getByText(/已通过/).waitFor();
 console.log('Class import browser flow passed');
}finally{if(browser)await browser.close();server.kill()}
