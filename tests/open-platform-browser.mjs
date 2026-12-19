import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4218',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4218','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 const button=name=>p.getByRole('button',{name,exact:true});
 const route=name=>p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent(name));
 await p.goto(origin);await button('管理端').click();await p.getByLabel('校园账号',{exact:true}).fill('A001');await p.getByPlaceholder('请输入密码').fill('Admin@2026');await button('登录').click();await button('退出登录').waitFor();
 await route('API与令牌');await p.getByLabel('令牌名称').fill('测试客户端');await p.getByLabel('每分钟请求上限').fill('1');await button('创建测试令牌').click();
 const value=await p.getByLabel('新生成的测试凭据').inputValue();assert.ok(value.startsWith('demo_'));
 await button('使用刚创建的令牌').click();await button('发送模拟请求').click();await p.getByText(/"code": 200/).waitFor();
 await button('发送模拟请求').click();await p.getByText(/"code": 429/).waitFor();
 p.once('dialog',d=>d.accept());await button('撤销').click();await button('发送模拟请求').click();await p.getByText(/"code": 401/).waitFor();
 await route('外部智能体与通道');
 await p.getByLabel('接入名称').fill('校园助手');await p.getByLabel('接入类型').selectOption('OpenAI兼容');await p.getByLabel('HTTPS 地址').fill('https://agent.campus.test/v1');await p.getByLabel('能力说明').fill('课程答疑');
 await button('保存接入').click();await p.getByText('接入配置已保存。').waitFor();
 await p.getByLabel('接入对象').selectOption({label:'校园助手 · OpenAI兼容'});await button('执行模拟测试').click();await p.getByText('模拟访问 200').waitFor();
 await p.getByLabel('接入名称').fill('测试 Webhook');await p.getByLabel('接入类型').selectOption('Webhook');await p.getByLabel('HTTPS 地址').fill('https://events.campus.test/hook');await p.getByLabel('能力说明').fill('事件回执');await button('保存接入').click();
 const row=p.getByRole('row').filter({hasText:'测试 Webhook'});await row.getByRole('button',{name:'生成或轮换签名密钥'}).click();
 await p.getByLabel('新生成的测试凭据').waitFor();await button('使用刚生成的密钥').click();
 await p.getByLabel('模拟签名错误').check();await button('执行模拟测试').click();await p.getByText(/事件回执 401/).waitFor();
 await p.getByLabel('模拟签名错误').uncheck();await p.getByLabel('模拟连接或处理失败').check();await button('执行模拟测试').click();await p.getByText(/事件回执 503/).waitFor();
 await button('重试事件').click();assert.equal(await button('重试事件').count(),0);
 await route('校园系统集成');await p.getByLabel('契约版本').fill('v1');await p.getByLabel('用户编号',{exact:true}).fill('uid');await p.getByLabel('角色',{exact:true}).fill('role');await button('保存集成配置').click();
 await p.getByLabel('模拟上游超时').check();await button('执行模拟同步').click();await button('重试同步').click();
 await p.getByLabel('外部用户编号').fill('S001');await button('测试认证映射').click();await p.getByText('模拟认证 200').waitFor();
 await button('退出登录').click();await button('学生端').click();await p.getByLabel('校园账号',{exact:true}).fill('S001');await p.getByPlaceholder('请输入密码').fill('Student@2026');await button('登录').click();await button('退出登录').waitFor();
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('资源广场'));
 await p.getByText('校园助手',{exact:true}).waitFor();await button('打开模拟对话').click();await p.getByLabel('测试问题').fill('如何复习');await button('发送模拟问题').click();await p.getByText(/本地模拟响应/).waitFor();
 assert.deepEqual(errors,[]);console.log('Open platform browser flow passed');
}finally{await browser?.close();server.kill()}
