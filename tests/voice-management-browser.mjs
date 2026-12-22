import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4396';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4396','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();let saved=null;
 await page.goto(origin);
 await page.evaluate(async()=>{const i=await import('/src/identity.ts');if(!localStorage.getItem(i.STORE_KEY))localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2','A001')});
 await page.route('**/api/voice-management',async route=>{
  const b=route.request().postDataJSON();
  if(!b)return route.fulfill({json:{config:saved,history:[]}});
  if(b.action==='save'){assert.equal(b.key,'secret');saved={...b.config,revision:1,hasKey:true,updated:'2026-12-22',actor:'A001'};
   return route.fulfill({json:{config:saved,history:[{revision:1,actor:'A001',updated:'2026-12-22'}]}})}
  if(b.action==='test'){assert.equal(b.id,saved.presets[0].id);return route.fulfill({json:{mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64')}})}
  if(b.action==='catalog')return route.fulfill({json:{voices:[{providerId:'voice456',name:'第二音色',description:'自然'}]}});
  throw Error('Unexpected operation');
 });
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('声音库管理'));await page.reload();
 await page.getByRole('heading',{name:'声音库管理'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'保存配置'}).isDisabled(),true);
 await page.getByLabel('启用声音服务').check();
 await page.getByRole('button',{name:'保存配置'}).click();
 await page.getByRole('alert').getByText('新渠道需要填写 API Key。').waitFor();
 assert.equal(saved,null);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'取消修改'}).click();
 assert.equal(await page.getByLabel('启用声音服务').isChecked(),false);
 await page.getByLabel('渠道 API Key').fill('secret');
 await page.getByLabel('私人音色生成 / 次').fill('2');await page.getByLabel('语音试听 / 次').fill('0.1');
 await page.getByRole('button',{name:'添加音色'}).click();
 await page.getByLabel('音色名称').fill('教学音色');await page.getByLabel('渠道音色 ID').fill('voice123');
 await page.getByLabel('启用声音服务').check();await page.getByRole('button',{name:'保存配置'}).click();
 await page.getByText('声音库配置已保存，师生端将读取最新开放范围。').waitFor();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'测试已保存音色'}).click();
 await page.getByText('渠道测试成功，请播放试听。').waitFor();assert.equal(saved.presets[0].providerId,'voice123');
 assert.equal(await page.getByLabel('渠道 API Key').inputValue(),'');
 assert.equal(await page.getByLabel('渠道音色 ID').getAttribute('readonly'),'');
 await page.getByRole('button',{name:'获取渠道官方音色'}).click();
 await page.getByLabel('渠道官方音色').selectOption('voice456');
 await page.getByRole('button',{name:'加入目录'}).click();
 assert.equal(await page.getByRole('button',{name:'加入目录'}).isDisabled(),true);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'取消修改'}).click();
 assert.equal(await page.getByLabel('渠道音色 ID').count(),1);
 await page.getByLabel('声音服务渠道').selectOption('gateway');
 await page.getByLabel('网关基础地址').fill('https://other.example');
 await page.getByRole('button',{name:'移除旧渠道音色'}).waitFor();
 page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'移除旧渠道音色'}).click();
 assert.equal(await page.getByLabel('渠道音色 ID').inputValue(),'voice123');
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'移除旧渠道音色'}).click();
 assert.equal(await page.getByLabel('渠道音色 ID').count(),0);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'取消修改'}).click();
 assert.equal(await page.getByLabel('渠道音色 ID').inputValue(),'voice123');
 await page.evaluate(async()=>{
  const React=(await import('/node_modules/.vite/deps/react.js')).default;
  const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
  const {OfficialVoiceSelect}=await import('/src/official-voice-select.tsx');
  const el=document.createElement('div');document.body.replaceChildren(el);
  createRoot(el).render(React.createElement(OfficialVoiceSelect,{onChange:id=>{el.dataset.selected=id||''}}));
 });
 // The management mock returns the saved catalog for GET.
 await page.getByLabel('官方音色',{exact:true}).selectOption(saved.presets[0].id);
 assert.equal(await page.locator('body > div').last().getAttribute('data-selected'),saved.presets[0].id);
 console.log('Voice management configuration and test flow passed');
}finally{await browser?.close();server.kill()}
