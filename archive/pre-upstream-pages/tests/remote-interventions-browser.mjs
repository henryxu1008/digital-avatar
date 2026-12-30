import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {openClassroom,teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const heading=(page,name)=>page.getByRole('heading',{name,exact:true}).waitFor();
const seen=(page,text)=>page.getByText(text,{exact:true}).first().waitFor();
const entry=(page,message)=>page.locator('.rt-intervention-list > button').filter({hasText:message});
const radio=(page,name)=>page.getByRole('radio',{name,exact:true});
const fits=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
async function visit(page,nav,title=nav){
 await button(page,nav).click();
 await heading(page,title);
}
async function detail(page,message){
 await entry(page,message).click();
 await heading(page,'干预详情');
}

test('a teacher assigns a review, two student devices study and retest, and the teacher follows up on actual feedback',async t=>{
 const {origin,login,request,courseId,pool}=await teachingTestServer(t,{port:4920});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const pages=[],errors=[];
 const root='/courses/'+courseId,endpoint=root+'/interventions';
 const message='请重读第一章的模型评估部分，再比较两类误差。';
 const reply='我已能区分训练误差与验证误差，想进一步了解早停。';
 const followUp='下一步请比较不同轮次的验证误差。';
 const {resources:[resource],questions}=teachingSnapshot().courses[0];
 const quiz=questions.find(q=>q.practice);
 const correct=quiz.options[quiz.correct],incorrect=quiz.options.find(o=>o!==correct);
 async function read(sub,path=endpoint){
  const result=await request(sub,path);
  assert.equal(result.status,200,JSON.stringify(result.data));
  return result.data;
 }
 async function open(sub,width=1200){
  const context=await browser.newContext({viewport:{width,height:844}});
  await login(context,sub);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  await openClassroom(page,origin);
  return page;
 }
 try{
  const laptop=await open('S001'),phone=await open('S001',375),teacher=await open('T001');
  // Create the baseline through the ordinary student UI, without injecting
  // a score, a receipt, browser storage or an intervention into the fixture.
  await visit(laptop,'自主测验');
  await radio(laptop,incorrect).check();
  await button(laptop,'提交自测').click();
  await seen(laptop,'回答错误');
  // An interrupted first read has no previous snapshot to fall back to.
  // Show a recoverable error for this inbox instead of an endless spinner.
  await phone.route('**'+endpoint+'?*',route=>route.abort('failed'),{times:1});
  await button(phone,'学习收件箱').click();
  await phone.getByRole('alert').filter({hasText:'连接中断'}).waitFor();
  await button(phone,'刷新').click();
  await heading(phone,'学习收件箱');
  assert.equal(await entry(phone,message).count(),0);
  await visit(teacher,'学情统计','作业统计');
  await button(teacher,'发起个人干预').first().click();
  await heading(teacher,'发起教学干预');
  assert.equal(await field(teacher,'干预对象').inputValue(),'S001');
  await field(teacher,'干预类型').selectOption('复习资料');
  await field(teacher,'复习资料').selectOption(resource.id);
  await field(teacher,'指定复测').selectOption(quiz.id);
  await field(teacher,'干预消息').fill(message);

  // The server commits, but no response reaches the author. Reloading must
  // find that exact receipt, with no second publication.
  const publications=[],lookups=[];
  teacher.on('request',r=>{if(r.url().includes('/receipts/'))lookups.push(r.url().split('/').at(-1))});
  await teacher.route('**'+endpoint,async route=>{
   if(route.request().method()!=='POST')return route.continue();
   const response=await route.fetch();
   publications.push({key:route.request().headers()['idempotency-key'],status:response.status()});
   await route.abort('failed');
  });
  await button(teacher,'发送干预').click();
  await teacher.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.equal(publications[0].status,200);
  await teacher.reload();
  await seen(teacher,'发送干预已确认。');
  assert.ok(lookups.includes(publications[0].key));
  assert.equal(publications.length,1);
  await teacher.unroute('**'+endpoint);
  // The already-open inbox refreshes without sharing any client state.
  await entry(phone,message).waitFor({timeout:30000});
  assert.equal(await phone.locator('.rt-badge').textContent(),'1');
  const inbox=await read('S001'),item=inbox.items[0];
  assert.equal(inbox.total,1);
  assert.equal(item.baselineCorrect,false);
  assert.equal((await read('S002')).total,0);
  assert.equal((await read('S001','/me')).courses[0].pendingInterventions,1);
  await detail(phone,message);
  await fits(phone);
  assert.equal(await radio(phone,correct).count(),0);
  await button(phone,'确认收到').click();
  await seen(phone,'收件已确认。');

  await visit(laptop,'学习收件箱');
  await detail(laptop,message);
  assert.equal(await laptop.getByRole('region',{name:resource.title+' 正文'}).innerText(),resource.content);
  await button(laptop,'完成学习').click();
  await radio(laptop,incorrect).waitFor();
  assert.equal((await read('S001',root+'/learning?section=resources')).resources[0].percent,100);
  await button(phone,'刷新').click();
  await radio(phone,correct).waitFor();
  assert.equal(await phone.getByText(quiz.explanation,{exact:false}).count(),0);
  await fits(phone);

  // Hold a second device's stale answer until the first commits. The UI
  // must retain the conflicting selection, never grade a second attempt.
  const release=Promise.withResolvers(),retest='**'+endpoint+'/retest';
  await laptop.route(retest,async route=>{await release.promise;await route.continue()},{times:1});
  await radio(laptop,incorrect).check();
  await radio(phone,correct).check();
  try{
   await Promise.all([laptop.waitForRequest(retest),button(laptop,'提交复测').click()]);
   await button(phone,'提交复测').click();
   await field(phone,'学习反馈').waitFor();
  }finally{release.resolve()}
  await laptop.getByRole('alert').filter({hasText:'版本冲突'}).waitFor();
  await laptop.getByText('查看草稿内容',{exact:true}).first().click();
  await laptop.locator('.rt-drafts').getByText(incorrect,{exact:false}).first().waitFor();
  assert.equal((await read('S001',root+'/quiz-history')).total,2);

  // Edit offline, reconnect, then lose the first feedback request BEFORE
  // delivery. The user explicitly retries only after a receipt check.
  await phone.context().setOffline(true);
  await seen(phone,'离线');
  await field(phone,'学习反馈').fill(reply);
  assert.equal((await read('T001',endpoint+'/'+item.id)).feedback,undefined);
  await phone.context().setOffline(false);
  await seen(phone,'已连接教学服务');
  assert.equal(await field(phone,'学习反馈').inputValue(),reply);
  const feedback=[],order=[];
  phone.on('request',r=>{if(r.url().includes('/receipts/'))order.push('check')});
  await phone.route('**'+endpoint+'/feedback',route=>{
   const r=route.request();
   feedback.push([r.headers()['idempotency-key'],r.postData()]);
   order.push('submit');
   return feedback.length===1?route.abort('failed'):route.continue();
  });
  await button(phone,'提交反馈').click();
  await phone.getByText(/尚未确认，草稿已保留/).waitFor();
  phone.once('dialog',dialog=>dialog.accept());
  await button(phone,'按原内容重试').click();
  await seen(phone,'提交反馈已确认。');
  assert.deepEqual(order,['submit','check','submit']);
  assert.deepEqual(feedback[1],feedback[0]);
  assert.equal((await read('S001','/me')).courses[0].pendingInterventions,0);
  await fits(phone);

  const study=await read('T001',root+'/study');
  assert.equal(study.quizAttempts,2);
  assert.equal(study.resourcesCompleted,1);
  assert.deepEqual(study.interventionEffect,{sent:1,received:1,learned:1,assignedRetests:1,
   retested:1,feedbackCount:1,comparable:1,beforeCorrect:0,afterCorrect:1,improved:1});
  await visit(teacher,'学情统计','作业统计');
  await heading(teacher,'干预效果');
  const effects=teacher.getByRole('region',{name:'干预效果'});
  assert.deepEqual(await effects.locator('strong').allTextContents(),['1 / 1','1','1 / 1','1']);
  await effects.getByText(/可比较 1 份.*原答正确 0 份.*复测正确 1 份.*由错转对 1 份/).waitFor();
  await visit(teacher,'教学干预');
  await detail(teacher,message);
  await seen(teacher,'原答错误 · 复测正确');
  await seen(teacher,reply);
  await button(teacher,'发起跟进').click();
  await heading(teacher,'跟进教学干预');
  await field(teacher,'干预消息').fill(followUp);
  await button(teacher,'发送跟进').click();
  await entry(teacher,followUp).waitFor();
  await visit(phone,'学习收件箱');
  await detail(phone,followUp);
  const next=await read('S001');
  assert.equal(next.total,2);
  assert.equal(next.items[0].parentId,item.id);
  assert.equal(next.items[1].followUpId,next.items[0].id);
  assert.equal((await read('S002')).total,0);

  // One student with two attempts on one question is not a class signal.
  // Personal intervention and an explicit teacher choice remain available.
  const groupMessage='全班复习本周的过拟合知识点。';
  await visit(teacher,'学情统计','作业统计');
  const pointRow=teacher.getByRole('table',{name:'知识点自测'}).getByRole('row').filter({hasText:quiz.point});
  await seen(pointRow,'样本不足或未关联题库');
  assert.equal(await pointRow.getByRole('button').count(),0);
  await button(teacher,'发起班级干预').waitFor();
  await field(teacher,'选择学生学情').selectOption('S001');
  await button(pointRow,'针对该知识点干预').click();
  await heading(teacher,'发起教学干预');
  assert.equal(await field(teacher,'干预对象').inputValue(),'S001');
  await field(teacher,'干预对象').selectOption('');
  assert.equal(await field(teacher,'干预对象').inputValue(),'');
  assert.equal(await field(teacher,'复习资料').inputValue(),resource.id);
  assert.equal(await field(teacher,'指定复测').inputValue(),quiz.id);
  await seen(teacher,'将发送给全班 2 人');
  await field(teacher,'干预消息').fill(groupMessage);
  await button(teacher,'发送干预').click();
  await entry(teacher,groupMessage).nth(1).waitFor();
  assert.equal(await entry(teacher,groupMessage).count(),2);
  assert.equal(await entry(teacher,reply).count(),0);
  const peer=await open('S002',375);
  await visit(peer,'学习收件箱');
  await detail(peer,groupMessage);
  await seen(peer,'无基线 · 待复测');
  await button(peer,'确认收到').click();
  await button(peer,'完成学习').click();
  await radio(peer,correct).check();
  await button(peer,'提交复测').click();
  await seen(peer,'无基线 · 复测正确');
  await field(peer,'学习反馈').fill('已完成第一轮自测。');
  await button(peer,'提交反馈').click();
  await seen(peer,'提交反馈已确认。');
  await button(teacher,'刷新').click();
  await effects.getByText(/暂无可比较的复测记录/).waitFor();
  await effects.getByText('1 / 2',{exact:true}).nth(1).waitFor();
  assert.deepEqual(await effects.locator('strong').allTextContents(),['1 / 2','1','1 / 2','1']);
  const group=(await read('S002')).items[0];
  const report=await read('T001',endpoint+'?interventionId='+group.interventionId);
  assert.equal(report.effect.comparable,0);
  assert.equal(report.effect.improved,0);
  assert.equal(report.total,2);
  assert.equal((await read('T001',root+'/study')).interventionEffect.comparable,1);
  await fits(peer);

  // With three latest answers from two learners, a single mistake enables
  // a class recommendation. Correcting it removes that same recommendation.
  const roster=teachingSnapshot(2);
  roster.courses[0].questions.push({...quiz,id:'p2',question:'训练集表现良好，在测试集上误差很大时应注意什么？'});
  await replaceRoster(pool,roster);
  for(const [revision,selected] of [1,0].entries()){
   const attempt=await request('S001',root+'/quiz-attempts',{body:{questionId:'p2',version:1,selected,expectedRevision:revision}});
   assert.equal(attempt.status,200,JSON.stringify(attempt.data));
   await openClassroom(teacher,origin);
   await visit(teacher,'学情统计','作业统计');
   await seen(pointRow,'达到观察样本下限');
   await seen(pointRow,selected?'2 / 3':'3 / 3');
   if(selected){
    await button(pointRow,'班级复习建议').click();
    await heading(teacher,'发起教学干预');
    assert.equal(await field(teacher,'干预对象').inputValue(),'');
    assert.equal(await field(teacher,'复习资料').inputValue(),resource.id);
    assert.equal(await field(teacher,'指定复测').inputValue(),'');
   }else{
    await seen(pointRow,'继续观察');
    assert.equal(await pointRow.getByRole('button').count(),0);
   }
  }
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1500));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
