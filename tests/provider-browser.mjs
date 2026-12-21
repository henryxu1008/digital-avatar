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
 await page.getByLabel('供应商 API Key').fill(key);
 await button('配置并同步').click();
 await button('全选当前结果').click();
 await button('导入模型').click();
 for(const name of ['alpha','beta']){
  const item=page.getByRole('row').filter({hasText:name});
  await item.getByText('已停用',{exact:true}).waitFor();
  await item.getByRole('button',{name:'测试'}).click();
  await button('发送测试').click();
  await page.getByRole('dialog').getByText(/ok/).waitFor();
  await button('关闭').last().click();
 }
 assert.deepEqual(calls,['alpha','beta']);
 await button('同步模型目录').click();
 await page.getByRole('dialog').getByText('alpha',{exact:false}).waitFor();
 assert.equal(await page.getByRole('dialog').locator('input:disabled').count(),2);
 await button('取消').click();
 await page.setViewportSize({width:390,height:840});
 const picker=page.getByLabel('选择供应商');
 await picker.selectOption({label:'Google Gemini'});
 await page.getByLabel('供应商 API Key').fill('unsaved-draft');
 await picker.selectOption({label:'Mistral'});
 assert.equal(await page.getByLabel('供应商 API Key').inputValue(),'');
 await button('手动添加').click();
 await page.getByRole('dialog').locator('textarea').fill('demo-a,demo-b,demo-a');
 await button('导入模型').click();
 assert.equal(await page.getByRole('row').count(),2);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await picker.selectOption({label:'OpenAI'});
 await button('管理密钥').click();
 await button('清除密钥').click();
 assert.ok(await button('配置并同步').isDisabled());
 await page.setViewportSize({width:1440,height:900});
 assert.ok(!await page.evaluate(k=>JSON.stringify([localStorage,sessionStorage]).includes(k),key));
 await page.reload();
 await page.getByRole("row").filter({hasText:"alpha"}).waitFor();
 await page.getByRole('button',{name:/^OpenAI /}).click();
 assert.ok(await button('配置并同步').isDisabled());
 console.log('Provider import and shared key passed');
}finally{await browser?.close();server.kill()}
