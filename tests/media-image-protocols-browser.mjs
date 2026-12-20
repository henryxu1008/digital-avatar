import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4303',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4303','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();page.setDefaultTimeout(15000);
 await page.goto(origin);await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));await page.reload();
 const btn=n=>page.getByRole('button',{name:n,exact:true});
 await btn('＋ 新增模型').click();const dialog=page.getByRole('dialog',{name:'模型配置'});
 await dialog.getByLabel('供应商或部署方').fill('Grsai');
 await dialog.getByLabel('模型标识').fill('gpt-image-2.6');
 await dialog.getByRole('tab',{name:'模型能力'}).click();
 await dialog.getByRole('checkbox',{name:/对话与理解/}).uncheck();
 await dialog.getByRole('checkbox',{name:/图片生成/}).check();
 await dialog.getByRole('tab',{name:'接口接入'}).click();
 await dialog.getByLabel('启用媒体调用').check();
 await dialog.getByLabel('媒体接口协议').selectOption('grsai-image');
 await dialog.getByLabel('媒体接口基础地址').fill('https://provider.example.com');
 await dialog.getByLabel('图片尺寸或比例').fill('16:9');
 await dialog.getByLabel('图片质量').fill('auto');
 await dialog.getByLabel('图片生成（积分 / 张）').fill('2');
 await dialog.getByRole('tab',{name:'模型能力'}).click();
 await dialog.getByRole('checkbox',{name:/语音合成/}).check();
 await dialog.getByRole('checkbox',{name:/图片生成/}).uncheck();
 await dialog.getByRole('tab',{name:'接口接入'}).click();
 await dialog.getByText('用途已变更，请选择支持当前用途的媒体协议。').waitFor();
 await dialog.getByRole('tab',{name:'模型能力'}).click();
 await dialog.getByRole('checkbox',{name:/图片生成/}).check();
 await dialog.getByRole('checkbox',{name:/语音合成/}).uncheck();
 await dialog.getByRole('tab',{name:'接口接入'}).click();
 assert.equal(await dialog.getByLabel('媒体接口协议').inputValue(),'grsai-image');
 await dialog.getByText(/请求地址预览.*v1\/api\/generate/).waitFor();

 await btn('保存模型').click();await dialog.waitFor({state:'hidden'});
 const row=page.getByRole('row').filter({hasText:'gpt-image-2.6'});
 await row.getByText('Grsai 原生图片生成').waitFor();
 let sent;
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,GET,OPTIONS'};
 await page.route('https://provider.example.com/v1/api/generate',async r=>{
  if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
  sent={body:r.request().postDataJSON(),authorization:r.request().headers().authorization};
  return r.fulfill({headers,json:{status:'succeeded',results:[{url:'https://files.example.com/image.png'}]}});
 });
 await page.route('https://files.example.com/image.png',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII=','base64')}));
 await row.getByRole('button',{name:'测试'}).click();const test=page.getByRole('dialog',{name:'测试模型'});
 await test.getByLabel('API Key',{exact:true}).fill('test-key');await test.getByRole('button',{name:'发送测试'}).click();
 await test.getByAltText('测试生成的图片').waitFor();
 assert.equal(sent.authorization,'Bearer test-key');assert.equal(sent.body.aspectRatio,'16:9');assert.equal(sent.body.model,'gpt-image-2.6');
 await test.getByRole('button',{name:'关闭'}).last().click();
 console.log('Grsai image configuration and preview passed');
}finally{await browser?.close();server.kill()}

