import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {openClassroom,teachingTestServer} from './teaching-test-server.mjs';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const radio=(page,name)=>page.getByRole('radio',{name,exact:true});
const heading=(page,name)=>page.getByRole('heading',{name,exact:true}).waitFor();
const visible=(page,text)=>page.getByText(text,{exact:true}).first().waitFor();
const fit=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
const student='S001',teacher='T001',colleague='T002';
const person=page=>page.locator('.rt-alert-person').filter({hasText:student});
const detail=async page=>{
 await button(page,'学情预警').click();
 await person(page).click();
 await heading(page,'学生甲 · S001');
};
const state=(page,name)=>page.locator('.rt-alerts .rt-status').filter({hasText:name}).waitFor();
const unconfirmed=page=>page.getByText(/尚未确认，草稿已保留/).waitFor();

test('an alert follows the student across independent teachers and devices through interruption, races and reassessment',async t=>{
 const {origin,login,request,courseId,pool,restart}=await teachingTestServer(t,{port:4933});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const base='/courses/'+courseId,inbox=base+'/interventions',decisions=base+'/alerts/decisions';
 const pages=[],errors=[];
 const quiz=teachingSnapshot().courses[0].questions.find(q=>q.practice);
 const right=quiz.options[quiz.correct],wrong=quiz.options.find(v=>v!==right);
 async function open(user,width,timezoneId){
  const ctx=await browser.newContext({viewport:{width,height:850},timezoneId});
  await login(ctx,user);
  const page=await ctx.newPage();
  pages.push(page);
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(20000);
  await openClassroom(page,origin);
  return page;
 }
 async function read(user,path){
  const res=await request(user,path);
  assert.equal(res.status,200,JSON.stringify(res.data).slice(0,150));
  return res.data;
 }
 const report=()=>read(teacher,base+'/alerts?studentId='+student);
 async function answer(page,name){
  await button(page,'自主测验').click();
  await radio(page,wrong).check();
  await button(page,name).click();
  await visible(page,'提交自测已确认。');
  await visible(page,'回答错误');
 }
 async function compose(page,message,follow=false){
  await button(page,follow?'发起跟进':'发起干预').click();
  await heading(page,follow?'跟进教学干预':'发起教学干预');
  assert.ok(await field(page,'干预对象').isDisabled());
  assert.equal(await field(page,'干预对象').inputValue(),student);
  assert.equal(await field(page,'指定复测').inputValue(),quiz.id);
  assert.equal(await field(page,'复习资料').inputValue(),'r1');
  await field(page,'干预消息').fill(message);
 }
 async function openMessage(page,message){
  await button(page,'学习收件箱').click();
  await page.locator('.rt-intervention-list > button').filter({hasText:message}).click();
  await heading(page,'干预详情');
 }
 async function retest(page,choice,note){
  await button(page,'完成学习').click();
  await radio(page,choice).check();
  await button(page,'提交复测').click();
  await field(page,'学习反馈').fill(note);
  await button(page,'提交反馈').click();
  await visible(page,'提交反馈已确认。');
 }
 try{
  const desktop=await open(teacher,1280,'Asia/Shanghai');
  const mobile=await open(colleague,375,'America/Los_Angeles');
  const laptop=await open(student,1000,'Europe/Berlin');
  const phone=await open(student,375,'Asia/Shanghai');
  assert.equal(await button(phone,'学情预警').count(),0);
  await button(desktop,'学情预警').click();
  await visible(desktop,'本班暂无预警或处置记录。');
  await answer(laptop,'提交自测');
  await answer(phone,'再次提交');
  await button(desktop,'刷新').click();
  await person(desktop).waitFor();
  await field(desktop,'风险类型').selectOption('returns');
  await visible(desktop,'没有符合筛选条件的记录。');
  await field(desktop,'风险类型').selectOption('repeat');
  await person(desktop).click();
  await state(desktop,'待干预');
  await detail(mobile);
  await fit(mobile);
  const risk=page=>page.getByRole('region',{name:'当前风险'});
  assert.equal(await risk(mobile).innerText(),await risk(desktop).innerText());
  await button(mobile,'查看个人学情').click();
  await button(mobile,'返回全班学情').waitFor();
  await heading(mobile,'学生甲 · S001');

  // Keep an unsent note local through a connection loss. The other teacher
  // still sees a pending alert until a human confirms the observation.
  const privateNote='先核实本周的辅导时间。';
  await button(desktop,'先观察').click();
  await desktop.context().setOffline(true);
  await visible(desktop,'离线');
  await field(desktop,'观察原因').fill(privateNote);
  assert.ok(await button(desktop,'确认观察').isDisabled());
  assert.equal((await report()).total,0);
  await desktop.context().setOffline(false);
  await visible(desktop,'已连接教学服务');
  await state(desktop,'待干预');
  assert.equal(await field(desktop,'观察原因').inputValue(),privateNote);
  const observations=[];
  await desktop.route('**'+decisions,async route=>{
   const res=await route.fetch();
   observations.push(res.status());
   await route.abort('failed');
  },{times:1});
  await button(desktop,'确认观察').click();
  await unconfirmed(desktop);
  assert.deepEqual(observations,[200]);
  await detail(mobile);
  await state(mobile,'观察中');
  await visible(mobile,privateNote);
  await restart();
  await openClassroom(desktop,origin);
  await visible(desktop,'记录预警处置已确认。');
  assert.equal((await report()).total,1);
  await detail(desktop);
  await state(desktop,'观察中');

  // Hold the second teacher's original request while the first publishes.
  // Drop the winner's response only after PostgreSQL has committed.
  const first='重读第一章并比较训练误差与验证误差。';
  const stale='另一位教师的未发送方案';
  await compose(mobile,stale);
  await fit(mobile);
  await compose(desktop,first);
  const statuses=[];
  await desktop.route('**'+inbox,async route=>{
   const result=await route.fetch();
   statuses.push(result.status());
   await route.abort('failed');
  },{times:1});
  let resume;
  const gate=new Promise(resolve=>{resume=resolve});
  const arrived=mobile.waitForRequest(r=>r.url().endsWith(inbox)&&r.method()==='POST');
  await mobile.route('**'+inbox,async route=>{
   await gate;
   await route.continue();
  },{times:1});
  const conflict=mobile.waitForResponse(r=>r.url().endsWith(inbox)&&r.request().method()==='POST');
  await button(mobile,'发送干预').click();
  const identityPath='**/api/teaching/v1/me',catalogPath='**'+inbox+'?*';
  const holdIdentity=Promise.withResolvers(),holdCatalog=Promise.withResolvers();
  let conflictIdentity;
  try{
   await arrived;
   await button(desktop,'发送干预').click();
   await unconfirmed(desktop);
   // A foreground focus can supersede the identity refresh after a 409.
   // Keep both the old identity response and the fresh catalog pending to
   // prove that the expired editor cannot reappear between these reads.
   conflictIdentity=mobile.waitForRequest(identityPath);
   await mobile.route(identityPath,async route=>{
    await holdIdentity.promise;
    await route.continue().catch(()=>{});
   },{times:1});
   await mobile.route(catalogPath,async route=>{
    await holdCatalog.promise;
    await route.continue().catch(()=>{});
   });
  }finally{resume()}
  try{
   assert.equal((await conflict).status(),409);
   await conflictIdentity;
   await visible(mobile,'正在确认校园身份…');
   const focusIdentity=mobile.waitForRequest(identityPath),freshCatalog=mobile.waitForRequest(catalogPath);
   await mobile.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await Promise.all([focusIdentity,freshCatalog]);
   await mobile.locator('[data-teaching-board]').waitFor({state:'visible'});
   assert.ok(await mobile.getByText('正在读取教学数据…',{exact:true}).isVisible());
   assert.equal(await button(mobile,'发送干预').count(),0,'An expired intervention editor must not reappear after focus supersedes explicit refresh');
  }finally{holdIdentity.resolve();holdCatalog.resolve()}
  await mobile.getByText(/版本冲突/).first().waitFor();
  assert.equal(await field(mobile,'干预消息').inputValue(),stale);
  assert.ok(await button(mobile,'发送干预').isDisabled());
  await button(desktop,'核对回执').click();
  await state(desktop,'干预中');
  assert.deepEqual(statuses,[200]);
  assert.equal((await read(student,inbox)).items.length,1);
  assert.equal((await report()).total,2);
  await openMessage(phone,first);
  assert.ok(!(await phone.locator('body').innerText()).includes(privateNote));
  await button(phone,'确认收到').click();
  await button(phone,'完成学习').waitFor();
  await openMessage(laptop,first);
  await retest(laptop,wrong,'仍不理解验证误差。');
  await button(desktop,'刷新').click();
  await state(desktop,'建议跟进');
  await visible(risk(desktop),'复测仍答错');
  await button(desktop,'查看学习反馈').click();
  await visible(desktop,'仍不理解验证误差。');
  await detail(desktop);
  const second='请比较第 5 轮和第 10 轮的变化。';
  await compose(desktop,second,true);
  await button(desktop,'发送跟进').click();
  await state(desktop,'干预中');
  await openMessage(phone,second);
  await button(phone,'确认收到').click();
  await retest(phone,right,'现已理解过拟合的现象。');
  await detail(mobile);
  await state(mobile,'待复盘');
  await visible(mobile,'由错转对');
  await visible(mobile,'个人预警干预效果 · 已反馈 2 / 2 份 · 由错转对 1 / 2 份');
  await fit(mobile);
  const recent=mobile.getByRole('region',{name:'最近干预'});
  assert.match(await recent.innerText(),/前测错误.*复测正确/);
  assert.match(await mobile.getByRole('region',{name:'处置记录'}).innerText(),/前测错误.*复测错误/);

  // A request lost *before* commitment has no receipt. Reload may read,
  // but cannot retry a teacher's decision without explicit confirmation.
  const retries=[];
  await mobile.route('**'+decisions,async route=>{
   retries.push(route.request().headers()['idempotency-key']);
   if(retries.length===1)await route.abort('failed');
   else await route.continue();
  });
  await field(mobile,'复盘说明').fill('复测已由错转对，下次作业继续观察。');
  await button(mobile,'确认复盘').click();
  await unconfirmed(mobile);
  await openClassroom(mobile,origin);
  await mobile.getByText(/暂未查到回执/).waitFor();
  assert.equal(retries.length,1);
  assert.equal((await report()).total,3);
  await button(mobile,'查看相关预警').click();
  await state(mobile,'待复盘');
  mobile.once('dialog',dialog=>dialog.accept());
  await button(mobile,'按原内容重试').click();
  await state(mobile,'已复盘');
  assert.equal(retries.length,2);
  assert.ok(retries[0]&&retries[0]===retries[1]);
  assert.equal((await report()).total,4);
  await button(desktop,'刷新').click();
  await state(desktop,'已复盘');
  await button(desktop,'返回预警列表').click();
  await desktop.getByText(/全班预警干预效果/).click();
  await visible(desktop,'可比较 2 份 · 原答正确 0 份 · 复测正确 1 份 · 由错转对 1 份');
  await fit(desktop);
  const moved=teachingSnapshot(2);
  moved.classes[0].studentIds=['S002'];
  await replaceRoster(pool,moved);
  await button(mobile,'刷新').click();
  await heading(mobile,'作业列表');
  assert.doesNotMatch(await mobile.locator('body').innerText(),/辅导时间|未发送方案|验证误差/);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1100));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
