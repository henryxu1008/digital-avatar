import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';
const origin='http://127.0.0.1:4297',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4297','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const p=await browser.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.goto(origin);await seedPublishedProduct(p);
 await p.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));
  s.models.push({id:999,provider:'视觉服务',name:'vision-reason',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://vision.example/v1'},inputs:['text','image'],outputs:['text'],tasks:['chat'],features:['reasoning']});
  localStorage.setItem(key,JSON.stringify(s))});await p.reload();
 await btn('管理端').click();await p.getByLabel('校园账号',{exact:true}).fill('A001');await p.getByPlaceholder('请输入密码').fill('Admin@2026');await btn('登录').click();
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('场景路由'));
 await p.getByRole('tab',{name:'智能选模'}).click();
 await p.getByLabel('按会话内容自动选择模型').check();
 await p.getByLabel('复杂推理模型').selectOption('999');
 await p.locator('.smart-order').filter({hasText:'复杂推理'}).getByRole('button',{name:'添加',exact:true}).click();
 await p.getByLabel('图片理解模型').selectOption('999');
 await p.locator('.smart-order').filter({hasText:'图片理解'}).getByRole('button',{name:'添加',exact:true}).click();
 await btn('保存配置').click();await p.getByText('模型分配已保存。',{exact:true}).waitFor();
 await p.getByRole('tab',{name:'路由验证'}).click();
 await p.getByLabel('模拟问题').fill('请推导公式');await btn('验证路由').click();
 await p.getByText(/配置命中 · vision-reason.*智能匹配/).waitFor();
 await p.getByLabel('模拟包含图片').check();await btn('验证路由').click();
 await p.getByText(/配置命中 · vision-reason.*图片理解/).waitFor();
 await btn('退出登录').click();
 await p.goto(origin+'/#/visitor');await btn('资源广场').click();
 await p.locator('article').filter({hasText:'测试学习商品'}).getByRole('button',{name:'开始对话'}).click();
 await p.getByPlaceholder('输入演示密码').fill('Visitor@2026');await btn('登录访客端').click();
 await p.getByText('模型调用设置',{exact:true}).click();await p.getByLabel('使用真实模型调用').check();
 await p.getByLabel('会话消息').fill('请推导这个公式');
 await p.getByLabel('API Key',{exact:true}).fill('vision-test-key');
 const calls=[];
 await p.route('https://vision.example/v1/chat/completions',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  calls.push(route.request().postDataJSON());
  return route.fulfill({headers,json:{choices:[{message:{content:'识别成功'}}],usage:{prompt_tokens:3,completion_tokens:4}}});
 });
 await btn('发送').click();await p.getByText('识别成功',{exact:true}).waitFor();
 await p.locator('.market-compose input[type=file]').setInputFiles({name:'图.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});
 await p.getByLabel('会话消息').fill('请描述图片');await btn('发送').click();
 await p.getByText('识别成功',{exact:true}).nth(1).waitFor();
 assert.equal(calls.length,2);assert.ok(JSON.stringify(calls[1].messages).includes('data:image/png;base64,'));
 console.log('Smart routing browser flow passed');
}finally{await browser?.close();server.kill()}
