import {readPersistedStore,seedPersistedStore} from './persisted-store.mjs';
import {learningDB} from '../src/history-storage.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {activeUser,SESSION_KEY} from '../src/identity.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
let s=legacySeedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001'),avatar=s.personal[seller.id].avatars[0].id;
s=bindSkill(s,seller,'builtin-outline',avatar,true);
s=saveTrainingProduct(s,seller,{name:'公开咨询服务',description:'提纲辅导',avatarId:avatar,skillId:'builtin-outline',price:'1',consultationEnabled:true,policy:{category:'经济学与管理学',inputRate:'1',outputRate:'1',freeCourseIds:[]}});
const id=productsFor(s,seller)[0].id;
s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
const server=await startDemoServer('service-consultation'),{origin}=server;
let browser;
try{
 browser=await chromium.launch();const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/#/visitor');await page.evaluate(data=>localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(data)),s);await page.reload();
 const card=page.locator('.directory-card').filter({hasText:'公开咨询服务'});
 await card.getByRole('button',{name:'服务咨询'}).click();
 const dialog=page.getByRole('dialog',{name:'服务咨询'});
 await dialog.getByLabel('您的称呼').fill('测试访客');await dialog.getByLabel('联系方式',{exact:true}).fill('test@example.com');
 await dialog.getByLabel('咨询需求').fill('希望了解提纲服务');await dialog.getByRole('checkbox').check();
 await dialog.getByRole('button',{name:'提交咨询'}).click();await dialog.getByRole('status').waitFor();
 const lead=(await readPersistedStore(page)).leads[0];
 assert.equal(await page.evaluate(()=>Object.hasOwn(JSON.parse(localStorage.getItem('digital-avatar-demo-v2')),'leads')),false);
 assert.equal(lead.productId,id);assert.equal(lead.ownerId,seller.id);assert.equal(lead.source,'智能服务卡片');
 assert.ok((await dialog.getByRole('status').textContent()).includes(lead.id));
 await dialog.getByRole('button',{name:'完成'}).click();
 await card.getByRole('button',{name:'服务咨询'}).click();
 const original=await readPersistedStore(page);
 const unavailable=structuredClone(original);
 unavailable.personal.S001.trainingProducts[0].status='已下架';
 await seedPersistedStore(page,unavailable,{notify:true});
 await dialog.getByRole('alert').waitFor();
 assert.equal(await dialog.getByRole('button',{name:'提交咨询'}).isDisabled(),true);
 await dialog.getByRole('button',{name:'关闭咨询'}).click();
 await seedPersistedStore(page,original,{notify:true});
 await page.evaluate(({key,id})=>sessionStorage.setItem(key,id),{key:SESSION_KEY,id:seller.id});
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('线索管理'));
 await page.reload();
 await page.getByRole('button',{name:'待跟进',exact:false}).first().click();
 await page.getByRole('button',{name:'查看详情'}).click();
 const detail=page.getByRole('dialog',{name:'线索详情'});
 const note=detail.getByLabel('跟进内容'),status=detail.getByLabel('更新状态');
 const history=detail.locator('.lead-history'),save=detail.getByRole('button',{name:'保存跟进'});
 const close=detail.getByRole('button',{name:'关闭详情'});
 await note.fill('已联系');
 await save.click();
 await history.getByText('已联系',{exact:true}).waitFor();
 await status.selectOption('已完成');
 await note.fill('咨询已解答');
 // Hold the existing storage lock as another tab would during an upgrade.
 // A textarea containing the draft is not evidence of a committed followup.
 await page.evaluate(name=>new Promise(ready=>{
  navigator.locks.request(name+':migration',()=>new Promise(release=>{
   window.releaseMigration=release;
   ready();
  }));
 }),learningDB);
 try{
  await save.click();
  await detail.locator('button.primary:disabled').waitFor();
  assert.equal(await history.count(),1);
  assert.equal(await note.inputValue(),'咨询已解答');
  assert.deepEqual(await Promise.all([close,status,note].map(c=>c.isDisabled())),[true,true,true]);
 }finally{await page.evaluate(()=>window.releaseMigration())}
 await history.getByText('咨询已解答',{exact:true}).waitFor();
 await close.click();
 await detail.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'已完成',exact:false}).first().click();
 await page.getByRole('button',{name:'查看详情'}).waitFor();
 const saved=(await readPersistedStore(page)).leads.find(l=>l.id===lead.id);
 assert.equal(saved.status,'已完成');
 assert.deepEqual(saved.followups.map(f=>[f.status,f.note]),[['已完成','咨询已解答'],['跟进中','已联系']]);
 assert.deepEqual(errors,[]);
 console.log('Public service consultation browser flow passed');
}finally{if(browser)await browser.close();await server.close()}
