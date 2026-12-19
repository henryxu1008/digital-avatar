import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
let s=seedStore(),seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
s=saveAvatarProfile(s,seller,{name:'测试分身',intro:'整理提纲',visibility:'公开'});
const avatarId=s.personal[seller.id].avatars.at(-1).id;
s=bindSkill(s,seller,'builtin-outline',avatarId,true);
s=saveTrainingProduct(s,seller,{name:'测试商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
const id=productsFor(s,seller)[0].id;
s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
s.models.push({id:999,provider:'Grsai',name:'test-model',enabled:true});
const origin='http://127.0.0.1:4283',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4283','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage(),calls=[];
 await p.route('**/api/grsai',async route=>{calls.push({auth:route.request().headers().authorization,body:route.request().postDataJSON()});await route.fulfill({json:{text:'供应商测试回复',inputTokens:12,outputTokens:8,model:'test-model'}})});
 let directCalls=0;await p.route('https://grsai.dakka.com.cn/v1/chat/completions',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
  directCalls++;await route.fulfill({headers,json:{model:'gemini-3.1-pro',choices:[{message:{content:'直连测试回复'}}],usage:{prompt_tokens:4,completion_tokens:2}}});
 });
 await p.goto(origin+'/#/visitor');await p.evaluate(s=>localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s)),s);await p.reload();
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.goto(origin);await btn('管理端').click();await p.getByLabel('校园账号',{exact:true}).fill('A001');await p.getByPlaceholder('请输入密码').fill('Admin@2026');await btn('登录').click();
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 await p.getByLabel('API Key',{exact:true}).fill(keyForTest());await p.getByLabel('调用方式').selectOption('direct');await btn('发送真实测试').click();await p.getByRole('status').getByText(/直连测试回复/).waitFor();assert.equal(directCalls,1);
 await p.getByLabel('调用方式').selectOption('proxy');await btn('发送真实测试').click();await p.getByRole('status').getByText(/供应商测试回复/).waitFor();
 assert.equal(calls.length,1);await btn('清除密钥').click();await btn('退出登录').click();calls.length=0;
 await p.goto(origin+'/#/visitor');
 await btn('资源广场').click();await p.locator('article').filter({hasText:'测试商品'}).getByRole('button',{name:'开始对话'}).click();
 await p.getByPlaceholder('输入演示密码').fill('Visitor@2026');await btn('登录访客端').click();
 await p.getByText('模型调用设置',{exact:true}).click();await p.getByLabel('使用 Grsai 真实调用').check();
 await p.getByLabel('Grsai API Key').fill('sk-test-secret-123456');await p.getByLabel('会话消息').fill('整理课程');await btn('发送').click();
 await p.getByText('供应商测试回复',{exact:true}).waitFor();assert.equal(calls.length,1);assert.equal(calls[0].auth,'Bearer sk-test-secret-123456');
 const stored=await p.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2'));assert.ok(!stored.includes('sk-test-secret-123456'));
 const usage=JSON.parse(stored).serviceUsage[0];assert.equal(usage.estimated,false);assert.equal(usage.inputTokens,12);assert.equal(usage.outputTokens,8);assert.equal(usage.points,0.028);
 await p.goto(origin);await btn('学生端').click();await p.getByLabel('校园账号',{exact:true}).fill('S001');await p.getByPlaceholder('请输入密码').fill('Student@2026');await btn('登录').click();
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能商品'));
 await btn('详情').first().click();const dialog=p.getByRole('dialog');await dialog.getByText('导出外部调用配置',{exact:true}).click();
 const downloadButton=dialog.getByRole('button',{name:'下载商品配置'});assert.equal(await downloadButton.isDisabled(),true);
 await dialog.getByLabel('我同意将上述商品设定导出供外部文本调用').check();const downloadPromise=p.waitForEvent('download');await downloadButton.click();
 const download=await downloadPromise;assert.ok(download.suggestedFilename().startsWith('grsai-product-'));
 console.log('Grsai browser flow passed');
}finally{await browser?.close();server.kill()}
function keyForTest(){return 'sk-test-secret-123456'}
