import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';

const store=seedStore();
store.models=[{id:901,provider:'校内',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://localhost:9876/v1'},inputs:['text'],outputs:['text'],tasks:['chat'],pointRates:{inputRate:'1',outputRate:'2'}}];
const origin='http://127.0.0.1:4289';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4289','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();
 for(const [id,role,pageName] of [['S001','学生端','学习驾驶仓'],['T001','教师端','会话工作区']]){
  const page=await browser.newPage(),requests=[];
  await page.addInitScript(()=>{
   window.played=[];
   window.Audio=class{
    constructor(url){this.url=url}
    async play(){window.played.push(this.url)}
    pause(){}
   };
  });
  await page.route('**/api/avatar-voice',async route=>{
   if(route.request().method()==='GET')return route.fulfill({json:{enabled:true,presets:[{id:'official-a',name:'官方女声',description:'自然'},{id:'official-b',name:'官方男声',description:'沉稳'}],previewPoints:1,previewUnit:'request'}});
   requests.push(route.request().postDataJSON());
   return route.fulfill({json:{mime:'audio/wav',audioBase64:'UklGRg==',points:1}});
  });
  await page.route('http://localhost:9876/v1/chat/completions',r=>r.fulfill({headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'},json:{model:'test-model',choices:[{message:{content:'测试回复'}}],usage:{prompt_tokens:100,completion_tokens:50}}}));
  await page.goto(origin);
  await page.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store,id});
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(pageName));await page.reload();
  const workspace=page.locator('.conversation-home');
  await workspace.getByRole('heading',{name:'智能对话',exact:true}).waitFor();
  await workspace.locator('.conversation-voice-menu summary').click();
  await workspace.getByRole('radio',{name:/官方男声/}).click();
  assert.equal(await workspace.locator('.conversation-voice-menu summary').innerText(),'官方男声');
  assert.equal(await workspace.getByText('沉稳',{exact:true}).count(),1);
  await workspace.getByRole('button',{name:/试听当前声音/}).click();
  await page.waitForFunction(()=>window.played.length===1);
  assert.equal(requests[0].id,'official-b');
  assert.equal(requests[0].action,'official-preview');
  await workspace.getByRole('button',{name:'开启语音播放'}).click();
  await workspace.getByLabel('会话消息').fill('你好');
  await workspace.getByRole('button',{name:'发送',exact:true}).click();
  await workspace.getByText('测试回复',{exact:true}).waitFor();
  await page.waitForFunction(()=>window.played.length===2);
  assert.equal(requests[1].id,'official-b');
  assert.equal(requests[1].text,'测试回复');
  await workspace.getByRole('button',{name:'关闭语音播放'}).click();
  await page.reload();
  await workspace.locator('.conversation-voice-menu summary').click();
  assert.equal(await workspace.getByRole('radio',{name:/官方男声/}).getAttribute('aria-checked'),'true');
  await page.close();
 }
 console.log('Student and teacher official voice controls passed');
}finally{await browser?.close();server.kill()}
