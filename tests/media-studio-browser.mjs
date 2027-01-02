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
 await d.getByLabel('媒体接口协议').selectOption('openai-image');
 await d.getByLabel('媒体接口基础地址').fill('https://example.com/v1');await d.getByRole('tab',{name:'计费设置'}).click();await d.getByLabel('平台积分费率（积分 / 张）').fill('2');
 assert.equal(await d.getByLabel('教师端',{exact:true}).count(),0);await d.getByRole('tab',{name:'模型能力'}).click();
 await d.getByText('自定义接口路径（选填）').click();await d.getByLabel('生成路径').fill('/custom/images');
 await d.getByText('允许用户调整图片参数（选填）').click();
 await d.getByLabel('可选尺寸').fill('1024x1024, 1536x1024');
 await d.getByLabel('可选质量').fill('auto, high');
 await d.getByRole('checkbox',{name:/图片生成/}).uncheck();assert.equal(await d.getByLabel('媒体接口协议').count(),0);await d.getByRole('checkbox',{name:/图片生成/}).check();
 assert.equal(await d.getByLabel('媒体接口基础地址').inputValue(),'https://example.com/v1');assert.equal(await d.getByLabel('平台积分费率（积分 / 张）').inputValue(),'2');
 await btn('保存模型').click();await d.waitFor({state:'hidden'});
 await p.getByLabel('搜索模型').fill('image-test');await p.getByLabel('接入类型筛选').selectOption('external');await p.getByLabel('模型状态筛选').selectOption('enabled');
 await p.getByRole('row').filter({hasText:'image-test'}).getByText('已启用').waitFor();
 let payload;
 await p.route('https://example.com/v1/custom/images',async r=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
  payload=r.request().postDataJSON();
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
 await btn('退出登录').click();await login('教师端','T001','Teacher@2026');await route('教师端','媒体生成');
 const workspace=p.locator('.teach-workspace');await workspace.waitFor();
 assert.equal(await p.locator('aside').getByText('媒体生成',{exact:true}).count(),0);
 const tools=workspace.getByRole('button',{name:'教学工具',exact:true});await tools.click();
 await workspace.getByRole('button',{name:/AI 备课/}).waitFor();
 await workspace.getByRole('button',{name:/AI 出题/}).waitFor();
 const review=workspace.getByRole('button',{name:/当前没有待批阅作业/});await review.waitFor();assert.equal(await review.isDisabled(),true);
 assert.equal(await workspace.getByRole('button',{name:/生成教学媒体/}).count(),0);
 await btn('退出登录').click();await login('学生端','S001','Student@2026');await route('学生端','媒体生成');
 await p.getByRole('heading',{name:'无权访问此页面'}).waitFor();
 assert.equal(await p.getByLabel('生成内容',{exact:true}).count(),0);
 console.log('Legacy media route redirects to role-appropriate teaching workspace tools');
}finally{await browser?.close();server.kill()}
