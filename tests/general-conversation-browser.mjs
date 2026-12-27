import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readPersistedStore} from './persisted-store.mjs';

const store=seedStore();
store.models=[{id:901,provider:'校内',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://localhost:9876/v1'},inputs:['text','image'],outputs:['text'],tasks:['chat'],pointRates:{inputRate:'1',outputRate:'2'}}];
store.modelRouting={...emptyRouting(),automaticRouting:true};
const origin='http://127.0.0.1:4219';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4219','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 for(const [user,pageName,cloud] of [['S001','学习驾驶仓'],['T001','会话工作区'],['S001','学习驾驶仓',true]]){
  if(cloud)store.models[0]={...store.models[0],provider:'阿里云百炼（北京）',connection:{kind:'cloud-compatible',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1'}};
  const page=await browser.newPage();let payload;let releaseReply;const replyGate=new Promise(resolve=>{releaseReply=resolve});
  if(cloud)await page.route('**/api/skill-gateway',async route=>{
   const body=route.request().postDataJSON();
   if(body.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[{modelId:901,model:'test-model',revision:1,enabled:true,inputRate:'1',outputRate:'2'}]}});
   assert.equal(body.action,'general-ai-chat');assert.match(route.request().headers().accept,/text\/event-stream/);payload=body;
   return route.fulfill({json:{model:'test-model',text:'测试回复',inputTokens:100,outputTokens:50}});
  });
  await page.route('http://localhost:9876/v1/chat/completions',async route=>{
   payload=route.request().postDataJSON();
   await replyGate;
   await route.fulfill({json:{model:'test-model',choices:[{message:{content:'测试回复'}}],usage:{prompt_tokens:100,completion_tokens:50}}});
  });
  await page.goto(origin);
  await page.evaluate(({store,user})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',user)},{store,user});
  await page.goto(origin+'/#/'+encodeURIComponent(activeUser(store,user).role)+'/'+encodeURIComponent(pageName));await page.reload();
  const workspace=page.locator('.conversation-home');await workspace.waitFor();
  const shortMessage='你好，你知道什么是财政学吗';
  await workspace.getByLabel('会话消息').fill(shortMessage);
  await workspace.getByRole('button',{name:/发送/}).click();
  if(!cloud){
   await workspace.getByRole('log').getByText(shortMessage,{exact:true}).waitFor();
   assert.equal(await workspace.getByLabel('会话消息').inputValue(),'');
   await workspace.getByLabel('会话消息').fill('下一条草稿');
   releaseReply();
  }
  await workspace.getByText('测试回复',{exact:true}).waitFor();
  const bubble=workspace.locator('.market-message.from-user .market-bubble').filter({hasText:shortMessage}).first();
  const lines=await bubble.evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);return new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size});
  assert.equal(lines,1,'short user messages should fit on one line');
  if(!cloud){assert.equal(await workspace.getByLabel('会话消息').inputValue(),'下一条草稿');await workspace.getByLabel('会话消息').fill('')}
  assert.equal(cloud?payload.modelId:payload.model,cloud?901:'test-model');
  await workspace.locator('input[type=file]').setInputFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('公共产品具有非排他性。')});
  await workspace.getByLabel('会话消息').fill('总结附件');
  await workspace.getByRole('button',{name:/发送/}).click();
  await page.waitForFunction(user=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).personal[user]?.generalChats?.[0]?.messages.length===4,user);
  assert.ok(JSON.stringify(payload.messages).includes('公共产品具有非排他性'));
  await workspace.getByRole('button',{name:'收藏当前会话'}).click();
  await workspace.getByRole('button',{name:'查看收藏会话'}).click();
  await workspace.getByRole('button',{name:/总结附件/}).first().click();
  await workspace.locator('summary').filter({hasText:'会话管理'}).click();
  await workspace.getByRole('button',{name:'重命名'}).click();
  await page.getByRole('dialog').getByLabel('会话名称').fill('经济学讨论');
  await page.getByRole('button',{name:'保存名称'}).click();
  await workspace.locator('summary').filter({hasText:'会话管理'}).click();
  await workspace.getByRole('button',{name:'归档会话'}).click();
  await workspace.getByRole('button',{name:'查看收藏会话'}).click();
  await workspace.getByLabel('显示已归档').check();
  await workspace.getByRole('button',{name:/经济学讨论/}).first().click();
  await workspace.getByRole('button',{name:'恢复会话'}).click();
  const saved=await readPersistedStore(page);
  assert.equal(saved.personal[user].generalChats[0].title,'经济学讨论');
  assert.ok(saved.tokenUsage.some(x=>x.userId===user&&x.points>0));
  if(cloud)assert.equal(saved.personal[user].generalChats[0].messages.at(-1).usageId,payload.id);
  await page.close();
 }
 console.log('Student and teacher general conversation browser flows passed');
}finally{await browser?.close();server.kill()}
