import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
s=saveAvatarProfile(s,seller,{name:'公开提纲助手',intro:'整理提纲',visibility:'公开'});
const avatarId=s.personal[seller.id].avatars.at(-1).id;
s=bindSkill(s,seller,'builtin-outline',avatarId,true);
s=saveTrainingProduct(s,seller,{name:'提纲服务',description:'生成提纲',avatarId,skillId:'builtin-outline',price:'10.25'});
const id=productsFor(s,seller)[0].id;
s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
const origin='http://127.0.0.1:4194';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4194','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin+'/#/visitor');
 await p.evaluate(s=>localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s)),s);await p.reload();
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.getByPlaceholder('输入演示密码').fill('Visitor@2026');await btn('登录访客端').click();
 const card=p.locator('article').filter({hasText:'公开提纲助手'});await card.getByRole('button',{name:'开始对话'}).click();
 await p.getByRole('button',{name:/提纲服务 ·/}).click();await p.getByLabel('会话消息').fill('整理课程提纲');
 await btn('发送').click();await btn('确认使用').click();
 await btn('我的订单').click();await p.getByText('提纲服务 · 已交付').waitFor();
 await btn('我的账户').click();await p.getByText(/模拟余额 89.7500/).waitFor();
 await btn('访客小林 · 退出').click();
 await p.getByLabel('访客账号').selectOption('V002');await p.getByPlaceholder('输入演示密码').fill('Visitor@2026');await btn('登录访客端').click();
 await btn('我的订单').click();await p.getByText(/暂无订单/).waitFor();
 assert.deepEqual(errors,[]);console.log('Visitor market browser flow passed');
}finally{if(browser)await browser.close();server.kill()}
