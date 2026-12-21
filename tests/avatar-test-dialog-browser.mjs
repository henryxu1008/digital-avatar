import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4198';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4198','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 await p.goto(origin);await button(p,'学生端').click();await button(p,'校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('S001');await p.getByPlaceholder('请输入密码').fill('Student@2026');await button(p,'登录').click();
 const requests=[];let fail=false;
 await p.route('http://127.0.0.1:4329/v1/chat/completions',async route=>{
  requests.push(route.request().postDataJSON());
  await route.fulfill({status:fail?500:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content:'测试回复'}}],usage:{prompt_tokens:10,completion_tokens:20}})});
 });
 const initial=await p.evaluate(async()=>{
  const {STORE_KEY}=await import('/src/identity.ts');const s=JSON.parse(localStorage.getItem(STORE_KEY));
  s.models=[{id:987,provider:'本地测试',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://127.0.0.1:4329/v1'},pointRates:{inputRate:'1',outputRate:'2'}}];
  s.modelRouting={defaultModelId:987,scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,automaticRouting:false};
  const a=s.personal.S001.avatars[0];if(!a)throw Error('缺少演示分身');
  const {saveSkill,skillsFor,bindSkill}=await import('/src/student-skills.ts');
  const u=s.users.find(x=>x.id==='S001');
  let next=saveSkill(s,u,{name:'测试技能',description:'测试用途',kind:'prompt',fields:[],outputSchema:'{"type":"object"}',config:'回答必须列出三个要点',avatarIds:[],enabled:true});
  const skill=skillsFor(next,u).find(x=>x.name==='测试技能');
  if(!skill)throw Error('技能创建失败');
  next=bindSkill(next,u,skill.id,a.id,true);
  localStorage.setItem(STORE_KEY,JSON.stringify(next));return next.personal.S001.points;
 });
 await p.reload();const sidebar=p.getByRole('navigation',{name:'学生端导航'});
 await button(sidebar,'我的分身').click();
 if(await button(sidebar,'分身列表').count())await button(sidebar,'分身列表').click();
 await button(p.locator('.personal-avatar-card').first(),'对话测试').click();
 const dialog=p.getByRole('dialog',{name:'分身对话测试'}),input=dialog.getByRole('textbox',{name:'测试消息'});
 await button(dialog,'介绍你的主要能力').click();assert.equal(await input.inputValue(),'介绍你的主要能力');
 assert.equal(requests.length,0);assert.equal(await input.evaluate(el=>el===document.activeElement),true);
 await dialog.getByLabel('本轮测试技能').selectOption({label:'测试技能'});
 await input.fill('第一问');await button(dialog,'发送').click();await dialog.getByText('测试回复',{exact:true}).waitFor();
 await input.fill('第二问');await button(dialog,'发送').click();await dialog.getByText('测试回复',{exact:true}).nth(1).waitFor();
 assert(requests[0].messages[0].content.includes('回答必须列出三个要点'));
 assert.equal(requests.length,2);assert(requests[1].messages.some(m=>m.content==='第一问'));
 fail=true;await input.fill('失败测试');await button(dialog,'发送').click();await dialog.getByRole('alert').waitFor();
 const result=await p.evaluate(async()=>{const {STORE_KEY}=await import('/src/identity.ts');const p=JSON.parse(localStorage.getItem(STORE_KEY)).personal.S001;return {points:p.points,entries:p.ledger.filter(l=>l.reason.startsWith('分身对话测试'))}});
 assert.equal(result.entries.length,2);assert.equal(Math.round((initial-result.points)*10000),1000);assert.equal(result.entries[0].amount,-0.05);
 await button(dialog,'关闭对话测试').click();assert.equal(await dialog.count(),0);
 console.log('Avatar test dialogue, context and billing passed');
}finally{if(browser)await browser.close();server.kill()}
