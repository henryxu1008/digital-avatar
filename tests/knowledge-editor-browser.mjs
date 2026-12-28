import {readPersistedStore} from './persisted-store.mjs';
import assert from 'node:assert/strict';
import {json} from 'node:stream/consumers';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {activeUser,seedStore,SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {saveKnowledge} from '../src/personal-knowledge.ts';
import {changeOfficialEntry,saveOfficialKnowledge} from '../src/official-knowledge.ts';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const field=(root,name)=>root.getByLabel(name,{exact:true});
const node=(dialog,name)=>button(dialog.locator('svg'),name);

async function addPoint(dialog,name,description){
 await button(dialog,'新增知识点').click();
 await field(dialog,'知识点名称').fill(name);
 await field(dialog,'知识点说明').fill(description);
 await button(dialog,'确定').click();
 await button(dialog,'编辑知识点 '+name).waitFor();
}

async function addRelation(dialog,from,to,kind){
 await button(dialog,'新增关系').click();
 await field(dialog,'关系类型').selectOption({label:kind});
 await field(dialog,'基础知识点').selectOption({label:from});
 await field(dialog,'后续知识点').selectOption({label:to});
 await button(dialog,'确定').click();
}

test('graph edits persist across reloads and remain scoped to the course or library',async t=>{
 const server=await createServer({cacheDir:'node_modules/.vite-knowledge-editor',logLevel:'error',
  server:{host:'127.0.0.1',port:0,hmr:false}});
 t.after(()=>server.close());
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 const browser=await chromium.launch();
 t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:1440,height:900}});
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));

 let store=seedStore();
 const course=store.courses.find(c=>c.id===1);
 const personal='概率笔记空库',official='统计学公开资料';
 store=saveKnowledge(store,activeUser(store,'S001'),{name:personal,intro:''});
 const admin=activeUser(store,'A001');
 store=saveOfficialKnowledge(store,admin,{name:official,intro:'',visibility:'公开使用',enabled:true});
 store=changeOfficialEntry(store,admin,store.officialKnowledge[0].id,
  {type:'add',title:'统计学讲义',sections:[{label:'正文',text:'样本与总体的区别。'}]});

 // Seed only once. Every later load must read what the previous editor saved.
 await page.addInitScript(({key,store})=>{
  if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(store));
 },{key:STORE_KEY,store});
 await page.goto(origin);
 async function visit(id,view){
  const role=activeUser(store,id).role;
  const hash='#/'+encodeURIComponent(role)+'/'+encodeURIComponent(view);
  await page.evaluate(({session,id,hash})=>{
   sessionStorage.setItem(session,id);
   history.replaceState(null,'',hash);
  },{session:SESSION_KEY,id,hash});
  await page.reload();
 }
 const dialog=page.getByRole('dialog',{name:'知识图谱',exact:true});
 async function openGraph(){
  await button(page,'知识图谱').click();
  await dialog.waitFor();
 }
 async function openCourse(id){
  await visit(id,'AI学习工作台');
  await field(page,id==='T001'?'教学工作台课程':'工作台当前课程').selectOption(String(course.id));
  await openGraph();
 }
 async function openPersonal(){
  await visit('S001','知识库');
  await button(page.locator('.knowledge-card').filter({hasText:personal}),'管理资料').click();
  await openGraph();
 }
 async function edit(){
  await button(dialog,'管理图谱').click();
  await button(dialog,'知识点管理').waitFor();
 }
 async function save(){
  await button(dialog,'保存图谱').click();
  await button(dialog,'管理图谱').waitFor();
 }
 async function checkExport(scope,library){
  const [download]=await Promise.all([page.waitForEvent('download'),button(dialog,'导出图谱').click()]);
  assert.match(download.suggestedFilename(),/\.json$/);
  const exported=await json(await download.createReadStream());
  const {entities,relations}=await page.evaluate(async({key,scope,library})=>{
   const root=JSON.parse(localStorage.getItem(key));
   if(root.personal||root.officialKnowledge)throw Error('Library leaked into shared snapshot');
   const repo=await import('/src/local-persistence.ts');
   await repo.flushLearningWrites();
   const store=repo.currentProject();
   const bases=scope==='personal'?store.personal.S001.knowledgeBases:store.officialKnowledge;
   return bases.find(base=>base.name===library).knowledgeModel;
  },{key:STORE_KEY,scope,library});
  assert.equal(entities.length,2);
  assert.equal(relations.length,1);
  // Match the entire file so an accidental export of documents, owners or revision data fails.
  // IndexedDB retains optional undefined fields which JSON never serializes.
  assert.deepEqual(exported,JSON.parse(JSON.stringify({scope,entities,relations})));
 }

 const [a,b,c]=['集合运算','条件概率','贝叶斯推断'];
 await t.test('the teacher saves a prerequisite and dependency chain and cannot close a cycle',async()=>{
  await openCourse('T001');
  await edit();
  await addPoint(dialog,a,'理解交集和并集。');
  await addPoint(dialog,b,'已知事件发生时的概率。');
  await addPoint(dialog,c,'根据新证据更新概率。');
  await button(dialog,'关系管理').click();
  await addRelation(dialog,a,b,'先修');
  await addRelation(dialog,b,c,'依赖');
  await addRelation(dialog,c,a,'先修');
  const warning=dialog.getByRole('alert');
  await warning.waitFor();
  assert.match(await warning.innerText(),/环/);
  await button(dialog,'取消').click();
  await save();
  await node(dialog,c).waitFor();
  assert.equal(await button(dialog,'导出图谱').count(),0);
 });

 await t.test('students can explore both stored links without editor access',async()=>{
  await openCourse('S001');
  await node(dialog,a).waitFor();
  assert.equal(await button(dialog,'管理图谱').count(),0);
  await button(dialog,'先修与依赖').click();
  for(const name of [a,b,c])await node(dialog,name).waitFor();
  assert.equal(await dialog.locator('.kg-stats').textContent(),'3 个节点 · 2 条关系');
  for(const kind of ['先修','依赖']){
   assert.equal(await dialog.locator('svg [data-relation="'+kind+'"]').count(),1);
  }
  await node(dialog,b).press('Enter');
  await dialog.getByText('已知事件发生时的概率。',{exact:true}).waitFor();
  await node(dialog,c).press('Enter');
  assert.deepEqual(await dialog.locator('.kg-order button').allTextContents(),[a,b,c]);
  await button(dialog,'全部关系').click();
  await node(dialog,course.materials[0]).waitFor();
 });

 await t.test('editing and deleting links persists without removing either endpoint',async()=>{
  await openCourse('T001');
  await edit();
  await button(dialog,'关系管理').click();
  await button(dialog,'编辑关系 '+a+' → '+b).click();
  await field(dialog,'关系类型').selectOption({label:'依赖'});
  await button(dialog,'确定').click();
  page.once('dialog',d=>d.accept());
  await button(dialog,'删除关系 '+b+' → '+c).click();
  await save();
  await openCourse('S001');
  await button(dialog,'先修与依赖').click();
  for(const name of [a,b,c])await node(dialog,name).waitFor();
  assert.equal(await dialog.locator('svg [data-relation="依赖"]').count(),1);
  assert.equal(await dialog.locator('svg [data-relation="先修"]').count(),0);
  await node(dialog,b).press('Enter');
  assert.deepEqual(await dialog.locator('.kg-order button').allTextContents(),[a,b]);
 });

 await t.test('a second teacher tab cannot silently overwrite a newer saved revision',async()=>{
  await openCourse('T001');
  await edit();
  await addPoint(dialog,'旧草稿','还没有保存。');
  const writer=await context.newPage();
  await writer.addInitScript(key=>sessionStorage.setItem(key,'T001'),SESSION_KEY);
  await writer.goto(page.url());
  await field(writer,'教学工作台课程').selectOption(String(course.id));
  await button(writer,'知识图谱').click();
  const other=writer.getByRole('dialog',{name:'知识图谱',exact:true});
  await button(other,'管理图谱').click();
  await addPoint(other,'最新知识点','另一标签页更新。');
  await button(other,'保存图谱').click();
  await button(other,'管理图谱').waitFor();
  // Leaving edit mode acknowledges the draft, not the IndexedDB commit.
  // Keep the reader's draft open while the new course revision arrives.
  await writer.evaluate(async()=>{await (await import('/src/local-persistence.ts')).flushLearningWrites()});
  await writer.close();
  await page.waitForFunction(async id=>{
   const {currentProject}=await import('/src/local-persistence.ts');
   return currentProject().courses.find(c=>c.id===id)?.knowledgeModel?.entities.some(e=>e.name==='最新知识点');
  },course.id);
  await button(dialog,'编辑知识点 旧草稿').waitFor();
  await button(dialog,'保存图谱').click();
  const warning=dialog.getByRole('alert');
  await warning.waitFor();
  assert.equal(await warning.innerText(),'知识图谱已更新，请重新打开后编辑。');
  assert.equal(await page.locator('#root > aside[role="alert"]').count(),0);
  await button(dialog,'编辑知识点 旧草稿').waitFor();
  const saved=(await readPersistedStore(page)).courses.find(c=>c.id===course.id).knowledgeModel.entities.map(e=>e.name);
  assert.deepEqual(saved,[a,b,c,'最新知识点']);
  page.once('dialog',d=>d.accept());
  await button(dialog,'退出编辑').click();
  await node(dialog,'最新知识点').waitFor();
 });

 const question=store.quizQuestions.find(q=>q.enabled&&q.courseId===course.id&&q.material);
 const renamed='课程基础概念';
 await t.test('a renamed question bank topic still opens its own exercise in the student path view',async()=>{
  await openCourse('T001');
  await edit();
  await button(dialog,'添加为知识点 '+question.point).click();
  assert.equal(await field(dialog,'知识点名称').inputValue(),question.point);
  await field(dialog,'知识点名称').fill(renamed);
  await button(dialog,'确定').click();
  await button(dialog,'关系管理').click();
  await addRelation(dialog,renamed,a,'先修');
  await save();
  await openCourse('S001');
  await button(dialog,'先修与依赖').click();
  await node(dialog,renamed).press('Enter');
  await button(dialog,'针对性自测').click();
  await dialog.waitFor({state:'hidden'});
  await page.locator('.course-quiz').getByRole('heading',{name:question.question,exact:true}).waitFor();
 });

 await t.test('a reclassified question can be linked again and detached without losing the learning path',async()=>{
  const point='新题库分类';
  await page.evaluate(({key,id,point})=>{
   const data=JSON.parse(localStorage.getItem(key));
   data.quizQuestions.find(q=>q.id===id).point=point;
   localStorage.setItem(key,JSON.stringify(data));
  },{key:STORE_KEY,id:question.id,point});
  await openCourse('T001');
  await edit();
  await button(dialog,'编辑知识点 '+renamed).click();
  const source=field(dialog,'关联来源');
  await source.selectOption({label:point+' · '+question.material});
  await button(dialog,'确定').click();
  await save();
  await openCourse('S001');
  await button(dialog,'先修与依赖').click();
  await node(dialog,renamed).press('Enter');
  await button(dialog,'针对性自测').waitFor();
  await openCourse('T001');
  await edit();
  await button(dialog,'编辑知识点 '+renamed).click();
  await source.selectOption({label:'不关联来源'});
  await button(dialog,'确定').click();
  await save();
  await openCourse('S001');
  await button(dialog,'先修与依赖').click();
  await node(dialog,renamed).press('Enter');
  assert.equal(await button(dialog,'针对性自测').count(),0);
  await node(dialog,a).press('Enter');
  assert.deepEqual(await dialog.locator('.kg-order button').allTextContents(),[renamed,a]);
  await button(dialog,'全部关系').click();
  await node(dialog,point).press('Enter');
  await button(dialog,'针对性自测').waitFor();
 });

 await t.test('the owner can start an empty library, rename a point, then delete its last point',async()=>{
  const before='概率初步',after='随机事件';
  await openPersonal();
  await edit();
  await addPoint(dialog,before,'基础术语。');
  await button(dialog,'编辑知识点 '+before).click();
  await field(dialog,'知识点名称').fill(after);
  await field(dialog,'知识点说明').fill('一次试验中可能发生的结果。');
  await button(dialog,'确定').click();
  await button(dialog,'删除知识点 '+after).waitFor();
  await save();
  await openPersonal();
  await node(dialog,after).press('Enter');
  await dialog.getByText('一次试验中可能发生的结果。',{exact:true}).waitFor();
  assert.equal(await node(dialog,before).count(),0);
  assert.equal(await node(dialog,a).count(),0);
  await edit();
  page.once('dialog',d=>d.accept());
  await button(dialog,'删除知识点 '+after).click();
  await button(dialog,'删除知识点 '+after).waitFor({state:'hidden'});
  await save();
  await openPersonal();
  await dialog.getByText('暂无可展示的资料').waitFor();
  assert.equal(await node(dialog,after).count(),0);
  assert.equal(await button(dialog,'导出图谱').count(),0);
 });

 await t.test('a personal library owner can export just the saved points and directed links',async()=>{
  await openPersonal();
  await edit();
  await addPoint(dialog,a,'理解交集和并集。');
  await addPoint(dialog,b,'已知事件发生时的概率。');
  await button(dialog,'关系管理').click();
  await addRelation(dialog,a,b,'先修');
  await save();
  await checkExport('personal',personal);
 });

 await t.test('only governance can export an official graph shared with teachers and students',async()=>{
  const name='样本均值',description='一组观测值的算术平均数。';
  await visit('A001','知识库治理');
  await button(page.locator('.okw-card').filter({hasText:official}),'查看资料').click();
  await openGraph();
  await edit();
  await addPoint(dialog,name,description);
  await addPoint(dialog,'样本方差','衡量样本数据的离散程度。');
  await button(dialog,'关系管理').click();
  await addRelation(dialog,name,'样本方差','依赖');
  await save();
  await checkExport('official',official);
  for(const id of ['S001','T001']){
   await visit(id,'知识库');
   await button(page,'官方知识库').click();
   await button(page.locator('.knowledge-card').filter({hasText:official}),'查看资料').click();
   await openGraph();
   await node(dialog,name).press('Enter');
   await dialog.getByText(description,{exact:true}).waitFor();
   assert.equal(await button(dialog,'管理图谱').count(),0);
   assert.equal(await button(dialog,'导出图谱').count(),0);
  }
 });
 assert.deepEqual(errors,[]);
});
