import assert from 'node:assert/strict';
import test from 'node:test';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const visible=(page,text)=>page.getByText(text,{exact:true}).waitFor();
const fits=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'workspace must fit the viewport');
const title='跨端作业 · 模型验证';
const row=page=>page.locator('.assignment-table tr').filter({hasText:title});
const teacherRow=page=>row(page).filter({hasText:'S001'});

// Exercise the default entry in dev and campus builds. A standard production
// preview can opt into the same workspace without rebuilding the demo site.
const preview=process.argv.includes('--production')&&!process.argv.includes('--campus-build');
if(!process.argv.includes('--production'))process.env.VITE_TEACHING_MODE='campus';

async function campus(page,origin,role,root=false){
 const path='/'+role+'/assignments';
 await page.goto(origin+(root?'/':path)+(preview?'?teaching=campus':''),{waitUntil:'domcontentloaded'});
 await page.getByRole('heading',{name:'作业与测验',exact:true}).waitFor({timeout:30000});
 await page.waitForURL(url=>url.pathname===path);
}
async function teaching(page,origin){
 await page.goto(origin+'/teaching',{waitUntil:'domcontentloaded'});
 await page.getByRole('heading',{name:'作业列表',exact:true}).waitFor({timeout:30000});
}
async function detail(page,action){
 const [response]=await Promise.all([
  page.waitForResponse(r=>/\/api\/teaching\/v1\/works\/\d+$/.test(r.url())&&r.status()===200),
  action.click(),
 ]);
 const data=await response.json();
 assert.equal(data.title,title);
 assert.equal(data.studentId,'S001');
 return data;
}

// An unchanged final value alone cannot detect loading the demo project.
// Record reads as well as writes across full document navigations.
function watchDemo(){
 const store='digital-avatar-demo-v2',session='digital-avatar-session-v2';
 if(!(store in localStorage))localStorage.setItem(store,'demo-only');
 if(!(session in sessionStorage))sessionStorage.setItem(session,'S002');
 for(const method of ['getItem','setItem','removeItem','clear']){
  const original=Storage.prototype[method];
  Storage.prototype[method]=function(...args){
   if(method==='clear'||args[0]===store||args[0]===session)console.warn('demo access: '+method);
   return original.apply(this,args);
  };
 }
}

