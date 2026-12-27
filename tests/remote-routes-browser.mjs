import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';

test('remote bookmarks and browser history restore only authorized courses and tabs',async t=>{
 const {origin,courseId,otherCourseId,login}=await teachingTestServer(t,{port:4934});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const context=await browser.newContext();
 const page=await context.newPage(),errors=[],requests=[];
 page.setDefaultNavigationTimeout(60000);
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',req=>{
  const {pathname}=new URL(req.url());
  if(pathname.startsWith('/api/teaching/'))requests.push(pathname);
 });
 const course=page.getByRole('combobox',{name:'当前教学班'});
 const button=name=>page.getByRole('button',{name,exact:true});
 const link=(id,tab)=>origin+'/teaching/courses/'+id+'/'+tab;
 async function check(id,tab,heading,query=''){
  await page.getByRole('heading',{name:heading,exact:true}).waitFor();
  assert.equal(page.url(),link(id,tab)+query);
  assert.equal(await course.inputValue(),String(id));
 }
 await login(context,'T001');
 await page.goto(link(otherCourseId,'questions'));
 await check(otherCourseId,'questions','课程答疑');
 await page.reload();
 await check(otherCourseId,'questions','课程答疑');
 await course.selectOption(String(courseId));
 await check(courseId,'assignments','作业列表');
 await button('课程答疑').click();
 await check(courseId,'questions','课程答疑');
 await page.goBack();
 await check(courseId,'assignments','作业列表');
 await page.goBack();
 await check(otherCourseId,'questions','课程答疑');
 await page.goForward();
 await check(courseId,'assignments','作业列表');
 await page.goForward();
 await check(courseId,'questions','课程答疑');

 // Reuse the browser with another session. Neither an unassigned course
 // nor a teacher-only tab should issue a scoped request for this learner.
 await login(context,'S001');
 requests.length=0;
 await page.goto(link(otherCourseId,'questions'));
 await check(courseId,'assignments','作业列表');
 await page.goto(link(courseId,'alerts'));
 await check(courseId,'assignments','作业列表');
 assert.ok(requests.some(path=>path.endsWith('/courses/'+courseId+'/works')));
 assert.deepEqual(requests.filter(path=>path.includes('/courses/'+otherCourseId+'/')||path.endsWith('/alerts')),[]);
 const query='?teaching=remote';
 await page.goto(origin+'/'+query);
 await check(courseId,'assignments','作业列表',query);
 await button('自主测验').click();
 await button('作答历史').click();
 await check(courseId,'quiz-history','作答历史',query);
 await page.reload();
 await check(courseId,'quiz-history','作答历史',query);
 await page.goBack();
 await check(courseId,'quiz','自主测验',query);
 // An in-place account change must reset the old tab even when both
 // students belong to the same class and can access the quiz.
 await login(context,'S002');
 requests.length=0;
 await button('刷新').click();
 await check(courseId,'assignments','作业列表',query);
 assert.ok(requests.some(path=>path.endsWith('/courses/'+courseId+'/works')));
 assert.ok(!requests.some(path=>path.endsWith('/learning')));
 assert.equal(await page.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2')),null);
 assert.deepEqual(errors,[]);
});
