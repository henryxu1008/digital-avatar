import {waitForStored} from './persisted-store.mjs';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';

let store=seedStore();
const student=activeUser(store,'S001'),teacher=activeUser(store,'T001'),admin=activeUser(store,'A001');
store=saveAvatarProfile(store,teacher,{name:'测试分身',intro:'课程辅导',visibility:'仅自己'});
const avatarId=store.personal[teacher.id].avatars.at(-1).id;
store=bindSkill(store,teacher,'builtin-outline',avatarId,true);
const keys=[];
for(const name of ['提纲商品甲','提纲商品乙']){
 store=saveTrainingProduct(store,teacher,{name,description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(store,teacher).find(p=>p.name===name).id;
 store=changeTrainingProduct(store,teacher,id,'submit');
 store=reviewTrainingProduct(store,admin,teacher.id,id,true,'通过');
 keys.push('service:'+teacher.id+':'+id);
}
const localModel=store.models.find(m=>m.enabled)||store.models[0];
localModel.name='local-test';localModel.provider='local';localModel.connection={kind:'ollama',endpoint:'http://127.0.0.1:11434'};localModel.pointRates={inputRate:'1',outputRate:'2'};localModel.inputs=['text'];localModel.outputs=['text'];localModel.tasks=['chat'];
const origin='http://127.0.0.1:4213',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4213','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const context=await browser.newContext({viewport:{width:1600,height:900}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 let releaseReply;
 const firstReply=new Promise(resolve=>{releaseReply=resolve});
 await page.route('**/api/skill-gateway',async route=>{
  const body=route.request().postDataJSON();
  if(body.action==='market-ai-chat')await firstReply;
  return route.fulfill({json:body.action==='course-ai-available'?{managed:true,configs:[{modelId:localModel.id,model:localModel.name,revision:1,enabled:true,inputRate:'1',outputRate:'2',kind:'ollama',endpoint:'http://127.0.0.1:11434'}]}:{text:'测试回复。',inputTokens:2,outputTokens:3,model:localModel.name}})
 });
 await page.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store,id:student.id});
 await page.goto(origin+'/#/'+encodeURIComponent(student.role)+'/'+encodeURIComponent('学习驾驶仓'));await page.reload();
 const workspace=page.locator('.conversation-home'),favorites=page.locator('.conversation-favorites');
 assert.equal(await workspace.locator('.chat-current-favorite').count(),0);
 const checkLayout=async()=>{const a=await workspace.boundingBox(),b=await page.locator('.home-quick-sidebar').boundingBox();assert.ok(a&&b);return {a,b}};
 {const {a,b}=await checkLayout();assert.ok(b.x>=a.x+a.width-1&&Math.abs(b.y-a.y)<2,'Desktop cards should sit beside the workspace')}
 const cardOrder=await page.locator('.home-quick-sidebar .home-panel').evaluateAll(els=>els.map(e=>['home-priority-tasks','home-priority-courses','conversation-favorites','home-priority-notices','home-priority-advice'].find(c=>e.classList.contains(c))));
 assert.deepEqual(cardOrder,['home-priority-tasks','home-priority-courses','home-priority-notices','home-priority-advice'],'Keyboard order should match card order');
 await page.setViewportSize({width:1280,height:900});
 {const {a,b}=await checkLayout();assert.ok(b.x>=a.x+a.width-1&&Math.abs(b.y-a.y)<2,'Laptop cards should sit beside the workspace')}
 await page.setViewportSize({width:900,height:900});
 {const {a,b}=await checkLayout();assert.ok(b.y>=a.y+a.height-1,'Narrow screens should stack the cards')}
 await page.setViewportSize({width:1600,height:900});
 assert.equal(await favorites.count(),0);
 await workspace.getByRole('button',{name:'使用说明'}).click();
 await workspace.getByText(/点击记录即可继续，星标可收藏/).waitFor();
 await workspace.getByRole('button',{name:'收起说明'}).click();
 await workspace.getByRole('log',{name:'聊天记录'}).waitFor();
 assert.equal(await workspace.getByText('开始一次对话',{exact:true}).count(),0);
 assert.equal(await workspace.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
 assert.equal(await workspace.getByRole('button',{name:'选择智能服务'}).isVisible(),true);
 const choose=async()=>{await workspace.getByRole('button',{name:'选择智能服务'}).click();return page.getByRole('dialog',{name:'选择智能服务'})};
 let dialog=await choose();
 await dialog.getByRole('button',{name:'经济学与管理学'}).waitFor();
 await dialog.getByLabel('搜索智能服务').fill('没有这个商品的关键词');
 await dialog.getByText('暂无匹配的智能服务').waitFor();
 await dialog.getByRole('button',{name:'清除筛选'}).click();
 assert.equal(await dialog.getByRole('checkbox').count(),2);
 assert.equal(await dialog.getByRole('button',{name:'群聊',exact:true}).count(),0);
 assert.equal(await dialog.getByRole('button',{name:'未分类',exact:true}).count(),0);
 await dialog.getByRole('button',{name:'经济学与管理学'}).click();
 await dialog.getByLabel('搜索智能服务').fill('提纲商品甲');
 assert.equal(await dialog.getByRole('checkbox').count(),1);
 await dialog.getByRole('checkbox',{name:/提纲商品甲/}).check();
 await dialog.getByLabel('搜索智能服务').fill('');
 await dialog.getByRole('checkbox',{name:/提纲商品乙/}).check();
 await dialog.getByRole('button',{name:'确认选择'}).click();
 const input=workspace.getByLabel('会话消息');
 const row=name=>workspace.locator('.chat-session-row').filter({hasText:name});
 await row('提纲商品甲').getByRole('button',{name:'收藏会话'}).click();
 await row('提纲商品乙').getByRole('button',{name:'收藏会话'}).click();
 await workspace.getByRole('button',{name:'查看收藏会话'}).click();
 await workspace.getByRole('heading',{name:/收藏的会话/}).waitFor();
 assert.equal(await workspace.locator('.chat-session-row').count(),2);
 await row('提纲商品甲').waitFor();await row('提纲商品乙').waitFor();
 await workspace.getByLabel('搜索收藏').fill('提纲商品乙');
 assert.equal(await workspace.locator('.chat-session-row').count(),1);
 await workspace.getByLabel('搜索收藏').fill('');
 await workspace.getByRole('button',{name:'查看收藏会话'}).click();
 await row('提纲商品甲').getByRole('button',{name:'取消收藏'}).click();
 await row('提纲商品乙').getByRole('button',{name:'取消收藏'}).click();
 await workspace.getByLabel('搜索会话').fill('提纲商品甲');
 assert.equal(await workspace.locator('.chat-session-row').count(),1);
 await workspace.getByLabel('搜索会话').fill('');
 await input.fill('甲的草稿');
 await workspace.getByRole('button',{name:/提纲商品乙/}).click();
 await workspace.getByRole('button',{name:/提纲商品甲/}).click();
 assert.equal(await input.inputValue(),'甲的草稿');
 await workspace.getByRole('button',{name:/提纲商品乙/}).click();
 await input.fill('乙的问题');
 await workspace.locator('.chat-session-row.active').getByRole('button',{name:'收藏会话'}).click();
 await workspace.getByRole('button',{name:'查看收藏会话'}).click();
 await row('提纲商品乙').waitFor();
 await workspace.getByRole('button',{name:'查看收藏会话'}).click();
 await workspace.getByRole('button',{name:/提纲商品甲/}).click();
 assert.equal(await input.inputValue(),'甲的草稿');
 await row('提纲商品乙').getByRole('button',{name:/提纲商品乙/}).click();
 await page.waitForFunction(()=>document.querySelector('.conversation-home .market-chat-head')?.textContent.includes('提纲商品乙'));
 assert.equal(await input.inputValue(),'乙的问题');
 await workspace.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByRole('log',{name:'资源会话'}).getByText('乙的问题',{exact:true}).waitFor();
 // 生成中的问题已经可见。取消原生离开确认后，应留在原会话等待回复。
 const resourceLog=workspace.getByRole('log',{name:'资源会话'}),newChat=workspace.getByRole('button',{name:/新建会话/});
 const waitForReply=async()=>{
  await resourceLog.getByText('测试回复。',{exact:true}).waitFor();
  await resourceLog.getByRole('button',{name:'复制',exact:true}).waitFor();
 };
 try{
  await resourceLog.getByText(/正在生成回复/).waitFor();
  await Promise.all([
   page.waitForEvent('dialog').then(async warning=>{
    await warning.dismiss();
    assert.equal(warning.type(),'confirm');
    assert.match(warning.message(),/当前回复会继续在后台生成/);
   }),
   newChat.click()
  ]);
  assert.equal(await resourceLog.getByText('乙的问题',{exact:true}).count(),1);
 }finally{releaseReply()}
 await waitForReply();
 await newChat.click();
 await workspace.getByRole('log',{name:'聊天记录'}).waitFor();
 assert.equal(await page.getByRole('dialog').count(),0);
 assert.equal(await workspace.getByLabel('会话消息').inputValue(),'');
 await workspace.getByLabel('会话消息').fill('另一段会话');
 await workspace.getByRole('heading',{name:'最近会话'}).waitFor();
 await workspace.getByRole('button',{name:'选择智能服务'}).first().click();
 dialog=page.getByRole('dialog',{name:'选择智能服务'});
 await dialog.getByRole('checkbox',{name:/提纲商品乙/}).check();
 await dialog.getByRole('button',{name:'确认选择'}).click();
 await input.waitFor();assert.equal(await input.inputValue(),'另一段会话');
 assert.equal(await workspace.getByRole('log',{name:'资源会话'}).getByText('乙的问题',{exact:true}).count(),0);
 await input.fill('另一段会话');await workspace.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByRole('log',{name:'资源会话'}).getByText('另一段会话',{exact:true}).waitFor();
 await waitForReply();
 await workspace.locator('.chat-session-row').filter({hasText:'乙的问题'}).getByRole('button',{name:/提纲商品乙/}).click();
 await workspace.getByRole('log',{name:'资源会话'}).getByText('乙的问题',{exact:true}).waitFor();
 const saved=await waitForStored(page,s=>s.serviceUsage?.length===2);
 const threads=saved.marketConversations.filter(c=>c.principalId===student.id&&c.agentKey===keys[1]);
 assert.equal(threads.length,2);
 assert.equal(saved.personal[teacher.id].favoriteConversations,undefined);
 assert.ok(saved.serviceUsage.some(u=>u.buyerId===student.id&&u.points>0));
 await page.reload();await workspace.getByRole('button',{name:'查看收藏会话'}).click();
 await row('提纲商品乙').getByRole('button',{name:/提纲商品乙/}).click();
 await workspace.getByRole('log',{name:'资源会话'}).getByText('乙的问题',{exact:true}).waitFor();
 await workspace.locator('.chat-session-row.active').getByRole('button',{name:'取消收藏'}).click();
 assert.equal(await row('提纲商品乙').count(),0);
 assert.deepEqual(errors,[]);
 const emptyContext=await browser.newContext({viewport:{width:1600,height:900}});
 const emptyPage=await emptyContext.newPage(),emptyStore=structuredClone(store);
 for(const personal of Object.values(emptyStore.personal))personal.trainingProducts=[];
 emptyStore.platformServices=[];
 await emptyPage.goto(origin);
 await emptyPage.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store:emptyStore,id:student.id});
 await emptyPage.goto(origin+'/#/'+encodeURIComponent(student.role)+'/'+encodeURIComponent('学习驾驶仓'));await emptyPage.reload();
 await emptyPage.locator('.conversation-home').getByRole('button',{name:'选择智能服务'}).click();
 const emptyDialog=emptyPage.getByRole('dialog',{name:'选择智能服务'});
 await emptyDialog.getByRole('button',{name:'经济学与管理学'}).waitFor();
 await emptyDialog.getByText('暂无可用的已发布服务').waitFor();
 assert.equal(await emptyDialog.getByRole('button',{name:'确认选择'}).isDisabled(),true);
 await emptyDialog.getByRole('button',{name:'查看资源广场'}).click();
 await emptyPage.getByRole('heading',{name:'资源广场',exact:true}).first().waitFor();
 await emptyContext.close();
 console.log('Conversation picker and independent threads browser flow passed');
}finally{await browser?.close();server.kill()}
