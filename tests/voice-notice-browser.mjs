import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';

const origin='http://127.0.0.1:4398';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4398','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();
 for(const [id,role,pageName] of [['S001','学生端','学习驾驶仓'],['T001','教师端','会话工作区']]){
  const page=await browser.newPage();let legacy=true,requests=0;
  await page.addInitScript(()=>{window.Audio=class{async play(){} pause(){}}});
  await page.route('**/api/avatar-voice',route=>{
   if(route.request().method()==='GET')return route.fulfill({json:{enabled:true,presets:[{id:'a',name:'官方音色',description:'自然'}],previewPoints:1}});
   requests++;return route.fulfill({status:402,json:{error:legacy?'共享积分不足。':'账户积分不足。服务端当前可用 0.0000 积分。'}});
  });
  await page.goto(origin);
  await page.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store:seedStore(),id});
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(pageName));await page.reload();
  const workspace=page.locator('.conversation-home');
  await workspace.locator('.conversation-voice-menu summary').click();
  const preview=workspace.getByRole('button',{name:/试听当前声音/});await preview.waitFor();
  await preview.click();
  await workspace.locator('.voice-notice').first().waitFor();
  assert.equal(await workspace.getByText('共享积分不足。',{exact:true}).count(),0);
  await workspace.getByRole('button',{name:'刷新账户'}).click();
  await workspace.getByText('已请求刷新账户，请稍后重试朗读。').waitFor();
  await workspace.getByRole('button',{name:'关闭提示'}).click();
  assert.equal(await workspace.locator('.voice-notice').count(),0);
  legacy=false;await workspace.locator('.conversation-voice-menu summary').click();await workspace.getByRole('button',{name:/试听/}).click();
  await workspace.getByText('语音积分暂不可用').waitFor();assert.equal(requests,2);
  await page.close();
 }
 console.log('Voice notices passed for student and teacher portals');
}finally{await browser?.close();server.kill()}
