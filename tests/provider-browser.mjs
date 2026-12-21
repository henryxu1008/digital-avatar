import {skillStudioFlow} from './skill-studio-flow.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';

const origin='http://127.0.0.1:4357';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4357','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(12000);
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);await seedPublishedProduct(page);await button('管理端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('A001');await page.getByPlaceholder('请输入密码').fill('Admin@2026');await button('登录').click();
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 const row=page.getByRole('row').filter({hasText:'test-model'});await row.waitFor();
 const key='synthetic-provider-credential';
 const calls=[];
 await page.route('https://api.openai.com/v1/**',async route=>{
  const req=route.request();
  assert.equal(req.headers().authorization,'Bearer '+key);
  const model=req.postDataJSON()?.model;
  if(model)calls.push(model);
  await route.fulfill({json:model?{model,choices:[{message:{content:'ok'}}]}:{data:[{id:'alpha'},{id:'beta'},{id:'alpha'}]}});
 });
 await page.getByRole('button',{name:/^OpenAI /}).click();
 await button('供应商配置').click();
 await page.getByLabel('供应商 API Key').fill(key);
 const logos=page.locator('.vendor-scroll img');
 assert.ok(await logos.count()>=13);
 await logos.evaluateAll(nodes=>Promise.all(nodes.map(n=>n.decode())));
 assert.ok(await logos.evaluateAll(nodes=>nodes.every(n=>n.naturalWidth>0)));
 await page.locator('.vendor-modal img').evaluate(n=>n.decode());
 await button('配置并同步').click();
 await button('全选当前结果').click();
 await button('导入模型').click();
 for(const name of ['alpha','beta']){
  const item=page.getByRole('row').filter({hasText:name});
  await item.getByText('待确认能力').waitFor();
  await item.getByRole('button',{name:'配置'}).click();
  const drawer=page.getByRole('dialog',{name:'模型配置'});
  assert.equal(await drawer.getByRole('tab').count(),3);
  await drawer.getByRole('checkbox',{name:/对话与理解/}).check();
  await drawer.getByRole('tab',{name:'计费设置'}).click();
  await drawer.getByText('积分计算器',{exact:true}).first().click();
  await drawer.getByRole('tab',{name:'基本信息'}).click();
  await drawer.getByText('https://api.openai.com/v1',{exact:true}).waitFor();
  await button('保存模型').click();
  await item.getByText('已停用',{exact:true}).waitFor();
  await item.getByRole('button',{name:'测试'}).click();
  await button('发送测试').click();
  await page.getByRole('dialog').getByText(/ok/).waitFor();
  await button('关闭').last().click();
 }
 assert.deepEqual(calls,['alpha','beta']);
 await button('批量启用').click();
 await button('全选可操作模型').click();
 await button('确认批量启用（2）').click();
 await skillStudioFlow(page,origin,key);
 await page.getByRole('button',{name:/^OpenAI /}).click();
 await button('同步模型目录').click();
 await page.getByRole('dialog').getByText('alpha',{exact:false}).waitFor();
 assert.equal(await page.getByRole('dialog').locator('input:disabled').count(),2);
 await button('取消').click();
 await page.getByRole('button',{name:/^OpenRouter /}).click();
 await page.route('https://openrouter.ai/api/v1/models',route=>route.fulfill({json:{data:[
  {id:'vendor/unseen-483',architecture:{input_modalities:['text','image','audio'],output_modalities:['text']},supported_parameters:['tools','reasoning','structured_outputs'],context_length:32000},
  {id:'vendor/second-184',architecture:{input_modalities:['text'],output_modalities:['image']}}
 ]}}));
 await button('供应商配置').click();
 await page.getByLabel('供应商 API Key').fill('synthetic-other-key');
 await button('配置并同步').click();
 await button('全选当前结果').click();
 await button('导入模型').click();
 await page.getByLabel('按能力筛选').selectOption('image');
 assert.equal(await page.getByRole('row').count(),1);
 const vision=page.getByRole('row').filter({hasText:'vendor/unseen-483'});
 for(const label of ['视觉理解','工具调用','推理模式','结构化输出','音频理解'])await vision.getByText(label,{exact:true}).waitFor();
 await page.getByLabel('按能力筛选').selectOption('image-generation');
 await page.getByRole('row').filter({hasText:'vendor/second-184'}).waitFor();
 await page.setViewportSize({width:390,height:840});
 const picker=page.getByLabel('选择供应商');
 await picker.selectOption({label:'Google Gemini'});
 await button('供应商配置').click();
 await page.getByLabel('供应商 API Key').fill('unsaved-draft');
 await page.keyboard.press('Escape');
 await picker.selectOption({label:'Mistral'});
 await button('供应商配置').click();
 assert.equal(await page.getByLabel('供应商 API Key').inputValue(),'');
 await page.keyboard.press('Escape');
 await button('手动添加').click();
 await page.getByRole('dialog').locator('textarea').fill('demo-a,demo-b,demo-a');
 await button('导入模型').click();
 assert.equal(await page.getByRole('row').count(),2);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await picker.selectOption({label:'OpenAI'});
 await button('供应商配置').click();
 await button('清除密钥').click();
 assert.equal(await button('同步模型目录').count(),0);
 await page.setViewportSize({width:1440,height:900});
 assert.ok(!await page.evaluate(k=>JSON.stringify([localStorage,sessionStorage]).includes(k),key));
 await page.reload();
 await page.getByRole("row").filter({hasText:"alpha"}).waitFor();
 await page.getByRole('button',{name:/^OpenAI /}).click();
 assert.equal(await button('同步模型目录').count(),0);
 console.log('Provider import and shared key passed');
}finally{await browser?.close();server.kill()}
