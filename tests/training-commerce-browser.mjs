import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4187',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4187','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();page.on('dialog',d=>d.accept());await page.goto(origin);
 // Seed a seller's pending product; review, purchase and delivery are performed through the UI.
 await page.evaluate(async()=>{const i=await import('/src/identity.ts'),k=await import('/src/student-skills.ts'),c=await import('/src/training-commerce.ts');let s=i.seedStore();const u=i.activeUser(s,'S001'),a=s.personal[u.id].avatars[0].id;s=k.bindSkill(s,u,'builtin-outline',a,true);for(const name of ['浏览器提纲服务','申诉测试商品']){s=c.saveTrainingProduct(s,u,{name,description:'交付提纲',avatarId:a,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});s=c.changeTrainingProduct(s,u,c.productsFor(s,u).find(p=>p.name===name).id,'submit')}const m=s.models.find(x=>x.enabled);Object.assign(m,{name:'commerce-local-test',provider:'local',connection:{kind:'ollama',endpoint:'http://127.0.0.1:11434'},pointRates:{inputRate:'1',outputRate:'2'},inputs:['text'],outputs:['text'],tasks:['chat']});s.personal[u.id].avatars[0].visibility='公开';localStorage.setItem(i.STORE_KEY,JSON.stringify(s))});await page.reload();
 const login=async(role,id)=>{await page.getByRole('button',{name:role,exact:true}).click();await btn('校园账号').click();await page.getByLabel('校园账号',{exact:true}).fill(id);await page.getByPlaceholder('请输入密码').fill(id[0]==='A'?'Admin@2026':id[0]==='T'?'Teacher@2026':'Student@2026');await btn('登录').click();await btn('退出登录').waitFor()};
 const btn=name=>page.getByRole('button',{name,exact:true});
 const route=async(role,name)=>page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));
 const logout=async()=>{await btn('退出登录').click();await btn('校园账号').waitFor()};
 await login('管理端','A001');await route('管理端','商品管理');await btn('师生商品审核').click();await page.locator('.service-review-card').filter({hasText:'浏览器提纲服务'}).getByRole('button',{name:'审核',exact:true}).click();await page.getByLabel('审核意见').fill('合规');await btn('审核发布').click();
 await page.locator('.service-review-card').filter({hasText:'申诉测试商品'}).getByRole('button',{name:'审核',exact:true}).click();await page.getByLabel('审核意见').fill('请补充说明');await btn('驳回').click();
 await logout();await login('教师端','T001');await route('教师端','资源广场');
 const card=page.locator('.directory-card').filter({hasText:'浏览器提纲服务'});
 await page.route('**/api/skill-gateway',async route=>{const body=route.request().postDataJSON();return route.fulfill({json:body.action==='course-ai-available'?{managed:true,configs:[{modelId:1,model:'commerce-local-test',revision:1,enabled:true,inputRate:'1',outputRate:'2',kind:'ollama',endpoint:'http://127.0.0.1:11434'}]}:{text:'测试回复。',inputTokens:2,outputTokens:3,model:'commerce-local-test'}})});
 await card.getByRole('button',{name:'开始对话',exact:true}).click();
 await page.getByLabel('会话消息').fill('生成学习提纲');await btn('发送').click();
 await page.getByText(/(?:演示估算|供应商用量) · 输入/).waitFor();
 await route('教师端','服务结算');await page.getByRole('tab',{name:'收益分账'}).waitFor();
 await logout();await login('学生端','S001');await route('学生端','服务结算');
 await page.getByRole('tab',{name:'收益分账'}).waitFor();
 await page.getByText(/浏览器提纲服务/).first().waitFor();
 await route('学生端','技能商品');await page.locator('tr').filter({hasText:'申诉测试商品'}).getByRole('button',{name:'详情'}).click();
 const detail=page.getByRole('dialog',{name:'服务详情'});await detail.getByRole('button',{name:'申诉审核结果'}).click();await detail.getByLabel('申诉说明').fill('请重新核查');await detail.getByRole('button',{name:'提交申诉'}).click();await detail.getByText(/审核申诉 · 待处理/).waitFor();

 await detail.getByRole('button',{name:'关闭详情'}).click();
 assert.equal(await page.getByRole('button',{name:/新建智能服务/}).count(),0);
 await route('学生端','我的分身');
 await page.locator('.avatar-overview-card').first().getByRole('button',{name:/服务与审核|提交审核/}).click();
 if(await page.getByRole('button',{name:'创建新服务'}).isVisible())await page.getByRole('button',{name:'创建新服务'}).click();
 const draft=page.getByRole('dialog',{name:'提交智能服务审核'});
 await draft.getByLabel('服务名称').fill('未完成商品');await draft.getByRole('button',{name:'保存草稿'}).click();
 await draft.waitFor({state:'hidden'});
 await route('学生端','技能商品');
 const row=page.locator('tr').filter({hasText:'未完成商品'});await row.waitFor();
 assert.equal(await row.getByRole('button',{name:'提交审核'}).isEnabled(),true);
 await row.getByRole('button',{name:'编辑'}).click();
 await page.getByRole('dialog',{name:'编辑智能服务'}).getByLabel('服务与交付说明').fill('整理提纲');
 await page.getByRole('dialog',{name:'编辑智能服务'}).getByRole('button',{name:'保存草稿'}).click();
 await row.getByRole('button',{name:'详情'}).waitFor();
 await row.getByRole('button',{name:'删除'}).click();await page.getByRole('button',{name:'确认删除'}).click();
 await row.waitFor({state:'hidden'});
 console.log('Commerce review, conversation purchase and settlement browser flow passed');
}finally{await browser?.close();server.kill()}