test('campus and teaching share grading, receipt recovery and release without opening the demo project',async t=>{
 const {origin,login,courseId,otherCourseId,pool}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const pages=[],errors=[];
 async function device(actor,width=1280){
  const context=await browser.newContext({viewport:{width,height:860}});
  if(actor)await login(context,actor);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultNavigationTimeout(60000);
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.text().startsWith('demo access:'))errors.push(actor+' '+m.text())});
  await page.addInitScript(watchDemo);
  return page;
 }
 try{
  const guest=await device();
  await guest.goto(origin+'/teacher/assignments'+(preview?'?teaching=campus':'?teaching=demo'));
  await button(guest,'重新连接').waitFor({timeout:30000});
  assert.equal(await guest.locator('.assignment-table').count(),0);
  const teacher=await device('T001');
  await teaching(teacher,origin);
  await button(teacher,'布置作业').click();
  await field(teacher,'作业标题').fill(title);
  await field(teacher,'第 1 题来源').selectOption({label:'题库 · 判断模型泛化能力应优先使用哪类数据？'});
  await button(teacher,'添加题目').click();
  await field(teacher,'第 2 题题目').fill('如何识别过拟合？');
  await field(teacher,'第 2 题参考答案').fill('仅教师可见的答案');
  await field(teacher,'第 2 题解析').fill('仅教师可见的解析');
  await field(teacher,'允许使用已公开答案的练习题').check();
  await button(teacher,'发布作业').click();
  await visible(teacher,'布置作业已确认。');

  const student=await device('S001',390);
  await campus(student,origin,'student',true);
  await button(row(student),'去作答').waitFor();
  await fits(student);
  await student.getByRole('link',{name:'远程教学',exact:true}).waitFor();
  assert.equal(await row(student).count(),1);
  const initial=await detail(student,button(row(student),'去作答'));
  assert.equal(initial.courseId,courseId);
  await student.getByRole('radio',{name:'独立测试集',exact:true}).check();
  await fits(student);
  await field(student,'第 2 题答案').fill('验证误差升高。');
  await button(student,'提交作业').click();
  await visible(student,'提交作业已确认。');

  await campus(teacher,origin,'teacher',true);
  const submitted=await detail(teacher,button(teacherRow(teacher),'教师批阅'));
  assert.equal(submitted.id,initial.id);
  assert.equal(submitted.items[1].answer,'验证误差升高。');
  await field(teacher,'第 1 题得分').fill('50');
  await field(teacher,'第 2 题得分').fill('36.5');
  await field(teacher,'第 2 题评语').fill('补充训练误差的变化');
  await field(teacher,'发布成绩时公开第 1 题参考答案和解析').check();
  await field(teacher,'总评').fill('已核对验证方法');
  await visible(teacher,'总分 86.5 / 100');

  // A second device loses its connection before sending a competing grade.
  // Revoke the teacher while checking the receipt, then restore the same
  // assignment without reloading, clearing storage or creating a new login.
  const rival=await device('T002');
  await teaching(rival,origin);
  await detail(rival,rival.locator('button.rt-item').filter({hasText:'S001'}));
  await field(rival,'第 1 题得分').fill('50');
  await field(rival,'第 2 题得分').fill('50');
  await field(rival,'总评').fill('另一台设备未送达的批阅');
  const rivalWrites=[];
  await rival.route('**/api/teaching/v1/works/*/grades',async route=>{
   rivalWrites.push(route.request().headers()['idempotency-key']);
   await route.abort('failed');
  });
  await button(rival,'保存批阅').click();
  await rival.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.equal(rivalWrites.length,1);
  const withdrawn=teachingSnapshot(2);
  withdrawn.classes[0].teacherIds=['T001'];
  withdrawn.courses[0].teacherIds=['T001'];
  await rival.route('**/api/teaching/v1/receipts/*',async route=>{
   await replaceRoster(pool,withdrawn);
   await route.continue();
  },{times:1});
  await button(rival,'核对回执').click();
  await visible(rival,'暂无授权课程');
  assert.equal(await rival.locator('.rt-drafts').count(),0);
  assert.doesNotMatch(await rival.locator('body').textContent(),/学生甲|另一台设备未送达的批阅/);
  await replaceRoster(pool,teachingSnapshot(3));
  await button(rival,'刷新').click();
  await visible(rival,'暂未查到回执。可核对原内容后重试。');
  await button(rival,'查看相关作业').click();
  await visible(rival,'总分 100 / 100');
  assert.equal(await rival.getByRole('textbox',{name:'总评'}).inputValue(),'另一台设备未送达的批阅');
  await rival.getByText('保存批阅 · 请求编号 '+rivalWrites[0],{exact:true}).waitFor();

  // Lose only the response after the real transaction. Reopening the other
  // entry on this same device must resolve the journal by its original key.
  const writes=[];
  await teacher.route('**/api/teaching/v1/works/*/grades',async route=>{
   const saved=await route.fetch();
   writes.push({key:route.request().headers()['idempotency-key'],status:saved.status()});
   await route.abort('failed');
  });
  await button(teacher,'保存批阅').click();
  await teacher.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.equal(writes[0].status,200);
  const [receipt]=await Promise.all([
   teacher.waitForResponse(r=>r.url().endsWith('/receipts/'+writes[0].key)&&r.status()===200),
   teaching(teacher,origin),
  ]);
  assert.equal((await receipt.json()).kind,'grade');
  await visible(teacher,'保存批阅已确认。');
  assert.equal(writes.length,1);

  // The other teacher has already saved this revision. Keep the local
  // draft for comparison but do not offer or send the stale marks again.
  rival.once('dialog',dialog=>dialog.accept());
  await button(rival,'按原内容重试').click();
  await rival.getByRole('alert').filter({hasText:'版本冲突'}).waitFor();
  await visible(rival,'总分 86.5 / 100');
  await rival.getByText('查看草稿内容').click();
  await rival.getByText(/总评.*另一台设备未送达的批阅/).waitFor();
  assert.equal(rivalWrites.length,1);
  assert.equal(await button(rival,'按原内容重试').count(),0);

  const [list]=await Promise.all([
   student.waitForResponse(r=>new URL(r.url()).pathname==='/api/teaching/v1/courses/'+courseId+'/works'&&r.status()===200),
   campus(student,origin,'student'),
  ]);
  const {items}=await list.json();
  assert.equal(items.length,1);
  assert.equal(items[0].id,initial.id);
  assert.equal('score' in items[0],false);
  const before=await detail(student,button(row(student),'查看提交'));
  assert.equal(before.id,initial.id);
  assert.equal(before.status,'待发布');
  for(const key of ['score','comment','gradedAt'])assert.equal(key in before,false);
  for(const item of before.items)for(const key of ['awarded','comment','releaseAnswer','referenceAnswer','explanation']){
   assert.equal(key in item,false);
  }
  await student.getByRole('heading',{name:title,exact:true}).waitFor();
  assert.doesNotMatch(await student.locator('body').innerText(),/86\.5|补充训练误差|已核对验证方法|仅教师可见/);

  const publisher=await device('T002');
  await campus(publisher,origin,'teacher');
  const graded=await detail(publisher,button(teacherRow(publisher),'查看详情'));
  assert.equal(graded.id,initial.id);
  assert.equal(graded.score,86.5);
  await visible(publisher,'总分 86.5 / 100');
  const publications=[];
  await publisher.route('**/api/teaching/v1/works/*/publication',async route=>{
   const saved=await route.fetch();
   publications.push({key:route.request().headers()['idempotency-key'],status:saved.status()});
   await route.abort('failed');
  });
  publisher.once('dialog',dialog=>dialog.accept());
  await button(publisher,'发布成绩').click();
  await publisher.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.equal(publications[0].status,200);
  assert.notEqual(publications[0].key,writes[0].key);
  await publisher.reload();
  await visible(publisher,'发布成绩已确认。');
  assert.equal(publications.length,1);

  await teaching(student,origin);
  const released=await detail(student,student.locator('button.rt-item').filter({hasText:title}).filter({hasText:'已发布'}));
  assert.equal(released.score,86.5);
  assert.equal(released.items[0].referenceAnswer,'独立测试集');
  assert.equal('referenceAnswer' in released.items[1]||'explanation' in released.items[1],false);
  const fresh=await device('S001',390);
  await campus(fresh,origin,'student');
  await button(row(fresh),'查看成绩').click();
  await visible(fresh,'总分 86.5 / 100');
  await fresh.getByText(/评语.*补充训练误差的变化/).waitFor();
  await fresh.getByText(/解析.*独立测试集未用于模型训练/).waitFor();
  assert.equal(await fresh.getByText(/仅教师可见/).count(),0);
  await fits(fresh);
  const {rows}=await pool.query('SELECT teacher_id,published_by,score_units,revision FROM teaching.works WHERE id=$1',[initial.id]);
  assert.deepEqual(rows,[{teacher_id:'T001',published_by:'T002',score_units:8650,revision:4}]);

  // Reverse the path on a second paper. A teacher can resume unsent marks
  // through the other entry on this browser. A second device sees only the
  // committed result, including a real zero rather than an absent score.
  const second=await device('S002');
  await teaching(second,origin);
  await second.locator('button.rt-item').filter({hasText:'S002'}).click();
  await second.getByRole('radio',{name:'训练集',exact:true}).check();
  await field(second,'第 2 题答案').fill('没有核对验证集。');
  await button(second,'提交作业').click();
  await visible(second,'提交作业已确认。');
  await campus(publisher,origin,'teacher');
  const other=page=>row(page).filter({hasText:'S002'});
  await button(other(publisher),'教师批阅').click();
  await field(publisher,'第 1 题得分').fill('0');
  await field(publisher,'第 1 题评语').fill('请区分测试与训练。');
  await publisher.getByRole('link',{name:'远程教学',exact:true}).click();
  await publisher.locator('button.rt-item').filter({hasText:'S002'}).click();
  await field(publisher,'第 1 题评语').waitFor();
  assert.equal(await field(publisher,'第 1 题评语').inputValue(),'请区分测试与训练。');
  await field(publisher,'第 2 题得分').fill('0');
  await field(publisher,'第 2 题评语').fill('请补充判定依据。');
  await button(publisher,'保存批阅').click();
  await visible(publisher,'保存批阅已确认。');
  await teacher.getByRole('link',{name:'返回工作台',exact:true}).click();
  await button(other(teacher),'查看详情').click();
  await visible(teacher,'总分 0 / 100');
  teacher.once('dialog',dialog=>dialog.accept());
  await button(teacher,'发布成绩').click();
  await visible(teacher,'发布成绩已确认。');

  await field(teacher,'当前教学班').selectOption(String(otherCourseId));
  await visible(teacher,'暂无符合条件的任务');
  await teacher.getByRole('link',{name:'远程教学',exact:true}).click();
  await visible(teacher,'暂无作业');
  assert.equal(await field(teacher,'当前教学班').inputValue(),String(otherCourseId));
  await teacher.getByRole('link',{name:'返回工作台',exact:true}).click();
  await visible(teacher,'暂无符合条件的任务');
  assert.equal(await field(teacher,'当前教学班').inputValue(),String(otherCourseId));

  // Re-authenticate the same tab as a different student. A delayed /me
  // response must not expose the previous student's scores while checking.
  await login(fresh.context(),'S002');
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  await fresh.route('**/api/teaching/v1/me',async route=>{await hold;await route.continue()});
  const checking=fresh.waitForRequest(req=>req.url().endsWith('/teaching/v1/me'));
  await fresh.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await checking;
  await visible(fresh,'正在确认校园身份…');
  assert.doesNotMatch(await fresh.locator('body').innerText(),/86\.5|补充训练误差/);
  release();
  await button(row(fresh),'查看成绩').click();
  await visible(fresh,'总分 0 / 100');
  assert.doesNotMatch(await fresh.locator('body').innerText(),/86\.5|补充训练误差|已核对验证方法|独立测试集未用于/);
  await fits(fresh);
  for(const page of pages){
   const state=await page.evaluate(async()=>({
    project:localStorage['digital-avatar-demo-v2'],account:sessionStorage['digital-avatar-session-v2'],
    opened:(await indexedDB.databases()).some(db=>db.name==='digital-avatar-learning-v1'),
   }));
   assert.deepEqual(state,{project:'demo-only',account:'S002',opened:false});
  }
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1400));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
