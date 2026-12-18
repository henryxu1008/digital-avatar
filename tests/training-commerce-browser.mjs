import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4187',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4187','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();page.on('dialog',d=>d.accept());await page.goto(origin);
 // Seed a seller's pending product; review, purchase and delivery are performed through the UI.
 await page.evaluate(async()=>{const i=await import('/src/identity.ts'),k=await import('/src/student-skills.ts'),c=await import('/src/training-commerce.ts');let s=i.seedStore();const u=i.activeUser(s,'S001'),a=s.personal[u.id].avatars[0].id;s=k.bindSkill(s,u,'builtin-outline',a,true);s=c.saveTrainingProduct(s,u,{name:'浏览器提纲服务',description:'交付提纲',avatarId:a,skillId:'builtin-outline',price:'10'});s=c.changeTrainingProduct(s,u,c.productsFor(s,u)[0].id,'submit');localStorage.setItem(i.STORE_KEY,JSON.stringify(s))});await page.reload();
 const login=async(role,id)=>{await page.getByRole('button',{name:role,exact:true}).click();await btn('校园账号').click();await page.getByLabel('校园账号',{exact:true}).fill(id);await page.getByPlaceholder('请输入密码').fill(id[0]==='A'?'Admin@2026':'Student@2026');await btn('登录').click();await btn('退出登录').waitFor()};
 const btn=name=>page.getByRole('button',{name,exact:true});
 const route=async(role,name)=>page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));
 const logout=async()=>{await btn('退出登录').click();await btn('校园账号').waitFor()};
 await login('管理端','A001');await route('管理端','技能商品与订单');await btn('审核').click();await page.getByLabel('审核意见').fill('合规');await btn('审核发布').click();
 await logout();await login('学生端','S002');await route('学生端','技能商品');await btn('填写任务').click();
 const purchase=page.getByRole('dialog',{name:'填写模拟订单'});await purchase.waitFor();assert.ok(await purchase.evaluate(el=>el.contains(document.activeElement)));
 await page.keyboard.press('Escape');await purchase.waitFor({state:'hidden'});assert.ok(await btn('填写任务').evaluate(el=>el===document.activeElement));
 await btn('填写任务').click();await page.getByPlaceholder('描述需要交付的内容').fill('生成学习提纲');await btn('创建待确认订单').click();
 const detail=page.getByRole('dialog',{name:'订单详情'});await detail.waitFor();await btn('确认并扣款').click();await detail.getByText('待执行',{exact:true}).waitFor();await btn('关闭详情').click();
 await route('学生端','技能商品');await btn('填写任务').click();await page.getByPlaceholder('描述需要交付的内容').fill('失败退款测试');await btn('创建待确认订单').click();
 await detail.waitFor();await btn('确认并扣款').click();await detail.getByText('待执行',{exact:true}).waitFor();await btn('关闭详情').click();
 await logout();await login('学生端','S001');await route('学生端','订单管理');await btn('详情').first().click();await btn('模拟失败退款').click();await detail.getByText('已退款',{exact:true}).waitFor();assert.ok(await detail.getByText('本人关联流水',{exact:true}).isVisible());await btn('关闭详情').click();
 await btn('详情').last().click();await btn('模拟成功交付').click();await detail.getByText('【本地模拟交付】生成学习提纲',{exact:true}).waitFor();
 assert.ok(await detail.getByText('已交付',{exact:true}).isVisible());console.log('Commerce review, purchase, delivery and refund browser flow passed');
}finally{await browser?.close();server.kill()}
