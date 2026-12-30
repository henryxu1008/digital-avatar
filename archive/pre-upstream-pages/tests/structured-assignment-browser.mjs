import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {createServer} from 'node:net';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const field=(root,name)=>root.getByLabel(name,{exact:true});
const fits=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
const title='期末综合测验';
const types=['单选题','多选题','判断题','填空题','简答题','论述题','案例分析题','材料分析题','排序题','连线题','计算题','其他'];
const bank={id:'scope-review',version:1,enabled:true,type:'简答题',question:'题库中的样本选择',
 point:'抽样',answer:'教师参考要点',explanation:'仅供教师核对',assignmentEnabled:true,selfTestEnabled:false};

async function readPaper(page,action){
 const [response]=await Promise.all([
  page.waitForResponse(r=>/\/api\/teaching\/v1\/works\/\d+$/.test(new URL(r.url()).pathname)&&r.ok()),
  action.click(),
 ]);
 const work=await response.json();
 assert.equal(work.title,title);
 assert.equal(work.kind,'测验');
 assert.equal(work.paperVersion,2);
 return work;
}
function privateUntilPublished(work){
 for(const item of work.items){
  for(const key of ['blankAnswers','tolerance','referenceAnswer','explanation','releaseAnswer','awarded','comment'])
   assert.equal(key in item,false,key);
 }
 assert.equal('score' in work,false);
}
async function send(page,label,path){
 const [response]=await Promise.all([
  page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(path)),
  button(page,label).click(),
 ]);
 assert.equal(response.status(),200,await response.text());
 return response.request().postDataJSON();
}

async function classroom(t,checkCollision=false){
 // Reproduce a different process binding the selected port before Vite.
 const occupied=checkCollision&&!process.argv.includes('--production')?createServer():null;
 if(occupied){
  occupied.listen(0,'127.0.0.1');
  await once(occupied,'listening');
  t.after(()=>occupied.close());
 }
 const port=occupied?.address().port??await getPort({host:'127.0.0.1'});
 const {origin,login,pool,request,env}=await teachingTestServer(t,{port});
 if(occupied)assert.notEqual(new URL(origin).port,String(port));
 assert.equal(env.PLATFORM_ORIGIN,origin);
 const snapshot=teachingSnapshot(2);
 snapshot.classes[0].studentIds=['S001'];
 snapshot.courses[0].questions.push({...bank});
 await replaceRoster(pool,snapshot);
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[];
 async function open(actor,campus=false){
  const context=await browser.newContext({viewport:{width:actor==='S001'?375:1280,height:860}});
  await login(context,actor);
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>errors.push(error.message));
  const role=actor==='S001'?'student':'teacher';
  await page.goto(origin+(campus?'/'+role+'/assignments?teaching=campus':'/teaching'),{waitUntil:'domcontentloaded',timeout:60000});
  await page.getByRole('heading',{name:campus?'作业与测验':'作业列表',exact:true}).waitFor({timeout:30000});
  return page;
 }
 t.after(()=>assert.deepEqual(errors,[]));
 return {open,pool,request,snapshot};
}

