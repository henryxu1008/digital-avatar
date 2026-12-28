import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
import {openClassroom,teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const work=(page,user,status)=>page.locator('button.rt-item').filter({hasText:user}).filter({hasText:status});
const confirm=page=>page.once('dialog',dialog=>dialog.accept());
const visible=(page,text)=>page.getByText(text,{exact:true}).waitFor();
const noOverflow=async page=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
const refreshWork=async page=>{
 const response=page.waitForResponse(r=>/\/api\/teaching\/v1\/works\/\d+$/.test(r.url())&&r.status()===200);
 await button(page,'刷新').click();
 return (await response).json();
};

test('remote teaching across independent classrooms and devices, including lost replies, draft recovery and revocation',async t=>{
 const {origin,login,courseId,otherCourseId,pool}=await teachingTestServer(t);
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const errors=[];
 const pages=[];
 t.after(()=>browser.close());
 async function open(actor,width=1280){
  const context=await browser.newContext({viewport:{width,height:860}});
  await login(context,actor);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(9000);
  page.on('pageerror',error=>errors.push(error.message));
  await openClassroom(page,origin);
  return page;
 }
 try{
  const teacher=await open('T001'),student=await open('S001',375);
  assert.equal(await field(teacher,'当前教学班').inputValue(),String(courseId));
  await button(teacher,'布置作业').click();
  await field(teacher,'作业标题').fill('模型评价练习');
  await teacher.getByRole('checkbox',{name:/人工智能二班.*2026-1/}).check();
  await field(teacher,'第 1 题来源').selectOption({label:'题库 · 判断模型泛化能力应优先使用哪类数据？'});
  await button(teacher,'添加题目').click();
  await field(teacher,'第 2 题题目').fill('请解释过拟合');
  await field(teacher,'第 2 题参考答案').fill('仅教师可见的参考答案');
  await field(teacher,'第 2 题解析').fill('仅教师可见的解析');
  await field(teacher,'允许使用已公开答案的练习题').check();
  await button(teacher,'发布作业').click();
  await visible(teacher,'布置作业已确认。');
  await work(teacher,'S001','待提交').waitFor();
  assert.equal(await teacher.locator('button.rt-item').count(),2);
  await field(teacher,'当前教学班').selectOption(String(otherCourseId));
  await work(teacher,'S003','待提交').waitFor();
  assert.equal(await teacher.locator('button.rt-item').count(),1);
  await field(teacher,'当前教学班').selectOption(String(courseId));
  // A student who never refocuses the open page discovers the new work.
  await work(student,'S001','待提交').click({timeout:25000});
  await student.getByRole('radio',{name:'独立测试集'}).check();
  const answer=field(student,'第 2 题答案');
  await student.context().setOffline(true);
  await visible(student,'离线');
  await answer.fill('训练集表现优异，测试集表现欠佳。');
  await noOverflow(student);
  await student.context().setOffline(false);
  await visible(student,'已连接教学服务');
  await answer.waitFor();
  assert.equal(await answer.inputValue(),'训练集表现优异，测试集表现欠佳。');

  // Drop the first request before delivery. On retry allow the actual server
  // transaction to finish but lose its response. Only a GET can recover it.
  const writes=[],events=[];
  student.on('request',req=>{
   if(req.url().includes('/receipts/'))events.push('check:'+req.url().split('/').at(-1));
  });
  let committed;
  await student.route('**/api/teaching/v1/works/*/submissions',async route=>{
   const req=route.request(),id=req.headers()['idempotency-key'];
   events.push('post:'+id);
   writes.push({id,body:req.postData()});
   if(writes.length===2)committed=await route.fetch();
   await route.abort('failed');
  });
  await button(student,'提交作业').dblclick();
  await student.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.equal(writes.length,1);
  assert.match(writes[0].id,/^[0-9a-f-]{36}$/);
  await answer.fill('发送后追加的草稿');
  await student.reload();
  await visible(student,'暂未查到回执。可核对原内容后重试。');
  await button(student,'查看相关作业').click();
  await answer.waitFor();
  assert.equal(await answer.inputValue(),'发送后追加的草稿');
  confirm(student);
  await button(student,'按原内容重试').click();
  await student.getByText(/尚未确认，草稿已保留/).waitFor();
  assert.equal(committed.status(),200);
  assert.deepEqual(writes[1],writes[0]);
  assert.deepEqual(events,['post:','check:','check:','post:'].map(event=>event+writes[0].id));
  await student.reload();
  await visible(student,'提交作业已确认。已保留发送后的修改。');
  assert.equal(events.at(-1),'check:'+writes[0].id);
  assert.equal(writes.length,2);
  await work(student,'S001','待批阅').click();
  await student.getByText(/作答.*训练集表现优异/).waitFor();
  await student.getByText(/^本机草稿/).click();
  await student.getByText('查看草稿内容').click();
  await student.getByText(/答案2.*发送后追加的草稿/).waitFor();

  await button(teacher,'刷新').click();
  await work(teacher,'S001','待批阅').click();
  await teacher.getByText(/作答.*训练集表现优异/).waitFor();
  await field(teacher,'第 1 题得分').fill('50');
  await field(teacher,'第 2 题得分').fill('40');
  await field(teacher,'第 2 题评语').fill('还需说明原因');
  await field(teacher,'发布成绩时公开第 1 题参考答案和解析').check();
  await field(teacher,'总评').fill('请继续练习');
  const colleague=await open('T002');
  await work(colleague,'S001','待批阅').click();
  await field(colleague,'第 1 题得分').fill('50');
  await field(colleague,'第 2 题得分').fill('50');
  await field(colleague,'总评').fill('未提交的旧版总评');
  await button(teacher,'保存批阅').click();
  await visible(teacher,'保存批阅已确认。');
  await button(colleague,'保存批阅').click();
  await colleague.getByRole('alert').filter({hasText:'版本冲突'}).waitFor();
  await colleague.getByText('查看草稿内容').click();
  await colleague.getByText(/总评.*未提交的旧版总评/).waitFor();
  await colleague.getByText(/总评.*请继续练习/).waitFor();
  const before=await refreshWork(student);
  assert.equal(before.status,'待发布');
  for(const key of ['score','comment','gradedAt'])assert.equal(key in before,false);
  for(const q of before.items)for(const key of ['awarded','comment','releaseAnswer','referenceAnswer','explanation'])assert.equal(key in q,false);
  confirm(teacher);
  await button(teacher,'发布成绩').click();
  await visible(teacher,'发布成绩已确认。');
  const after=await refreshWork(student);
  assert.equal(after.score,90);
  assert.equal(after.items[0].referenceAnswer,'独立测试集');
  assert.equal('referenceAnswer' in after.items[1]||'explanation' in after.items[1],false);
  await visible(student,'总分 90 / 100');
  await student.getByText(/评语.*还需说明原因/).waitFor();
  await student.getByText(/解析.*独立测试集未用于模型训练/).waitFor();
  assert.equal(await student.getByText(/仅教师可见/).count(),0);
  await noOverflow(student);
  for(const [page,assigned] of [[teacher,2],[student,1]]){
   await button(page,'学情统计').click();
   await visible(page,'作业统计');
   assert.deepEqual(await page.locator('.rt-metrics strong').allTextContents(),['1 / '+assigned,assigned===1?'100%':'50%','1','90']);
   assert.equal(await page.locator('.rt-results .rt-item').count(),assigned);
   assert.equal(await page.locator('.rt-chart span').allTextContents().then(a=>a.join('')),'1');
   await noOverflow(page);
  }
  await login(student.context(),'S002');
  await button(student,'刷新').click();
  await work(student,'S002','待提交').click();
  assert.equal(await answer.inputValue(),'');
  assert.equal(await student.locator('.rt-drafts').count(),0);
  await student.unroute('**/api/teaching/v1/works/*/submissions');
  await student.getByRole('radio',{name:'训练集',exact:true}).check();
  await answer.fill('学生乙独立作答');
  await button(student,'提交作业').click();
  await visible(student,'提交作业已确认。');
  await button(colleague,'返回作业列表').click();
  await work(colleague,'S002','待批阅').click();
  await field(colleague,'第 1 题得分').fill('50');
  await field(colleague,'第 2 题得分').fill('50');
  await field(colleague,'总评').fill('调班前的个人草稿');
  let attempts=0;
  await colleague.route('**/api/teaching/v1/works/*/grades',route=>{attempts++;return route.abort('failed')});
  await button(colleague,'保存批阅').click();
  await colleague.getByText(/尚未确认，草稿已保留/).waitFor();
  const transfer=teachingSnapshot(2);
  transfer.classes[0].studentIds=['S001'];
  await replaceRoster(pool,transfer);
  confirm(colleague);
  await button(colleague,'按原内容重试').click();
  await work(colleague,'S001','已发布').waitFor();
  assert.equal(attempts,1,'withdrawn work is not retried when a receipt is absent');
  assert.equal(await button(colleague,'核对回执').count(),0);
  assert.doesNotMatch(await colleague.locator('body').textContent(),/学生乙|调班前的个人草稿/);

  // Revoke access with an existing draft and a still signed-in teacher.
  await button(colleague,'布置作业').click();
  await field(colleague,'作业标题').fill('已撤权课程的旧草稿');
  const snapshot=teachingSnapshot(3);
  snapshot.classes[0].teacherIds=['T001'];
  snapshot.courses[0].teacherIds=['T001'];
  await replaceRoster(pool,snapshot);
  await button(colleague,'学情统计').click();
  await visible(colleague,'暂无授权课程');
  assert.equal(await colleague.locator('.rt-drafts').count(),0);
  assert.equal(await button(colleague,'布置作业').count(),0);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1800));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});

