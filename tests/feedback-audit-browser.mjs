import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4198';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4198','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 async function login(role,id){await button(p,role).click();await button(p,'校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(id[0]==='S'?'Student@2026':id[0]==='T'?'Teacher@2026':'Admin@2026');await button(p,'登录').click();await button(p,'退出登录').waitFor()}
 const route=page=>p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent(page));
 await p.goto(origin);await login('学生端','S001');
 await p.locator('.menu-scroll').getByRole('button',{name:'我的账户',exact:false}).click();await button(p,'我的反馈与申诉').click();
 await p.getByLabel('类型').selectOption('申诉');await p.getByLabel('标题',{exact:true}).fill('审核复核');await p.getByLabel('说明',{exact:true}).fill('请核查处理结果');await button(p,'提交申诉').click();
 await p.getByText('审核复核',{exact:false}).first().waitFor();
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('智能体'));await button(p,'查看详情 →').first().click();await p.getByLabel('评分').selectOption('4');await p.getByLabel('意见（可选）').fill('讲解清晰');await button(p,'提交评价').click();await button(p,'退出登录').click();
 await login('管理端','A001');await route('申诉管理');await button(p,'查看详情').click();
 const dialog=p.getByRole('dialog',{name:'反馈与申诉详情'});await dialog.getByLabel('处理说明').fill('已核查');await button(dialog,'答复并完成').click();
 await route('评价与反馈');await button(p,'查看').first().click();const rating=p.getByRole('dialog',{name:'评价详情'});await rating.getByLabel('处理结果').fill('已记录');await button(rating,'确认处理').click();
 await route('日志与审计');await p.getByLabel('搜索审计').fill('申诉');await p.getByRole('button',{name:'查看',exact:true}).first().click();await p.getByRole('dialog',{name:'审计详情'}).waitFor();
 assert.deepEqual(errors,[]);console.log('Feedback and audit browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
