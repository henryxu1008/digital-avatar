import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';

const button=(scope,name)=>scope.getByRole('button',{name,exact:true});

test('original assignment pages deliver a bank question to the other class and return a teacher-reviewed result across devices',{timeout:180000},async t=>{
 const backend=await teachingTestServer(t,{browser:false});
 const site=await createServer({cacheDir:'node_modules/.vite-school-assignments',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],writes=[],devices=[];
 let drop=true,dropQuiz=true;
 const recovered=new Set();
 async function classroom(sub,action='作业与测验'){
  const role=sub==='T001'?'教师端':'学生端';
  const page=await browser.newPage({serviceWorkers:'block'});
  devices.push(page);
  page.setDefaultNavigationTimeout(60000);
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.accept());
  // Only the campus sign-in is simulated. All assignments, authorization,
  // revisions, bank versions and receipts use the separate HTTP server and DB.
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'assignment-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   const headers=r.headers();
   if(headers['x-school-session']!=='assignment-test'||headers.authorization)errors.push('session '+path);
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(k)));
   const response=await fetch(backend.origin+path+url.search,{method:r.method(),body:r.postData()??undefined,redirect:'error',
    headers:{...forwarded,origin:backend.env.PLATFORM_ORIGIN,authorization:backend.authorization(sub)}});
   const body=await response.json();
   if(!response.ok)errors.push([path,response.status,body.error]);
   if(path.includes('/receipts/')&&response.ok)recovered.add(body.requestId);
   if(r.method()==='POST'){
    writes.push({sub,path,body:r.postDataJSON(),key:headers['idempotency-key'],receipt:body});
    if(dropQuiz&&path.endsWith('/quiz-attempts')&&response.ok){dropQuiz=false;return route.abort()}
    if(drop&&path.endsWith('/assignment-batches')&&response.ok){drop=false;return route.abort()}
   }
   return route.fulfill({status:response.status,json:body});
  });
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(action));
  await page.getByRole('navigation',{name:role+'导航'}).waitFor({timeout:45000});
  return page;
 }
 const reload=page=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
 try{
  const teacher=await classroom('T001');
  await button(teacher,'＋ 发布作业与测验').click();
  const editor=teacher.getByRole('dialog',{name:'发布作业与测验'});
  await editor.getByLabel('作业标题').fill('从一班题库发给二班');
  await button(editor,'全选班级').click();
  await editor.getByRole('checkbox',{name:/人工智能一班/}).uncheck();
  await editor.getByLabel(/引用已确认题目/).selectOption('q1');
  const publish=button(editor,'发布任务 · 1 个班级');
  await publish.click();
  await teacher.getByText(/连接中断或响应无效/).first().waitFor();
  await publish.click();
  await editor.waitFor({state:'hidden'});
  assert.equal(writes.length,1);
  assert.equal(writes[0].body.sourceCourse.courseId,backend.courseId);
  assert.equal(writes[0].body.targets[0].courseId,backend.otherCourseId);
  assert.equal(writes[0].receipt.targets.length,1);
  assert.deepEqual(writes[0].body.questions[0].sourceQuestion,{id:'q1',version:1});
  const student=await classroom('S003');
  await button(student,'去作答').click();
  await student.getByRole('radio',{name:'独立测试集'}).check();
  await button(student,'提交作答').click();
  await button(student,'确认提交').click();
  await button(student,'查看提交').waitFor();
  await reload(teacher);
  await button(teacher,'教师批阅').click();
  await teacher.getByLabel('教师确认分数',{exact:true}).fill('100');
  await teacher.getByLabel('评语',{exact:true}).fill('跨班成绩已核对');
  await button(teacher,'保存批阅').click();
  await button(teacher,'发布成绩').click();
  await teacher.getByText('成绩已发布',{exact:true}).first().waitFor();
  await reload(student);
  await button(student,'查看成绩').click();
  await student.getByText('跨班成绩已核对',{exact:true}).waitFor();
  assert.deepEqual(writes.map(w=>w.receipt.kind),['batch','submit','grade','publish']);
  assert.equal(new Set(writes.map(w=>w.key)).size,4);
  const exam=async()=>{
   const device=await classroom('S003','AI学习工作台');
   await button(device.locator('.wb-learning-scenes'),'考前冲刺').click();
   await button(device,'开始教师开放自测（1题）').waitFor();
   return device;
  };
  const pick=async(device,name)=>{
   await button(device,name).click();
   const picker=device.locator('.wb-exam-question-picker');
   await button(picker,'全选').click();
   await button(picker,'确认并填入指令').click();
   await picker.waitFor({state:'hidden'});
   return device.getByLabel('学习问题',{exact:true}).inputValue();
  };
  const first=await exam();
  assert.match(await pick(first,'选择题目梳理重点（1题）'),/题号 p1（第 1 版）/);
  await button(first,'开始教师开放自测（1题）').click();
  await first.getByRole('radio',{name:/欠拟合/}).check();
  await button(first,'提交答案').click();
  await first.getByText('回答错误',{exact:true}).waitFor();
  assert.deepEqual(writes[4].body,{questionId:'p1',version:1,expectedRevision:0,selected:1});
  assert.ok(recovered.has(writes[4].key));
  const other=await exam();
  const review=await pick(other,'选择错题复习（1道）');
  assert.match(review,/题号 p1（第 1 版）/);
  assert.match(review,/我的作答：欠拟合/);
  await button(other,'开始教师开放自测（1题）').click();
  await other.getByRole('radio',{name:/过拟合/}).check();
  await button(other,'提交答案').click();
  await other.getByText('回答正确',{exact:true}).waitFor();
  assert.deepEqual(writes[5].body,{questionId:'p1',version:1,expectedRevision:1,selected:0});
  await reload(first);
  await first.getByText(/已答 1 题 · 当前错题 0 题/).waitFor();
  await first.getByRole('button',{name:/答题历史.*2/}).click();
  await first.locator('.quiz-history li').nth(1).waitFor();
  assert.equal(await first.locator('.quiz-history li').count(),2);
  assert.equal(writes.length,6);
  assert.equal((await backend.request('S001','/courses/'+backend.courseId+'/quiz-history')).data.total,0);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const p of devices)t.diagnostic((await p.locator('body').innerText()).slice(-800));
  t.diagnostic(JSON.stringify({errors,writes:writes.map(w=>[w.path,w.receipt.kind])}));
  throw error;
 }finally{
  // Finish pending workspace refreshes before the fixture stops its HTTP server.
  try{await Promise.all(devices.map(page=>page.unrouteAll({behavior:'wait'})))}
  finally{await browser.close()}
 }
});
