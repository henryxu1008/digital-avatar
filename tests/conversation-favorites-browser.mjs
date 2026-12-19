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
store=saveAvatarProfile(store,teacher,{name:'测试分身',intro:'课程辅导',visibility:'公开'});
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
const origin='http://127.0.0.1:4213',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4213','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const context=await browser.newContext({viewport:{width:1600,height:900}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store,id:student.id});
 await page.goto(origin+'/#/'+encodeURIComponent(student.role)+'/'+encodeURIComponent('学习驾驶仓'));await page.reload();
 const workspace=page.locator('.conversation-home'),favorites=page.locator('.conversation-favorites');
 const checkLayout=async()=>{const a=await workspace.boundingBox(),b=await page.locator('.home-quick-sidebar').boundingBox();assert.ok(a&&b);return {a,b}};
 {const {a,b}=await checkLayout();assert.ok(b.x>=a.x+a.width-1&&Math.abs(b.y-a.y)<2,'Desktop cards should sit beside the workspace')}
 const cardOrder=await page.locator('.home-quick-sidebar .home-panel').evaluateAll(els=>els.map(e=>['home-priority-tasks','home-priority-courses','conversation-favorites','home-priority-notices','home-priority-advice'].find(c=>e.classList.contains(c))));
 assert.deepEqual(cardOrder,['home-priority-tasks','home-priority-courses','conversation-favorites','home-priority-notices','home-priority-advice'],'Keyboard order should match card order');
 await page.setViewportSize({width:1280,height:900});
 {const {a,b}=await checkLayout();assert.ok(b.x>=a.x+a.width-1&&Math.abs(b.y-a.y)<2,'Laptop cards should sit beside the workspace')}
 await page.setViewportSize({width:900,height:900});
 {const {a,b}=await checkLayout();assert.ok(b.y>=a.y+a.height-1,'Narrow screens should stack the cards')}
 await page.setViewportSize({width:1600,height:900});
 assert.equal(await favorites.isVisible(),true);
 await workspace.getByRole('button',{name:'使用说明'}).click();
 await workspace.getByText(/群聊消息对成员可见/).waitFor();
 await workspace.getByRole('button',{name:'收起说明'}).click();
 await workspace.getByText('开始一次对话',{exact:true}).waitFor();
 assert.equal(await workspace.getByRole('button',{name:'选择聊天对象'}).isVisible(),true);
 const choose=async()=>{await workspace.getByRole('button',{name:'选择聊天对象'}).click();return page.getByRole('dialog',{name:'选择聊天对象'})};
 let dialog=await choose();
 await dialog.getByRole('button',{name:'经济学与管理学'}).click();
 await dialog.getByLabel('搜索聊天对象').fill('提纲商品甲');
 assert.equal(await dialog.getByRole('checkbox').count(),1);
 await dialog.getByRole('checkbox',{name:/提纲商品甲/}).check();
 await dialog.getByLabel('搜索聊天对象').fill('');
 await dialog.getByRole('checkbox',{name:/提纲商品乙/}).check();
 await dialog.getByRole('button',{name:'确认选择'}).click();
 const input=workspace.getByLabel('会话消息');
 await workspace.getByLabel('搜索会话').fill('提纲商品甲');
 assert.equal(await workspace.locator('.chat-session-row').count(),1);
 await workspace.getByLabel('搜索会话').fill('');
 await input.fill('甲的草稿');
 await workspace.getByRole('button',{name:/提纲商品乙/}).click();
 await workspace.getByRole('button',{name:/提纲商品甲/}).click();
 assert.equal(await input.inputValue(),'甲的草稿');
 await workspace.getByRole('button',{name:/提纲商品乙/}).click();
 await input.fill('乙的问题');
 await workspace.getByRole('button',{name:'收藏会话',exact:true}).click();
 await favorites.getByText('提纲商品乙',{exact:true}).waitFor();
 await workspace.getByRole('button',{name:/提纲商品甲/}).click();
 assert.equal(await input.inputValue(),'甲的草稿');
 await favorites.locator('.home-task-row').filter({hasText:'提纲商品乙'}).getByRole('button',{name:'打开'}).click();
 await page.waitForFunction(()=>document.querySelector('.conversation-home .market-chat-head')?.textContent.includes('提纲商品乙'));
 assert.equal(await input.inputValue(),'乙的问题');
 await workspace.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByText('乙的问题',{exact:true}).waitFor();
 await workspace.getByRole('button',{name:/新建会话/}).click();
 dialog=page.getByRole('dialog',{name:'创建新会话'});
 await dialog.getByRole('radio',{name:/提纲商品乙/}).check();
 await dialog.getByRole('button',{name:'创建会话'}).click();
 await input.waitFor();assert.equal(await input.inputValue(),'');
 assert.equal(await workspace.getByText('乙的问题',{exact:true}).count(),0);
 await input.fill('另一段会话');await workspace.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByText('另一段会话',{exact:true}).waitFor();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 const threads=saved.marketConversations.filter(c=>c.principalId===student.id&&c.agentKey===keys[1]);
 assert.equal(threads.length,2);
 assert.equal(saved.personal[teacher.id].favoriteConversations,undefined);
 assert.ok(saved.serviceUsage.some(u=>u.buyerId===student.id&&u.points>0));
 await page.reload();await favorites.getByText('提纲商品乙',{exact:true}).waitFor();
 await favorites.locator('.home-task-row').filter({hasText:'提纲商品乙'}).getByRole('button',{name:'打开'}).click();
 await workspace.getByText('乙的问题',{exact:true}).waitFor();
 await workspace.getByRole('button',{name:'取消收藏会话',exact:true}).click();
 assert.equal(await favorites.getByText('提纲商品乙',{exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('Conversation picker and independent threads browser flow passed');
}finally{await browser?.close();server.kill()}
