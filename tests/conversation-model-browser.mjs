import {waitForStored} from './persisted-store.mjs';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

let store=seedStore();
const teacher=activeUser(store,'T001'),admin=activeUser(store,'A001');
store=saveAvatarProfile(store,teacher,{name:'测试分身',intro:'课程辅导',visibility:'仅自己'});
const avatarId=store.personal[teacher.id].avatars.at(-1).id;
store=bindSkill(store,teacher,'builtin-outline',avatarId,true);
store=saveTrainingProduct(store,teacher,{name:'模型测试服务',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'1',freeCourseIds:[]}});
const id=productsFor(store,teacher).find(p=>p.name==='模型测试服务').id;
store=changeTrainingProduct(store,teacher,id,'submit');
store=reviewTrainingProduct(store,admin,teacher.id,id,true,'通过');
store.models.forEach(m=>{m.enabled=false});
store.models.push({id:998,provider:'校内',name:'selected-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://localhost:9876/v1'},pointRates:{inputRate:'2',outputRate:'4'}});
const origin='http://127.0.0.1:4217',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4217','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();let called,release;
 const pending=new Promise(resolve=>{release=resolve});
 await page.route('**/api/skill-gateway',async route=>{
  const body=route.request().postDataJSON();
  if(body.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[{modelId:998,model:'selected-model',revision:1,enabled:true,inputRate:'2',outputRate:'4',kind:'local-compatible',endpoint:'http://localhost:9876/v1'}]}});
  if(body.action==='market-ai-chat'){called=body;await pending;return route.fulfill({json:{text:'模型回复',model:'selected-model',inputTokens:1000,outputTokens:500}})}
  return route.fulfill({json:{}});
 });
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},store);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));await page.reload();
 const workspace=page.locator('.conversation-home');
 assert.equal(await workspace.getByLabel('选择模型').count(),0);
 await page.evaluate(()=>sessionStorage.setItem('conversation-model:S001','12345'));
 await workspace.getByRole('button',{name:'选择智能服务'}).click();
 const dialog=page.getByRole('dialog',{name:'选择智能服务'});
 await dialog.getByRole('checkbox',{name:/模型测试服务/}).check();
 await dialog.getByRole('button',{name:'确认选择'}).click();
 await workspace.getByLabel('会话消息').fill('解释概念');
 await workspace.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByRole('button',{name:'停止等待'}).waitFor();
 assert.equal(await workspace.getByLabel('选择模型').count(),0);
 const leaveDialog=page.waitForEvent('dialog');
 const newClick=workspace.getByRole('button',{name:'新建会话'}).click();
 const warning=await leaveDialog;assert.match(warning.message(),/正在生成/);await warning.dismiss();await newClick;
 assert.equal(await workspace.getByRole('button',{name:'停止等待'}).isVisible(),true);
 const logoutDialog=page.waitForEvent('dialog');
 const logoutClick=page.getByRole('button',{name:'退出登录'}).click();
 const logoutWarning=await logoutDialog;assert.match(logoutWarning.message(),/正在生成/);await logoutWarning.dismiss();await logoutClick;
 release();
 await workspace.getByText('模型回复',{exact:true}).waitFor();

 assert.equal(called.modelId,998);
 const saved=await waitForStored(page,s=>s.serviceUsage?.length);
 assert.equal(saved.serviceUsage[0].points,1.5);
 assert.equal(saved.serviceUsage[0].inputRate,'1');
 assert.equal(saved.serviceUsage[0].outputRate,'1');
 await page.reload();
 assert.equal(await page.locator('.conversation-home').getByLabel('选择模型').count(),0);
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('conversation-model:S001')),null);
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));
  s.models.find(m=>m.id===998).enabled=false;
  const newValue=JSON.stringify(s);localStorage.setItem(key,newValue);
  window.dispatchEvent(new StorageEvent('storage',{key,newValue}));
 });
 assert.equal(await page.locator('.conversation-home').getByLabel('选择模型').count(),0);
 console.log('Automatic model selection and token billing browser flow passed');
}finally{await browser?.close();server.kill()}
