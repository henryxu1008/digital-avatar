import {waitForStored} from './persisted-store.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
s=saveAvatarProfile(s,seller,{name:'图示助手',intro:'学习辅导',visibility:'仅自己'});
const avatarId=s.personal[seller.id].avatars.at(-1).id;s=bindSkill(s,seller,'builtin-outline',avatarId,true);
s=saveTrainingProduct(s,seller,{name:'图示服务',description:'学习辅导',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
const id=productsFor(s,seller)[0].id;s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
s.models[0]={...s.models[0],enabled:true,inputs:['text'],outputs:['image'],tasks:['image-generation'],mediaBilling:{scope:'external',protocol:'openai-image',endpoint:'https://media.example/v1',roles:['访客端'],rates:{'image-generation':'2'}}};
s.models.push({...s.models[0],id:999,name:'alternative-image',mediaBilling:{...s.models[0].mediaBilling,rates:{'image-generation':'9'}}});
const origin='http://127.0.0.1:5331',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5331','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const p=await browser.newPage();await p.goto(origin+'/#/visitor');
 await p.evaluate(s=>localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s)),s);await p.reload();
 const btn=name=>p.getByRole('button',{name,exact:true});
 await btn('资源广场').click();await p.locator('article').filter({hasText:'图示服务'}).getByRole('button',{name:'开始对话'}).click();
  await p.getByPlaceholder('输入邮箱或账户编号').fill('V001');await p.getByPlaceholder('请输入密码').fill('Visitor@2026');await btn('登录访客端').click();await p.getByRole('navigation',{name:'访客导航'}).waitFor();
 let calls=0;await p.route('https://media.example/v1/images/generations',async r=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
  calls++;assert.equal(r.request().postDataJSON().prompt,'供需曲线');return r.fulfill({headers,json:{data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII='}]}});
 });
 await p.getByLabel('会话消息').fill('请生成一张图片：供需曲线');await btn('查看生成费用').click();
 await p.getByText(/预计最高 2.0000 积分/).waitFor();assert.equal(calls,0);
 assert.equal(await p.getByRole('combobox',{name:/模型/}).count(),0);
 assert.equal(await btn('确认生成并扣费').isDisabled(),true);
 await p.getByLabel('演示环境临时 API Key').fill('test-key');
 await p.getByLabel('同意发送内容并按实际用量扣除积分').check();await btn('确认生成并扣费').click();
 await p.getByText('已生成媒体 · 扣除 2.0000 积分').waitFor();assert.equal(calls,1);
 const saved=await waitForStored(p,s=>s.mediaUsage?.length);
 assert.equal(saved.visitorAccounts.find(v=>v.id==='V001').points,98);
 assert.equal(saved.mediaUsage[0].points,2);assert.equal(JSON.stringify(saved).includes('test-key'),false);
 console.log('Automatic market media routing and confirmation passed');
}finally{await browser?.close();server.kill()}
