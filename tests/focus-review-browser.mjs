import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveQuestion,submitQuiz} from '../src/course-quiz.ts';
import {createStudioTasks,studioTasksFor,startStudioTask,completeStudioTask,updateStudioProgress} from '../src/studio-tasks.ts';

const origin='http://127.0.0.1:4291';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4291','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 let s=legacySeedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),material=s.courses.find(c=>c.id===1).materials[0];
 s=saveQuestion(s,teacher,1,{point:'公共物品',material,question:'公共物品有什么特征？',options:['非排他性','完全排他性'],correct:0,explanation:'公共物品具有非排他性。',enabled:true});
 const q=s.quizQuestions[0];s=submitQuiz(s,student,1,q.id,q.version,1,'focus-test-attempt');
 assert.notEqual(s.quizAttempts?.length,undefined);
 s=saveQuestion(s,teacher,1,{point:'公共物品',material,question:'公共物品为什么会搭便车？',options:['非排他性','排他性'],correct:0,explanation:'非排他性带来搭便车问题。',enabled:true});
 const second=s.quizQuestions.find(x=>x.question==='公共物品为什么会搭便车？');
 s=submitQuiz(s,student,1,second.id,second.version,1,'same-point-wrong');

 for(let i=0;i<9;i++){
  s=saveQuestion(s,teacher,1,{point:'知识点 '+i,material,question:'练习题 '+i,options:['正确','错误'],correct:0,explanation:'课程解析',enabled:true});
  const item=s.quizQuestions.find(x=>x.point==='知识点 '+i);
  s=submitQuiz(s,student,1,item.id,item.version,1,'extra-focus-'+i);
 }


 s=createStudioTasks(s,student,{courseId:1,kinds:['自测题'],materials:[material],mode:'课后复习',goal:'',difficulty:'基础',batchId:'focused-studio-browser'});
 const task=studioTasksFor(s,student)[0];s=startStudioTask(s,student,task.id);
 const cards=[{heading:'复习',text:'原文',source:material,label:'第1页'}];
 const quiz=[{question:'第一道题',answer:'甲',options:['甲','乙'],source:material,label:'第1页'},
  {question:'需要单独复练的题',answer:'甲',options:['甲','乙'],source:material,label:'第1页'}];
 s=completeStudioTask(s,student,task.id,{kind:'自测题',focus:'专属知识点',cards,quiz});
 const artifact=s.personal[student.id].learningArtifacts.find(x=>x.taskId===task.id);
 s=updateStudioProgress(s,student,artifact.id,{answers:{0:'甲',1:'乙'}});
 browser=await chromium.launch();const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},s);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));await page.reload();
  await page.getByRole('button',{name:'课后复习',exact:true}).click();
  await page.getByRole('button',{name:'查看错题与薄弱点'}).click();
 const panel=page.getByRole('region',{name:'AI 针对性复习'});
 await panel.getByRole('button',{name:'下一页'}).click();
 await panel.getByPlaceholder('知识点、题目或资料').fill('公共物品');
  assert.equal(await panel.locator('.focus-review-row').count(),1);
  const row=panel.locator('.focus-review-row').filter({hasText:'公共物品为什么会搭便车？'});
  await row.getByRole('button',{name:'查看资料'}).click();
  const preview=page.getByRole('dialog',{name:'课程资料预览'});await preview.waitFor();
  await preview.getByLabel('关闭预览').click();
  await preview.waitFor({state:'hidden'});
 assert.equal(await panel.locator('.focus-review-row').count(),1);
 assert.deepEqual(errors,[]);
 console.log('Focused review browser flow passed');
}finally{if(browser)await browser.close();server.kill()}
