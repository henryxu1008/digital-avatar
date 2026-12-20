import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4215';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4215','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts'),a=await import('/src/personal-avatar.ts'),k=await import('/src/student-skills.ts'),c=await import('/src/training-commerce.ts'),safety=await import('/src/content-safety.ts');
  let s=i.seedStore();const u=i.activeUser(s,'S001'),admin=i.activeUser(s,'A001'),avatarId=s.personal[u.id].avatars[0].id;
  s=a.saveSoul(s,u,avatarId,{identity:'学习教师',values:'尊重证据',style:'案例讲解',boundaries:'拒绝代考'});
  s=k.bindSkill(s,u,'builtin-outline',avatarId,true);
  s=c.saveTrainingProduct(s,u,{name:'已发布商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
  const id=c.productsFor(s,u)[0].id;s=c.changeTrainingProduct(s,u,id,'submit');s=c.reviewTrainingProduct(s,admin,u.id,id,true,'通过');
  s=safety.saveSafetyRule(s,admin,{term:'限制测试词',scope:'公开发布',enabled:true});
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2',u.id);
 });
 await page.addInitScript(()=>{if(!sessionStorage.getItem('digital-avatar-session-v2'))sessionStorage.setItem('digital-avatar-session-v2','S001')});
 const route=async(role,name)=>{await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));await page.reload()};
 await route('学生端','我的分身');
 await page.locator('.personal-avatar-card').first().getByRole('button',{name:'配置'}).click();
 await page.getByRole('button',{name:'人格工程'}).click();
 await page.getByLabel('沟通风格').fill('简洁举例');await page.getByRole('button',{name:'保存配置'}).click();
 const dialog=page.getByRole('dialog',{name:'确认人格同步'});
 await dialog.getByRole('checkbox',{name:/已发布商品/}).waitFor();await dialog.getByRole('button',{name:'确认保存并同步'}).click();
 const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 let store=await state();assert.equal(store.personal.S001.trainingProducts[0].personality.style,'简洁举例');
 await page.getByLabel('身份设定').fill('包含限制测试词');await page.getByRole('button',{name:'保存配置'}).click();
 await dialog.getByRole('alert').waitFor();await dialog.getByRole('button',{name:'提交安全复核'}).click();
 store=await state();assert.equal(store.personalityReviews[0].status,'待处理');assert.equal(store.personal.S001.trainingProducts[0].personality.identity,'学习教师');
 await page.getByText('人格同步与复核记录',{exact:true}).click();
 await page.getByText('查看提交内容',{exact:true}).click();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'撤回复核'}).click();
 store=await state();assert.equal(store.personalityReviews[0].status,'已撤回');
 await page.getByRole('button',{name:'载入编辑'}).click();assert.equal(await page.getByLabel('身份设定').inputValue(),'包含限制测试词');
 await page.getByRole('button',{name:'保存配置'}).click();
 await dialog.getByRole('button',{name:'提交安全复核'}).click();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));await route('管理端','内容审核');
 await page.getByRole('heading',{name:'人格安全复核'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'通过并同步'}).isDisabled(),true);
 await page.getByLabel('审核意见').first().fill('请调整内容');await page.getByRole('button',{name:'驳回',exact:true}).first().click();
 store=await state();assert.equal(store.personalityReviews[0].status,'已驳回');assert.deepEqual(errors,[]);
 console.log('Personality sync and safety review browser flow passed');
}finally{await browser?.close();server.kill()}
