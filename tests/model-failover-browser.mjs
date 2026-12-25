import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';
const origin='http://127.0.0.1:4291',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4291','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const context=await browser.newContext(),p=await context.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.goto(origin);await seedPublishedProduct(p);
 await p.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.models.push({id:999,provider:'OpenAI',name:'backup-text',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://api.openai.com/v1'}});localStorage.setItem(key,JSON.stringify(s))});await p.reload();
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));await p.reload();
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('本地模型'));
 await p.getByRole('heading',{name:'模型目录'}).waitFor();
 await p.waitForURL('**/'+encodeURIComponent('模型管理'));
 assert.equal(await p.getByRole('navigation').getByRole('button',{name:'本地模型',exact:true}).count(),0);
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));await btn('＋ 新增模型').click();
 const modelDialog=p.getByRole('dialog',{name:'模型配置'}),cap=modelDialog.getByRole('region',{name:'模型能力配置'});
 if(process.env.MODEL_CAPABILITY_SCREENSHOT){
  const viewport=p.viewportSize();await p.setViewportSize({width:1100,height:1200});
  await modelDialog.screenshot({path:process.env.MODEL_CAPABILITY_SCREENSHOT});
  if(viewport)await p.setViewportSize(viewport);
 }
 await modelDialog.getByLabel('供应商或部署方').fill('图片服务');await modelDialog.getByLabel('模型标识').fill('image-model');
 await modelDialog.getByRole('tab',{name:'模型能力'}).click();
 const tasks=cap.getByRole('group',{name:'模型用途'});
 await tasks.getByLabel(/图片生成/).check();await tasks.getByLabel(/对话与理解/).uncheck();
 await modelDialog.getByLabel('媒体接口协议').selectOption('openai-image');
 await modelDialog.getByLabel('媒体接口基础地址').fill('https://images.example/v1');await modelDialog.getByRole('tab',{name:'计费设置'}).click();await modelDialog.getByLabel('图片生成（积分 / 张）').fill('2');await btn('保存模型').click();
 const imageRow=p.getByRole('row').filter({hasText:'image-model'});await imageRow.getByText('已启用').waitFor();assert.equal(await imageRow.getByRole('button',{name:'测试'}).count(),1);
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('场景路由'));
 await p.getByLabel('全自动选模').uncheck();
 await p.getByLabel('启用文本故障自动切换').check();await p.getByLabel('添加备用模型').selectOption('999');await btn('添加备用').click();
 await btn('移除').click();assert.equal(await btn('保存配置').isDisabled(),true);
 await p.getByLabel('添加备用模型').selectOption('999');await btn('添加备用').click();
 await p.getByRole('tab',{name:'课程与服务'}).click();
 await btn('设置').first().click();const allocation=p.getByRole('dialog',{name:'设置模型分配'});
 await allocation.getByLabel('指定模型').selectOption('999');await allocation.getByLabel('敏感课程仅使用本地模型').check();
 assert.equal(await allocation.getByRole('button',{name:'应用到草稿'}).isDisabled(),true);
 await allocation.getByRole('button',{name:'取消'}).click();
 await p.getByRole('tab',{name:'基础配置'}).click();await p.getByLabel('允许平台服务使用备用模型').check();await btn('保存配置').click();
 await p.getByText('模型分配已保存。',{exact:true}).waitFor();await btn('退出登录').click();
 const calls=[];
 for(const [host,status] of [['example.com',503],['api.openai.com',200]])await p.route('https://'+host+'/v1/chat/completions',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  calls.push([host,route.request().headers().authorization]);
  return route.fulfill({status,headers,json:status===200?{model:'backup-text',choices:[{message:{content:'备用回复'}}],usage:{prompt_tokens:3,completion_tokens:4}}:{error:'unavailable'}});
 });
 await p.goto(origin+'/#/visitor');await btn('资源广场').click();await p.locator('article').filter({hasText:'测试学习商品'}).getByRole('button',{name:'开始对话'}).click();
 await p.getByLabel('会话消息').fill('请登录后继续');await btn('发送').click();
 await p.getByRole('button',{name:'账号密码',exact:true}).click();await p.getByPlaceholder('输入邮箱或账户编号').fill('V001');await p.getByPlaceholder('请输入密码').fill('Visitor@2026');await btn('登录访客端').click();
 await p.getByText('平台调用状态',{exact:true}).waitFor();
 await p.evaluate(async()=>{
  const {configureProvider,providers}=await import('/src/provider-catalog.ts');
  const {visitorKey}=await import('/src/market-conversations.ts');
  configureProvider(visitorKey(sessionStorage.getItem('digital-avatar-visitor')),providers.find(p=>p.name==='OpenAI'),'shared-test-key');
 });
 await p.getByLabel('API Key',{exact:true}).fill('primary-test-key');await p.getByText('备用服务连接',{exact:true}).click();await p.getByLabel(/备用服务 OpenAI/).fill('backup-test-key');
 await p.getByLabel('会话消息').fill('测试问题');await btn('发送').click();await p.getByRole('log',{name:'资源会话'}).getByText('备用回复',{exact:true}).waitFor();
 assert.deepEqual(calls,[['example.com','Bearer primary-test-key'],['api.openai.com','Bearer backup-test-key']]);
 const override=p.getByLabel(/备用服务 OpenAI/);
 await override.fill('');
 await p.getByLabel('会话消息').fill('恢复供应商密钥');await btn('发送').click();
 await p.getByRole('log',{name:'资源会话'}).getByText('备用回复',{exact:true}).nth(1).waitFor();
 assert.deepEqual(calls.slice(2),[['example.com','Bearer primary-test-key'],['api.openai.com','Bearer shared-test-key']]);
 assert.equal(await override.inputValue(),'');
 await override.fill('another-test-key');
 const saved=await p.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2'));assert.ok(!saved.includes('primary-test-key')&&!saved.includes('backup-test-key')&&!saved.includes('shared-test-key'));
 assert.ok(JSON.parse(saved).serviceUsage[0].fallbackFrom);
 const other=await p.context().newPage();await other.goto(origin);
 await other.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.models.find(m=>m.id===999).connection.endpoint='https://changed.example/v1';localStorage.setItem(key,JSON.stringify(s))});
 await p.waitForFunction(()=>Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes('备用服务 OpenAI'))?.querySelector('input')?.value==='');
 assert.equal(await p.getByLabel(/备用服务 OpenAI/).inputValue(),'');
 assert.equal(await p.getByLabel('API Key',{exact:true}).inputValue(),'primary-test-key');
 await p.route('https://example.com/v1/chat/completions',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  await new Promise(r=>setTimeout(r,1200));try{await route.fulfill({status:503,headers})}catch{}
 });
 await p.getByLabel('会话消息').fill('取消测试');await btn('发送').click();
 await p.waitForFunction(()=>!!document.querySelector('button')&&Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='停止等待'));
 await btn('停止等待').click();await p.getByRole('alert').filter({hasText:'已停止等待'}).waitFor();
 assert.equal(await p.getByLabel('会话消息').inputValue(),'取消测试');
 const after=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).serviceUsage.length);
 assert.equal(after,JSON.parse(saved).serviceUsage.length);await other.close();
 console.log('Model failover browser flow passed');
}finally{await browser?.close();server.kill()}
