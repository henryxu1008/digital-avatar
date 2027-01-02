import {openDemoPage,startDemoServer,switchDemoUser} from './demo-vite.mjs';
import {pagePath} from '../src/semantic-paths.ts';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {waitForStored} from './persisted-store.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';

const {origin,close}=await startDemoServer('course-qa-sharing');
let browser;
try{
 const s=legacySeedStore();
 s.courses=s.courses.map(c=>[1,2].includes(c.id)?{...c,courseGroupId:'shared',teacherIds:undefined}:c);
 s.classes=s.classes.map(c=>c.id==='C02'?{...c,teacherIds:['T001','T002']}:c);
 s.personal.S001.courseChats=[{courseId:1,time:123,q:'学生原始疑问',a:'私人回答',sources:[s.courses.find(c=>c.id===1).materials[0]],mode:'课堂答疑'}];
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(key=>{if(!sessionStorage.getItem(key))sessionStorage.setItem(key,'T001')},SESSION_KEY);
 await openDemoPage(page,origin+pagePath('教师端','问答库'),page.getByRole('button',{name:/新增问答/}),{key:STORE_KEY,store:s});
 async function workspace(actor,role){
  await switchDemoUser(page,SESSION_KEY,actor,origin+pagePath(role,'AI学习工作台'));
 }
 await page.getByRole('button',{name:/新增问答/}).click();
 const dialog=page.getByRole('dialog',{name:'课程问答配置'});
 await dialog.getByLabel('问题',{exact:true}).fill('共享测试问题');
 await dialog.getByRole('textbox',{name:'标准答案，可直接编辑'}).fill('共享答案');
 await dialog.getByRole('button',{name:'保存问答',exact:true}).click();
 await page.getByText('共享测试问题',{exact:true}).waitFor();
 await page.getByRole('button',{name:'班级专用'}).click();
 await page.getByLabel('问答所属班级').selectOption('2');
 await page.getByRole('button',{name:/新增问答/}).click();
 await dialog.getByLabel('问题',{exact:true}).fill('共享测试问题');
 await dialog.getByRole('textbox',{name:'标准答案，可直接编辑'}).fill('二班答案');
 await dialog.getByRole('button',{name:'保存问答',exact:true}).click();
 await page.getByText('二班答案',{exact:true}).waitFor();
 await page.getByLabel('问答所属班级').selectOption('1');
 assert.equal(await page.getByText('二班答案',{exact:true}).count(),0);
 await page.getByRole('button',{name:'课程共享'}).click();
 await page.getByText('共享答案',{exact:true}).waitFor();
 await workspace('S001','学生端');
 await page.locator('#course-turn-123').getByRole('button',{name:'提交疑问给教师'}).click();
 const request=page.getByRole('dialog',{name:'提交课程疑问'});
 await request.getByLabel('提交的问题').fill('整理后的学生疑问');
 await request.getByRole('button',{name:'确认提交'}).click();
 await page.getByText('已提交教师',{exact:false}).waitFor();
 await workspace('T001','教师端');
 await page.locator('.teach-tools-toggle').click();
 await page.getByText('整理后的学生疑问',{exact:true}).waitFor();
 assert.equal(await page.getByText('私人回答',{exact:false}).count(),0);
 page.once('dialog',dialog=>dialog.accept());
 await page.getByRole('button',{name:'标记已处理'}).click();
 const {courseQARequests}=await waitForStored(page,state=>state.courseQARequests?.[0]?.handledAt);
 const handled=courseQARequests[0].handledAt;
 assert.ok(handled,'处理学生疑问应记录处理状态');
 assert.deepEqual(errors,[]);
 console.log('Course QA sharing and class override browser flow passed');
}finally{await browser?.close();await close()}
