import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';
const origin='http://127.0.0.1:4298',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4298','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const p=await browser.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());
 const btn=name=>p.getByRole('button',{name,exact:true}),route=name=>p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent(name));
 await p.goto(origin);await seedPublishedProduct(p);
 await btn('管理端').click();await btn('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill('A001');await p.getByPlaceholder('请输入密码').fill('Admin@2026');await btn('登录').click();await btn('退出登录').waitFor();
 await route('模型管理');await p.getByRole('row').filter({hasText:'test-model'}).getByRole('button',{name:'配置'}).click();
 const dialog=p.getByRole('dialog',{name:'模型配置'});
 await dialog.getByRole('tab',{name:'积分与成本'}).click();
 await dialog.getByText('高级 · 手动积分费率',{exact:true}).click();await dialog.getByRole('button',{name:'切换为手动定价'}).click();
 await dialog.getByLabel('输入费率（积分 / 1000 Token）').fill('0.1');
 await dialog.getByLabel('输出费率（积分 / 1000 Token）').fill('0.3');
 await dialog.getByLabel('输入成本（元 / 百万 Token）').fill('2');
 await dialog.getByLabel('输出成本（元 / 百万 Token）').fill('4');
 await btn('保存模型').click();
 if(await dialog.getByRole('button',{name:'确认保存'}).count())await dialog.getByRole('button',{name:'确认保存'}).click();
 await dialog.waitFor({state:'hidden'});
 await route('商品管理');
 const item=p.getByRole('article').filter({hasText:'测试学习商品'});
 await item.getByRole('button',{name:'编辑分身',exact:true}).click();
 const official=p.getByRole('dialog',{name:'官方智能分身配置'});
 await official.getByLabel('分身名称').fill('测试学习商品');
 await official.getByLabel('用途说明').fill('学习问答服务，按模型计费');
 await official.getByRole('button',{name:'发布设置'}).click();
 await official.getByLabel('计费方式').selectOption('model');await official.getByRole('button',{name:'保存并更新'}).click();
 await btn('退出登录').click();await p.goto(origin+'/#/visitor');await btn('资源广场').click();
 await p.locator('article').filter({hasText:'测试学习商品'}).getByRole('button',{name:'开始对话'}).click();
 await p.getByPlaceholder('输入演示密码').fill('Visitor@2026');await btn('登录访客端').click();
 await p.getByText('平台调用状态',{exact:true}).waitFor();
 if(await p.getByLabel('使用真实模型调用').count())throw Error('模型计费不应允许关闭真实调用');
 await p.getByLabel('API Key',{exact:true}).fill('test-key');
 await p.route('https://example.com/v1/chat/completions',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  return route.fulfill({headers,json:{choices:[{message:{content:'计费回答'}}],usage:{prompt_tokens:12,completion_tokens:8}}});
 });
 await p.getByLabel('会话消息').fill('你好');await p.locator('.market-selected-service').getByText(/输入 0.1 \/ 输出 0.3 积分/).waitFor();
 await btn('发送').click();await p.getByText('计费回答',{exact:true}).waitFor();
 const usage=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).serviceUsage[0]);
 assert.equal(usage.points,0.0036);assert.equal(usage.inputRate,'0.1');
 console.log('Model pricing browser flow passed');
}finally{await browser?.close();server.kill()}
