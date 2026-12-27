import {emptyRouting} from '../src/model-routing.ts';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readPersistedStore} from './persisted-store.mjs';
import {activeUser,SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
s=saveAvatarProfile(s,seller,{name:'公开提纲助手',intro:'整理提纲',visibility:'公开'});
const avatarId=s.personal[seller.id].avatars.at(-1).id;
s=bindSkill(s,seller,'builtin-outline',avatarId,true);
s=saveTrainingProduct(s,seller,{name:'公开提纲助手',description:'生成提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
const id=productsFor(s,seller)[0].id;
s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
s.models=[{id:17,provider:'OpenAI',name:'gpt-test',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://api.example/v1'},pointRates:{inputRate:'1',outputRate:'2'}}];
s.modelRouting={...emptyRouting(),automaticRouting:true};
const origin='http://127.0.0.1:4291';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4291','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 for(const [role,id,password] of [['学生端','S001','Student@2026'],['教师端','T001','Teacher@2026']]){
  const context=await browser.newContext({viewport:{width:1440,height:900}}),p=await context.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000);
  let requestId;
  let release,started,failNext=false;const gate=new Promise(r=>release=r),requestStarted=new Promise(r=>started=r);
  await p.route('**/api/skill-gateway',async route=>{const body=route.request().postDataJSON();
   if(body.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[{modelId:17,model:'gpt-test',revision:1,enabled:true,inputRate:'1',outputRate:'2'}]}});
   if(body.action==='market-ai-chat'){if(failNext)return route.fulfill({status:503,json:{error:'测试服务暂不可用'}});assert.match(route.request().headers().accept,/text\/event-stream/);requestId=body.id;started();await gate;return route.fulfill({json:{text:'这是测试回复。',model:'gpt-test',inputTokens:10,outputTokens:10}})}
   return route.fulfill({status:503,json:{error:'unexpected action'}});
  });
  const btn=name=>p.getByRole('button',{name,exact:true});
  await p.addInitScript(({key,raw})=>{
   if(localStorage.getItem(key)===null)localStorage.setItem(key,raw);
  },{key:STORE_KEY,raw:JSON.stringify(s)});
  await p.goto(origin,{waitUntil:'commit'});
  await btn(role).click({timeout:60000});
  await p.getByRole('heading',{name:role+'登录',exact:true}).waitFor();
  await btn('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);
  await p.getByPlaceholder('请输入密码').fill(password);await btn('登录').click();await btn('退出登录').waitFor();
  assert.equal(await p.evaluate(key=>sessionStorage.getItem(key),SESSION_KEY),id);
  await p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('资源广场'));
  await p.locator('article').filter({hasText:'公开提纲助手'}).getByRole('button',{name:'开始对话'}).click();
  const workspace=p.locator('.staff-market-workspace');
  await workspace.getByRole('heading',{name:'会话列表'}).waitFor();
  await workspace.getByLabel('会话消息').waitFor();
  assert.equal(await workspace.getByText('模型连接设置',{exact:true}).count(),0);
  assert.equal(await workspace.locator('input[type=password]').count(),0);
  assert.equal(await workspace.getByRole('switch',{name:'自动朗读'}).count(),0);
  assert.equal(await workspace.locator('.conversation-voice-menu').count(),0);
  assert.equal(await workspace.locator('.market-chat-log').count(),1);
  await workspace.getByLabel('会话消息').fill('你有什么能力吗');
  await workspace.getByRole('button',{name:'发送',exact:true}).click();
  await requestStarted;
  await workspace.locator('.market-chat-log').getByText('你有什么能力吗',{exact:true}).waitFor();
  await workspace.getByText('正在生成回复…',{exact:false}).waitFor();
  assert.equal(await workspace.getByLabel('会话消息').inputValue(),'');
  await workspace.getByLabel('会话消息').fill('下一条草稿');release();
  await workspace.locator('.market-chat-log').getByText('这是测试回复。',{exact:true}).waitFor();
  assert.equal((await readPersistedStore(p)).serviceUsage[0].id,requestId);
  assert.equal(await workspace.getByLabel('会话消息').inputValue(),'下一条草稿');
  failNext=true;await workspace.getByRole('button',{name:'发送',exact:true}).click();
  await workspace.getByText('测试服务暂不可用',{exact:true}).waitFor();
  assert.equal(await workspace.getByLabel('会话消息').inputValue(),'下一条草稿');
  await workspace.getByRole('button',{name:'新建会话'}).click();
  await workspace.getByText('公开提纲助手',{exact:true}).first().waitFor();
  await workspace.getByLabel('搜索会话').fill('公开提纲助手');
  assert.equal(await workspace.locator('.market-session-item').count(),2);
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log('Staff resource workspace browser checks passed');
}finally{await browser?.close();server.kill()}
