import test from 'node:test';
import assert from 'node:assert/strict';
import {schoolVisionFixture,png,answer} from './school-vision-fixture.mjs';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';

test('actual Edge school chat uploads an original PNG, sends it through vision and restores the formal answer and attachment on another device',{timeout:180000},async t=>{
 const f=await schoolVisionFixture(t);let p,second;
 try{
  const {openPage,state}=await freeBrowser(t,f,{schoolTransport:f});
  p=await openPage('S001','学生端/学习驾驶仓',1440);
  const composer=p.getByLabel('会话消息');
  await composer.waitFor({timeout:60000});
  const question='观察这张原始图片';
  await p.locator('.chat-new-compose input[type=file]').setInputFiles({name:'observation.png',mimeType:'image/png',buffer:png});
  await p.getByText('图片原件由学校保存，仅本轮发送给已授权的图片理解模型；不自动带入后续对话。',{exact:true}).waitFor();
  await composer.fill(question);await composer.press('Enter');
  try{await p.getByRole('log',{name:'聊天记录'}).getByText(answer,{exact:true}).waitFor({timeout:45000})}
  catch(e){throw Error(e.message+'; '+JSON.stringify(state.network.slice(-12))+'; '+(await p.locator('body').innerText()).slice(-1200))}
  const history=(await f.call('S001','/conversations')).items.find(r=>r.title===question);
  assert.ok(history);const original=await f.call('S001','/conversations/'+history.conversationId);
  assert.equal(original.messages[0].image.file.name,'observation.png');
  assert.equal(original.messages[1].text,answer);
  assert.equal(f.state.calls,1);assert.equal(f.state.payloads[0].question,question);
  await p.close();p=undefined;
  second=await openPage('S001b','学生端/学习驾驶仓',390);
  const log=second.getByRole('log',{name:'聊天记录'});
  await log.waitFor({timeout:60000});
  if(!await log.getByText(answer,{exact:true}).isVisible()){
   const toggle=second.locator('.chat-mobile-list-toggle');
   if(await toggle.isVisible())await toggle.click();
   await second.getByText(question,{exact:true}).first().click();
  }
  await log.getByText(answer,{exact:true}).waitFor({timeout:30000});
  assert.equal(await log.getByRole('button',{name:'保存到学习笔记'}).count(),0);
  await log.getByRole('button',{name:/observation\.png/}).click();
  const image=log.getByRole('img',{name:'observation.png'});await image.waitFor();
  await second.waitForFunction(()=>Array.from(document.querySelectorAll('img')).some(img=>img.alt==='observation.png'&&img.naturalWidth===1&&img.naturalHeight===1));
  const pin=original.messages[0].image;
  await f.call('S001','/resources/'+pin.resourceId+'/archive',200,{expectedRevision:pin.revision});
  await second.reload({waitUntil:'domcontentloaded'});
  await second.getByLabel('会话消息').waitFor({timeout:60000});
  const toggle=second.locator('.chat-mobile-list-toggle');
  if(await toggle.isVisible())await toggle.click();
  const row=second.getByText(question,{exact:true}).first();
  if(await row.isVisible())await row.click();
  await second.getByRole('log',{name:'聊天记录'}).getByRole('button',{name:/observation\.png/}).waitFor({state:'hidden'});
  assert.equal(await second.getByRole('log',{name:'聊天记录'}).getByText(answer,{exact:true}).count(),0);
  assert.equal(f.state.calls,1);assert.equal(state.submitted,1);assert.deepEqual(state.failures,[]);
 }finally{await p?.close();await second?.close();await f.close()}
});
