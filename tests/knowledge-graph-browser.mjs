import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {activeUser,seedStore,SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {addDemoKnowledgeFixtures} from '../src/demo-knowledge-fixtures.ts';
import {changeOfficialEntry,saveOfficialKnowledge} from '../src/official-knowledge.ts';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const node=(dialog,title)=>button(dialog.locator('svg'),title);
const graph=page=>page.getByRole('dialog',{name:'知识图谱',exact:true});
async function openGraph(page){
 await button(page,'知识图谱').click();
 const dialog=graph(page);
 await dialog.waitFor();
 return dialog;
}

test('knowledge graphs respect source visibility and open the selected material or quiz',async t=>{
 const server=await createServer({cacheDir:'node_modules/.vite-knowledge-graph',logLevel:'error',
  server:{host:'127.0.0.1',port:0,hmr:false}});
 t.after(()=>server.close());
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 const browser=await chromium.launch();
 t.after(()=>browser.close());
 const errors=[];
 let store=seedStore();
 store=addDemoKnowledgeFixtures(store,activeUser(store,'S001'));
 const admin=activeUser(store,'A001');
 store=saveOfficialKnowledge(store,admin,{name:'图谱公开课',intro:'',visibility:'公开使用',enabled:true});
 const officialId=store.officialKnowledge[0].id;
 for(const title of ['讲义（公开）','讲义（停用）']){
  store=changeOfficialEntry(store,admin,officialId,{type:'add',title,sections:[{label:'正文',text:title+'的正文'}]});
 }
 const hidden=store.officialKnowledge[0].entries.find(e=>e.title==='讲义（停用）');
 store=changeOfficialEntry(store,admin,officialId,{type:'toggle',id:hidden.id});

 async function visit(id,view){
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({store,key,session,id})=>{
   localStorage.setItem(key,JSON.stringify(store));
   sessionStorage.setItem(session,id);
  },{store,key:STORE_KEY,session:SESSION_KEY,id});
  const role=activeUser(store,id).role;
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(view));
  return page;
 }

 await t.test('personal graph excludes paused and invalid sources, opens the selected text and handles an empty library',async()=>{
  const page=await visit('S001','知识库');
  const bases=store.personal.S001.knowledgeBases;
  const mixed=bases.find(b=>b.entries.some(e=>!e.enabled)),empty=bases.find(b=>!b.entries.length);
  const manage=base=>button(page.locator('.knowledge-card').filter({hasText:base.name}),'管理资料').click();
  await manage(mixed);
  const dialog=await openGraph(page);
  const entry=mixed.entries.find(e=>e.enabled&&e.sourceType==='手工文本');
  await node(dialog,entry.title).waitFor();
  for(const suffix of ['paused','expired','unverified']){
   const excluded=mixed.entries.find(e=>e.id.endsWith('-'+suffix));
   assert.ok(excluded,'missing fixture '+suffix);
   assert.equal(await node(dialog,excluded.title).count(),0);
   assert.equal(await dialog.getByText(excluded.content).count(),0);
  }
  const search=dialog.getByLabel('搜索图谱节点');
  await search.fill('找不到的教学节点');
  await dialog.getByText('没有匹配的节点，请更换关键词。').waitFor();
  // Narrow screens draw only a neighborhood, but search must retain every source.
  await page.setViewportSize({width:390,height:844});
  await dialog.locator('.kg-legend small').waitFor();
  assert.ok(await dialog.locator('.kg-node').count()<=6);
  const last=mixed.entries.find(e=>e.indexLimited);
  await search.fill(last.title);
  await search.press('Enter');
  await dialog.getByRole('heading',{name:last.title,exact:true}).waitFor();
  await node(dialog,last.title).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await search.fill(entry.title);
  await search.press('Enter');
  const details=dialog.locator('.kg-inspector');
  await details.getByText(entry.title,{exact:true}).first().waitFor();
  await button(details,'查看资料').click();
  const source=page.getByRole('dialog',{name:'资料详情'});
  await source.getByText(entry.content).waitFor();
  await button(source,'关闭资料详情').click();
  await page.getByRole('button',{name:/返回知识库列表/}).click();
  await manage(empty);
  await openGraph(page);
  await dialog.getByText('暂无可展示的资料').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await page.close();
 });

 await t.test('public graph exposes only open entries and fits a phone viewport',async()=>{
  const page=await visit('S001','知识库');
  await button(page,'官方知识库').click();
  await button(page.locator('.knowledge-card').filter({hasText:'图谱公开课'}),'查看资料').click();
  await page.setViewportSize({width:390,height:844});
  const dialog=await openGraph(page);
  await node(dialog,'讲义（公开）').click();
  assert.equal(await node(dialog,hidden.title).count(),0);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1));
  await button(dialog.locator('.kg-inspector'),'查看资料').click();
  await page.getByText('讲义（公开）的正文',{exact:true}).waitFor();
  await page.close();
 });

 await t.test('an authorized administrator can inspect extracted content from governance',async()=>{
  const page=await visit('A001','知识库治理');
  await button(page.locator('.okw-card').filter({hasText:'图谱公开课'}),'查看资料').click();
  const dialog=await openGraph(page);
  await node(dialog,'讲义（公开）').press('Enter');
  await button(dialog.locator('.kg-inspector'),'查看资料').click();
  await page.getByRole('dialog',{name:'资料预览'}).getByText('讲义（公开）的正文',{exact:true}).waitFor();
  await page.close();
 });

 await t.test('zoom, fit, drag and source preview operate on the current course',async()=>{
  const page=await visit('S001','AI学习工作台');
  const course=store.courses[0];
  await page.getByLabel('工作台当前课程').selectOption(String(course.id));
  const dialog=await openGraph(page),root=node(dialog,course.name);
  const scale=()=>dialog.locator('.kg-map > g').evaluate(g=>g.getCTM().a);
  const start=await scale();
  await button(dialog,'放大图谱').click();
  assert.ok(await scale()>start);
  await button(dialog,'适应画布').click();
  assert.equal(await scale(),start);
  const circle=root.locator('.kg-disc'),box=await circle.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+32,box.y+box.height/2+12,{steps:4});
  await page.mouse.up();
  assert.ok(Math.abs((await circle.boundingBox()).x-box.x-32)<1);
  const file=course.materials[0];
  await node(dialog,file).click();
  await button(dialog.locator('.kg-inspector'),'查看资料').click();
  await page.getByRole('dialog',{name:'课程资料预览'}).getByRole('heading',{name:file}).waitFor();
  await page.close();
 });

 await t.test('English controls preserve course names and topic labels',async()=>{
  const page=await visit('S001','AI学习工作台');
  await button(page,'知识图谱').waitFor();
  await page.evaluate(()=>localStorage.setItem('digital-avatar-ui-language','en'));
  await page.reload();
  await button(page,'Knowledge graph').click();
  const dialog=page.getByRole('dialog',{name:'Knowledge graph',exact:true});
  await dialog.getByLabel('Search nodes').waitFor();
  await node(dialog,store.courses[0].name).waitFor();
  const question=store.quizQuestions.find(q=>q.courseId===store.courses[0].id&&q.enabled);
  await node(dialog,question.point).click();
  await button(dialog,'Practice this topic').waitFor();
  await button(dialog,'Close knowledge graph').click();
  await page.close();
 });

 const course=store.courses.find(c=>c.id===1);
 const question=store.quizQuestions.find(q=>q.enabled&&q.courseId===course.id&&q.material);
 for(const id of ['T001','S001']){
  await t.test(id+' course graph connects materials to knowledge points and restricts self-tests to students',async()=>{
   const page=await visit(id,'AI学习工作台');
   const teacher=id==='T001';
   await page.getByLabel(teacher?'教学工作台课程':'工作台当前课程').selectOption(String(course.id));
   if(teacher)assert.equal(await button(page.locator('.teach-sources'),'知识图谱').count(),1,'the teaching source panel retains its authorized graph entry');
   const dialog=await openGraph(page);
   await node(dialog,question.material).waitFor();
   await node(dialog,question.point).click();
   const details=dialog.locator('.kg-inspector');
   await details.getByText(question.point,{exact:true}).first().waitFor();
   assert.equal(await dialog.getByText(question.question).count(),0);
   const quiz=button(details,'针对性自测');
   if(teacher){
    assert.equal(await quiz.count(),0);
    assert.equal(await button(dialog,'针对性自测').count(),0,'teacher graph never opens student attempts');
    await node(dialog,question.material).click();
    await button(details,'查看资料').click();
    await dialog.waitFor({state:'hidden'});
    const preview=page.getByRole('dialog',{name:'课程资料预览'});
    await preview.getByRole('heading',{name:question.material,exact:true}).waitFor();
   }else{
    await quiz.click();
    await dialog.waitFor({state:'hidden'});
    const panel=page.locator('.course-quiz');
    await panel.getByRole('heading',{name:question.question,exact:true}).waitFor();
    const related=store.quizQuestions.filter(q=>q.enabled&&q.courseId===course.id&&q.material===question.material&&q.point===question.point);
    assert.deepEqual(await panel.locator('.quiz-question-list b').allTextContents(),related.map(q=>q.question));
   }
   await page.close();
  });
 }
 assert.deepEqual(errors,[]);
});
