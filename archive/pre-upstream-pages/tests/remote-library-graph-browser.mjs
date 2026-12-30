import test from 'node:test';
import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const field=(root,name)=>root.getByLabel(name,{exact:true});
const dialog=(page,name)=>page.getByRole('dialog',{name,exact:true});
const graph=page=>dialog(page,'知识图谱');
const node=(page,name)=>button(graph(page).locator('svg'),name);
const personal='我的概率笔记',official='统计学基础';
const privatePoints=['随机事件','条件概率'],officialPoints=['算术平均数','样本方差'];

async function catalog(page,manage=false){
 const title=manage?'知识库治理':'知识库';
 await button(page,title).click();
 const list=dialog(page,title);
 await list.waitFor();
 return list;
}
async function create(page,name,title,body,manage=false){
 const list=await catalog(page,manage);
 await button(list,'新建知识库').click();
 await field(page,'知识库名称').fill(name);
 await field(page,'简介').fill(name+'的学习资料与知识点。');
 if(manage){
  assert.equal(await field(page,'可见范围').inputValue(),'internal');
  assert.ok(await field(page,'启用知识库').isChecked());
 }
 await button(page,'添加资料').click();
 await field(page,'资料标题').fill(title);
 await field(page,'资料正文').fill(body);
 await field(page,'启用资料').check();
 await button(page,'保存知识库').click();
 await node(page,title).press('Enter');
 await graph(page).getByText(body,{exact:true}).waitFor();
}
async function link(page,points,kind,edit=false){
 const view=graph(page);
 await button(view,'管理图谱').click();
 if(!edit)for(const name of points){
  await button(view,'新增知识点').click();
  await field(view,'知识点名称').fill(name);
  await field(view,'知识点说明').fill('理解'+name+'的含义。');
  await button(view,'确定').click();
 }
 await button(view,'关系管理').click();
 await button(view,edit?'编辑关系 '+points.join(' → '):'新增关系').click();
 await field(view,'关系类型').selectOption({label:kind});
 if(!edit){
  await field(view,'基础知识点').selectOption({label:points[0]});
  await field(view,'后续知识点').selectOption({label:points[1]});
 }
 await button(view,'确定').click();
 await button(view,'保存图谱').click();
 await button(view,'管理图谱').waitFor();
}
async function path(page,points,kind){
 const view=graph(page);
 await button(view,'先修与依赖').click();
 await node(page,points[1]).press('Enter');
 await view.locator('.kg-order button').first().waitFor();
 assert.deepEqual(await view.locator('.kg-order button').allTextContents(),points);
 assert.equal(await view.locator('svg [data-relation="'+kind+'"]').count(),1);
}
async function publicView(page,kind){
 const list=await catalog(page);
 await button(list,'官方知识库').click();
 await button(list,'查看图谱 '+official).waitFor();
 assert.equal(await button(list,'编辑知识库 '+official).count(),0);
 assert.equal(await button(list,'新建知识库').count(),0);
 await button(list,'查看图谱 '+official).click();
 await path(page,officialPoints,kind);
 assert.equal(await button(graph(page),'管理图谱').count(),0);
 assert.equal(await button(graph(page),'版本历史').count(),0);
 assert.equal(await node(page,privatePoints[0]).count(),0);
}

