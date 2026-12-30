import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {pagePath} from '../src/semantic-paths.ts';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readPersistedStore,waitForStored} from './persisted-store.mjs';

const store=seedStore();
store.models=[{id:901,provider:'校内',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://localhost:9876/v1'},inputs:['text','image'],outputs:['text'],tasks:['chat'],pointRates:{inputRate:'1',outputRate:'2'}}];
store.modelRouting={...emptyRouting(),automaticRouting:true};
const server=await startDemoServer('general-conversation'),{origin}=server;
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 for(const [user,pageName,cloud] of [['S001','学习驾驶仓'],['T001','会话工作区'],['S001','学习驾驶仓',true]]){
  if(cloud)store.models[0]={...store.models[0],provider:'阿里云百炼（北京）',connection:{kind:'cloud-compatible',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1'}};
  const context=await browser.newContext(),page=await context.newPage();let payload;let releaseReply;const replyGate=new Promise(resolve=>{releaseReply=resolve});
  let holdResponse,release,delayedRequests=0;
  if(cloud)await page.route('**/api/skill-gateway',async route=>{
   const body=route.request().postDataJSON();
   if(body.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[{modelId:901,model:'test-model',revision:1,enabled:true,inputRate:'1',outputRate:'2'}]}});
   assert.equal(body.action,'general-ai-chat');assert.match(route.request().headers().accept,/text\/event-stream/);payload=body;
   if(holdResponse){delayedRequests++;await holdResponse}
   return route.fulfill({json:{model:'test-model',text:'测试回复',inputTokens:100,outputTokens:50}});
  });
  await page.route('http://localhost:9876/v1/chat/completions',async route=>{
   payload=route.request().postDataJSON();
   await replyGate;
   await route.fulfill({json:{model:'test-model',choices:[{message:{content:'测试回复'}}],usage:{prompt_tokens:100,completion_tokens:50}}});
  });
  await page.addInitScript(user=>sessionStorage.setItem('digital-avatar-session-v2',user),user);
  const workspace=page.locator('.conversation-home');
  await openDemoPage(page,origin+pagePath(activeUser(store,user).role,pageName),workspace,{key:'digital-avatar-demo-v2',store});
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
  // Hold the private-turn commit. Until it publishes the charged wallet,
  // neither favorite control may submit an edit based on the prior view.
  if(!cloud)await page.evaluate(()=>new Promise(resolve=>{
   navigator.locks.request('digital-avatar-learning-v1:migration',()=>new Promise(release=>{
    window.resumeTurn=release;resolve();
   }));
  }));
  await workspace.getByRole('button',{name:/发送/}).click();
  if(!cloud){
   try{
    await page.waitForFunction(async()=>(await navigator.locks.query()).pending.some(l=>l.name==='digital-avatar-learning-v1:migration'));
    assert.equal(await workspace.getByRole('button',{name:'收藏当前会话'}).isDisabled(),true);
    assert.equal(await workspace.locator('.chat-row-favorite').first().isDisabled(),true);
   }finally{await page.evaluate(()=>window.resumeTurn())}
  }
  await waitForStored(page,s=>s.personal[user]?.generalChats?.[0]?.messages.length===4);
  assert.ok(JSON.stringify(payload.messages).includes('公共产品具有非排他性'));
  assert(payload.messages.some(m=>m.role==='assistant'&&m.content==='测试回复'),'follow-up uses the prior assistant message, not the preview');
  await workspace.getByRole('button',{name:'收藏当前会话'}).click();
  await workspace.getByRole('button',{name:'取消收藏当前会话'}).waitFor();
  assert.equal(await page.locator('aside[role=alert]').count(),0);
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
  const saved=await waitForStored(page,s=>s.personal[user]?.generalChats?.some(c=>c.title==='经济学讨论'&&!c.archivedAt));
  assert.equal(saved.personal[user].generalChats[0].title,'经济学讨论');
  assert.ok(saved.tokenUsage.some(x=>x.userId===user&&x.points>0));
  if(cloud){
   assert.equal(saved.personal[user].generalChats[0].messages.at(-1).usageId,payload.id);
   // The peer's append reaches React before the old gateway response.
   // A compare-and-swap using only the newly refreshed view would succeed.
   holdResponse=new Promise(resolve=>{release=resolve});
   const received=page.waitForRequest(r=>r.url()===origin+'/api/skill-gateway'&&r.postDataJSON()?.action==='general-ai-chat');
   await workspace.getByLabel('会话消息').fill('请解释新的问题');
   await workspace.getByRole('button',{name:/发送/}).click();
   const request=(await received).postDataJSON().id;
   const peer=await page.context().newPage();
   try{
    await peer.route(origin+'/chat-peer',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>peer</title>'}));
    await peer.goto(origin+'/chat-peer');
    await peer.evaluate(async user=>{
     sessionStorage.setItem('digital-avatar-session-v2',user);
     const repo=await import('/src/local-persistence.ts');
     const {store:s,issue}=await repo.openLocalProject();
     if(issue)throw Error(issue);
     const p=s.personal[user],[c,...others]=p.generalChats;
     const appended={...c,messages:[...c.messages,{id:'peer1',role:'user',text:'来自另一页的问题'},
      {id:'peer2',role:'assistant',text:'来自另一页的回答'}]};
     await repo.persistPrivateTurn({...s,personal:{...s.personal,[user]:{...p,generalChats:[appended,...others]}}},s);
    },user);
    await workspace.getByRole('log').getByText('来自另一页的回答',{exact:true}).waitFor();
   }finally{release();await peer.close()}
   await workspace.getByText(/请核对上次请求/).waitFor();
   const after=await readPersistedStore(page);
   assert.equal(after.personal[user].generalChats[0].messages.at(-1).id,'peer2');
   assert.deepEqual(after.tokenUsage,saved.tokenUsage);
   assert.equal(after.personal[user].points,saved.personal[user].points);
   assert(await page.evaluate(id=>Object.values(JSON.parse(sessionStorage.getItem('managed-chat-pending-v1'))).some(r=>r.id===id),request));
   assert.equal(delayedRequests,1);
  }
  await context.close();
 }
 console.log('Student and teacher general conversation browser flows passed');
}finally{await browser?.close();await server.close()}
