import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

// A non-root deployment catches absolute navigation and double-prefixed
// history entries. Other browser suites exercise the same routes at root.
const base='/digital-avatar/';
const server=await createServer({base,cacheDir:'node_modules/.vite-semantic-navigation',
 server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
let browser,page;
try{
 await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const href=path=>origin+base+path;
 const legacy=(role,page)=>'#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page);
 browser=await chromium.launch();
 page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];
 page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)});
 page.on('response',res=>{
  if(!res.ok()&&res.status()>=400&&['document','script'].includes(res.request().resourceType()))
   console.error(res.status(),res.url());
 });
 page.setDefaultTimeout(20000);
 page.setDefaultNavigationTimeout(120000);
 await page.addInitScript(({store,key})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(store));
 },{store:legacySeedStore(),key:STORE_KEY});
 const button=(name,root=page)=>root.getByRole('button',{name,exact:true});
 const heading=name=>page.getByRole('heading',{name,exact:true}).first().waitFor();
 async function signIn(id,password){
  await button('校园账号').click({timeout:45000});
  await page.getByLabel('校园账号',{exact:true}).fill(id);
  await page.getByPlaceholder('请输入密码').fill(password);
  await button('登录').click();
  await button('退出登录').waitFor();
 }
 async function check(path,name){
  await heading(name);
  assert.equal(page.url(),href(path));
 }

 // A lazy workspace must not publish another navigation to the root once
 // the browser has finished loading. It can race a bookmark and reload.
 const boot=Promise.withResolvers();
 await page.route('**/src/main.tsx*',async route=>{await boot.promise;await route.continue()},{times:1});
 const lateEntries=[];
 const record=frame=>{if(frame===page.mainFrame())lateEntries.push(frame.url())};
 try{
  // The intercepted workspace import can keep the page's load event pending.
  // Observe the initial navigation and the paused module request before
  // recording later navigation events. No waiting for the blocked import.
  await Promise.all([
   page.waitForEvent('framenavigated',frame=>frame===page.mainFrame()),
   page.waitForRequest('**/src/main.tsx*'),
   page.goto(href(''),{waitUntil:'commit'})
  ]);
  page.on('framenavigated',record);
 }finally{boot.resolve()}
 await heading('学生端登录');
 page.off('framenavigated',record);
 assert.deepEqual(lateEntries,[]);

 // No existing session. A matching login must preserve the deep link.
 await page.goto(href('student/studio'));
 await signIn('S001','Student@2026');
 await check('student/studio','AI学习工作台');
 await page.reload();
 await check('student/studio','AI学习工作台');
 // Exercise a same-document legacy link while the workspace module is
 // loading. Refresh immediately, without waiting for its replacement.
 await page.goto(href(''));
 await page.goto(href(legacy('学生端','AI学习工作台')));
 await page.reload();
 await check('student/studio','AI学习工作台');
 const nav=page.getByRole('navigation',{name:'学生端导航'});
 await button('我的课程',nav).click();
 await button('课程列表',nav).click();
 await check('student/courses','我的课程');
 await page.goBack();
 await check('student/studio','AI学习工作台');
 await page.goForward();
 await check('student/courses','我的课程');
 await page.reload();
 await check('student/courses','我的课程');

 // Bookmarks from both the old local pilot and the old web deployment
 // must replace their history entry so Back never lands on the hash.
 await page.goto(href('index.html'+legacy('学生端','AI学习工作台')));
 await check('student/studio','AI学习工作台');
 await page.goBack();
 await check('student/courses','我的课程');
 await page.goto(href(legacy('学生端','AI学习工作台')));
 await check('student/studio','AI学习工作台');

 for(const path of ['teacher/courses',legacy('教师端','课程管理')]){
  await page.goto(href(path));
  await heading('无权访问此页面');
  assert.equal(await page.locator('.teacher-course-card').count(),0);
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),SESSION_KEY),'S001');
 }
 await button('退出登录').click();
 await page.waitForURL(href('login/student'));
 await page.goto(href('teacher/courses'));
 await signIn('T001','Teacher@2026');
 await check('teacher/courses','课程管理');
 await page.reload();
 await check('teacher/courses','课程管理');
 await button('退出登录').click();
 await page.waitForURL(href('login/teacher'));
 await page.goto(href('#/visitor'));
 await check('visitor','资源广场');
 await button('公开作品',page.locator('.visitor-market header')).first().click();
 await check('visitor/works','公开作品');
 await page.reload();
 await check('visitor/works','公开作品');
 await button('资源广场',page.locator('.visitor-market header')).first().click();
 await check('visitor','资源广场');
 await page.goBack();
 await check('visitor/works','公开作品');
 await page.goForward();
 await check('visitor','资源广场');
 await page.reload();
 await check('visitor','资源广场');
 await page.goto(href('visitor/account'));
 await check('visitor/account','访客登录');
 assert.deepEqual(errors,[]);
 console.log('Semantic routes, subpath, history, old links, refresh and role checks passed');
}catch(error){
 console.error('Navigation failed at',page?.url());
 throw error;
}finally{
 await browser?.close();
 await server.close();
}
