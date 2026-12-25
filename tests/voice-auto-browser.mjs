import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4397';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4397','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();let saved=null,tests=0;
 await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts'),s=i.seedStore();
  const base={provider:'OpenAI',enabled:true,inputs:['text'],outputs:['audio'],tasks:['speech-synthesis'],features:[]};
  const billing={scope:'external',protocol:'openai-speech',endpoint:'https://api.openai.com/v1',voice:'alloy',rates:{'speech-synthesis':'1'}};
  s.models=[{...base,id:140,name:'tts-1',mediaBilling:billing},{...base,id:141,name:'tts-1-hd',mediaBilling:{...billing,voice:'nova'}},
   {...base,id:142,provider:'阿里云百炼（北京）',name:'qwen-audio-3.1-tts-flash',
    mediaBilling:{...billing,protocol:'qwen-audio-tts',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1',voice:'longanhuan_v3.1',
     rates:{},tokenRates:{inputRate:'1',outputRate:'1'}}}];
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001');
 });
 await page.route('**/api/skill-gateway',route=>route.fulfill({json:{saved:[{name:'OpenAI',workspace:''},{name:'阿里云百炼（北京）',workspace:''}]}}));
 await page.route('**/api/voice-management',route=>{
  const b=route.request().postDataJSON();
  if(!b)return route.fulfill({json:{config:saved,history:[]}});
  if(b.action==='test-draft'){tests++;assert.equal(b.config.presets[0].providerId,'nova');return route.fulfill({json:{mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64')}})}
  if(b.action==='save'){saved={...b.config,revision:1,hasKey:true,updated:'2026-12-23',actor:'A001'};return route.fulfill({json:{config:saved,history:[]}})}
  throw Error('Unexpected operation');
 });
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('声音库管理'));await page.reload();
 await page.getByRole('button',{name:'添加音色'}).click();
 await page.getByRole('dialog').waitFor();
 assert.equal(await page.getByLabel('渠道音色 ID').inputValue(),'alloy');
 await page.getByLabel('语音合成模型').selectOption({label:'qwen-audio-3.1-tts-flash · 阿里云百炼（北京）'});
 assert.equal(await page.getByLabel('渠道音色 ID').inputValue(),'longanhuan_v3.1');
 assert.ok(await page.getByLabel('渠道音色 ID').locator('option').count()>10);
 await page.getByLabel('渠道音色 ID').selectOption('longanlingxin_v3.1');
 assert.equal(await page.getByText('女声 · 多语种与方言').count(),1);
 await page.getByLabel('语音合成模型').selectOption({label:'tts-1-hd · OpenAI'});
 assert.equal(await page.getByLabel('渠道音色 ID').inputValue(),'nova');
 if(process.env.VOICE_SCREENSHOT)await page.screenshot({path:process.env.VOICE_SCREENSHOT,fullPage:true});
 await page.getByRole('button',{name:'03 确认保存'}).click();await page.getByRole('alert').waitFor();assert.equal(saved,null);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'生成试听'}).click();
 await page.getByText('试听生成成功。').waitFor();assert.equal(tests,1);
 await page.getByRole('button',{name:'填写基本信息'}).click();
 await page.getByLabel('音色名称').fill('教学音色');
 await page.getByRole('button',{name:'确认配置'}).click();
 await page.getByRole('button',{name:'保存音色'}).click();await page.getByText('声音库配置已保存，师生端将读取最新开放范围。').waitFor();
 assert.equal(saved.modelRef.id,141);assert.equal(saved.presets[0].providerId,'nova');
 await page.reload();await page.getByText('nova',{exact:true}).waitFor();
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 assert.equal(await page.getByLabel('渠道音色 ID').inputValue(),'nova');
 console.log('Voice tabs, draft preview, confirmation and persistence passed');
}finally{await browser?.close();server.kill()}