test('a class deadline retry can use another authorized work after its original student transfers',async t=>{
 const {origin,login,request,courseId,pool}=await teachingTestServer(t,{port:4969});
 const {status,data}=await request('T001','/assignment-batches',{body:{title:'延期核对',
  targets:[{courseId,rosterVersion:1,bankVersion:1}],questions:[{type:'简答题',question:'课程小结',max:100}]}});
 assert.equal(status,200,JSON.stringify(data));
 const [{assignmentId}]=data.targets;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const context=await browser.newContext();
 await login(context,'T001');
 const page=await context.newPage();
 page.setDefaultTimeout(12000);
 await openClassroom(page,origin);
 await work(page,'S001','待提交').click();
 await visible(page,'延长本班截止时间');
 await page.getByText('延长本班截止时间',{exact:true}).click();
 const due=(new Date().getFullYear()+1)+'-09-01T18:00';
 await field(page,'新截止时间').fill(due);
 const writes=[];
 await page.route('**/api/teaching/v1/assignments/*/deadline',async route=>{
  const req=route.request();
  writes.push({id:req.headers()['idempotency-key'],body:req.postData(),url:req.url()});
  return writes.length===1?route.abort('failed'):route.continue();
 });
 await button(page,'确认延期').click();
 await page.getByText(/尚未确认，草稿已保留/).waitFor();
 const transfer=teachingSnapshot(2);
 transfer.classes[0].studentIds=['S002'];
 await replaceRoster(pool,transfer);
 await button(page,'核对回执').click();
 await work(page,'S002','待提交').click();
 await visible(page,'延长本班截止时间');
 assert.doesNotMatch(await page.locator('body').textContent(),/学生甲|S001/);
 // Editing the shared date before retry must preserve both the original
 // payload and the newer local input.
 await page.getByText('延长本班截止时间',{exact:true}).click();
 const later=due.replace('18:00','19:00');
 await field(page,'新截止时间').fill(later);
 await button(page,'核对回执').click();
 await page.getByText(/暂未查到回执/).waitFor();
 assert.equal(writes.length,1);
 confirm(page);
 await button(page,'按原内容重试').click();
 await visible(page,'延长截止时间已确认。已保留发送后的修改。');
 await page.getByText('本机草稿 · 延期 · 延期核对',{exact:true}).click();
 await page.getByText('查看草稿内容',{exact:true}).click();
 await page.getByText('新截止时间　'+later,{exact:true}).waitFor();
 assert.equal(writes.length,2);
 assert.deepEqual(writes[1],writes[0]);
 assert.ok(writes[0].url.endsWith('/assignments/'+assignmentId+'/deadline'));
 const result=await request('S002','/courses/'+courseId+'/works');
 assert.equal(result.data.items[0].assignmentRevision,2);
 assert.equal(result.data.items[0].dueAt,JSON.parse(writes[0].body).dueAt);
});
