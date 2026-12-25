import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:5319';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5319','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 await page.getByRole('button',{name:'＋ 新增模型'}).click();
 const d=page.getByRole('dialog',{name:'模型配置'});
 await d.getByLabel('供应商或部署方').fill('阿里云百炼（北京）');
 await d.getByLabel('模型标识').fill('qwen-audio-3.1-tts-flash');
 await d.getByRole('tab',{name:'模型能力'}).click();
 await d.getByRole('checkbox',{name:/对话与理解/}).uncheck();
 await d.getByRole('checkbox',{name:/语音合成/}).check();
 await d.getByText('百炼接口已匹配').waitFor();
 assert.equal(await d.getByLabel('媒体接口协议').inputValue(),'qwen-audio-tts');
 assert.equal(await d.getByLabel('媒体接口基础地址').count(),0);
 assert.equal(await d.getByLabel('默认音色 ID').inputValue(),'longanhuan_v3.1');
 assert.equal(await d.getByText('开放角色',{exact:true}).count(),0);
 assert.equal(await d.locator('[data-media-field="token-input"]').count(),0);
 await d.getByRole('tab',{name:'计费设置'}).click();
 await d.getByLabel('报价币种').selectOption('CNY');
 await d.getByLabel('输入成本（元 / 百万 Token）').fill('1');
 await d.getByLabel('输出成本（元 / 百万 Token）').fill('2');
 await d.getByText('自动计算的积分费率').waitFor();
 await d.getByRole('button',{name:'保存模型'}).click();
 await d.getByText('请先在供应商配置中将百炼业务空间和密钥保存到服务端。').waitFor();
 await page.evaluate(async()=>{
  const {STORE_KEY,seedStore}=await import('/src/identity.ts');
  const store=JSON.parse(localStorage.getItem(STORE_KEY)||'null')||seedStore();
  store.models=[{id:98765,provider:'阿里云百炼（北京）',name:'qwen-audio-3.1-tts-flash',enabled:true,
   inputs:['text'],outputs:['audio'],tasks:['speech-synthesis'],features:[],
   mediaBilling:{scope:'external',protocol:'qwen-audio-tts',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1',
    voice:'longanhuan_v3.1',tokenRates:{inputRate:'0.2250',outputRate:'1.8000'},rates:{}}},...store.models];
  localStorage.setItem(STORE_KEY,JSON.stringify(store));
 });
 await page.reload();
 const row=page.getByRole('row').filter({hasText:'qwen-audio-3.1-tts-flash'}).first();
 await row.getByText('输入 0.2250 / 输出 1.8000 积分 / 千 Token').waitFor();
 assert.equal(await row.getByText('未配置',{exact:true}).count(),0);
 console.log('Qwen speech automatic configuration and prerequisite validation passed');
}finally{await browser?.close();server.kill()}
