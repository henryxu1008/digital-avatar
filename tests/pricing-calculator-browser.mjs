import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4296',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4296','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const p=await browser.newPage(),confirmations=[];p.setDefaultTimeout(15000);p.on('dialog',d=>{confirmations.push(d.message());void d.accept()});
 const btn=n=>p.getByRole('button',{name:n,exact:true});
 await p.goto(origin);await btn('管理端').click();await btn('校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('A001');await p.getByPlaceholder('请输入密码').fill('Admin@2026');await btn('登录').click();
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 await btn('＋ 新增模型').click();let dialog=p.getByRole('dialog',{name:'模型配置'});
 await dialog.getByLabel('供应商或部署方').fill('计算器测试');await dialog.getByLabel('模型标识').fill('pricing-test');
 await dialog.getByLabel('接口基础地址').fill('https://example.com/v1');
 await dialog.getByText('模型积分计算器',{exact:true}).click();
 await dialog.getByLabel('汇率（元 / 美元）').fill('7.2');
 await dialog.getByLabel('输入成本（原币 / 百万 Token）').fill('0.1');
 await dialog.getByLabel('输出成本（原币 / 百万 Token）').fill('0.5');
 await dialog.getByText('费率计算过程与公式',{exact:true}).waitFor();
 await dialog.getByText('用量试算过程与公式',{exact:true}).waitFor();
 await btn('应用计算结果').click();
 assert.equal(await dialog.getByLabel('输入费率（积分 / 1000 Token）').inputValue(),'0.1080');
 assert.equal(await btn('应用计算结果').isDisabled(),true);
 await btn('保存模型').click();await dialog.waitFor({state:'hidden'});
 await p.getByRole('row').filter({hasText:'pricing-test'}).getByRole('button',{name:'配置'}).click();
 dialog=p.getByRole('dialog',{name:'模型配置'});await dialog.locator('select').filter({has:p.locator('option[value="local"]')}).selectOption('local');
 await dialog.getByText('模型积分计算器',{exact:true}).click();
 await dialog.getByLabel('设备购置总价（元）').fill('36000');await dialog.getByLabel('整机平均功率（kW）').fill('1');
 await dialog.getByLabel('电价（元 / kWh）').fill('0.8');await dialog.getByLabel('每月运维成本（元）').fill('424');
 await dialog.getByLabel('活跃时输入吞吐（Token / 秒）').fill('1000');await dialog.getByLabel('活跃时输出吞吐（Token / 秒）').fill('100');
 await dialog.getByText('每月设备折旧',{exact:true}).waitFor();await dialog.getByText('有效运行时间',{exact:true}).waitFor();
 await btn('应用计算结果').click();assert.equal(await dialog.getByLabel('输出费率（积分 / 1000 Token）').inputValue(),'1.6204');
 await dialog.getByLabel('有效利用率（%）').fill('60');
 assert.equal(await btn('应用计算结果').isEnabled(),true);
 await dialog.getByLabel('接口基础地址').fill('http://localhost:8000/v1');await btn('保存模型').click();await dialog.waitFor({state:'hidden'});
 assert.ok(confirmations.some(m=>m.includes('建议值尚未应用')));
 console.log('Pricing calculator browser flow passed');
}finally{await browser?.close();server.kill()}
