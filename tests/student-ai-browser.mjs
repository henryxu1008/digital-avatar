import http from 'node:http';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,saveCourseQA} from '../src/identity.ts';
import {readPersistedStore} from './persisted-store.mjs';

let requests=0;
const model=http.createServer((req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
 if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
 let body='';req.on('data',x=>body+=x);req.on('end',()=>{
  requests++;const payload=JSON.parse(body);
  assert.ok(JSON.stringify(payload.messages).includes('智能体'));
  res.setHeader('Content-Type','application/json');
  setTimeout(()=>res.end(JSON.stringify({model:'test-model',choices:[{message:{content:JSON.stringify({answer:'智能体能够感知环境并执行目标。[Q1]',citations:['Q1'],insufficient:false})}}],usage:{prompt_tokens:1000,completion_tokens:500}})),500);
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
 const rateChecks=await page.evaluate(async()=>{
  const {studentModelReady}=await import('/src/student-ai-client.ts');
  const model={id:99,name:'test-model',provider:'test',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'0.0880',outputRate:'0.5280'}};
  const shared={modelId:99,model:'test-model',enabled:true,revision:1,inputRate:'0.088',outputRate:'0.528'};
  return [studentModelReady(model,shared),studentModelReady(model,{...shared,outputRate:'0.529'}),studentModelReady(model,{...shared,modelId:100}),studentModelReady(model,{...shared,inputRate:''})];
 });
 assert.deepEqual(rateChecks,[true,false,false,false]);

 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},s);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));await page.reload();
 await page.getByLabel('学习问题').waitFor();
 assert.equal(await page.getByLabel('答疑方式').count(),0);
 await page.getByRole('button',{name:'Studio 创作',exact:true}).click();
 assert.equal(await page.locator('.wb-studio').isVisible(),true);
 await page.getByRole('button',{name:'收起 Studio 创作'}).click();
 assert.equal(await page.locator('.wb-studio').isVisible(),false);
 await page.getByRole('button',{name:'专注对话'}).click();
 assert.equal(await page.locator('.wb-sources').isVisible(),false);
 assert.equal(await page.locator('.wb-studio').isVisible(),false);
 await page.getByRole('button',{name:'退出专注'}).click();
 assert.equal(await page.locator('.wb-sources').isVisible(),true);
 await page.getByLabel('学习问题').fill('什么是智能体？');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await page.getByText('【课程问答库 · 教师发布】智能体依据目标执行任务。',{exact:false}).waitFor();
 assert.equal(await page.locator('.wb-scene-guide').count(),0);
 assert.equal(await page.locator('.study-scene-bar .study-scene-suggestions').isVisible(),true);
 await page.getByRole('button',{name:'课后复习',exact:true}).click();
 await page.getByRole('button',{name:'总结本章内容'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'总结本章内容'}).evaluate(el=>!!el.closest('.study-scene-bar')),true);
 await page.getByRole('button',{name:'课堂答疑',exact:true}).click();
 assert.equal(requests,0);
 await page.getByLabel('学习问题').fill('智能体是怎样工作的？');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 assert.equal(await page.getByRole('dialog',{name:'确认 AI 答疑费用'}).count(),0);
 await page.getByText('正在准备回复…').waitFor();
 assert.equal(await page.getByLabel('学习问题').inputValue(),'');
 await page.locator('.question').getByText('智能体是怎样工作的？',{exact:true}).waitFor();
 await page.getByText('智能体能够感知环境并执行目标。',{exact:false}).waitFor();
 const card=page.locator('.study-answer-card').last();
 assert.equal(await card.getByText('引用来源',{exact:true}).isVisible(),true);
 assert.equal(await card.locator('.study-answer-actions').getByRole('button',{name:'保存笔记'}).isVisible(),true);
 await card.locator('.study-selected-sources summary').click();
 assert.equal(await card.locator('.study-selected-sources p').isVisible(),true);

 await page.getByText(/本次消耗 2.0000 积分/).waitFor();
 assert.equal(await page.getByText(/模型 test-model/).count(),0);
 const citation=page.getByRole('button',{name:'资料 1',exact:true});
 await citation.waitFor();
 await citation.click();
 assert.equal(await page.locator('.course-citation details').first().getAttribute('open'),'');
 assert.equal(await page.locator('.response-markdown').last().innerText().then(t=>t.includes('[Q1]')),false);
 assert.equal(requests,1);
 const saved=await readPersistedStore(page);
 assert.equal(saved.personal.S001.points,s.personal.S001.points-2);
 assert.equal(saved.personal.S001.courseChats.at(-1).aiSources[0].kind,'qa');
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.models=s.models.map(m=>({...m,enabled:false}));localStorage.setItem(key,JSON.stringify(s))});
 await page.reload();
 await page.getByRole('button',{name:'重新检查 AI 服务'}).waitFor();
 await page.getByRole('button',{name:'分析知识难点'}).click();
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await page.getByText('请在快捷提问后补充具体知识点或问题。').waitFor();
 await page.getByLabel('学习问题').fill('量子企鹅跳舞是什么？');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await page.getByText(/未找到直接相关原文，且 AI 服务当前不可用/).waitFor();
 assert.equal(await page.getByLabel('学习问题').inputValue(),'量子企鹅跳舞是什么？');
 assert.equal(requests,1);
 assert.deepEqual(errors,[]);
 console.log('Student AI model, citation and token billing browser flow passed');
}finally{await browser?.close();vite.kill();await new Promise(r=>model.close(r))}
