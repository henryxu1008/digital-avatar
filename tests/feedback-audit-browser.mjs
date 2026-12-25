import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';
const origin='http://127.0.0.1:4216',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4216','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage(),errors=[];p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 async function login(role,id,pw){await button(p,role).click();await button(p,'校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(pw);await button(p,'登录').click();await button(p,'退出登录').waitFor()}
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 await p.goto(origin);await seedPublishedProduct(p);await login('学生端','S001','Student@2026');
 await route('学生端','资源广场');const card=p.locator('.directory-card').filter({hasText:'测试学习商品'});
 const modelConfig=await p.evaluate(()=>{const s=JSON.parse(localStorage.getItem('digital-avatar-demo-v2'));const m=s.models.find(x=>x.enabled&&x.name==='test-model');return {modelId:m.id,model:m.name,inputRate:m.pointRates.inputRate,outputRate:m.pointRates.outputRate}});
 await p.route('**/api/skill-gateway',async route=>{const body=route.request().postDataJSON();return route.fulfill({json:body.action==='course-ai-available'?{managed:true,configs:[{...modelConfig,revision:1,enabled:true,kind:'cloud-compatible',endpoint:'https://example.com/v1'}]}:{text:'供需关系讲解',inputTokens:3,outputTokens:4,model:'test-model'}})});
 await button(card,'开始对话').click();
 await p.route('https://example.com/v1/chat/completions',async r=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
  return r.fulfill({headers,json:{choices:[{message:{content:'供需关系讲解'}}],usage:{prompt_tokens:3,completion_tokens:4}}});
 });
 await p.getByLabel('会话消息').fill('解释供需关系');await button(p,'发送').click();
 await p.getByText('供需关系讲解',{exact:true}).waitFor();
 await p.getByText('评价此服务',{exact:true}).waitFor();await p.getByRole('radio',{name:'4 星'}).check();await p.getByLabel('评价内容').fill('讲解清晰');await button(p,'发送评价').click();await p.getByText('评价已发送。').waitFor();
 await button(p,'退出登录').click();await login('管理端','A001','Admin@2026');await route('管理端','商品管理');
 const product=p.getByRole('article').filter({hasText:'测试学习商品'});await product.getByText('发布详情与评价').click();await button(product,'处理评价').click();
 await product.getByLabel('处理结果').fill('已记录');await button(product,'保存').click();await product.getByText(/处理结果 · 已记录/).waitFor();
 assert.deepEqual(errors,[]);console.log('Product feedback review passed');
}finally{await browser?.close();server.kill()}
