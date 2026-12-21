import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';

const origin='http://127.0.0.1:4257';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4257','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 for(const [role,id] of [['学生端','S001'],['教师端','T001']]){
  const store=seedStore();
  store.marketConversations=[{id:'session-'+id,principalId:id,agentKey:'service:missing:missing',title:'复习讨论',messages:[{id:'m1',role:'用户',text:'公共产品'}],updatedAt:'2026-12-18T10:00:00Z'}];
  await page.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store,id});
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('资源广场'));await page.reload();
  const directory=page.locator('.resource-directory-workspace');await directory.waitFor();
  assert.equal(await directory.locator('.directory-banner').count(),0);
  await directory.getByRole('button',{name:'我的资源会话'}).click();
  await directory.getByRole('heading',{name:'我的资源会话'}).waitFor();
  await directory.getByLabel('搜索资源会话').fill('公共产品');
  await directory.getByRole('button',{name:'重命名'}).click();
  await directory.getByLabel('会话名称').fill('公共产品复习');
  await directory.getByRole('button',{name:'保存'}).click();
  page.once('dialog',dialog=>dialog.accept());
  await directory.getByRole('button',{name:'归档',exact:true}).click();
  await directory.getByRole('button',{name:'已归档'}).click();
  await directory.getByRole('button',{name:'恢复',exact:true}).click();
  await directory.getByRole('button',{name:'进行中'}).click();
  await directory.getByRole('button',{name:'查看历史'}).click();
  await page.getByRole('heading',{name:'历史会话'}).waitFor();
  await page.getByRole('button',{name:'返回资源广场'}).click();
  await directory.waitFor();
  await directory.getByLabel('搜索公开资源').fill('不存在');
  await directory.getByRole('button',{name:'清除筛选'}).click();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  await page.setViewportSize({width:1440,height:900});
 }
 await page.goto(origin+'/#/visitor');
 await page.locator('.directory-banner').waitFor();
 let published=legacySeedStore();const seller=activeUser(published,'S001'),admin=activeUser(published,'A001');
 published=saveAvatarProfile(published,seller,{name:'公共经济分析',intro:'分析公共产品',visibility:'公开'});
 const avatarId=published.personal[seller.id].avatars.at(-1).id;
 published=bindSkill(published,seller,'builtin-outline',avatarId,true);
 published=saveTrainingProduct(published,seller,{name:'公共经济分析',description:'分析公共产品',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const productId=productsFor(published,seller)[0].id;
 published=changeTrainingProduct(published,seller,productId,'submit');published=reviewTrainingProduct(published,admin,seller.id,productId,true,'通过');
 await page.evaluate(store=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2','T001')},published);
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('资源广场'));await page.reload();
 const directory=page.locator('.resource-directory-workspace'),card=directory.locator('article').filter({hasText:'公共经济分析'});
 await card.waitFor();assert.equal(await card.locator('summary').count(),0);
 await directory.getByLabel('搜索公开资源').fill('经济学与管理学');await card.waitFor();
 await directory.getByLabel('清除搜索').click();await card.getByRole('button',{name:'开始对话'}).click();
 await page.getByRole('button',{name:'返回资源广场'}).click();await directory.waitFor();
 assert.deepEqual(errors,[]);
 console.log('Resource directory workspace browser flow passed');
}finally{await browser?.close();server.kill()}
