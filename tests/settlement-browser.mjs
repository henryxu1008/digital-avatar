import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {activeUser,SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {createRoom} from '../src/discussion-rooms.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor,trainingDraftIssue,trainingPublishIssue} from '../src/training-commerce.ts';
import {openVisitorAccount} from '../src/market-conversations.ts';
import {readPersistedStore} from './persisted-store.mjs';
let s=openVisitorAccount(seedStore(),'V001');const student=activeUser(s,'S001'),teacher=activeUser(s,'T001'),admin=activeUser(s,'A001');
const room=createRoom(s,student,[],{name:'课堂讨论',studentIds:[teacher.id],agentIds:[]});s=room.store;
s=saveAvatarProfile(s,teacher,{name:'教师学习助手',intro:'课程辅导',visibility:'仅自己'});
const avatarId=s.personal[teacher.id].avatars.at(-1).id;
s=bindSkill(s,teacher,'builtin-outline',avatarId,true);
s=saveTrainingProduct(s,teacher,{name:'提纲商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
const id=productsFor(s,teacher)[0].id;s=changeTrainingProduct(s,teacher,id,'submit');s=reviewTrainingProduct(s,admin,teacher.id,id,true,'通过');
const localModel=s.models.find(m=>m.enabled)||s.models[0];Object.assign(localModel,{name:'settlement-local-test',provider:'local',connection:{kind:'ollama',endpoint:'http://127.0.0.1:11434'},pointRates:{inputRate:'1',outputRate:'2'},inputs:['text'],outputs:['text'],tasks:['chat']});
s=saveTrainingProduct(s,teacher,{name:'课程专属提纲',description:'课程辅导',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[],courseId:1}});
const courseItem=productsFor(s,teacher).find(p=>p.name==='课程专属提纲');
assert.ok(courseItem,'课程商品创建失败：'+trainingDraftIssue(s,teacher,{name:'课程专属提纲',description:'课程辅导',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[],courseId:1}}));
const courseProduct=courseItem.id;s=changeTrainingProduct(s,teacher,courseProduct,'submit');
assert.equal(productsFor(s,teacher).find(p=>p.id===courseProduct)?.status,'已发布','课程商品发布失败：'+trainingPublishIssue(s,teacher,courseItem));
const origin='http://127.0.0.1:4197',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4197','--strictPort'],{stdio:'ignore'});let browser;
async function openAs(user){
 const context=await browser.newContext({viewport:{width:1440,height:900},storageState:{
  cookies:[],origins:[{origin,localStorage:[{name:STORE_KEY,value:JSON.stringify(s)}]}],
 }});
 await context.addInitScript(({key,id,origin})=>{
  if(location.origin===origin&&!sessionStorage.getItem(key))sessionStorage.setItem(key,id);
 },{key:SESSION_KEY,id:user.id,origin});
 const p=await context.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 // Course preview calls the configured Ollama endpoint directly.
 await p.route(localModel.connection.endpoint+'/api/chat',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  assert.equal(route.request().postDataJSON().model,localModel.name);
  return route.fulfill({headers,json:{model:localModel.name,message:{content:'课程测试回复'},prompt_eval_count:5,eval_count:4}});
 });
 await p.route('**/api/skill-gateway',async route=>{const body=route.request().postDataJSON();return route.fulfill({json:body.action==='course-ai-available'?{managed:true,configs:[{modelId:localModel.id,model:localModel.name,revision:1,enabled:true,inputRate:'1',outputRate:'2',kind:'ollama',endpoint:'http://127.0.0.1:11434'}]}:{text:'测试回复。',inputTokens:2,outputTokens:3,model:localModel.name}})});
 return {context,p,errors};
}
async function sendAndReadUsage(p,button,productId){
 const previous=await p.evaluate(key=>JSON.parse(localStorage.getItem(key)).serviceUsage?.[0]?.id,STORE_KEY);
 await button.click();
 const receipt=await p.waitForFunction(({key,previous,productId})=>{
  const usage=JSON.parse(localStorage.getItem(key)).serviceUsage?.[0];
  return usage?.productId===productId&&usage.id!==previous&&usage;
 },{key:STORE_KEY,previous,productId});
 return receipt.jsonValue();
}
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 for(const actor of [student,teacher]){
  const {context,p,errors}=await openAs(actor);
  // Empty rooms enter recent chats only after the user opens them.
  // Start on the room list, then switch drafts through the home session.
  await p.goto(origin+'/#/'+encodeURIComponent(actor.role)+'/'+encodeURIComponent('群聊'),{waitUntil:'commit'});
  await p.getByRole('heading',{name:'群聊',exact:true}).waitFor({timeout:60000});
  assert.equal(await p.evaluate(key=>sessionStorage.getItem(key),SESSION_KEY),actor.id);
  await p.locator('.group-list-button').filter({hasText:'课堂讨论'}).click();
  await p.getByRole('button',{name:'首页继续对话'}).click();
  const openRoom=()=>p.locator('.chat-session-row').filter({hasText:'课堂讨论'}).getByRole('button',{name:/课堂讨论/}).click();
  async function openService(){
   const key='service:'+teacher.id+':'+id;
   await p.getByRole('button',{name:'选择智能服务',exact:true}).click();
   const dialog=p.getByRole('dialog',{name:'选择智能服务'});
   await dialog.waitFor();if(!await dialog.locator('input[value="'+key+'"]').count())throw Error('Missing target '+key+' for '+actor.id+': '+await dialog.innerText());
   await dialog.locator('input[value="'+key+'"]').check();await dialog.getByRole('button',{name:'确认选择'}).click()
  }
  await p.getByLabel('群聊消息').fill('保留草稿');await openService();await p.getByLabel('会话消息').fill('商品草稿');
  await openRoom();assert.equal(await p.getByLabel('群聊消息').inputValue(),'保留草稿');
  await openService();assert.equal(await p.getByLabel('会话消息').inputValue(),'商品草稿');await openRoom();
  await p.getByLabel('群聊消息').fill('大家好');await p.getByRole('button',{name:'发送',exact:true}).click();await p.getByRole('log',{name:'群聊记录'}).getByText('大家好',{exact:true}).waitFor();
  const roomMessage=p.getByLabel('群聊消息，输入 @ 可提及成员和智能体');await roomMessage.fill('@');const mentions=p.getByRole('listbox',{name:'选择要提及的成员或智能体'});
  await mentions.getByRole('option',{name:/提纲商品/}).click();await roomMessage.fill((await roomMessage.inputValue())+'群内整理提纲');
  const groupUsage=await sendAndReadUsage(p,p.getByRole('button',{name:'发送并请智能体回复'}),id);
  assert.equal(groupUsage.productName,'提纲商品');
  assert.equal(groupUsage.buyerId,actor.id);assert.ok(groupUsage.points>0);
  assert.equal(await p.evaluate(({key,roomId})=>JSON.parse(localStorage.getItem(key)).discussionRooms.find(r=>r.id===roomId).messages.at(-1).serviceReply.usageId,{key:STORE_KEY,roomId:room.id}),groupUsage.id);
  await p.getByRole('log',{name:'群聊记录'}).getByText(/群内整理提纲/).waitFor();
  await openService();await p.getByLabel('会话消息').fill('整理提纲');
  const usage=await sendAndReadUsage(p,p.getByRole('button',{name:'发送',exact:true}),id);
  await p.getByText(/(?:演示估算|供应商用量) · 输入/).last().waitFor();
  assert.ok(usage.points>0);
  assert.equal(usage.authorShare===0,actor.id===teacher.id);
  if(actor.id===teacher.id){
   await p.goto(origin+'/#/'+encodeURIComponent(actor.role)+'/'+encodeURIComponent('技能商品'));await p.reload();
   await p.getByRole('button',{name:'服务对话',exact:true}).click();await p.getByRole('dialog',{name:'课程服务对话'}).getByLabel('会话消息').fill('教师测试');
   const charged=await sendAndReadUsage(p,p.getByRole('dialog',{name:'课程服务对话'}).getByRole('button',{name:'发送',exact:true}),courseProduct);
   assert.equal(charged.buyerId,teacher.id);assert.ok(charged.points>0);assert.equal(charged.authorShare,0);
   assert.deepEqual([charged.inputTokens,charged.outputTokens],[5,4]);
  }
  assert.deepEqual(errors,[]);await context.close();
 }
 const {context,p,errors}=await openAs(admin);
 await p.goto(origin+'/#/'+encodeURIComponent(admin.role)+'/'+encodeURIComponent('服务结算'));
 await p.getByRole('tab',{name:'结算规则'}).click();
 await p.getByRole('heading',{name:'平台抽成规则'}).waitFor();await p.getByLabel('抽成比例（%）').fill('30');await p.getByRole('button',{name:'保存规则'}).click();

 await p.goto(origin+'/#/'+encodeURIComponent(admin.role)+'/'+encodeURIComponent('额度与兑换码'));
 assert.equal(await p.getByRole('heading',{name:'课程月度发放额度'}).count(),0);
 await p.getByRole('button',{name:'手动发放'}).click();
 // HTTP LAN browsers may omit randomUUID while retaining getRandomValues.
 await p.evaluate(()=>Object.defineProperty(crypto,'randomUUID',{value:undefined,configurable:true}));
 await p.locator('.cw-account').filter({hasText:teacher.id}).getByRole('checkbox').check();
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('25');await p.getByRole('button',{name:'核对发放'}).click();
 await p.getByRole('dialog',{name:'确认批量发放'}).getByRole('button',{name:'确认发放'}).click();
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditDistributionJobs?.[0]?.recipients.every(r=>r.status==='success'));
 await p.getByRole('button',{name:'访客',exact:true}).click();
 await p.locator('.cw-account').filter({hasText:'V001'}).getByRole('checkbox').check();
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('15');await p.getByRole('button',{name:'核对发放'}).click();
 await p.getByRole('dialog',{name:'确认批量发放'}).getByRole('button',{name:'确认发放'}).click();
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditDistributionJobs?.[0]?.recipients.every(r=>r.status==='success'));
 await p.getByRole('button',{name:'兑换码',exact:true}).click();
 await p.getByRole('row').filter({hasText:'DEMO-STUDY-20'}).getByRole('button',{name:'停用'}).click();
 await p.getByRole('dialog',{name:'确认兑换码状态'}).getByRole('button',{name:'确认停用'}).click();
 await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).creditCodes.some(c=>c.code==='DEMO-STUDY-20'&&!c.enabled),STORE_KEY);
 const saved=await readPersistedStore(p);assert.equal(saved.commissionPolicy.rate,30);assert.equal(saved.personal[teacher.id].points,1025);assert.equal(saved.visitorAccounts[0].points,115);
 assert.equal(saved.creditCodes.find(c=>c.code==='DEMO-STUDY-20').enabled,false);
 assert.deepEqual(errors,[]);await context.close();console.log('Settlement browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
