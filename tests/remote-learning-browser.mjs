import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const visible=(page,text,timeout)=>page.getByText(text,{exact:true}).waitFor({timeout});
const noOverflow=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
const view=async(page,name,heading=name)=>{
 await button(page,name).click();
 await page.getByRole('heading',{name:heading,exact:true}).waitFor();
};

test('teachers and students share course questions, practice, reading and learning statistics across devices',async t=>{
 const {origin,login,courseId,otherCourseId,pool}=await teachingTestServer(t,{port:4919});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const errors=[],pages=[];
 t.after(()=>browser.close());
 async function open(actor,width=1200){
  const context=await browser.newContext({viewport:{width,height:844}});
  await login(context,actor);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/?teaching=remote');
  await visible(page,'作业列表');
  return page;
 }
 try{
  const snapshot=teachingSnapshot(2);
  const {faqs:[faq],resources:[resource],questions}=snapshot.courses[0];
  // Give the same reading enough paragraphs for actual scroll restoration
  // across dissimilar viewports, without pre-seeding anyone's progress.
  resource.version++;
  resource.content=Array.from({length:45},(_,i)=>(i+1)+' · '+resource.content).join('\n');
  await replaceRoster(pool,snapshot);
  const phone=await open('S001',375),teacher=await open('T001');
  const laptop=await open('S001');
  const quiz=questions.find(q=>q.id==='p1');
  assert.ok(quiz);
  const question='验证集可以用于选模型吗？',response='可以用验证集调参，再使用独立测试集评估。';
  await view(teacher,'课程答疑');
  const section=name=>phone.waitForResponse(r=>r.url().includes('/courses/'+courseId+'/learning?')&&new URL(r.url()).searchParams.get('section')===name);
  const first=section('questions');
  await view(phone,'课程答疑');
  const initial=await (await first).json();
  assert.deepEqual([initial.quizzes,initial.resources],[[],[]]);
  assert.equal(JSON.stringify(initial).includes(faq.answer),false);
  // An offline draft is not a question visible to a teacher.
  await phone.context().setOffline(true);
  await visible(phone,'离线');
  await field(phone,'我的问题').fill(question);
  await button(teacher,'刷新').click();
  await visible(teacher,'暂无提问。');
  await phone.context().setOffline(false);
  await visible(phone,'已连接教学服务');
  assert.equal(await field(phone,'我的问题').inputValue(),question);
  // Lose the response after commit. The second device must see exactly one
  // question and the original device must confirm by receipt on reload.
  const asks=[],reads=[];
  phone.on('request',req=>{
   if(req.url().includes('/receipts/'))reads.push(req.url().split('/').at(-1));
  });
  const questionPath='**/courses/'+courseId+'/questions';
  await phone.route(questionPath,async route=>{
   const result=await route.fetch();
   asks.push({key:route.request().headers()['idempotency-key'],status:result.status()});
   await route.abort('failed');
  });
  await button(phone,'向教师提问').dblclick();
  await phone.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.equal(asks[0].status,200);
  await phone.reload();
  await visible(phone,'提问已确认。');
  assert.deepEqual(reads,[asks[0].key]);
  assert.equal(asks.length,1);
  await phone.unroute(questionPath);
  await view(phone,'课程答疑');
  await visible(phone,'待回复');
  await visible(teacher,question,25000);
  assert.equal(await teacher.locator('.rt-entry').count(),1);
  await field(teacher,'回复内容').fill(response);
  await button(teacher,'发送回复').click();
  await visible(teacher,'回复已确认。');
  await view(laptop,'课程答疑');
  await visible(laptop,response);
  await field(phone,'我的问题').fill(faq.question);
  await button(phone,'向教师提问').click();
  await visible(phone,faq.answer);
  await visible(phone,'标准问答');
  await visible(phone,response);
  await noOverflow(phone);

  // A dropped request (before delivery) must check first and send the same
  // selected option, version and key even after the learner has reconnected.
  const before=section('quiz');
  await view(phone,'自主测验');
  const practice=await (await before).json();
  assert.deepEqual([practice.questions,practice.resources],[[],[]]);
  assert.deepEqual(practice.quizzes.map(q=>q.id),[quiz.id],'assignment-only questions stay out of self-tests');
  for(const key of ['latest','correct','explanation'])assert.equal(key in practice.quizzes[0],false);
  assert.equal(await phone.getByText(quiz.explanation,{exact:false}).count(),0);
  await phone.getByRole('radio',{name:quiz.options.find((_,i)=>i!==quiz.correct),exact:true}).check();
  const attempts=[],order=[];
  const quizPath='**/courses/'+courseId+'/quiz-attempts';
  phone.on('request',req=>{if(req.url().includes('/receipts/'))order.push('check')});
  await phone.route(quizPath,async route=>{
   const request=route.request();
   attempts.push({key:request.headers()['idempotency-key'],payload:request.postData()});
   order.push('submit');
   if(attempts.length===1)return route.abort('failed');
   return route.continue();
  });
  await button(phone,'提交自测').click();
  await phone.getByText(/尚未确认，草稿已保留/).waitFor();
  phone.once('dialog',dialog=>dialog.accept());
  await button(phone,'按原内容重试').click();
  await visible(phone,'回答错误');
  assert.deepEqual(order,['submit','check','submit']);
  assert.deepEqual(attempts[0],attempts[1]);
  assert.equal(reads.at(-1),attempts[0].key);
  await phone.getByText(quiz.explanation,{exact:false}).waitFor();
  await phone.getByRole('radio',{name:quiz.options[quiz.correct],exact:true}).check();
  await button(phone,'再次提交').click();
  await visible(phone,'回答正确');
  assert.notEqual(attempts[2].key,attempts[0].key);
  await view(laptop,'自主测验');
  await visible(laptop,'回答正确');
  await view(laptop,'作答历史');
  assert.equal(await laptop.locator('.rt-entry').count(),2);
  await visible(laptop,'回答错误');
  await visible(laptop,'回答正确');
  await noOverflow(phone);

  // Both devices start at revision zero. An old observation cannot overwrite
  // the saved value. Its local draft remains available to compare.
  const reading=section('resources');
  await view(phone,'课程资源');
  const materials=await (await reading).json();
  assert.deepEqual([materials.questions,materials.quizzes],[[],[]]);
  await view(laptop,'课程资源');
  await phone.getByText('开始学习',{exact:true}).click();
  await laptop.getByText('开始学习',{exact:true}).click();
  const article=page=>page.getByRole('region',{name:resource.title+' 正文'});
  assert.equal(await article(phone).innerText(),resource.content);
  await button(phone,'使用当前位置').waitFor();
  await field(laptop,'阅读进度（%）').fill('20');
  const progressPath='**/courses/'+courseId+'/resource-progress';
  const release=Promise.withResolvers();
  await laptop.route(progressPath,async route=>{
   await release.promise;
   await route.continue();
  },{times:1});
  try{
   await Promise.all([laptop.waitForRequest(progressPath),button(laptop,'保存进度').click()]);
   await field(phone,'阅读进度（%）').fill('60');
   await button(phone,'保存进度').click();
   await visible(phone,'已学 60%');
  }finally{release.resolve()}
  await laptop.getByRole('alert').filter({hasText:'版本冲突'}).waitFor();
  await visible(laptop,'已学 60%');
  await laptop.getByText('查看草稿内容',{exact:true}).click();
  await laptop.getByText(/阅读进度.*20/).waitFor();
  await laptop.getByText('继续学习',{exact:true}).click();
  await button(laptop,'使用当前位置').waitFor();
  const position=await article(laptop).evaluate(p=>p.scrollTop/(p.scrollHeight-p.clientHeight));
  assert.ok(Math.abs(position-0.6)<0.01,'resume at the saved percentage');
  await button(laptop,'标记完成').click();
  await visible(laptop,'已完成');
  await button(phone,'刷新').click();
  await visible(phone,'已完成');
  await noOverflow(phone);

  for(const page of [phone,teacher]){
   await view(page,'学情统计','作业统计');
   assert.deepEqual(await page.locator('.rt-learning-totals strong').allTextContents(),['2','2','100%','1']);
   await visible(page,'近 7 天活跃 1 人');
   const points=page.getByRole('table',{name:'知识点自测'});
   assert.ok((await points.innerText()).includes(quiz.point));
   assert.deepEqual(await points.locator('td').allTextContents(),['1','1 / 1','100%']);
   const activity=page.getByRole('table',{name:'每日学习活动'});
   assert.equal(await activity.locator('tbody tr').count(),7);
   const rows=await activity.locator('tbody tr').evaluateAll(items=>items.map(tr=>Array.from(tr.cells).slice(1).map(td=>Number(td.textContent))));
   assert.deepEqual(rows.reduce((sum,row)=>row.map((n,i)=>n+sum[i]),[0,0,0,0,0]).slice(1),[2,2,1,0]);
   await noOverflow(page);
  }
  await field(teacher,'当前教学班').selectOption(String(otherCourseId));
  await view(teacher,'课程答疑');
  await visible(teacher,'暂无提问。');
  await view(teacher,'学情统计','作业统计');
  assert.deepEqual(await teacher.locator('.rt-learning-totals strong').allTextContents(),['0','0','—','0']);

  // A question can become unavailable while the teacher is composing a
  // response. A missing receipt alone is not sufficient permission to retry.
  await view(phone,'课程答疑');
  await field(phone,'我的问题').fill('学生调班前的另一条提问');
  await button(phone,'向教师提问').click();
  await visible(phone,'待回复');
  await field(teacher,'当前教学班').selectOption(String(courseId));
  await view(teacher,'课程答疑');
  await field(teacher,'回复内容').fill('调班前未送达的回复');
  let sent=0;
  await teacher.route('**/courses/'+courseId+'/replies',route=>{sent++;return route.abort('failed')});
  await button(teacher,'发送回复').click();
  await teacher.getByText(/尚未确认，草稿已保留/).waitFor();
  const transfer={...snapshot,revision:snapshot.revision+1};
  transfer.classes[0].studentIds=['S002'];
  await replaceRoster(pool,transfer);
  teacher.once('dialog',dialog=>dialog.accept());
  await button(teacher,'按原内容重试').click();
  await visible(teacher,'作业列表');
  assert.equal(sent,1);
  assert.doesNotMatch(await teacher.locator('body').textContent(),/调班前|学生甲/);
  await view(teacher,'课程答疑');
  await visible(teacher,'暂无提问。');
  await button(phone,'刷新').click();
  await visible(phone,'暂无授权课程');
  await login(phone.context(),'S002');
  await button(phone,'刷新').click();
  await view(phone,'课程答疑');
  await visible(phone,'暂无提问。');
  await view(phone,'自主测验');
  await view(phone,'作答历史');
  await visible(phone,'暂无自测记录。');
  await view(phone,'课程资源');
  await visible(phone,'未开始');
  await noOverflow(phone);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1800));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
