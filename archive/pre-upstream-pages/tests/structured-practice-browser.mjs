import test from 'node:test';
import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const field=(root,name)=>root.getByLabel(name,{exact:true});
const seen=(root,value)=>root.getByText(value,{exact:true}).first().waitFor();
const card=(page,q)=>page.locator('.rt-entry').filter({hasText:q.question});
const fits=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));

async function visit(page,nav,title=nav){
 await button(page,nav).click();
 await page.getByRole('heading',{name:title,exact:true}).waitFor();
}

function practice(id,type,question,fields){
 return {id,version:1,enabled:true,selfTestEnabled:true,assignmentEnabled:false,
  type,question,point:'练习'+id,explanation:'解析内容'+id,...fields};
}
const single=practice('d01','单选题','用哪类数据训练模型？',{options:['训练样本','未见样本'],correct:0});
const many=practice('d02','多选题','哪些属于颜色？',{options:['红色','方形','蓝色'],correctAnswers:[0,2]});
const judge=practice('d03','判断题','三是奇数。',{options:['正确','错误'],correct:0});
const blanks=practice('d04','填空题','补全四季中的两项。',{blankAnswers:[['春','春天'],['冬']],materialText:'参考材料：春夏秋冬'});
const sort=practice('d05','排序题','从小到大排列。',{options:['壹','贰','叁'],correctAnswers:[0,1,2]});
const pairs=practice('d06','连线题','将感官与信息配对。',{
 point:'感知信息',matchingLeft:['声音','图像'],matchingRight:['视觉','听觉'],correctAnswers:[1,0],
});
const calc=practice('d07','计算题','给出一个测量结果。',{answer:'0.3',tolerance:0.1,assignmentEnabled:true});
const bank=[single,many,judge,blanks,sort,pairs,calc];

