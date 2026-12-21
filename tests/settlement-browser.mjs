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
  await p.goto(origin);await p.evaluate(({s,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2',id)},{s,id:actor.id});
  await p.goto(origin+'/#/'+encodeURIComponent(actor.role)+'/'+encodeURIComponent(home));await p.reload();
  const select={selectOption:async key=>{
   if(key.startsWith('room:')){
    const row=p.locator('.chat-session-row').filter({hasText:'课堂讨论'});
    if(await row.count()){await row.getByRole('button',{name:/课堂讨论/}).click();return}
    await p.goto(origin+'/#/'+encodeURIComponent(actor.role)+'/'+encodeURIComponent('群聊'));
    await p.locator('.group-list-button').filter({hasText:'课堂讨论'}).click();
    await p.getByRole('button',{name:'首页继续对话'}).click();return
   }
   await p.getByRole('button',{name:'选择聊天对象',exact:true}).click();
   const dialog=p.getByRole('dialog',{name:'选择聊天对象'});
   await dialog.waitFor();if(!await dialog.locator('input[value="'+key+'"]').count())throw Error('Missing target '+key+' for '+actor.id+': '+await dialog.innerText());
   await dialog.locator('input[value="'+key+'"]').check();await dialog.getByRole('button',{name:'确认选择'}).click()
  }};await select.selectOption('room:'+room.id);
  await p.getByLabel('群聊消息').fill('保留草稿');await select.selectOption('service:'+teacher.id+':'+id);await p.getByLabel('会话消息').fill('商品草稿');
  await select.selectOption('room:'+room.id);assert.equal(await p.getByLabel('群聊消息').inputValue(),'保留草稿');
  await select.selectOption('service:'+teacher.id+':'+id);assert.equal(await p.getByLabel('会话消息').inputValue(),'商品草稿');await select.selectOption('room:'+room.id);
  await p.getByLabel('群聊消息').fill('大家好');await p.getByRole('button',{name:'发送',exact:true}).click();await p.getByRole('log',{name:'群聊记录'}).getByText('大家好',{exact:true}).waitFor();
  await p.getByLabel('群聊调用服务').selectOption('service:'+teacher.id+':'+id);await p.getByLabel('群聊消息').fill('群内整理提纲');
  await p.getByText(/问题和回复对群成员可见/).waitFor();await p.getByRole('button',{name:'扣费并发送'}).click();await p.getByText(/本轮扣除/).waitFor();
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
 await p.getByRole('button',{name:'规则与预算'}).click();
 await p.getByRole('heading',{name:'平台抽成规则'}).waitFor();await p.getByLabel('抽成比例（%）').fill('30');await p.getByRole('button',{name:'保存规则'}).click();
 await p.locator('.cw-advanced > summary').click();
 await p.getByRole('button',{name:'设置上限'}).first().click();
 await p.getByRole('dialog',{name:'课程发放额度'}).getByLabel('月度上限').fill('500');await p.getByRole('button',{name:'保存额度'}).click();
 await p.getByRole('button',{name:'积分分配'}).click();
 await p.getByRole('button',{name:'选择人员',exact:true}).click();
 await p.locator('.cw-account').filter({hasText:teacher.id}).getByRole('checkbox').check();
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('25');await p.getByRole('button',{name:'核对发放'}).click();
 await p.getByRole('dialog',{name:'确认批量发放'}).getByRole('button',{name:'确认发放'}).click();
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditDistributionJobs?.[0]?.recipients.every(r=>r.status==='success'));
 await p.getByRole('button',{name:'访客',exact:true}).click();
 await p.getByRole('button',{name:'选择人员',exact:true}).click();
 await p.locator('.cw-account').filter({hasText:'V001'}).getByRole('checkbox').check();
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('15');await p.getByRole('button',{name:'核对发放'}).click();
 await p.getByRole('dialog',{name:'确认批量发放'}).getByRole('button',{name:'确认发放'}).click();
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditDistributionJobs?.[0]?.recipients.every(r=>r.status==='success'));
 await p.getByRole('button',{name:'兑换码',exact:true}).click();
 await p.getByRole('row').filter({hasText:'DEMO-STUDY-20'}).getByRole('button',{name:'停用'}).click();
 await p.getByRole('dialog',{name:'确认兑换码状态'}).getByRole('button',{name:'确认停用'}).click();
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));assert.equal(saved.commissionPolicy.rate,30);assert.equal(saved.personal[teacher.id].points,1025);assert.equal(saved.visitorAccounts[0].points,115);
 assert.equal(saved.creditCodes.find(c=>c.code==='DEMO-STUDY-20').enabled,false);assert.equal(saved.courseGrantBudgets[0].monthlyLimit,500);
 await context.close();console.log('Settlement browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
