import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
let s=seedStore(),seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
// This flow exercises explicit model selection. Automatic routing is covered separately.
s.modelRouting={...emptyRouting(),automaticRouting:false};
s=saveAvatarProfile(s,seller,{name:'测试分身',intro:'整理提纲',visibility:'公开'});
const avatarId=s.personal[seller.id].avatars.at(-1).id;
s=bindSkill(s,seller,'builtin-outline',avatarId,true);
s=saveTrainingProduct(s,seller,{name:'测试商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
const id=productsFor(s,seller)[0].id;
s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
s.models.push({id:999,provider:'Grsai',name:'test-model',enabled:true,pointRates:{inputRate:'2',outputRate:'4'}});
s.modelRouting={defaultModelId:999,scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,automaticRouting:false};
s.platformAgents=[...(s.platformAgents||[]),{id:'test-agent-ref',name:'引用测试智能体',modelId:999,intro:'',prompt:'',knowledge:'',skillIds:[],welcome:''}];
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
 await p.getByLabel('搜索模型').fill('test-model');
 assert.equal(await p.getByRole('row').count(),1);
 await p.getByLabel('接入类型筛选').selectOption('local');
 await p.getByText('没有符合筛选条件的模型。').waitFor();
 await btn('清除筛选').click();assert.equal(await p.getByLabel('搜索模型').inputValue(),'');
 await p.getByRole('row').filter({hasText:'test-model'}).getByRole('button',{name:'删除'}).click();
 await p.getByRole('dialog').getByText('平台智能体 · 引用测试智能体').waitFor();
 assert.equal(await btn('确认删除').isDisabled(),true);await btn('取消').click();
 await p.getByRole('row').filter({hasText:'test-model'}).getByRole('button',{name:'停用'}).click();
 await p.getByRole('dialog').getByText('平台智能体 · 引用测试智能体').waitFor();await btn('取消').click();
 await p.getByRole('row').filter({hasText:'test-model'}).getByRole('button',{name:'配置'}).click();
 await p.getByRole('dialog').getByLabel('模型标识').fill('changed-model');
 await p.getByRole('dialog').getByRole('tab',{name:'计费设置'}).click();
 await p.getByRole('dialog').getByLabel('输入成本（元 / 百万 Token）').fill('10');
 await p.getByRole('dialog').getByLabel('输出成本（元 / 百万 Token）').fill('20');
 await btn('保存模型').click();await btn('确认保存').waitFor();await btn('返回修改').click();
 await p.getByRole('dialog').getByRole('tab',{name:'基本信息'}).click();
 await btn('取消').click();await btn('放弃修改').click();
 const unused=p.getByRole('row').filter({hasText:'Anthropic 待配置模型'});
 await unused.getByRole('button',{name:'删除'}).click();await btn('确认删除').click();assert.equal(await unused.count(),0);
 await p.getByRole('row').filter({hasText:'test-model'}).getByRole('button',{name:'测试'}).click();
 await p.getByRole('dialog').getByLabel('API Key',{exact:true}).fill(keyForTest());await btn('发送测试').click();await p.getByRole('status').getByText(/直连测试回复/).waitFor();assert.equal(directCalls,1);
 await p.getByRole('dialog').getByRole('button',{name:'关闭'}).last().click();
 await p.getByRole('button',{name:/新增模型/}).click();const modelDialog=p.getByRole('dialog');
 await modelDialog.getByLabel('供应商或部署方').fill('校内');await modelDialog.getByLabel('模型标识').fill('qwen-test');
 await modelDialog.getByRole('tab',{name:'接口接入'}).click();
 assert.equal(await modelDialog.getByLabel('接入类型').locator('option').count(),2);
 assert.equal(await modelDialog.getByLabel('接口协议').locator('option').count(),3);
 assert.equal(await modelDialog.getByLabel('接口协议').getByText(/Grsai/).count(),0);

 await modelDialog.getByLabel('接入类型').selectOption('local');await modelDialog.getByLabel('接口协议').selectOption('ollama');await modelDialog.getByLabel('Ollama 服务地址').fill('http://localhost:11434');
 await modelDialog.getByRole('tab',{name:'计费设置'}).click();
 await modelDialog.getByLabel(/溢价比例/).fill('0');await modelDialog.getByLabel('输入成本（元 / 百万 Token）').fill('10');await modelDialog.getByLabel('输出成本（元 / 百万 Token）').fill('20');await modelDialog.getByRole('button',{name:'保存模型'}).click();
 await p.route('http://localhost:11434/api/chat',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'content-type','access-control-allow-methods':'POST,OPTIONS'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  assert.equal(route.request().postDataJSON().model,'qwen-test');return route.fulfill({headers,json:{model:'qwen-test',message:{content:'本地回复'},prompt_eval_count:3,eval_count:2}});
 });
 await p.getByRole('row').filter({hasText:'qwen-test'}).getByRole('button',{name:'测试'}).click();
 await btn('发送测试').click();await p.getByRole('status').getByText(/本地回复/).waitFor();
 await p.getByRole('dialog').getByRole('button',{name:'关闭'}).last().click();
 const localRow=p.getByRole('row').filter({hasText:'qwen-test'});
 await localRow.getByRole('button',{name:'停用'}).click();await btn('确认停用').click();
 await localRow.getByRole('button',{name:'启用'}).click();
 await btn('退出登录').click();calls.length=0;
 await p.goto(origin+'/#/visitor');
 await btn('资源广场').click();await p.locator('article').filter({hasText:'测试商品'}).getByRole('button',{name:'开始对话'}).click();
 await p.getByPlaceholder('输入演示密码').fill('Visitor@2026');await btn('登录访客端').click();
 await p.getByText('平台调用状态',{exact:true}).waitFor();
 await p.getByLabel('Grsai API Key').fill('sk-test-secret-123456');await p.getByLabel('会话消息').fill('整理课程');await btn('发送').click();
 await p.getByRole('log',{name:'资源会话'}).getByText('供应商测试回复',{exact:true}).waitFor();assert.equal(calls.length,1);assert.equal(calls[0].auth,'Bearer sk-test-secret-123456');
 const stored=await p.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2'));assert.ok(!stored.includes('sk-test-secret-123456'));
 const usage=JSON.parse(stored).serviceUsage[0];assert.equal(usage.estimated,false);assert.equal(usage.inputTokens,12);assert.equal(usage.outputTokens,8);assert.equal(usage.points,0.028);
 assert.equal(await p.getByLabel('调用模型').count(),0);
 await p.getByLabel('会话消息').fill('继续整理');await btn('发送').click();await p.getByRole('log',{name:'资源会话'}).getByText('供应商测试回复',{exact:true}).last().waitFor();
  await p.goto(origin);await btn('学生端').click();await p.getByLabel('校园账号',{exact:true}).fill('S001');await p.getByPlaceholder('请输入密码').fill('Student@2026');await btn('登录').click();
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能商品'));
 await btn('详情').first().click();const dialog=p.getByRole('dialog');
 assert.equal(await dialog.getByText('导出外部调用配置',{exact:true}).count(),0);
  console.log('Grsai browser flow passed');
}finally{await browser?.close();server.kill()}
function keyForTest(){return 'sk-test-secret-123456'}
