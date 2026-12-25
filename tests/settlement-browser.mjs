import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {activeUser} from '../src/identity.ts';
import {createRoom} from '../src/discussion-rooms.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor,trainingDraftIssue,trainingPublishIssue} from '../src/training-commerce.ts';
import {openVisitorAccount} from '../src/market-conversations.ts';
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
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 for(const [actor,home] of [[student,'学习首页'],[teacher,'教学驾驶舱']]){
  const context=await browser.newContext({viewport:{width:1440,height:900}}),p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await context.addInitScript(id=>{if(!sessionStorage.getItem('digital-avatar-session-v2'))sessionStorage.setItem('digital-avatar-session-v2',id)},actor.id);
  await p.goto(origin);await p.route('**/api/skill-gateway',async route=>{const body=route.request().postDataJSON();return route.fulfill({json:body.action==='course-ai-available'?{managed:true,configs:[{modelId:localModel.id,model:localModel.name,revision:1,enabled:true,inputRate:'1',outputRate:'2',kind:'ollama',endpoint:'http://127.0.0.1:11434'}]}:{text:'测试回复。',inputTokens:2,outputTokens:3,model:localModel.name}})});await p.evaluate(({s,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2',id)},{s, id:actor.id});
  await p.goto(origin+'/#/'+encodeURIComponent(actor.role)+'/'+encodeURIComponent(home));await p.reload();
  const select={selectOption:async key=>{
   if(key.startsWith('room:')){
    const row=p.locator('.chat-session-row').filter({hasText:'课堂讨论'});
    if(await row.count()){await row.getByRole('button',{name:/课堂讨论/}).click();return}
    await p.goto(origin+'/#/'+encodeURIComponent(actor.role)+'/'+encodeURIComponent('群聊'));
    await p.locator('.group-list-button').filter({hasText:'课堂讨论'}).click();
    await p.getByRole('button',{name:'首页继续对话'}).click();return
   }
   await p.getByRole('button',{name:'选择智能服务',exact:true}).click();
   const dialog=p.getByRole('dialog',{name:'选择智能服务'});
   await dialog.waitFor();if(!await dialog.locator('input[value="'+key+'"]').count())throw Error('Missing target '+key+' for '+actor.id+': '+await dialog.innerText());
   await dialog.locator('input[value="'+key+'"]').check();await dialog.getByRole('button',{name:'确认选择'}).click()
  }};await select.selectOption('room:'+room.id);
  await p.getByLabel('群聊消息').fill('保留草稿');await select.selectOption('service:'+teacher.id+':'+id);await p.getByLabel('会话消息').fill('商品草稿');
  await select.selectOption('room:'+room.id);assert.equal(await p.getByLabel('群聊消息').inputValue(),'保留草稿');
  await select.selectOption('service:'+teacher.id+':'+id);assert.equal(await p.getByLabel('会话消息').inputValue(),'商品草稿');await select.selectOption('room:'+room.id);
  await p.getByLabel('群聊消息').fill('大家好');await p.getByRole('button',{name:'发送',exact:true}).click();await p.getByRole('log',{name:'群聊记录'}).getByText('大家好',{exact:true}).waitFor();
  const roomMessage=p.getByLabel('群聊消息，输入 @ 可提及成员和智能体');await roomMessage.fill('@');const mentions=p.getByRole('listbox',{name:'选择要提及的成员或智能体'});
  await mentions.getByRole('option',{name:/提纲商品/}).click();await roomMessage.fill((await roomMessage.inputValue())+'群内整理提纲');
  await p.getByRole('button',{name:'发送并请智能体回复'}).click();await p.getByRole('log',{name:'群聊记录'}).getByText(/群内整理提纲/).waitFor();
  await p.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')||'{}').serviceUsage?.some(row=>row.productName==='提纲商品'));
  await select.selectOption('service:'+teacher.id+':'+id);await p.getByLabel('会话消息').fill('整理提纲');await p.getByRole('button',{name:'发送',exact:true}).click();
  await p.getByText(/演示估算 · 输入/).last().waitFor();
  const usage=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).serviceUsage[0]);assert.ok(usage.points>0);
  assert.equal(usage.authorShare===0,actor.id===teacher.id);
  if(actor.id!==teacher.id){await select.selectOption('course-service:'+teacher.id+':'+courseProduct);await p.getByLabel('会话消息').fill('课程问题');await p.getByRole('button',{name:'发送',exact:true}).click();
  const courseUsage=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).serviceUsage[0]);assert.equal(courseUsage.courseId,1);assert.ok(courseUsage.points>0)}
  if(actor.id===teacher.id){
   await p.goto(origin+'/#/'+encodeURIComponent(actor.role)+'/'+encodeURIComponent('技能商品'));await p.reload();
   await p.getByRole('button',{name:'服务对话',exact:true}).click();await p.getByRole('dialog',{name:'课程服务对话'}).getByLabel('会话消息').fill('教师测试');
   await p.getByRole('dialog',{name:'课程服务对话'}).getByRole('button',{name:'发送',exact:true}).click();
   const charged=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).serviceUsage[0]);assert.equal(charged.buyerId,teacher.id);assert.ok(charged.points>0);assert.equal(charged.authorShare,0);
  }
  assert.deepEqual(errors,[]);await context.close();
 }
 const context=await browser.newContext(),p=await context.newPage();await p.goto(origin);
 await p.evaluate(({s,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2',id)},{s,id:admin.id});
 await p.goto(origin+'/#/'+encodeURIComponent(admin.role)+'/'+encodeURIComponent('额度与兑换码'));await p.reload();
 await p.getByRole('button',{name:'结算规则'}).click();
 await p.getByRole('heading',{name:'平台抽成规则'}).waitFor();await p.getByLabel('抽成比例（%）').fill('30');await p.getByRole('button',{name:'保存规则'}).click();

 assert.equal(await p.getByRole('heading',{name:'课程月度发放额度'}).count(),0);
 await p.getByRole('button',{name:'积分分配'}).click();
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
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));assert.equal(saved.commissionPolicy.rate,30);assert.equal(saved.personal[teacher.id].points,1025);assert.equal(saved.visitorAccounts[0].points,115);
 assert.equal(saved.creditCodes.find(c=>c.code==='DEMO-STUDY-20').enabled,false);
 await context.close();console.log('Settlement browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
