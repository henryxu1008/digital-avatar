import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {schoolImageFixture,imageRouting} from './school-image-generation-fixture.mjs';
import {png} from './school-vision-fixture.mjs';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';

// Edge talks to the real API, DB, Redis and private asset storage. Only the
// external paid supplier is a local controlled protocol fixture.
test('school general chat: explicit image generation, one settled private original, second device, and an empty catalog does not submit',{timeout:240000},async t=>{
 const f=await schoolImageFixture(t);let first,second;
 try{
  const {openPage,state}=await freeBrowser(t,f,{schoolTransport:f});
  first=await openPage('S001','学生端/学习驾驶仓',1440);
  const prompt='淡蓝色的校园图书馆',title='帮我生成一张'+prompt+'的图片';
  await first.getByLabel('会话消息').fill(prompt);
  await first.getByRole('button',{name:'生成图片',exact:true}).click();
  const log=first.getByRole('log',{name:'聊天记录'});
  const originalButton=log.locator('.chat-attachment button').first();
  try{await originalButton.waitFor({timeout:60000})}catch(e){throw Error(e.message+'; '+JSON.stringify(state.network.slice(-15))+'; '+(await first.locator('body').innerText()).slice(-1600))}
  const row=(await f.call('S001','/conversations')).items.find(r=>r.title===title);
  assert.ok(row,'accepted prompt should own a formal persisted room');
  const detail=await f.call('S001','/conversations/'+row.conversationId),output=detail.messages.find(m=>m.role==='assistant'&&m.image);
  assert.equal(detail.messages.find(m=>m.role==='user')?.text,title);
  assert.ok(output?.image?.file,'missing server-backed generated original');
  assert.equal(output.image.file.sha256,createHash('sha256').update(png).digest('hex'));
  assert.equal(f.state.calls,1);assert.equal(state.submitted,1);
  assert.equal(await log.getByRole('button',{name:'保存到学习笔记'}).count(),0);
  await originalButton.click();
  const photo=log.locator('.chat-attachment img').first();
  await photo.waitFor();assert.equal(await photo.evaluate(img=>img.complete&&img.naturalWidth>0||img.decode().then(()=>img.naturalWidth>0)),true);
  await first.close();first=undefined;

  second=await openPage('S001b','学生端/学习驾驶仓',390);
  const replay=second.getByRole('log',{name:'聊天记录'});
  await replay.waitFor({timeout:60000});
  const openOriginal=replay.locator('.chat-attachment button').first();
  if(!await openOriginal.isVisible()){
   const toggle=second.locator('.chat-mobile-list-toggle');
   if(await toggle.isVisible())await toggle.click();
   await second.getByText(title,{exact:true}).first().click();
  }
  await openOriginal.click({timeout:30000});
  const restored=replay.locator('.chat-attachment img').first();await restored.waitFor();
  assert.equal(await restored.evaluate(async img=>{await img.decode();return img.naturalWidth>0}),true);
  assert.equal(f.state.calls,1);assert.equal(state.submitted,1,'restoring a private file must not rerun the image model');

  // The ordinary compose form is still usable, but an unconfigured image route
  // must not submit the same prompt through either the image or the text model.
  await f.gatewayCall('A001',{action:'platform-workspace-publish',routing:{...imageRouting,capabilityRoutes:{}},expectedRevision:2,requestId:randomUUID()});
  assert.deepEqual((await f.call('S001b','/conversations/image-models')).items,[]);
  const oldRooms=(await f.call('S001b','/conversations')).items.map(r=>r.conversationId);
  const toggle=second.locator('.chat-mobile-list-toggle');
  if(await toggle.isVisible())await toggle.click();
  await second.getByRole('button',{name:'新建会话',exact:true}).click();
  const input=second.getByLabel('会话消息'),noModel='生成图片：画一张课堂海报';
  await input.fill(noModel);await input.press('Enter');
  await second.getByRole('alert').filter({hasText:'当前身份没有可用的校园生图模型'}).first().waitFor();
  assert.equal(await input.inputValue(),noModel);assert.equal(f.state.calls,1);assert.equal(state.submitted,1);
  assert.deepEqual((await f.call('S001b','/conversations')).items.map(r=>r.conversationId),oldRooms);
  assert.deepEqual(state.failures,[]);
 }finally{await first?.close();await second?.close();await f.close()}
});
