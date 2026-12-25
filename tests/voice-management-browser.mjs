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
 await page.evaluate(async()=>{const i=await import('/src/identity.ts');localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2','A001')});
 await page.route('**/api/voice-management',route=>{
  const b=route.request().postDataJSON();
  if(!b)return route.fulfill({json:{config:saved,history:[]}});
  if(b.action==='test'){assert.equal(b.id,saved.presets[0].id);return route.fulfill({json:{mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64')}})}
  if(b.action==='test-draft'){assert.equal(b.key,'secret');return route.fulfill({json:{mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64')}})}
  if(b.action==='save'){assert.equal(b.key,'secret');saved={...b.config,revision:1,hasKey:true,updated:'2026-12-23',actor:'A001'};return route.fulfill({json:{config:saved,history:[]}})}
  throw Error('Unexpected operation');
 });
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('声音库管理'));await page.reload();
 await page.getByRole('heading',{name:'声音库管理'}).waitFor();
 await page.getByRole('button',{name:'添加音色'}).click();
 await page.getByRole('dialog').waitFor();
 await page.getByLabel('声音服务渠道').selectOption('elevenlabs');
 await page.getByLabel('渠道音色 ID').fill('voice123');
 await page.getByLabel('渠道 API Key').fill('secret');
 await page.getByLabel('语音试听费率 / 次').fill('0.1');
 await page.getByLabel('开放官方音色').check();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'生成试听'}).click();
 await page.getByText('试听生成成功。').waitFor();
 await page.getByRole('button',{name:'填写基本信息'}).click();
 await page.getByLabel('音色名称').fill('教学音色');
 await page.getByRole('button',{name:'确认配置'}).click();
 await page.getByRole('button',{name:'保存音色'}).click();
 await page.getByText('声音库配置已保存，师生端将读取最新开放范围。').waitFor();
 assert.equal(saved.presets[0].providerId,'voice123');
 await page.reload();await page.getByText('教学音色',{exact:true}).waitFor();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'试听',exact:true}).click();
 await page.locator('.voice-card-audio').waitFor();
 await page.getByRole('button',{name:'停止',exact:true}).click();
 assert.equal(await page.locator('.voice-card-audio').count(),0);
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 assert.equal(await page.getByLabel('渠道音色 ID').getAttribute('readonly'),'');
 console.log('Voice management external channel workflow passed');
}finally{await browser?.close();server.kill()}
