import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {seedStore,activeUser} from '../src/identity.ts';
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
 store=saveTrainingProduct(store,teacher,{name,description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'学习辅导',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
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
 await page.goto(origin+'/#/'+encodeURIComponent(student.role)+'/'+encodeURIComponent('学习首页'));await page.reload();
 const workspace=page.locator('.conversation-home'),favorites=page.locator('.conversation-favorites');
 assert.equal(await page.locator('.home-quick-sidebar .home-panel').first().evaluate(el=>el.classList.contains('conversation-favorites')),true);
 assert.equal(await workspace.getByLabel('会话消息').isVisible(),true);
 await workspace.getByRole('button',{name:'选择多个会话'}).click();
 const dialog=page.getByRole('dialog',{name:'选择会话对象'});
 await dialog.getByRole('checkbox',{name:/提纲商品甲/}).check();
 await dialog.getByRole('checkbox',{name:/提纲商品乙/}).check();
 await dialog.getByRole('button',{name:'确认选择'}).click();
 assert.equal(await workspace.getByLabel('会话对象').inputValue(),keys[0]);
 const input=workspace.getByLabel('会话消息');
 await input.fill('甲的草稿');
 await workspace.getByLabel('会话对象').selectOption(keys[1]);
 const box=await input.boundingBox(),area=await workspace.boundingBox();assert.ok(box&&area&&box.y+box.height<=area.y+area.height,'消息输入框应完整显示');
 await input.fill('乙的问题');
 await workspace.getByRole('button',{name:'收藏会话'}).click();
 await favorites.getByText('提纲商品乙',{exact:true}).waitFor();
 await workspace.getByLabel('会话对象').selectOption(keys[0]);
 assert.equal(await input.inputValue(),'甲的草稿');
 await workspace.getByRole('button',{name:'收藏会话'}).click();
 await favorites.locator('.home-task-row').filter({hasText:'提纲商品乙'}).getByRole('button',{name:'打开'}).click();
 await page.waitForFunction(key=>document.querySelector('[aria-label="会话对象"]')?.value===key,keys[1]);
 assert.equal(await input.inputValue(),'乙的问题');
 await workspace.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByText('乙的问题',{exact:true}).waitFor();
 await page.reload();await favorites.getByText('提纲商品乙',{exact:true}).waitFor();
 await favorites.locator('.home-task-row').filter({hasText:'提纲商品乙'}).getByRole('button',{name:'打开'}).click();
 assert.equal(await input.isVisible(),true);
 await workspace.getByRole('button',{name:'取消收藏'}).click();
 assert.equal(await favorites.getByText('提纲商品乙',{exact:true}).count(),0);
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.deepEqual(saved.personal[student.id].favoriteConversations,[keys[0]]);
 assert.equal(saved.personal[teacher.id].favoriteConversations,undefined);
 assert.ok(saved.serviceUsage.some(u=>u.buyerId===student.id&&u.points>0));
 assert.deepEqual(errors,[]);
 console.log('Conversation favorites browser flow passed');
}finally{await browser?.close();server.kill()}
