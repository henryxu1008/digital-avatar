import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveAvatarCapabilities} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveKnowledge,knowledgeFor,addKnowledgeEntry} from '../src/personal-knowledge.ts';

const origin='http://127.0.0.1:4296';
let s=seedStore();const owner=activeUser(s,'T001');
s=saveAvatarProfile(s,owner,{name:'知识分身',intro:'教学',visibility:'仅自己'});
const avatarId=s.personal[owner.id].avatars.at(-1).id;
s=bindSkill(s,owner,'builtin-outline',avatarId,true);
s=saveKnowledge(s,owner,{name:'税收知识库',intro:''});const base=knowledgeFor(s,owner)[0];
s=addKnowledgeEntry(s,owner,base.id,{sourceType:'手工文本',title:'税收原则',content:'税收原则包括公平与效率。'});
s=saveAvatarCapabilities(s,owner,avatarId,[base.id],[]);
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4296','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(store=>{
  if(location.origin==='null')return;
  if(!sessionStorage.getItem('digital-avatar-session-v2'))sessionStorage.setItem('digital-avatar-session-v2','T001');
  if(!localStorage.getItem('digital-avatar-demo-v2'))localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));
 },s);
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('我的分身'));
 await page.locator('.avatar-overview-card').filter({hasText:'知识分身'}).getByRole('button',{name:'提交审核'}).click();
 const dialog=page.getByRole('dialog',{name:'提交智能服务审核'});
 await dialog.getByLabel('服务名称').fill('税收服务');
 await dialog.getByLabel('关联技能').selectOption('builtin-outline');
 const picker=dialog.getByRole('region',{name:'服务知识资料授权'});
 await picker.getByText('分身已挂载知识库 · 1 个').waitFor();
 await picker.getByText('已选 1 项',{exact:true}).waitFor();
 assert.equal(await picker.getByRole('checkbox',{name:/税收原则/}).isChecked(),true);
 await picker.getByRole('button',{name:'取消本库选择'}).click();
 await picker.getByRole('button',{name:'选择本库资料'}).click();
 await picker.getByPlaceholder('资料名称或知识库').fill('税收');
 await picker.getByRole('checkbox',{name:/税收原则/}).check();
 assert.ok(await picker.getByText('已选 1 项').isVisible());
 await picker.getByRole('checkbox',{name:/税收原则/}).uncheck();
 assert.ok(await picker.getByText('已选 0 项').isVisible());
 await picker.getByRole('checkbox',{name:/税收原则/}).check();
 await dialog.getByLabel('服务与交付说明').fill('解释税收原则');
 await dialog.getByRole('button',{name:'保存草稿'}).click();
 await dialog.waitFor({state:'hidden'});
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('技能商品'));
 assert.equal(await page.getByRole('button',{name:/新建智能服务/}).count(),0);
 await page.getByText('税收服务',{exact:true}).waitFor();
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',store=JSON.parse(localStorage.getItem(key)),personal=store.personal.T001;
  personal.trainingProducts.find(p=>p.name==='税收服务').status='已发布';
  const entry=personal.knowledgeBases[0].entries[0];entry.content='税收原则强调公平、效率与规范。';entry.updatedAt='2027-01-01T00:00:00.000Z';
  localStorage.setItem(key,JSON.stringify(store));
 });
 await page.reload();
 await page.getByText('暂停使用',{exact:true}).waitFor();
 page.once('dialog',d=>d.dismiss());
 await page.getByRole('button',{name:'下架并修改'}).click();
 assert.equal(await page.getByRole('dialog',{name:'编辑智能服务'}).count(),0);
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'下架并修改'}).click();
 const edit=page.getByRole('dialog',{name:'编辑智能服务'}),recovery=edit.getByRole('region',{name:'服务知识资料授权'});
 await recovery.getByText('查看当前版本',{exact:true}).click();
 const currentPreview=page.getByRole('dialog',{name:'资料文本预览'});
 await currentPreview.getByText('税收原则强调公平、效率与规范。',{exact:true}).waitFor();
 await page.keyboard.press('Escape');
 await currentPreview.waitFor({state:'hidden'});
 await edit.waitFor();
 await recovery.getByRole('button',{name:'授权此版本'}).click();
 await edit.getByRole('button',{name:'保存草稿'}).click();
 await edit.waitFor({state:'hidden'});
 // Review the explicitly granted version and detect a later source change.
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',store=JSON.parse(localStorage.getItem(key)),p=store.personal.T001;
  p.trainingProducts.find(x=>x.name==='税收服务').status='待审核';
  store.models=[{id:987,provider:'本地测试',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://127.0.0.1:4329/v1'},pointRates:{inputRate:'1',outputRate:'2'}}];
  store.modelRouting={defaultModelId:987,scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,automaticRouting:false};
  localStorage.setItem(key,JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2','A001');
 });
 await page.goto('about:blank');
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('商品管理'));
 await page.getByRole('button',{name:'师生商品审核'}).click();
 const reviewRequests=[];
 const voiceRequests=[];
 await page.evaluate(()=>{HTMLMediaElement.prototype.play=()=>Promise.resolve()});
 await page.route('**/api/avatar-voice',async route=>{
  const body=route.request().postDataJSON();
  if(body?.action==='review-selection')return route.fulfill({json:{available:true,name:'关联音色'}});
  if(body?.action==='review-preview'){voiceRequests.push(body);return route.fulfill({json:{mime:'audio/wav',audioBase64:'UklGRg==',points:0.01}})}
  return route.continue();
 });
 await page.route('**/api/skill-gateway',async route=>{
  const body=route.request().postDataJSON();
  if(body.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[{modelId:987,model:'test-model',revision:1,enabled:true,inputRate:'1',outputRate:'2'}]}});
  if(body.action==='review-ai-chat'){reviewRequests.push(body);return route.fulfill({json:{text:'税收测试回复',inputTokens:10,outputTokens:20,model:'test-model'}})}
  return route.continue();
 });
 await page.locator('.service-review-card').filter({hasText:'税收服务'}).getByRole('button',{name:'测试对话'}).click();
 const testDialog=page.getByRole('dialog',{name:'分身对话测试'});
 await testDialog.getByText('关联声音 · 关联音色').waitFor();
 await testDialog.getByRole('button',{name:'开启语音播放'}).click();
 await testDialog.getByRole('textbox',{name:'测试消息'}).fill('解释税收原则');
 await testDialog.getByRole('button',{name:'发送',exact:true}).click();
 await testDialog.getByText('税收测试回复',{exact:true}).waitFor();
 await page.waitForFunction(()=>true);
 for(let i=0;i<40&&!voiceRequests.length;i++)await new Promise(r=>setTimeout(r,100));
 assert.equal(voiceRequests.length,1);
 assert.equal(voiceRequests[0].ownerId,'T001');assert.equal(voiceRequests[0].avatarId,avatarId);
 assert.equal(reviewRequests.length,1);
 assert.match(reviewRequests[0].context,/税收原则/);
 await testDialog.getByRole('button',{name:'关闭对话测试'}).click();
 await page.locator('.service-review-card').filter({hasText:'税收服务'}).getByRole('button',{name:'审核'}).click();
 const review=page.getByRole('dialog',{name:'服务审核'});
 await review.getByRole('button',{name:'知识资料',exact:true}).click();
 await review.locator('.service-review-library > summary').click();
 await review.getByText('税收原则',{exact:true}).waitFor();
 await review.getByText('查看授权文本',{exact:true}).click();
 const reviewPreview=page.getByRole('dialog',{name:'资料文本预览'});
 await reviewPreview.getByText('税收原则强调公平、效率与规范。',{exact:true}).waitFor();
 await reviewPreview.getByRole('button',{name:'关闭预览'}).click();
 await review.waitFor();
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',store=JSON.parse(localStorage.getItem(key)),p=store.personal.T001;
  const product=p.trainingProducts.find(x=>x.name==='税收服务'),base=p.knowledgeBases[0];
  product.knowledgeGrants=[];product.knowledgeMountSnapshot=[{id:base.id,name:base.name}];
  localStorage.setItem(key,JSON.stringify(store));
 });
 await page.goto('about:blank');await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('商品管理'));
 await page.getByRole('button',{name:'师生商品审核'}).click();
 await page.locator('.service-review-card').filter({hasText:'税收服务'}).getByRole('button',{name:'审核'}).click();
 await review.getByRole('button',{name:'知识资料',exact:true}).click();
 await review.locator('.service-review-library > summary').click();
 await review.getByText('本次提交未授权资料。',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Product knowledge authorization interaction passed');
}finally{await browser?.close();server.kill()}