test('formal quiz: author all types, resume partial answers, grade and release only selected feedback',async t=>{
 const {open,pool,request,snapshot}=await classroom(t,true);
 const teacher=await open('T001',true);
 await button(teacher,'布置作业').click();
 await field(teacher,'任务类型').selectOption('测验');
 await field(teacher,'测验标题').fill(title);
 await teacher.getByText(/校方题库只读/).waitFor();
 assert.equal(await field(teacher,'第 1 题来源').locator('[value="bank:p1"]').count(),0);
 for(const [index,type] of types.entries()){
  if(index)await button(teacher,'添加题目').click();
  const prefix='第 '+(index+1)+' 题',input=label=>field(teacher,prefix+label);
  await input('题型').selectOption(type);
  await input('题目').fill('请完成'+type);
  if(type==='单选题'||type==='多选题')await input('选项（每行一项）').fill('训练集\n测试集\n验证集');
  if(type==='填空题'){
   await input('空数').selectOption('2');
   await input('第 1 空参考答案').fill('样本\n教师备选答案');
   await input('第 2 空参考答案').fill('特征');
   await input('解析').fill('两者含义不同');
  }
  if(type==='材料分析题')await input('材料正文').fill('材料正文第一段。\n第二段。');
  if(type==='排序题')await input('排序项（按正确顺序，每行一项）').fill('采样\n训练\n评估');
  if(type==='连线题'){
   await input('左项 1').fill('图像');
   await input('左项 2').fill('声音');
   await input('右项 1').fill('视觉');
   await input('右项 2').fill('视觉');
  }
  if(type==='计算题'){
   await input('参考答案').fill('0.75');
   await input('绝对容差（可选）').fill('0.01');
  }
 }
 await button(teacher,'添加题目').click();
 await field(teacher,'第 13 题来源').selectOption('bank:'+bank.id);
 await button(teacher,'发布测验').click();
 await teacher.getByRole('alert').filter({hasText:'第 10 题请填满每一对连线'}).waitFor();
 await field(teacher,'第 10 题右项 2').fill('听觉');
 const batch=await send(teacher,'发布测验','/assignment-batches');
 await teacher.getByText('布置测验已确认。',{exact:true}).waitFor();
 assert.equal(batch.paperVersion,2);
 assert.equal(batch.kind,'测验');
 assert.deepEqual(batch.questions[3].blankAnswers,[['样本','教师备选答案'],['特征']]);
 assert.deepEqual(batch.questions[12].sourceQuestion,{id:bank.id,version:bank.version});

 // Retire the bank source. The paper and its answer key are immutable.
 snapshot.revision++;
 snapshot.courses[0].questions.at(-1).enabled=false;
 await replaceRoster(pool,snapshot);
 const student=await open('S001',true);
 const start=()=>readPaper(student,button(student,'去作答'));
 const initial=await start();
 assert.deepEqual(initial.items.map(q=>q.type),[...types,bank.type]);
 privateUntilPublished(initial);
 const legacy=await request('S001','/works/'+initial.id);
 assert.equal(legacy.status,409);
 assert.match(legacy.data.error,/升级/);
 await student.getByText(/材料正文第一段/).waitFor();
 await fits(student);
 const item=n=>student.locator('form fieldset').nth(n-1);
 await field(item(1),'训练集').check();
 await field(item(2),'验证集').check();
 await field(item(2),'训练集').check();
 await field(item(3),'正确').check();
 await field(student,'第 4 题第 2 空答案').fill('属性');
 await field(student,'标记第 4 题，稍后复查').check();
 const [a,b,c]=initial.items[8].options;
 await button(item(9),'下移').first().click();
 await field(item(10),'图像').selectOption('视觉');
 assert.equal(await field(item(10),'声音').locator('option[value="视觉"]').isDisabled(),true);
 await button(student,'返回作业列表').click();
 await student.reload({waitUntil:'domcontentloaded'});
 await start();
 assert.equal(await field(student,'标记第 4 题，稍后复查').isChecked(),true);
 assert.equal(await field(student,'第 4 题第 2 空答案').inputValue(),'属性');
 assert.equal(await field(item(10),'图像').inputValue(),'视觉');
 await field(student,'第 4 题第 1 空答案').fill('记录');
 await field(item(10),'声音').selectOption('听觉');
 for(const i of [5,6,7,8,11,12,13])await field(student,'第 '+i+' 题答案').fill(i===11?'计算步骤：3 ÷ 4 = 0.75':'作答 '+i);
 await student.getByText('已作答 13 / 13 题',{exact:true}).waitFor();
 const submission=await send(student,'提交测验','/submissions');
 await student.getByText('提交答卷已确认。',{exact:true}).waitFor();
 assert.equal(submission.paperVersion,2);
 const answer=n=>submission.answers[initial.items[n-1].id];
 assert.deepEqual(JSON.parse(answer(2)),['验证集','训练集']);
 assert.deepEqual(JSON.parse(answer(4)),['记录','属性']);
 assert.deepEqual(JSON.parse(answer(9)),[b,a,c]);
 assert.deepEqual(JSON.parse(answer(10)),['视觉','听觉']);
 assert.equal(answer(11),'计算步骤：3 ÷ 4 = 0.75');

 const grader=await open('T002');
 const details=await readPaper(grader,grader.locator('button.rt-item').filter({hasText:title}));
 await grader.getByText(/作答.*图像 → 视觉；声音 → 听觉/).waitFor();
 await grader.getByText(/作答.*记录；属性/).waitFor();
 await grader.getByText(/参考答案.*教师参考要点/).waitFor();
 await grader.getByText(/样本 \/ 教师备选答案/).waitFor();
 await grader.getByText(/绝对容差.*0\.01/).waitFor();
 for(const [index,q] of details.items.entries()){
  await field(grader,'第 '+(index+1)+' 题得分').fill(String(index===3?q.max-1:q.max));
 }
 await field(grader,'第 4 题评语').fill('请区分记录和样本');
 await field(grader,'发布成绩时公开第 4 题参考答案和解析').check();
 await send(grader,'保存批阅','/grades');
 const waiting=await open('S001',true);
 const graded=await readPaper(waiting,button(waiting,'查看提交'));
 assert.equal(graded.status,'待发布');
 privateUntilPublished(graded);
 const publisher=await open('T001',true);
 await readPaper(publisher,button(publisher,'查看详情'));
 publisher.once('dialog',dialog=>dialog.accept());
 await send(publisher,'发布成绩','/publication');
 const fresh=await open('S001');
 const result=await readPaper(fresh,fresh.locator('button.rt-item').filter({hasText:title}));
 assert.equal(result.score,99);
 assert.equal(result.items[3].referenceAnswer,'样本；特征');
 assert.equal(result.items[3].explanation,'两者含义不同');
 for(const [index,q] of result.items.entries()){
  assert.equal('blankAnswers' in q||'tolerance' in q,false);
  if(index!==3)assert.equal('referenceAnswer' in q||'explanation' in q,false);
 }
 await fresh.getByText(/评语.*请区分记录和样本/).waitFor();
 await fresh.getByText(/参考答案.*样本；特征/).waitFor();
 assert.doesNotMatch(await fresh.locator('body').innerText(),/教师参考要点|教师备选答案|绝对容差/);
 await fits(fresh);
});

