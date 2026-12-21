import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:4228';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4228','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Page error:',e.message)});
 await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts'),k=await import('/src/student-skills.ts');
  let s=i.seedStore();const u=i.activeUser(s,'S001'),id=s.personal.S001.avatars[0].id;
  s=k.bindSkill(s,u,'builtin-outline',id,true);
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001');
 });
 const route=async(role,name)=>{await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));await page.reload()};
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const state=()=>page.evaluate(async()=>{const {STORE_KEY}=await import('/src/identity.ts');return JSON.parse(localStorage.getItem(STORE_KEY))});
 await route('学生端','我的分身');
 const card=page.locator('.avatar-overview-card').first();await card.waitFor();
 await button(card,'提交审核').click();const dialog=page.getByRole('dialog',{name:'提交智能服务审核'});
 await dialog.getByLabel('服务名称').fill('案例学习服务');
 await dialog.getByLabel('关联技能').selectOption('builtin-outline');
 await dialog.getByLabel('服务与交付说明').fill('根据案例整理学习提纲与练习建议。');
 await dialog.getByLabel('计费方式').selectOption('product');
 await dialog.getByLabel('输入费率（积分 / 1000 Token）').fill('1');
 await dialog.getByLabel('输出费率（积分 / 1000 Token）').fill('2');
 await button(dialog,'提交审核').click();await button(card,'服务与审核').waitFor();
 let s=await state();assert.equal(s.personal.S001.trainingProducts[0].status,'待审核');
 await button(card,'服务与审核').click();const list=page.getByRole('dialog',{name:'分身服务与审核'});await list.getByText('待审核',{exact:true}).waitFor();
 page.once('dialog',d=>d.accept());await button(list,'撤回审核').click();await list.getByText('草稿',{exact:true}).waitFor();
 await button(list,'编辑').click();await dialog.getByLabel('服务与交付说明').fill('根据案例整理学习提纲、知识点与练习建议。');
 await button(dialog,'提交审核').click();await button(card,'服务与审核').waitFor();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));await route('管理端','商品管理');
 await button(page,'师生商品审核').click();
 const row=page.locator('.business-record').filter({hasText:'案例学习服务'});await button(row,'审核').click();
 const review=page.getByRole('dialog',{name:'服务审核'});await review.getByLabel('审核意见').fill('请补充适用对象');await button(review,'驳回').click();
 s=await state();assert.equal(s.personal.S001.trainingProducts[0].status,'审核未通过');
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));await route('学生端','我的分身');
 await button(card,'服务与审核').click();await list.getByText('处理意见 · 请补充适用对象').waitFor();
 await button(list,'编辑').click();await dialog.getByLabel('服务与交付说明').fill('面向初学者整理案例与练习建议。');await button(dialog,'提交审核').click();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));await route('管理端','商品管理');await button(page,'师生商品审核').click();
 await button(row,'审核').click();await review.getByLabel('审核意见').fill('配置及内容审核通过');await button(review,'审核发布').click();
 s=await state();assert.equal(s.personal.S001.trainingProducts[0].status,'已发布');
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));await route('教师端','资源广场');
 await page.locator('.directory-card').getByRole('heading',{name:'案例学习服务'}).waitFor();assert.deepEqual(errors,[]);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));await route('学生端','我的分身');
 await button(card,'服务与审核').click();await button(list,'创建新服务').click();
 assert.notEqual(await dialog.getByLabel('服务名称').inputValue(),'案例学习服务');
 await button(dialog,'保存草稿').click();await button(card,'服务与审核').click();await list.getByText('草稿',{exact:true}).waitFor();
 page.once('dialog',d=>d.accept());await button(list,'删除').click();
 page.once('dialog',d=>d.accept());await button(list,'下架服务').click();await list.getByText('已下架',{exact:true}).waitFor();
 await button(list,'关闭').click();assert.deepEqual(errors,[]);
 console.log('Avatar service submission and admin approval passed');
}finally{await browser?.close();server.kill()}