test('seven practice controls share graph attempts, frozen retest feedback and study totals across devices',async t=>{
 const {pool,origin,login,request,courseId}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const roster=teachingSnapshot(2);
 roster.courses[0].questions.push(...structuredClone(bank));
 await replaceRoster(pool,roster);
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[],pages=[],submissions=[];
 async function open(actor,width,tab,label){
  const context=await browser.newContext({viewport:{width,height:855}});
  await login(context,actor);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{
   if(req.method()==='POST'&&/\/(quiz-attempts|interventions\/retest)$/.test(req.url()))submissions.push(req.postDataJSON());
  });
  const role=actor==='S001'?'student':'teacher';
  await page.goto(origin+'/'+role+'/assignments?teaching=campus',{waitUntil:'domcontentloaded',timeout:60000});
  await page.getByRole('heading',{name:'作业与测验',exact:true}).waitFor({timeout:30000});
  await fits(page);
  assert.equal(await page.getByRole('link',{name:'自主测验',exact:true}).count(),Number(role==='student'));
  const link=page.getByRole('link',{name:label,exact:true});
  assert.equal(new URL(await link.getAttribute('href'),origin).pathname,'/teaching/courses/'+courseId+'/'+tab);
  await link.click();
  await page.getByRole('heading',{name:label,exact:true}).waitFor({timeout:30000});
  return page;
 }
 async function send(root,correct=true){
  await button(root,'提交自测').click();
  await seen(root,correct?'回答正确':'回答错误');
 }
 try{
  const phone=await open('S001',375,'interventions','学习收件箱');
  await button(phone,'知识图谱').click();
  const dialog=phone.getByRole('dialog',{name:'知识图谱',exact:true});
  const search=field(dialog,'搜索图谱节点');
  await search.fill(pairs.point);
  await search.press('Enter');
  await button(dialog,'针对性自测').click();
  await seen(dialog,pairs.question);
  assert.equal(await dialog.locator('.rt-entry').count(),1);
  assert.equal(await dialog.getByText(pairs.explanation,{exact:false}).count(),0);
  await field(dialog,'声音').selectOption('视觉');
  assert.ok(await field(dialog,'图像').locator('option[value="视觉"]').isDisabled());
  assert.ok(await button(dialog,'提交自测').isDisabled());
  await field(dialog,'图像').selectOption('听觉');
  await send(dialog,false);
  await dialog.getByText(/声音 → 听觉；图像 → 视觉/).waitFor();
  await button(dialog,'作答历史').click();
  await seen(dialog,'回答错误');
  await fits(phone);
  await button(dialog,'关闭知识图谱').click();

  await visit(phone,'自主测验');
  const item=q=>card(phone,q);
  await seen(item(pairs),'回答错误');
  for(const q of bank.filter(q=>q!==pairs)){
   assert.equal(await item(q).getByText(q.explanation,{exact:false}).count(),0);
   assert.ok(await button(item(q),'提交自测').isDisabled());
  }
  await field(item(single),'训练样本').check();
  await send(item(single));
  await field(item(many),'蓝色').check();
  await field(item(many),'红色').check();
  await send(item(many));
  await field(item(judge),'正确').check();
  await send(item(judge));
  await item(blanks).getByText(/参考材料：春夏秋冬/).waitFor();
  const inputs=item(blanks).getByRole('textbox');
  await inputs.last().fill('冬');
  assert.ok(await button(item(blanks),'提交自测').isDisabled());
  await button(phone,'课程答疑').click();
  await phone.getByRole('heading',{name:'课程答疑',exact:true}).waitFor();
  await visit(phone,'自主测验');
  assert.equal(await inputs.last().inputValue(),'冬');
  await inputs.first().fill('春天');
  await send(item(blanks));
  const order=item(sort).locator('.rt-answer-order li');
  await order.first().waitFor();
  for(const [i,expected] of sort.options.entries()){
   const row=order.filter({hasText:expected});
   for(let n=0;n<sort.options.length&&!((await order.nth(i).textContent()).includes(expected));n++)
    await button(row,'上移').click();
  }
  if(await button(item(sort),'采用当前顺序').count())await button(item(sort),'采用当前顺序').click();
  await send(item(sort));
  const result=field(item(calc),'计算结果');
  await result.fill('0.3米');
  assert.ok(await button(item(calc),'提交自测').isDisabled());
  await item(calc).getByRole('alert').waitFor();
  await result.fill('0.4');
  await send(item(calc));
  await fits(phone);
  assert.deepEqual(submissions.map(p=>p.questionId).sort(),bank.map(q=>q.id));

  const teacher=await open('T001',1230,'interventions','教学干预'),message='请重新配对两组信息。';
  await button(teacher,'发起干预').click();
  await field(teacher,'干预对象').selectOption('S001');
  await field(teacher,'指定复测').selectOption(pairs.id);
  assert.match(await field(teacher,'指定复测').locator('option:checked').innerText(),/连线题/);
  await field(teacher,'干预消息').fill(message);
  await button(teacher,'发送干预').click();
  await seen(teacher,'发送干预已确认。');

  // The new bank version has the opposite key. It must not rewrite the
  // assigned snapshot, its baseline, the student's graph attempt or history.
  roster.revision++;
  const changed=roster.courses[0].questions.find(q=>q.id===pairs.id);
  Object.assign(changed,{question:'按新版规则配对。',version:2,correctAnswers:[0,1],point:'新版感知',explanation:'新版解析'});
  await replaceRoster(pool,roster);
  const laptop=await open('S001',1152,'quiz','自主测验');
  const updated=card(laptop,changed);
  await seen(updated,changed.question);
  assert.equal(await updated.locator('.rt-feedback').count(),0);
  await field(updated,'声音').selectOption('视觉');
  await field(updated,'图像').selectOption('听觉');
  await send(updated);

  await visit(phone,'学习收件箱');
  await phone.locator('.rt-intervention-list button').filter({hasText:message}).click();
  await button(phone,'确认收到').click();
  await button(phone,'完成学习').click();
  await seen(phone,pairs.question);
  assert.equal(await phone.getByText(pairs.explanation,{exact:false}).count(),0);
  await field(phone,'图像').selectOption('视觉');
  await field(phone,'声音').selectOption('听觉');
  await button(phone,'提交复测').click();
  await field(phone,'学习反馈').waitFor();
  await phone.getByText(/原答错误 · 复测正确/).waitFor();
  await phone.getByText(/复测作答.*声音 → 听觉；图像 → 视觉/).waitFor();
  assert.equal(await phone.getByText(changed.explanation,{exact:false}).count(),0);
  await fits(phone);
  assert.equal(submissions.length,9);
  assert.equal(submissions.at(-1).expectedAttemptRevision,1);
  for(const payload of submissions){
   assert.equal(payload.format,2);
   assert.equal(typeof payload.answer,'string');
   for(const key of ['selected','correct','expectedAnswer','isCorrect'])assert.equal(key in payload,false);
  }

  await visit(laptop,'作答历史');
  await seen(laptop,'回答错误');
  assert.equal(await laptop.locator('.rt-entry').count(),9);
  assert.equal(await card(laptop,pairs).count(),2);
  assert.equal(await card(laptop,pairs).filter({hasText:'指定复测'}).count(),1);
  await card(laptop,blanks).getByText(/春天；冬/).waitFor();
  await card(laptop,sort).getByText(/我的作答.*壹 → 贰 → 叁/).waitFor();
  assert.doesNotMatch(await laptop.locator('.rt-panel').innerText(),/\["/);
  await visit(teacher,'学情统计','作业统计');
  await teacher.getByText(/由错转对 1 份/).waitFor();
  assert.deepEqual(await teacher.locator('.rt-learning-totals strong').allTextContents(),['0','9','100%','0']);
  assert.equal(await teacher.locator('li[data-kind="retested"]').count(),1);
  const summary=await request('S001','/courses/'+courseId+'/study');
  assert.equal(summary.status,200);
  assert.equal(summary.data.quizAnswered,7);
  assert.equal(summary.data.average,null);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1400));
  throw error;
 }
});
