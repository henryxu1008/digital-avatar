import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4297',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4297','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const p=await browser.newPage();p.setDefaultTimeout(15000);p.on('pageerror',e=>console.error('PAGE ERROR',e));p.on('dialog',d=>d.accept());
 const btn=n=>p.getByRole('button',{name:n,exact:true});
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 async function login(role,id,password){await btn(role).click();await btn('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(password);await btn('登录').click();await btn('退出登录').waitFor()}
 await p.goto(origin);await login('管理端','A001','Admin@2026');await route('管理端','模型管理');
 await btn('＋ 新增模型').click();const d=p.getByRole('dialog',{name:'模型配置'});
 await d.getByLabel('供应商或部署方').fill('测试供应商');await d.getByLabel('模型标识').fill('image-test');
 await d.getByRole('tab',{name:'模型能力'}).click();
 await d.getByRole('checkbox',{name:/对话与理解/}).uncheck();await d.getByRole('checkbox',{name:/图片生成/}).check();
 await d.getByRole('tab',{name:'接口接入'}).click();
 await d.getByLabel('启用媒体调用').check();await d.getByLabel('媒体接口协议').selectOption('openai-image');
 await d.getByLabel('媒体接口基础地址').fill('https://example.com/v1');await d.getByLabel('图片生成（积分 / 张）').fill('2');
 await d.getByLabel('启用媒体调用').uncheck();await d.getByLabel('启用媒体调用').check();
 assert.equal(await d.getByLabel('媒体接口基础地址').inputValue(),'https://example.com/v1');assert.equal(await d.getByLabel('图片生成（积分 / 张）').inputValue(),'2');
 await btn('保存模型').click();await d.waitFor({state:'hidden'});
 await p.getByLabel('搜索模型').fill('image-test');await p.getByLabel('接入类型筛选').selectOption('external');await p.getByLabel('模型状态筛选').selectOption('enabled');
 await p.getByRole('row').filter({hasText:'image-test'}).getByText('已启用').waitFor();
 await p.route('https://example.com/v1/images/generations',async r=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
  return r.fulfill({headers,json:{data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII='}]}});
 });
 await p.getByRole('row').filter({hasText:'image-test'}).getByRole('button',{name:'测试'}).click();
 const test=p.getByRole('dialog',{name:'测试模型'});
 assert.equal(await test.getByRole('button',{name:'发送测试'}).isDisabled(),true);
 await test.getByLabel('API Key',{exact:true}).fill('test-key');
 await test.getByRole('button',{name:'发送测试'}).click();
 await test.getByAltText('测试生成的图片').waitFor();
 await test.getByRole('button',{name:'关闭'}).last().click();
 assert.equal(await p.getByRole('img',{name:'测试生成的图片'}).count(),0);
 await btn('退出登录').click();await login('学生端','S001','Student@2026');await route('学生端','媒体生成');
 await p.getByLabel('生成内容',{exact:true}).fill('一张教学示意图');await p.getByLabel('API Key',{exact:true}).fill('test-key');
 await p.getByLabel('同意将生成内容发送至此接口，并按实际用量扣除积分').check();
 await p.route('https://example.com/v1/images/generations',async r=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
  return r.fulfill({headers,json:{data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII='}]}});
 });
 await p.getByLabel('生成内容',{exact:true}).fill('修改后的教学示意图');
 assert.equal(await p.getByLabel('同意将生成内容发送至此接口，并按实际用量扣除积分').isChecked(),false);
 await p.getByLabel('同意将生成内容发送至此接口，并按实际用量扣除积分').check();
 await btn('生成并扣费').click();await p.getByText('生成完成，已扣除 2.0000 积分。').waitFor();
 const usage=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).mediaUsage[0]);assert.equal(usage.points,2);
 await p.getByRole('img',{name:/生成结果-.*\.png/}).waitFor();await p.getByRole('link',{name:'下载附件'}).waitFor();
 console.log('Media studio browser flow passed');
}finally{await browser?.close();server.kill()}
