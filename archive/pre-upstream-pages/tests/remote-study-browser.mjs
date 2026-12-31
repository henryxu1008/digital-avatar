import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright';
import {openClassroom,teachingTestServer,experimentSnapshot} from './teaching-test-server.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const visible=(page,text)=>page.getByText(text,{exact:true}).waitFor();
const timeline=page=>page.getByRole('region',{name:'学习时间线'});
const events=page=>timeline(page).locator('li');
const event=(page,kind)=>timeline(page).locator('[data-kind="'+kind+'"]');
const fit=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
const settled=page=>page.locator('.rt-study[aria-busy=false]').waitFor();

test('one study timeline across independent teacher, phone and laptop sessions survives offline reads and writes',async t=>{
 const {origin,login,request,courseId,otherCourseId,pool,restart}=await teachingTestServer(t,{port:4924,experiments:true});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[],pages=[];
 const base='/courses/'+courseId,path='**'+base+'/study?*';
 async function open(user,width,timezoneId){
  const ctx=await browser.newContext({viewport:{width,height:860},timezoneId});
  await login(ctx,user);
  const page=await ctx.newPage();
  pages.push(page);
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(15000);
  await openClassroom(page,origin);
  return page;
 }
 async function call(user,url,body){
  const res=await request(user,url,{body});
  assert.equal(res.status,200,JSON.stringify(res.data).slice(0,240));
  return res.data;
 }
 async function refresh(page){
  const response=page.waitForResponse(r=>r.url().includes(base+'/study?')&&r.ok());
  await button(page,'刷新').click();
  await response;
  await settled(page);
 }
 async function filter(page,name,value){
  const response=page.waitForResponse(r=>r.url().includes(base+'/study?')&&r.ok());
  await field(page,name).selectOption(value);
  await response;
  await settled(page);
  if(name==='选择学生学情')await button(page,'返回全班学情').waitFor();
  else assert.equal(await field(page,name).inputValue(),value);
 }
 const S='S001',T='T001',A='A001';
 try{
  const teacher=await open(T,1280,'Asia/Shanghai');
  const phone=await open(S,375,'America/Los_Angeles');
  const laptop=await open(S,1040,'Europe/Berlin');
  await teacher.route(path,route=>route.fulfill({status:503,json:{error:'稍后重试'}}),{times:1});
  await button(teacher,'学情统计').click();
  await button(teacher,'重新读取学情').click();
  await settled(teacher);
  await visible(teacher,'当前范围内没有可见记录。');
  await button(laptop,'学情统计').click();
  await settled(laptop);
  await laptop.context().setOffline(true);
  await visible(laptop,'离线');
  await laptop.getByText(/当前显示上次成功读取的学情/).waitFor();
  assert.ok(await button(laptop,'刷新').isDisabled());
  assert.ok(await field(laptop,'学情统计时段').isDisabled());

  // Lose the response after the writer has committed. Other sessions see
  // the event before the phone checks the receipt. No storage is copied.
  await button(phone,'课程答疑').click();
  await field(phone,'我的问题').fill('怎样解释验证集的误差？');
  const writes=[];
  await phone.route('**'+base+'/questions',async route=>{
   const result=await route.fetch();
   writes.push(result.status());
   await route.abort('failed');
  });
  await button(phone,'向教师提问').click();
  await phone.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.deepEqual(writes,[200]);
  await refresh(teacher);
  await event(teacher,'asked').waitFor();
  assert.equal(await events(teacher).count(),1);
  await button(phone,'核对回执').click();
  await visible(phone,'提问已确认。');
  await button(phone,'学情统计').click();
  await settled(phone);
  assert.deepEqual(writes,[200]);
  assert.equal(await events(phone).count(),1);
  assert.equal(await events(laptop).count(),0);
  const studentTime=await timeline(phone).locator('time').innerText();
  assert.equal(studentTime,await timeline(teacher).locator('time').innerText());
  assert.equal(await timeline(phone).locator('h3').innerText(),await timeline(teacher).locator('h3').innerText());
  await button(event(teacher,'asked'),'查看相关答疑').click();
  await visible(teacher,'怎样解释验证集的误差？');
  await field(teacher,'回复内容').fill('请比较训练误差与验证误差。');
  await button(teacher,'发送回复').click();
  await visible(teacher,'回复已确认。');

  // Exercise all six sources while the reader has no connection. These are
  // normal authorized commands, with no timeline or report rows pre-seeded.
  await call(T,'/assignment-batches',{title:'评估方法',targets:[{courseId,rosterVersion:1,bankVersion:1}],
   questions:[{question:'简述方法',max:100}]});
  await call(S,base+'/resource-progress',{resourceId:'r1',version:1,percent:50,expectedRevision:0});
  await call(S,base+'/quiz-attempts',{questionId:'p1',version:1,selected:1,expectedRevision:0});
  const home=base+'/interventions';
  await call(T,home,{interventionId:randomUUID(),studentId:S,rosterVersion:1,kind:'复习资料',message:'请复习资料。',
   resource:{id:'r1',version:1},quiz:{id:'p1',version:1}});
  const itemId=(await call(S,home)).items[0].id;
  await call(S,home+'/receive',{itemId,expectedRevision:1});
  await call(S,home+'/study',{itemId,expectedRevision:2});
  await call(S,home+'/retest',{itemId,expectedRevision:3,expectedAttemptRevision:1,selected:0});
  await call(S,home+'/feedback',{itemId,expectedRevision:4,feedback:'明白了'});
  const lab=base+'/experiments';
  await call(T,lab+'/assignments',{assignmentId:randomUUID(),rosterVersion:1,templateId:'E01',templateVersion:1,
   studentIds:[S],dueAt:new Date(Date.now()+86400000).toISOString()});
  const runId=(await call(S,lab)).items[0].id;
  await call(S,lab+'/start',{runId,expectedRevision:1});
  await call(S,lab+'/submissions',{runId,expectedRevision:2,result:'对照实验结果',attachments:[],evidence:[]});
  const review={runId,submissionVersion:1,passed:true,feedback:'验收通过'};
  await call(T,lab+'/reviews',{...review,expectedRevision:3});
  await call(A,lab+'/finalizations',{...review,expectedRevision:4});
  await restart();
  assert.equal(await events(laptop).count(),0);
  await laptop.context().setOffline(false);
  await event(laptop,'accepted').waitFor();
  await settled(laptop);
  assert.deepEqual(await laptop.locator('.rt-lab-totals strong').allTextContents(),['1 / 1','1','1','1']);
  await visible(laptop,'累计学习活动 6 次');
  await button(teacher,'学情统计').click();
  await settled(teacher);
  await filter(teacher,'选择学生学情',S);
  await teacher.getByRole('heading',{name:'学生甲 · S001',exact:true}).waitFor();
  await refresh(phone);
  const snapshot=page=>events(page).evaluateAll(rows=>rows.map(r=>[r.dataset.kind,r.querySelector('time').dateTime]));
  for(const page of [phone,teacher]){
   assert.deepEqual(await snapshot(page),await snapshot(laptop));
   await fit(page);
  }
  await button(phone,'较早记录').click();
  await visible(phone,'第 2 页');
  await event(phone,'reading').waitFor();
  await button(phone,'最新记录').click();
  await event(phone,'accepted').waitFor();

  // The original server understood only days. It ignored studentId as well
  // as the timeline filters and sent all classmates to a teacher.
  const requestedViews=[];
  async function summaryOnly(route){
   const url=new URL(route.request().url());
   requestedViews.push(url.searchParams.get('view'));
   url.search='?days='+url.searchParams.get('days');
   await route.fulfill({response:await route.fetch({url:url.href})});
  }
  const summaryNotice='当前服务仅提供学情汇总，暂不支持时间线和实验统计。';
  await teacher.route(path,summaryOnly);
  await refresh(teacher);
  await visible(teacher,'当前服务仅提供班级汇总，暂不支持查看指定学生的个人学情。');
  assert.equal(await teacher.locator('.rt-results,.rt-learning-totals,.rt-timeline').count(),0);
  assert.ok(!(await teacher.locator('.rt-study').innerText()).includes('S002'));
  await button(teacher,'返回全班学情').click();
  await visible(teacher,summaryNotice);
  await settled(teacher);
  assert.equal(await teacher.getByRole('heading',{name:'已发布成绩分布'}).count(),0);
  assert.equal(await teacher.locator('.rt-results .rt-item').count(),2);
  assert.equal(await button(teacher,'查看个人学情').count(),0);
  assert.equal(await field(teacher,'选择学生学情').count(),0);
  await teacher.unroute(path,summaryOnly);
  await refresh(teacher);
  await filter(teacher,'选择学生学情',S);
  await event(teacher,'accepted').waitFor();

  await phone.route(path,summaryOnly);
  await refresh(phone);
  await visible(phone,summaryNotice);
  assert.deepEqual(await phone.locator('.rt-learning-totals strong').allTextContents(),['1','2','100%','1']);
  assert.equal(await phone.locator('.rt-results .rt-item').count(),1);
  assert.equal(await phone.locator('.rt-timeline,.rt-lab-totals').count(),0);
  assert.equal(await phone.getByText(/累计学习活动|实验通过|已反馈干预|NaN|undefined/).count(),0);
  await filter(phone,'学情统计时段','14');
  const daily=phone.getByRole('table',{name:'每日学习活动'});
  assert.equal(await daily.locator('tbody tr').count(),14);
  assert.equal(await daily.locator('thead th').count(),6);
  await fit(phone);
  assert.ok(requestedViews.length>=4&&requestedViews.every(v=>v==='timeline'));
  await phone.context().setOffline(true);
  await visible(phone,'离线');
  await visible(phone,summaryNotice);
  await phone.unroute(path,summaryOnly);
  await phone.context().setOffline(false);
  await event(phone,'accepted').waitFor();
  await settled(phone);
  assert.equal(await daily.locator('thead th').count(),10);
  assert.equal(await field(phone,'学情统计时段').inputValue(),'14');
  await visible(phone,'累计学习活动 6 次');

  // A damaged timeline response is not a legacy summary. Preserve the last
  // complete snapshot and report a failed read instead of fabricating zeros.
  await phone.route(path,async route=>{
   const response=await route.fetch(),data=await response.json();
   delete data.timeline;
   await route.fulfill({response,json:data});
  },{times:1});
  await button(phone,'刷新').click();
  await phone.getByText(/响应无效/).waitFor();
  await visible(phone,'累计学习活动 6 次');
  assert.equal(await event(phone,'accepted').count(),1);
  await button(phone,'重新读取学情').click();
  await phone.getByText(/响应无效/).waitFor({state:'hidden'});
  await settled(phone);

  // The previous request is still on the wire while the student changes
  // the filter again. Its response must never replace the newer selection.
  const waiting=Promise.withResolvers(),release=Promise.withResolvers(),finished=Promise.withResolvers();
  const old=url=>url.pathname.endsWith(base+'/study')&&url.searchParams.get('category')==='assignment';
  await phone.route(old,async route=>{
   try{
    const response=await route.fetch();
    waiting.resolve(response.status());
    await release.promise;
    await route.fulfill({response}).catch(()=>{}); // cancellation is expected
   }catch(e){waiting.reject(e)}
   finally{finished.resolve()}
  },{times:1});
  await field(phone,'时间线类别').selectOption('assignment');
  try{
   assert.equal(await waiting.promise,200);
   await filter(phone,'时间线类别','resource');
  }finally{release.resolve()}
  await finished.promise;
  await settled(phone);
  assert.deepEqual(await events(phone).evaluateAll(list=>list.map(e=>e.dataset.kind)),['completed','reading']);
  await filter(phone,'学情统计时段','30');
  await filter(phone,'时间线时段','window');
  const dates=await phone.getByRole('table',{name:'每日学习活动'}).locator('tbody th').allTextContents();
  assert.equal(dates.length,30);
  assert.deepEqual(dates,[...dates].sort().reverse());
  await fit(phone);

  // A failed poll keeps the confirmed page and its selected filters. A
  // successful revalidation replaces both the numbers and the feed together.
  await phone.route(path,route=>route.abort('failed'));
  await button(phone,'刷新').click();
  await phone.getByText(/当前显示上次成功读取的学情/).waitFor();
  assert.equal(await events(phone).count(),2);
  assert.equal(await field(phone,'时间线类别').inputValue(),'resource');
  await phone.unroute(path);
  await button(phone,'重新读取学情').click();
  await phone.getByText(/当前显示上次成功读取的学情/).waitFor({state:'hidden'});
  await settled(phone);
  assert.equal(await events(phone).count(),2);

  await filter(teacher,'时间线类别','experiment');
  assert.equal(await events(teacher).count(),5);
  await button(event(teacher,'accepted'),'查看相关实验').click();
  await teacher.getByText('对照实验结果',{exact:true}).first().waitFor();
  await button(teacher,'学情统计').click();
  await settled(teacher);
  await field(teacher,'搜索学生').fill('S002');
  assert.equal(await teacher.locator('.rt-results .rt-item').count(),1);
  await button(teacher,'查看个人学情').click();
  await button(teacher,'返回全班学情').waitFor();
  await visible(teacher,'累计学习活动 0 次');
  assert.equal(await events(teacher).count(),1);
  await button(teacher,'返回全班学情').click();
  await field(teacher,'选择学生学情').waitFor();
  await visible(teacher,'1 人参加自测，1 人暂无自测记录。');
  const distribution=teacher.getByRole('list',{name:'已发布成绩分布'});
  const work='/works/'+(await call(S,base+'/works')).items[0].id;
  const question=(await call(S,work)).items[0].id;
  await call(S,work+'/submissions',{expectedRevision:1,answers:{[question]:'测试回答'}});
  await call(T,work+'/grades',{expectedRevision:2,comment:'核对',
   grades:{[question]:{awarded:0,comment:'答案不符',releaseAnswer:false}}});
  await refresh(teacher);
  await visible(teacher,'暂无有效已发布成绩，暂不计算分布。');
  await call(T,work+'/publication',{expectedRevision:3});
  await refresh(teacher);
  await distribution.waitFor();
  assert.deepEqual(await distribution.locator('b').allTextContents(),['1 份','0 份','0 份','0 份','0 份']);
  await filter(teacher,'选择学生学情',S);
  assert.equal(await distribution.count(),0);
  await refresh(phone);
  assert.equal(await phone.getByRole('heading',{name:'已发布成绩分布'}).count(),0);
  await button(teacher,'返回全班学情').click();
  await distribution.waitFor();
  await field(teacher,'当前教学班').selectOption(String(otherCourseId));
  await visible(teacher,'作业列表');
  await button(teacher,'学情统计').click();
  await visible(teacher,'当前范围内没有可见记录。');
  await visible(teacher,'累计学习活动 0 次');

  // An account change or class transfer invalidates the last confirmed
  // report, including the saved cursor, even after an interrupted refresh.
  await login(laptop.context(),'S002');
  await button(laptop,'刷新').click();
  await visible(laptop,'作业列表');
  await button(laptop,'学情统计').click();
  await visible(laptop,'累计学习活动 0 次');
  assert.equal(await event(laptop,'accepted').count(),0);
  const moved=experimentSnapshot(2);
  moved.classes[0].studentIds=['S002'];
  await replaceRoster(pool,moved);
  await button(phone,'刷新').click();
  await visible(phone,'暂无授权课程');
  assert.equal(await timeline(phone).count(),0);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1300));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
