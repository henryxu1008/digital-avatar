import {startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readPersistedStore,seedPersistedStore} from './persisted-store.mjs';
const server=await startDemoServer('avatar-test');
const {origin}=server;
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});const p=await browser.newPage();
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 await p.goto(origin);await button(p,'学生端').click();await button(p,'校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('S001');await p.getByPlaceholder('请输入密码').fill('Student@2026');await button(p,'登录').click();
 await button(p,'退出登录').waitFor();
 const requests=[];let fail=false,releaseFirst;const held=Promise.withResolvers(),entered=Promise.withResolvers();
 const pointers=()=>p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.includes("receipt-v1")&&k.includes("local-test")).length);
 const firstGate=new Promise(resolve=>{releaseFirst=resolve});
 const voiceCalls=[];
 await p.route('**/api/avatar-voice',async route=>{
  const body=route.request().postDataJSON();
  if(!body)return route.fulfill({json:{presets:[{id:'official-1',name:'清晰声音',description:'清晰'}],enabled:true,previewPoints:1}});
  if(body.action==='list')return route.fulfill({json:{selected:{kind:'preset',id:'official-1'},clones:[]}});
  voiceCalls.push(body);
  await route.fulfill({json:{mime:'audio/wav',audioBase64:'UklGRg==',points:1}});
 });
 await p.addInitScript(()=>{HTMLMediaElement.prototype.play=function(){return Promise.resolve()}});
 await p.route('**/api/skill-gateway',async route=>{
  const body=route.request().postDataJSON();
  if(body.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[{modelId:987,model:'test-model',revision:1,enabled:true,inputRate:'1',outputRate:'2'}]}});
  if(body.action==='chat-stream-control'){
   assert.equal(body.chatAction,'avatar-test-chat');assert.equal(body.streamControl,'cancel');assert.equal(body.id,requests.at(-1).id);
   return route.fulfill({json:{cancelled:true}});
  }
  assert.equal(body.action,'avatar-test-chat');assert.match(route.request().headers().accept,/text\/event-stream/);requests.push(body);
  if(requests.length===1)await firstGate;
  if(body.messages.at(-1).content==="停止测试"){entered.resolve();await held.promise;return route.abort().catch(()=>{})}
  await route.fulfill({status:fail?500:200,json:fail?{error:'模型调用失败'}:{text:'测试回复\n\n1. **核心观点**\n   - 解释内容\n2. **应用案例**',model:'test-model',inputTokens:10,outputTokens:20}});
 });
 const fixture=await p.evaluate(async s=>{
  s.models=[{id:987,provider:'本地测试',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://127.0.0.1:4329/v1'},pointRates:{inputRate:'1',outputRate:'2'}}];
  s.modelRouting={defaultModelId:987,scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,automaticRouting:false};
  const a=s.personal.S001.avatars[0];if(!a)throw Error('缺少演示分身');
  const {saveSkill,skillsFor,bindSkill}=await import('/src/student-skills.ts');
  const u=s.users.find(x=>x.id==='S001');
  let next=saveSkill(s,u,{name:'测试技能',description:'测试用途',kind:'prompt',fields:[],outputSchema:'{"type":"object"}',config:'回答必须列出三个要点',avatarIds:[],enabled:true});
  const skill=skillsFor(next,u).find(x=>x.name==='测试技能');
  if(!skill)throw Error('技能创建失败');
  next=bindSkill(next,u,skill.id,a.id,true);
  return next;
 },await readPersistedStore(p));
 const initial=fixture.personal.S001.points;
 await seedPersistedStore(p,fixture);
 await p.reload();const sidebar=p.getByRole('navigation',{name:'学生端导航'});
 await button(sidebar,'我的分身').click();
 if(await button(sidebar,'分身列表').count())await button(sidebar,'分身列表').click();
 await button(p.locator('.personal-avatar-card').first(),'对话测试').click();
 const dialog=p.getByRole('dialog',{name:'分身对话测试'}),input=dialog.getByRole('textbox',{name:'测试消息'});
 await button(dialog,'介绍你的主要能力').click();assert.equal(await input.inputValue(),'介绍你的主要能力');
 assert.equal(requests.length,0);assert.equal(await input.evaluate(el=>el===document.activeElement),true);
 assert.equal(await dialog.getByLabel('本轮测试技能').count(),0);
 assert.equal(await dialog.getByPlaceholder('仅在本次弹窗内使用').count(),0);
 await input.fill('第一问');await button(dialog,'发送').click();
 await dialog.getByText('第一问',{exact:true}).waitFor();
 assert.equal(await input.inputValue(),'');
 await dialog.getByText(/模型正在生成回复/).waitFor();releaseFirst();
 await dialog.getByText('测试回复',{exact:true}).waitFor();
 assert.equal(await dialog.locator('.response-markdown ol li ul li').count(),1);
 assert.equal(await dialog.getByText('核心观点',{exact:true}).count(),1);
 await input.fill('第二问');await button(dialog,'发送').click();await dialog.getByText('测试回复',{exact:true}).nth(1).waitFor();
 assert(requests[0].context.includes('回答必须列出三个要点'));
 assert.equal(await pointers(),0);assert.equal(requests.length,2);assert(requests[1].messages.some(m=>m.content==='第一问'));
 fail=true;await input.fill('失败测试');await button(dialog,'发送').click();await dialog.getByRole('alert').waitFor();
 assert.equal(await pointers(),1);const account=(await readPersistedStore(p)).personal.S001;
 const result={points:account.points,entries:account.ledger.filter(l=>l.reason.startsWith('分身对话测试'))};
 assert.equal(result.entries.length,2);assert.equal(Math.round((initial-result.points)*10000),1000);assert.equal(result.entries[0].amount,-0.05);
 await dialog.getByText('关联声音 · 清晰声音').waitFor();
 await button(dialog,'开启语音播放').click();
 await dialog.locator('input[type=file]').setInputFiles({name:'资料.txt',mimeType:'text/plain',buffer:Buffer.from('财政支出资料正文')});
 await dialog.getByText(/待发送 · 资料.txt/).waitFor();
 fail=false;await input.fill('总结附件');await button(dialog,'发送').click();
 await dialog.getByText('测试回复',{exact:true}).nth(2).waitFor();
 assert(requests.at(-1).messages.at(-1).content.includes('财政支出资料正文'));
 await p.waitForTimeout(500);
 assert(voiceCalls.some(c=>c.action==='preview'&&c.avatarId&&c.id==='official-1'));
 await input.fill('停止测试');await button(dialog,'发送').click();await entered.promise;assert.equal(await pointers(),1);
 await button(dialog,'停止等待').click();held.resolve();assert.equal(await pointers(),0);
 await button(dialog,'关闭对话测试').click();assert.equal(await dialog.count(),0);
 await p.reload();await button(p.locator('.personal-avatar-card').first(),'对话测试').waitFor();assert.equal(await dialog.count(),0);
 console.log('Avatar test dialogue, context and billing passed');
}finally{if(browser)await browser.close();await server.close()}
