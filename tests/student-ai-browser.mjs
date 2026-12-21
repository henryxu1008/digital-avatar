import http from 'node:http';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,saveCourseQA} from '../src/identity.ts';

let requests=0;
const model=http.createServer((req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
 if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
 let body='';req.on('data',x=>body+=x);req.on('end',()=>{
  requests++;const payload=JSON.parse(body);
  assert.ok(JSON.stringify(payload.messages).includes('智能体'));
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({model:'test-model',choices:[{message:{content:JSON.stringify({answer:'智能体能够感知环境并执行目标。',citations:['Q1'],insufficient:false})}}],usage:{prompt_tokens:1000,completion_tokens:500}}));
 });
});
await new Promise(r=>model.listen(4249,'127.0.0.1',r));
const origin='http://127.0.0.1:4248';
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4248','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 let s=legacySeedStore();
 const m={id:99,provider:'本地',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://127.0.0.1:4249/v1'},pointRates:{inputRate:'1',outputRate:'2'}};
 s={...s,models:[m],modelRouting:{scenes:{},courseModels:{1:99},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false}};
 s=saveCourseQA(s,activeUser(s,'T001'),1,{scope:'course',question:'什么是智能体？',answer:'智能体依据目标执行任务。',tags:[],enabled:true});
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},s);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));await page.reload();
 await page.getByLabel('答疑方式').waitFor();
 await page.getByLabel('学习问题').fill('智能体是怎样工作的？');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 const quote=page.getByRole('dialog',{name:'确认 AI 答疑费用'});
 await quote.waitFor();
 await quote.getByRole('button',{name:'取消'}).click();
 assert.equal(requests,0);
 assert.equal(await page.getByLabel('学习问题').inputValue(),'智能体是怎样工作的？');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await quote.getByRole('button',{name:'确认生成'}).click();
 await page.getByText('智能体能够感知环境并执行目标。',{exact:false}).waitFor();
 await page.getByText(/模型 test-model · 输入 1000/).waitFor();
 assert.equal(requests,1);
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.equal(saved.personal.S001.points,s.personal.S001.points-2);
 assert.equal(saved.personal.S001.courseChats.at(-1).aiSources[0].kind,'qa');
 assert.deepEqual(errors,[]);
 console.log('Student AI model, citation and token billing browser flow passed');
}finally{await browser?.close();vite.kill();await new Promise(r=>model.close(r))}