test('assignment version follows the bank source while a 20-option legacy paper retains its answer format',async t=>{
 const {open,request}=await classroom(t);
 const teacher=await open('T001');
 await button(teacher,'布置作业').click();
 await field(teacher,'作业标题').fill('新题库引用');
 await field(teacher,'第 1 题来源').selectOption('bank:'+bank.id);
 const batch=await send(teacher,'发布作业','/assignment-batches');
 await teacher.getByText('布置作业已确认。',{exact:true}).waitFor();
 assert.equal(batch.paperVersion,2);
 assert.equal(batch.kind,'作业');
 const options=Array.from({length:20},(_,i)=>'旧卷选项 '+(i+1));
 const legacy=await request('T001','/assignment-batches',{body:{
  targets:batch.targets,title:'旧卷兼容',questions:[
   {type:'单选题',question:'旧版单选',options,max:40,referenceAnswer:'仅教师可见'},
   {type:'多选题',question:'旧版多选',options,max:30},
   {type:'填空题',question:'旧版填空',max:30,referenceAnswer:'仅教师可见'},
  ],
 }});
 assert.equal(legacy.status,200);
 const student=await open('S001');
 await student.locator('button.rt-item').filter({hasText:'旧卷兼容'}).click();
 const single=student.getByRole('radio');
 await single.last().waitFor();
 assert.equal(await single.count(),20);
 await single.last().check();
 const many=student.locator('fieldset').nth(1).getByRole('checkbox',{name:/旧卷选项/});
 assert.equal(await many.count(),20);
 await many.last().check();
 await many.first().check();
 await field(student,'第 3 题答案').fill('保留原来的纯文本');
 assert.doesNotMatch(await student.locator('body').innerText(),/仅教师可见/);
 const submission=await send(student,'提交作业','/submissions');
 await student.getByText('提交作业已确认。',{exact:true}).waitFor();
 assert.equal('paperVersion' in submission,false);
 assert.deepEqual(Object.values(submission.answers),[options[19],JSON.stringify([options[19],options[0]]),'保留原来的纯文本']);
});
