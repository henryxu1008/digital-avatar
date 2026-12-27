import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore,courseIds,activeUser} from '../src/identity.ts';

const origin='http://127.0.0.1:4267';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4267','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 const s=seedStore(),teacher=activeUser(s,'T001'),course=s.courses.find(c=>courseIds(s,teacher).includes(c.id)&&Object.keys(c.materialAssets||{}).length);
 const model=s.models[0];Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'local-compatible',endpoint:origin+'/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 s.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{[course.id]:model.id}};
 browser=await chromium.launch();const p=await browser.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 let calls=0;
 await p.route(origin+'/v1/**',async route=>{
  if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST, OPTIONS'}});return}
  calls++;const body=route.request().postDataJSON();assert.ok(JSON.stringify(body).includes('materials'));assert.ok(!JSON.stringify(body).includes('临时密钥'));
  const content=JSON.stringify({answer:'教学解释',lesson:'课堂目标与活动',sources:[1],quizzes:[{point:'概念',question:'哪项正确？',options:['甲','乙'],correct:0,explanation:'原文支持甲',source:1}],qa:{question:'概念是什么？',answer:'教学解释'}});
  await route.fulfill({json:{model:'test-model',choices:[{message:{content}}],usage:{prompt_tokens:100,completion_tokens:50}},headers:{'access-control-allow-origin':'*'}});
 });
 await p.goto(origin);await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},s);
 await p.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('AI学习工作台'));await p.reload();
 const wb=p.locator('.teach-workspace');await wb.getByLabel('教学问题').waitFor();
 assert.equal(await wb.getByLabel('教学助手处理方式').count(),0);
 assert.equal(await wb.getByText('临时 API Key').count(),0);
 await wb.getByRole('button',{name:'教学工具',exact:true}).click();
 await wb.getByRole('region',{name:'教学工具'}).getByRole('button',{name:/^AI 出题/}).click();
 const prompts=wb.getByRole('region',{name:'出题提示'});await prompts.waitFor();
 await prompts.locator('.teach-question-prompt-option').first().click();
 try{await wb.getByText('教学解释',{exact:true}).waitFor({timeout:10000})}catch(e){console.error('Calls:',calls,'Feedback:',await wb.locator('.teach-feedback').allTextContents(),errors);throw e}
 assert.equal(calls,1);
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.equal(saved.teachingUsage[0].points,0.2);assert.equal(saved.personal.T001.points,s.personal.T001.points-0.2);
 assert.ok(!(await p.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2'))).includes('临时密钥'));
 await wb.getByRole('button',{name:/审核题目/}).click();const quiz=wb.getByRole('region',{name:'题目审校'});
 await quiz.getByText('核对并编辑题目',{exact:true}).click();
 try{await quiz.locator('details[open] .teach-quiz-question-field textarea').first().waitFor({timeout:5000})}catch(e){console.error('Quiz review:',await quiz.innerText());throw e}
 const question=quiz.locator('details[open] .teach-quiz-question-field textarea').first();assert.equal(await question.inputValue(),'哪项正确？');
 assert.equal(await quiz.getByLabel('选项 A').inputValue(),'甲');
 assert.deepEqual(errors,[]);console.log('Teaching model generation, billing and draft handoff passed');
}finally{if(browser)await browser.close();server.kill()}
