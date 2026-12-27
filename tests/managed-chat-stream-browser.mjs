import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore,seedPersistedStore} from './persisted-store.mjs';
import {createChatFixture} from './chat-stream-fixture.mjs';

const seed=legacySeedStore();
const model={id:901,provider:'OpenAI',name:'fixture',enabled:true,inputs:['text'],outputs:['text'],tasks:['chat'],
 connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}};
seed.models=[model];
seed.modelRouting={...emptyRouting(),defaultModelId:model.id,automaticRouting:true};
const config={modelId:model.id,model:model.name,revision:1,enabled:true,...model.pointRates};
const {server,calls,call}=await createChatFixture(config,'node_modules/.vite-managed-chat-stream');
let browser;
try{
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch();
 const page=await browser.newPage(),errors=[];
 page.setDefaultNavigationTimeout(120000);
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await page.addInitScript(({seed,key,session})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed));
  sessionStorage.setItem(session,'S001');
 },{seed,key:STORE_KEY,session:SESSION_KEY});
 const saved=()=>readPersistedStore(page);
 const studentPage=name=>origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent(name);
 const chat=page.locator('.conversation-home');
 const input=chat.getByLabel('会话消息');
 const preview=page.locator('.chat-stream-preview');
 const send=chat.getByRole('button',{name:/发送/});
 const answer={model:model.name,inputTokens:100,outputTokens:50,text:'完整回答'};
 async function ask(question){
  await input.fill(question);
  const request=await call(()=>send.click());
  assert.equal(request.body.action,'general-ai-chat');
  assert.match(request.accept,/text\/event-stream/);
  return request;
 }
 await page.goto(studentPage('学习驾驶仓'));
 const first=await ask('解释公共产品');
 first.delta('完整');
 await preview.filter({hasText:'完整'}).waitFor();
 assert.equal((await saved()).personal.S001.generalChats?.length||0,0);
 await input.fill('下一条草稿');
 const resumed=await call(()=>first.interrupt());
 assert.equal(resumed.body.streamControl,'resume');
 assert.equal(resumed.body.id,first.body.id);
 assert.equal(resumed.body.streamOffset,2);
 resumed.delta('回答');
 await preview.filter({hasText:answer.text}).waitFor();
 resumed.done(answer);
 await chat.locator('.response-markdown').getByText(answer.text).waitFor();
 assert.equal(await input.inputValue(),'下一条草稿');
 const paid=await saved();
 assert.deepEqual(paid.tokenUsage.map(x=>x.id),[first.body.id]);
 assert.equal(paid.personal.S001.points,seed.personal.S001.points-0.2);

 const interrupted=await ask('继续解释');
 interrupted.delta('暂时可见的回答');
 await preview.filter({hasText:'暂时可见的回答'}).waitFor();
 interrupted.error({error:'模型响应中断。'});
 await chat.getByText('模型响应中断。').waitFor();
 assert.equal(await preview.count(),0);
 const failed=await saved();
 assert.deepEqual(failed.tokenUsage,paid.tokenUsage);
 assert.deepEqual(failed.personal.S001.generalChats,paid.personal.S001.generalChats);
 await chat.getByRole('button',{name:'恢复到输入框'}).click();
 assert.equal(await input.inputValue(),'继续解释');
 const retry=await ask('继续解释');
 assert.equal(retry.body.id,interrupted.body.id);
 retry.done({...answer,text:'补回的完整回答'});
 await chat.locator('.response-markdown').getByText('补回的完整回答').waitFor();
 const recovered=await saved();
 assert.deepEqual(recovered.tokenUsage.map(x=>x.id),[interrupted.body.id,first.body.id]);
 assert.equal(recovered.personal.S001.points,seed.personal.S001.points-0.4);

 // Explicit stop during an avatar test also drops the draft reply without speech or settlement.
 await page.goto(studentPage('我的分身'));
 await page.locator('.personal-avatar-card').first().getByRole('button',{name:'对话测试'}).click();
 const dialog=page.getByRole('dialog',{name:'分身对话测试'});
 await dialog.getByLabel('测试消息').fill('你能怎样帮我');
 const avatar=await call(()=>dialog.getByRole('button',{name:'发送',exact:true}).click());
 assert.equal(avatar.body.action,'avatar-test-chat');
 avatar.delta('不可保存的临时内容');
 await preview.filter({hasText:'不可保存的临时内容'}).waitFor();
 await dialog.getByLabel('测试消息').fill('停止时不要自动提交这条草稿');
 const cancel=await call(()=>dialog.getByRole('button',{name:'停止等待'}).click());
 assert.equal(cancel.body.streamControl,'cancel');
 assert.equal(cancel.body.id,avatar.body.id);
 cancel.done({cancelRequested:true});
 await dialog.getByText('发送未完成').waitFor();
 assert.equal(await dialog.getByLabel('测试消息').inputValue(),'停止时不要自动提交这条草稿');
 assert.equal(await preview.count(),0);
 assert.deepEqual((await saved()).tokenUsage,recovered.tokenUsage);

 // An active client rule must withhold the whole preview, including a term split across deltas.
 const restricted=await saved();
 restricted.safetyRules=[{id:'test-output',enabled:true,scope:'对话输出',term:'敏感词',updatedAt:new Date().toISOString()}];
 await seedPersistedStore(page,restricted);
 await page.goto(studentPage('学习驾驶仓'));await page.reload();
 await chat.waitFor();
 await page.evaluate(()=>{
  window.previewSeen=false;
  new MutationObserver(()=>{if(document.querySelector('.chat-stream-preview'))window.previewSeen=true}).observe(document.body,{childList:true,subtree:true});
 });
 const blocked=await ask('安全检查');
 blocked.delta('包含敏');blocked.delta('感词');
 await chat.getByText('正在生成回复',{exact:true}).waitFor();
 blocked.done({...answer,text:'包含敏感词'});
 await chat.getByText(/本轮无法结算/).waitFor();
 assert.equal(await page.evaluate(()=>window.previewSeen),false);
 assert.deepEqual((await saved()).tokenUsage,recovered.tokenUsage);
 assert.deepEqual(calls.map(x=>x.streamControl||x.action),['general-ai-chat','resume','general-ai-chat','general-ai-chat','avatar-test-chat','cancel','general-ai-chat']);
 assert.deepEqual(errors,[]);
 console.log('General chat streaming, resume, interrupted settlement and avatar cancellation passed');
}finally{await browser?.close();await server.close()}
