import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const field=(root,name)=>root.getByLabel(name,{exact:true});
const node=(dialog,name)=>button(dialog.locator('svg'),name);
const ready=page=>page.getByRole('heading',{name:'作业列表',exact:true}).waitFor({timeout:30000});
async function openGraph(page){
 await button(page.getByRole('navigation'),'知识图谱').click();
 const dialog=page.getByRole('dialog',{name:'知识图谱',exact:true});
 await dialog.waitFor();
 return dialog;
}
async function addPoint(dialog,name,description){
 await button(dialog,'新增知识点').click();
 await field(dialog,'知识点名称').fill(name);
 await field(dialog,'知识点说明').fill(description);
 await button(dialog,'确定').click();
 await button(dialog,'编辑知识点 '+name).waitFor();
}
async function save(dialog){
 await button(dialog,'保存图谱').click();
 await button(dialog,'管理图谱').waitFor();
}

test('remote course graphs share edits and restored versions with students across devices and service restarts',async t=>{
 const {origin,login,request,courseId,otherCourseId,restart}=await teachingTestServer(t,{port:4967});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const pages=[],errors=[];
 const endpoint='/courses/'+courseId+'/knowledge-graph';
 const first='集合运算',second='条件概率',renamed='条件概率公式';
 async function read(sub,path=endpoint){
  const result=await request(sub,path);
  assert.equal(result.status,200,JSON.stringify(result.data));
  return result.data;
 }
 async function load(page){
  await page.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded'});
  await ready(page);
 }
 async function open(sub,width){
  const context=await browser.newContext({viewport:{width,height:844}});
  await login(context,sub);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  await load(page);
  return page;
 }
 async function checkStorage(){
  for(const page of pages)assert.equal(await page.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2')),null);
 }
 async function checkStudent(page,target,kind,revision){
  await page.reload({waitUntil:'domcontentloaded'});
  await ready(page);
  const graph=await openGraph(page);
  await button(graph,'先修与依赖').click();
  await node(graph,target).press('Enter');
  await graph.locator('.kg-order button').first().waitFor();
  assert.deepEqual(await graph.locator('.kg-order button').allTextContents(),[first,target]);
  assert.equal(await graph.locator('svg [data-relation="'+kind+'"]').count(),1);
  assert.equal(await node(graph,target===second?renamed:second).count(),0);
  assert.equal(await button(graph,'管理图谱').count(),0);
  assert.equal(await button(graph,'版本历史').count(),0);
  const current=await read('S001');
  assert.equal(current.model.revision,revision);
  assert.equal(current.canEdit,false);
 }
 try{
  const teacher=await open('T001',1440),student=await open('S001',390);
  assert.equal(await field(student,'当前教学班').locator('option').count(),1);
  assert.equal(await field(student,'当前教学班').inputValue(),String(courseId));
  const course=field(teacher,'当前教学班');
  await course.selectOption(String(courseId));
  let graph=await openGraph(teacher);
  await button(graph,'管理图谱').click();
  await addPoint(graph,first,'理解交集和并集。');
  await addPoint(graph,second,'已知事件发生时的概率。');
  await button(graph,'关系管理').click();
  await button(graph,'新增关系').click();
  await field(graph,'关系类型').selectOption({label:'先修'});
  await field(graph,'基础知识点').selectOption({label:first});
  await field(graph,'后续知识点').selectOption({label:second});
  await button(graph,'确定').click();
  await save(graph);
  const version1=(await read('T001')).model;
  assert.equal(version1.revision,1);
  await checkStudent(student,second,'先修',1);

  // The two teaching classes share their course name and group, but not their graph.
  await button(graph,'关闭知识图谱').click();
  await course.selectOption(String(otherCourseId));
  graph=await openGraph(teacher);
  await button(graph,'管理图谱').waitFor();
  assert.equal(await node(graph,first).count(),0);
  const other=await read('T001','/courses/'+otherCourseId+'/knowledge-graph');
  assert.deepEqual(other.model,{revision:0,entities:[],relations:[]});
  await button(graph,'关闭知识图谱').click();
  await course.selectOption(String(courseId));
  graph=await openGraph(teacher);
  await button(graph,'管理图谱').click();
  await button(graph,'编辑知识点 '+second).click();
  await field(graph,'知识点名称').fill(renamed);
  await button(graph,'确定').click();
  await button(graph,'关系管理').click();
  await button(graph,'编辑关系 '+first+' → '+renamed).click();
  await field(graph,'关系类型').selectOption({label:'依赖'});
  await button(graph,'确定').click();
  await save(graph);
  const version2=(await read('T001')).model;
  assert.equal(version2.revision,2);
  await checkStudent(student,renamed,'依赖',2);
  await checkStorage();

  // Suspend background refresh while the teaching service restarts on the same database.
  await Promise.all(pages.map(page=>page.goto('about:blank')));
  await restart();
  await Promise.all(pages.map(load));
  await course.selectOption(String(courseId));
  graph=await openGraph(teacher);
  await node(graph,renamed).waitFor();
  await button(graph,'版本历史').click();
  await button(teacher,'预览版本 1').click();
  await button(teacher,'恢复此版本').waitFor();
  await node(graph,second).waitFor();
  assert.deepEqual((await read('T001')).model,version2);
  let confirmation;
  teacher.once('dialog',dialog=>{
   confirmation=dialog.type();
   return dialog.accept();
  });
  const [restore]=await Promise.all([
   teacher.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes(endpoint)),
   button(teacher,'恢复此版本').click()
  ]);
  assert.equal(confirmation,'confirm');
  assert.ok(restore.ok(),await restore.text());
  const history=await read('T001',endpoint+'/versions?page=1&pageSize=20');
  assert.equal(history.total,3);
  assert.deepEqual(history.items.map(v=>v.revision).sort((a,b)=>a-b),[1,2,3]);
  assert.equal(history.items.find(v=>v.revision===3).restoredFrom,1);
  assert.deepEqual((await read('T001',endpoint+'/versions/2')).model,version2);
  assert.deepEqual((await read('T001')).model,{...version1,revision:3});
  await checkStudent(student,second,'先修',3);
  await button(graph,'管理图谱').click();
  await addPoint(graph,'甲的草稿','不应覆盖另一位教师的新版本。');
  const newer=await request('T002',endpoint,{body:{
   expectedRevision:3,entities:[...version1.entities,{id:'from-b',name:'乙的修改',description:''}],relations:version1.relations
  }});
  assert.equal(newer.status,200);
  await button(graph,'保存图谱').click();
  await graph.getByRole('alert').filter({hasText:/版本冲突|版本或关联试题已更新/}).waitFor();
  await button(graph,'编辑知识点 甲的草稿').waitFor();
  await load(teacher);
  graph=await openGraph(teacher);
  await graph.getByRole('link',{name:'下载草稿'}).waitFor();
  await node(graph,'乙的修改').waitFor();
  assert.equal(await node(graph,'甲的草稿').count(),0);
  teacher.once('dialog',d=>d.accept());
  await button(graph,'删除本机草稿').click();
  await button(graph,'管理图谱').click();
  await button(graph,'添加为知识点 过拟合').click();
  await field(graph,'知识点名称').fill('过拟合现象');
  await button(graph,'确定').click();
  // The database commits, but this browser never receives the POST response.
  await teacher.route('**'+endpoint,async route=>{
   if(route.request().method()!=='POST')return route.continue();
   const result=await route.fetch();
   assert.equal(result.status(),200);
   await route.abort('failed');
  });
  await button(graph,'保存图谱').click();
  await button(graph,'核对回执').waitFor();
  await teacher.unroute('**'+endpoint);
  await button(graph,'核对回执').click();
  await button(graph,'管理图谱').waitFor();
  assert.equal((await read('T001')).model.revision,5);
  assert.equal((await read('T002',endpoint+'/versions')).total,5);
  await student.evaluate(()=>window.dispatchEvent(new Event('focus')));
  const mobile=student.getByRole('dialog',{name:'知识图谱',exact:true});
  await node(mobile,'过拟合现象').waitFor();
  await node(mobile,'过拟合现象').press('Enter');
  await button(mobile,'针对性自测').click();
  await mobile.getByText('训练误差降低而验证误差持续升高，通常提示什么问题？',{exact:true}).waitFor();
  await checkStorage();
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1500));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
