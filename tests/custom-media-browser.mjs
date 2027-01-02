import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:5318';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5318','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1280,height:900}});
 await p.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 await p.getByRole('button',{name:'＋ 新增模型'}).click();const d=p.getByRole('dialog',{name:'模型配置'});
 await d.getByLabel('供应商或部署方').fill('测试渠道');await d.getByLabel('模型标识').fill('custom-image');
 await d.getByRole('tab',{name:'模型能力'}).click();await d.getByRole('checkbox',{name:/对话与理解/}).uncheck();await d.getByRole('checkbox',{name:/图片生成/}).check();
 await d.getByLabel('媒体接口协议').selectOption('custom-json');await d.getByLabel('媒体接口基础地址').fill('https://example.com/v1');
 await d.getByLabel('协议名称').fill('供应商图片接口');
 await d.getByLabel('鉴权方式').selectOption('api-key');await d.getByText('请求与响应字段映射').click();await d.getByLabel('模型字段').fill('engine');
 await d.getByLabel('内容字段').fill('engine');
 await d.getByText('请求与响应字段映射').click();await d.getByRole('button',{name:'保存模型'}).click();
 await p.waitForFunction(()=>document.activeElement?.getAttribute('data-media-field')==='custom-promptField');
 assert.equal(await d.locator('.media-mapping-details').evaluate(e=>e.open),true);
 await d.getByLabel('内容字段').fill('input');await d.getByLabel('文件数据路径').fill('result.file');
 await d.getByRole('tab',{name:'计费设置'}).click();await d.getByLabel('平台积分费率（积分 / 张）').fill('2');
 await d.getByRole('tab',{name:'模型能力'}).click();
 await d.getByText('高级请求参数（选填）').click();await d.getByLabel('扩展参数 JSON').fill('{"input":"override"}');
 await d.getByRole('button',{name:'保存模型'}).click();
 await p.waitForFunction(()=>document.activeElement?.getAttribute('data-media-field')==='parameters');
 await d.getByLabel('扩展参数 JSON').fill('');
 if(process.env.MEDIA_CONFIG_SCREENSHOT){await d.locator('.model-config-content').evaluate(e=>{e.scrollTop=0});await d.screenshot({path:process.env.MEDIA_CONFIG_SCREENSHOT})}
 await p.setViewportSize({width:390,height:844});
 assert.equal(await d.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
 await p.setViewportSize({width:1280,height:900});
 await d.getByRole('button',{name:'保存模型'}).click();await d.waitFor({state:'hidden'});
 await p.getByRole('row').filter({hasText:'custom-image'}).getByText('供应商图片接口').waitFor();
 let sent;
 await p.route('https://example.com/v1/generate',async r=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'content-type,x-api-key','access-control-allow-methods':'POST,OPTIONS'};
  if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
  sent={headers:r.request().headers(),body:r.request().postDataJSON()};
  return r.fulfill({headers,json:{result:{file:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII='}}});
 });
 await p.getByRole('row').filter({hasText:'custom-image'}).getByRole('button',{name:'测试'}).click();
 const t=p.getByRole('dialog',{name:'测试模型'});await t.getByLabel('API Key',{exact:true}).fill('test-key');
 await t.getByRole('button',{name:'发送测试'}).click();await t.getByAltText('测试生成的图片').waitFor();
 assert.equal(sent.headers['x-api-key'],'test-key');assert.equal(sent.body.engine,'custom-image');assert.ok(sent.body.input);
 console.log('Custom media configuration and request passed');
}finally{await browser?.close();server.kill()}
