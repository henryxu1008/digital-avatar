import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {readPersistedStore} from './persisted-store.mjs';

const store=seedStore();
store.models=[901,902].map((id,i)=>({id,provider:'校内',name:'model-'+id,enabled:true,
 connection:{kind:'local-compatible',endpoint:'http://localhost:'+(9876+i)+'/v1'},
 inputs:['text'],outputs:['text'],tasks:['chat'],features:i?['reasoning']:[],pointRates:{inputRate:'1',outputRate:'2'}}));
store.modelRouting={...emptyRouting(),automaticRouting:true};
const origin='http://127.0.0.1:4288';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4288','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage(),calls=[];
 for(const [port,name] of [[9876,'model-901'],[9877,'model-902']]){
  await page.route('http://localhost:'+port+'/v1/chat/completions',async route=>{
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}});
   const body=route.request().postDataJSON();calls.push(body.model);
   return route.fulfill({headers:{'access-control-allow-origin':'*'},json:{model:name,choices:[{message:{content:name==='model-901'?'首次回答':'复核后的回答'}}],usage:{prompt_tokens:100,completion_tokens:50}}});
  });
 }
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001');sessionStorage.setItem('conversation-model:S001','999')},store);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));await page.reload();
 const workspace=page.locator('.conversation-home');
 assert.equal(await workspace.getByLabel('选择模型').count(),0);
 await workspace.getByLabel('会话消息').fill('请交叉验证这个结论');
 await workspace.getByRole('button',{name:'发送',exact:true}).click();
 await workspace.getByText('复核后的回答',{exact:true}).waitFor();
 assert.deepEqual(calls,['model-901','model-902']);
 const saved=await readPersistedStore(page);
 assert.equal(saved.tokenUsage.filter(u=>u.userId==='S001').length,2);
 console.log('Automatic independent review and billing passed');
}finally{await browser?.close();server.kill()}