test('remote personal graphs sync only for their owner and official versions require publication',async t=>{
 // Reuse the fixture's administrator account with knowledge governance as its only permission.
 const {origin,login,restart}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'}),experiments:true});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const pages=[],errors=[],confirmations=[];
 async function load(page){
  await page.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded'});
 }
 async function open(sub,width=1360,overrides={}){
  const context=await browser.newContext({viewport:{width,height:860}});
  await login(context,sub,overrides);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  await load(page);
  return page;
 }
 try{
  const laptop=await open('S001'),phone=await open('S001',390),teacher=await open('T001');
  const manager=await open('A001',1360,{courseIds:[],permissions:['knowledge:manage']});
  manager.on('dialog',d=>{
   confirmations.push(d.type());
   return d.accept();
  });
  await create(laptop,personal,'概率讲义（第一节）','从抛硬币的例子理解随机事件。');
  await link(laptop,privatePoints,'先修');
  await button(graph(laptop),'管理图谱').click();
  await button(graph(laptop),'新增知识点').click();
  await field(graph(laptop),'知识点名称').fill('待核对的旧稿');
  await button(graph(laptop),'确定').click();
  const mobileList=await catalog(phone);
  await button(mobileList,'查看图谱 '+personal).click();
  await path(phone,privatePoints,'先修');
  await link(phone,privatePoints,'依赖',true);
  // Refocusing the editor must preserve its original base revision.
  await laptop.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await graph(laptop).getByRole('link',{name:'下载图谱草稿'}).waitFor();
  assert.ok(await button(graph(laptop),'保存图谱').isDisabled());
  laptop.once('dialog',d=>d.accept());
  await button(graph(laptop),'退出编辑').click();
  await path(laptop,privatePoints,'依赖');
  assert.equal(await node(laptop,'待核对的旧稿').count(),0);
  await button(graph(laptop),'关闭知识图谱').click();

  await create(manager,official,'描述统计（第二节）','如何用方差衡量观测值的离散程度。',true);
  assert.equal(await field(manager,'当前教学班').count(),0);
  await link(manager,officialPoints,'依赖');
  const isolated=await catalog(teacher);
  await isolated.getByText('暂无个人知识库',{exact:true}).waitFor();
  assert.equal(await button(isolated,'查看图谱 '+personal).count(),0);
  await button(isolated,'官方知识库').click();
  await isolated.getByText('暂无公开的官方知识库',{exact:true}).waitFor();
  assert.equal(await button(isolated,'查看图谱 '+official).count(),0);
  assert.equal(await button(teacher,'知识库治理').count(),0);

  // Creation and graph edits stayed internal. Version 3 is the first public revision.
  await button(graph(manager),'知识库列表').click();
  await button(manager,'编辑知识库 '+official).click();
  await field(manager,'可见范围').selectOption('public');
  await button(manager,'保存知识库').click();
  await button(graph(manager),'管理图谱').waitFor();
  assert.deepEqual(confirmations,['confirm']);
  await publicView(laptop,'依赖');
  await link(manager,officialPoints,'先修',true);
  assert.deepEqual(confirmations,['confirm','confirm']);
  await load(teacher);
  await publicView(teacher,'先修');

  // A restored public snapshot must become a new internal version before it can be published again.
  await button(graph(manager),'版本历史').click();
  await button(graph(manager),'预览版本 4').waitFor();
  await button(graph(manager),'预览版本 3').click();
  await path(manager,officialPoints,'依赖');
  await button(graph(manager),'恢复此版本').click();
  await button(graph(manager),'管理图谱').waitFor();
  assert.deepEqual(confirmations,['confirm','confirm','confirm']);
  await teacher.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await dialog(teacher,'知识库').getByText('暂无公开的官方知识库',{exact:true}).waitFor();
  assert.equal(await graph(teacher).count(),0);
  assert.ok(!(await teacher.locator('body').innerText()).includes(officialPoints[0]));
  await button(graph(manager),'版本历史').click();
  for(const revision of [5,4,3,2,1])await button(graph(manager),'预览版本 '+revision).waitFor();
  await button(graph(manager),'返回当前图谱').click();
  await path(manager,officialPoints,'依赖');
  await button(graph(manager),'知识库列表').click();
  await button(manager,'编辑知识库 '+official).click();
  assert.equal(await field(manager,'可见范围').inputValue(),'internal');

  await Promise.all(pages.map(page=>page.goto('about:blank')));
  await restart();
  await Promise.all(pages.map(load));
  const after=await catalog(phone);
  await button(after,'官方知识库').click();
  await after.getByText('暂无公开的官方知识库',{exact:true}).waitFor();
  assert.equal(await button(after,'查看图谱 '+official).count(),0);
  await button(after,'个人知识库').click();
  await button(after,'查看图谱 '+personal).click();
  await path(phone,privatePoints,'依赖');
  await button(await catalog(manager,true),'查看图谱 '+official).click();
  await path(manager,officialPoints,'依赖');
  // The server commits, but this device loses its response.
  await button(graph(phone),'管理图谱').click();
  await button(graph(phone),'新增知识点').click();
  await field(graph(phone),'知识点名称').fill('贝叶斯公式');
  await button(graph(phone),'确定').click();
  const writes='**/api/teaching/v1/library-graphs/*';
  await phone.route(writes,async route=>{
   if(route.request().method()!=='POST')return route.continue();
   const response=await route.fetch();
   assert.equal(response.status(),200);
   await route.abort('failed');
  });
  await button(graph(phone),'保存图谱').click();
  await button(graph(phone),'核对回执').waitFor();
  await phone.unroute(writes);
  await button(graph(phone),'核对回执').click();
  await node(phone,'贝叶斯公式').waitFor();
  await button(graph(phone),'版本历史').click();
  await button(graph(phone),'预览版本 4').waitFor();
  assert.equal(await button(graph(phone),'预览版本 5').count(),0);

  // Keep the target first in the file so the study order must follow the edge, not array order.
  for(const [page,scope,kind] of [[laptop,'personal','先修'],[manager,'official','依赖']]){
   const manage=scope==='official',name=manage?'导入的官方图谱':'导入的个人图谱';
   const points=['向量运算','矩阵乘法'];
   const file=source=>({
    name:source+'.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({
     scope:source,entities:[
      {id:'advanced',name:points[1],description:'矩阵的行列相乘。'},
      {id:'basic',name:points[0],description:'掌握向量的点积。'}
     ],relations:[{id:'edge',source:'basic',target:'advanced',relation:kind}]
    }))
   });
   await load(page);
   const list=await catalog(page,manage);
   await button(list,'新建知识库').click();
   await field(list,'知识库名称').fill(name);
   if(manage)await field(list,'可见范围').selectOption('public');
   const submissions=[];
   const observe=request=>{
    if(request.method()==='POST'&&new URL(request.url()).pathname.startsWith('/api/teaching/v1/library-graphs'))submissions.push(request);
   };
   page.on('request',observe);
   const summary=list.getByText('从本机导入图谱（可选）',{exact:true});
   const input=field(list,'导入图谱');
   await summary.click();
   await input.setInputFiles(file(manage?'personal':'official'));
   await list.getByText('请选择与当前知识库类型一致的图谱文件。',{exact:true}).waitFor();
   assert.ok(await button(list,'保存知识库').isDisabled());
   await button(list,'清除文件').click();
   if(!(await input.isVisible()))await summary.click();
   await input.setInputFiles(file(scope));
   await list.getByText('已导入 2 个知识点 · 1 条关系',{exact:true}).waitFor();
   if(manage){
    assert.equal(await field(list,'可见范围').inputValue(),'internal');
    assert.ok(await field(list,'可见范围').isDisabled());
   }
   assert.equal(submissions.length,0);
   await button(list,'保存知识库').click();
   await path(page,points,kind);
   page.off('request',observe);
   assert.equal(submissions.length,1);
   const payload=submissions[0].postDataJSON();
   assert.equal(payload.scope,scope);
   assert.equal(payload.visibility,'internal');
   await load(page);
   await button(await catalog(page,manage),'查看图谱 '+name).click();
   await path(page,points,kind);
  }
  for(const page of pages)assert.equal(await page.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2')),null);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1500));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
