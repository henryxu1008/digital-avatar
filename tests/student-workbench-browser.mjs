import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {openDemoPage,startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import {editPersistedStore,readPersistedStore} from './persisted-store.mjs';
import assert from 'node:assert/strict';
import {STORE_KEY} from '../src/identity.ts';

const server=await startDemoServer('student-workbench'),{origin}=server;
let browser;
try {
 browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined});
 const context=await browser.newContext({viewport:{width:1440,height:900}}),p=await context.newPage(),errors=[];
 p.setDefaultTimeout(7000);p.on('pageerror',e=>errors.push(e.message));
 const btn=name=>p.getByRole('button',{name,exact:true});
 await openDemoPage(p,origin,btn('学生端'),{key:STORE_KEY,store:seedStore()});
 await btn('学生端').click();await btn('校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('S001');
 await p.getByPlaceholder('请输入密码').fill('Student@2026');await btn('登录').click();
 await btn('退出登录').waitFor();
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
 const root=p.locator('.student-workbench');
 await root.getByRole('heading',{name:'AI学习工作台'}).waitFor();
 await root.getByLabel('工作台当前课程').waitFor();
 assert.equal(await root.getByRole('button',{name:'打开课程专属商品'}).count(),0);
 await root.getByRole('button',{name:'Studio 创作',exact:true}).click();
 await root.locator('.wb-studio').waitFor();assert.ok(await root.locator('.wb-studio').boundingBox());
 await root.locator('.wb-studio-close').click();
 const panels=['.wb-sources','.wb-chat'];
 const bounds=await Promise.all(panels.map(sel=>root.locator(sel).boundingBox()));
 assert.ok(bounds.every(Boolean));assert.ok(bounds[0].x<bounds[1].x);
 if(process.env.STUDENT_WORKBENCH_SCREENSHOT)await p.screenshot({path:process.env.STUDENT_WORKBENCH_SCREENSHOT});
 const sourcePanel=root.locator('.wb-sources');
 const clear=sourcePanel.getByRole('button',{name:'清空选择'});
 if(await clear.count()){
  await clear.click();
  assert.equal(await root.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
  await root.getByText('请先选择学习来源',{exact:true}).waitFor();
  await sourcePanel.getByRole('button',{name:'全选'}).click();
 }
 const memory=root.getByRole('switch',{name:'课程学习记忆'});
 const wasEnabled=await memory.isChecked();await memory.setChecked(!wasEnabled);await memory.setChecked(wasEnabled);
 assert.equal(await root.getByRole('button',{name:/音频播客/}).count(),0);
 await root.getByRole('button',{name:'Studio 创作',exact:true}).click();
 const studio=root.locator('.wb-studio .studio').first();
 if(await studio.isEnabled()){
  await studio.click();const dialog=p.getByRole('dialog',{name:'生成学习资源'});
  await dialog.waitFor();await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  await studio.click();await dialog.getByRole('button',{name:'生成',exact:true}).click(); await root.locator('.studio-task-row').filter({hasText:'自测题'}).getByText(/已完成/).first().waitFor();
  await root.locator('.wb-studio-close').click();
 }
 await root.getByRole('button',{name:'课后复习',exact:true}).click();
 assert.equal(await root.getByRole('button',{name:'课后复习',exact:true}).getAttribute('aria-pressed'),'true');
 await root.getByRole('button',{name:'考前冲刺',exact:true}).click();
 const startOpenQuiz=root.getByRole('button',{name:'开始教师开放自测（2题）',exact:true});await startOpenQuiz.waitFor();await startOpenQuiz.click();
 const quizPicker=root.locator('.wb-exam-question-picker[aria-label="选择自测题目"]');await quizPicker.waitFor();
 const quizChoices=quizPicker.locator('.wb-exam-question-option');assert.equal(await quizChoices.count(),2);assert.equal(await quizChoices.locator('input:checked').count(),2,'teacher-open questions are selected by default');
 await quizChoices.first().locator('input').uncheck();assert.equal(await quizPicker.getByText('已选 1 / 2 题',{exact:true}).count(),1);
 await quizPicker.getByRole('button',{name:'开始自测（1题）',exact:true}).click();
 const inlineQuiz=root.locator('.wb-inline-quiz-turn');await inlineQuiz.waitFor();assert.equal(await inlineQuiz.locator('.quiz-sequence-meta').innerText(),'单选题 · 大语言模型\n第 1 / 1 题','inline self-test contains only the selected question');assert.match(await inlineQuiz.locator('.quiz-question-body h3').innerText(),/大语言模型的常见能力/);
 await inlineQuiz.getByRole('button',{name:'结束自测',exact:true}).click();
 assert.equal(await root.locator('.wb-inline-quiz-turn').count(),0);
 // Another authorized editor can withdraw the open bank while a learner is
 // selecting. The visible counter and actions must follow the current bank.
 await startOpenQuiz.click();await quizPicker.waitFor();
 const other=await p.context().newPage();
 await other.route(origin+'/second-tab',route=>route.fulfill({contentType:'text/html',body:'<title>Bank update</title>'}));
 await other.goto(origin+'/second-tab');
 const attemptsBefore=(await readPersistedStore(other)).quizAttempts?.length??0;
 await editPersistedStore(other,s=>{s.quizQuestions=s.quizQuestions.map(q=>q.courseId===1?{...q,enabled:false}:q)});
 await quizPicker.getByText('题目已更新或不再开放，请关闭后重新进入。',{exact:true}).waitFor();
 assert.equal(await quizPicker.locator('input:checked').count(),0);
 await quizPicker.getByText('已选 0 / 0 题',{exact:true}).waitFor();
 assert.equal(await quizPicker.getByRole('button',{name:'开始自测（0题）'}).isDisabled(),true);
 assert.equal(await quizPicker.getByRole('button',{name:'全选',exact:true}).isDisabled(),true);
 assert.equal((await readPersistedStore(other)).quizAttempts?.length??0,attemptsBefore);
 await quizPicker.getByRole('button',{name:'取消',exact:true}).click();
 await other.close();
 await root.getByRole('button',{name:'课后复习',exact:true}).click();
 await root.locator('textarea').fill('请总结本章重点');
 await root.getByRole('button',{name:'发送',exact:true}).click();
 await root.getByText('请总结本章重点',{exact:true}).waitFor();
 await p.setViewportSize({width:800,height:850});
 await root.locator('.wb-mobile-tabs').getByRole('button',{name:'学习来源'}).click();
 assert.equal(await root.locator('.wb-sources').isVisible(),true);
 assert.equal(await root.locator('.wb-chat').isVisible(),false);
 await root.locator('.wb-mobile-tabs').getByRole('button',{name:'Studio创作'}).click();
 assert.equal(await root.locator('.wb-studio').isVisible(),true);
 await root.locator('.wb-mobile-tabs').getByRole('button',{name:'AI对话'}).click();
 assert.equal(await root.locator('.wb-chat').isVisible(),true);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.deepEqual(errors,[]);
 console.log('Student workbench desktop, mobile, scene and messaging passed');
}finally{await browser?.close();await server.close()}
