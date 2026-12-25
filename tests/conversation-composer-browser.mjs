import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

let store=seedStore();
const teacher=activeUser(store,'T001'),admin=activeUser(store,'A001');
store=saveAvatarProfile(store,teacher,{name:'测试分身',intro:'课程辅导',visibility:'仅自己'});
const avatarId=store.personal[teacher.id].avatars.at(-1).id;
store=bindSkill(store,teacher,'builtin-outline',avatarId,true);
store=saveTrainingProduct(store,teacher,{name:'输入测试服务',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'1',freeCourseIds:[]}});
const id=productsFor(store,teacher).find(p=>p.name==='输入测试服务').id;
store=changeTrainingProduct(store,teacher,id,'submit');
store=reviewTrainingProduct(store,admin,teacher.id,id,true,'通过');
const localModel=store.models.find(m=>m.enabled)||store.models[0];
localModel.name='composer-local-test';localModel.provider='local';localModel.connection={kind:'ollama',endpoint:'http://127.0.0.1:11434'};localModel.pointRates={inputRate:'1',outputRate:'2'};localModel.inputs=['text'];localModel.outputs=['text'];localModel.tasks=['chat'];
const origin='http://127.0.0.1:4362',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4362','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 let acceptDialogs=true;page.on('dialog',d=>acceptDialogs?d.accept():d.dismiss());
 await page.addInitScript(()=>{
  window.SpeechRecognition=class {
   start(){setTimeout(()=>{this.onresult?.({resultIndex:0,results:[[{transcript:'语音问题'}]]});this.onend?.()},30)}
   stop(){this.onend?.()} abort(){this.onend?.()}
  };
 });
 await page.goto(origin);
 await page.route('**/api/skill-gateway',async route=>{const body=route.request().postDataJSON();return route.fulfill({json:body.action==='course-ai-available'?{managed:true,configs:[{modelId:localModel.id,model:localModel.name,revision:1,enabled:true,inputRate:'1',outputRate:'2',kind:'ollama',endpoint:'http://127.0.0.1:11434'}]}:{text:'测试回复。',inputTokens:2,outputTokens:3,model:localModel.name}})});
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},store);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));await page.reload();
 const workspace=page.locator('.conversation-home'), composer=workspace.locator('.chat-new-compose');
 await composer.waitFor();
 if(process.env.COMPOSER_SCREENSHOT)await composer.screenshot({path:process.env.COMPOSER_SCREENSHOT});
 assert.equal(await composer.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
 await composer.locator('input[type=file]').setInputFiles({name:'bad.exe',mimeType:'application/octet-stream',buffer:Buffer.from('bad')});
 await composer.getByText(/请选择支持的非空图片/).waitFor();
 await composer.locator('input[type=file]').setInputFiles({name:'remove.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
 await composer.getByRole('button',{name:'移除'}).click();
 assert.equal(await composer.getByText(/remove.txt/).count(),0);
 await composer.getByRole('button',{name:'语音输入'}).click();
 await page.waitForFunction(()=>document.querySelector('.chat-new-compose textarea')?.value==='语音问题');
 await composer.locator('input[type=file]').setInputFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('课程笔记')});
 await composer.getByText(/notes.txt/).waitFor();
 await workspace.getByRole('button',{name:'选择智能服务'}).click();
 const dialog=page.getByRole('dialog',{name:'选择智能服务'});
 await dialog.getByRole('checkbox',{name:/输入测试服务/}).check();
 await dialog.getByRole('button',{name:'确认选择'}).click();
 const active=workspace.locator('.market-compose');
 await active.getByLabel('会话消息').waitFor();
 assert.equal(await active.getByLabel('会话消息').inputValue(),'语音问题');
 await active.getByText(/notes.txt/).waitFor();
 if(process.env.COMPOSER_ACTIVE_SCREENSHOT)await active.screenshot({path:process.env.COMPOSER_ACTIVE_SCREENSHOT});
 await active.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByText('语音问题',{exact:true}).first().waitFor();
 await page.waitForFunction(()=>JSON.stringify(JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).marketConversations||[]).includes('notes.txt'));
 await workspace.getByRole('button',{name:'新建会话'}).click();
 await composer.waitFor();
 assert.equal(await composer.getByLabel('会话消息').inputValue(),'');
 await workspace.getByText('最近会话').waitFor();
 await composer.getByLabel('会话消息').fill('未发送草稿');
 await page.getByRole('navigation',{name:'学生端导航'}).getByRole('button',{name:'资源广场',exact:true}).click();
 await page.getByRole('heading',{name:'资源广场',exact:true}).first().waitFor();
 await page.getByRole('navigation',{name:'学生端导航'}).getByRole('button',{name:'学习驾驶仓',exact:true}).click();
 await composer.waitFor();
 assert.equal(await composer.getByLabel('会话消息').inputValue(),'未发送草稿');
 acceptDialogs=false;
 await workspace.getByRole('button',{name:'新建会话'}).click();
 assert.equal(await composer.getByLabel('会话消息').inputValue(),'未发送草稿');
 await workspace.locator('.chat-session-open').first().click();
 assert.equal(await composer.getByLabel('会话消息').inputValue(),'未发送草稿');
 acceptDialogs=true;
 await workspace.locator('.chat-session-open').first().click();
 await workspace.locator('.market-compose').waitFor();
 console.log('Voice, attachment validation, draft transfer and new conversation browser flow passed');
}finally{await browser?.close();server.kill()}
