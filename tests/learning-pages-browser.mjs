import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {createStudioTasks,startStudioTask,completeStudioTask} from '../src/studio-tasks.ts';
import {learningDB,catalogPageSize} from '../src/learning-database.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const student='S001';
function fixture(){
 let store=legacySeedStore();
 const user=store.users.find(u=>u.id===student),course=store.courses[0],source=course.materials[1];
 const notes=Array.from({length:121},(_,i)=>({
  id:'note-'+i,sourceId:'source-'+i,kind:'学习笔记快照',title:'分页快照 '+i,materials:[],
  createdAt:new Date(Date.UTC(2026,0,1)-i*1000).toISOString(),
  content:'正文 '+i+'\n'+'资料'.repeat(4096)+'\n'+(i===120?'在最后一页正文末尾':'完整结尾 '+i)
 }));
 // This row belongs to a course the student cannot access. Even a search
 // matching its body must never fetch it from IndexedDB.
 const hidden={...notes.at(-1),id:'hidden',title:'不可见资料',courseId:2};
 Object.assign(store.personal[student],{demoArtifactsSeeded:true,learningArtifacts:[hidden,...notes],studioTasks:[]});
 for(let i=22;i>=0;i--){
  store=createStudioTasks(store,user,{courseId:course.id,mode:'课后复习',materials:[source],kinds:['记忆闪卡'],
   batchId:'page-'+i,goal:'复习 '+i,difficulty:'基础',cardCount:1});
  const {id}=store.personal[student].studioTasks[0];
  store=startStudioTask(store,user,id);
  const text='第 '+i+' 份闪卡的完整答案和原文';
  store=completeStudioTask(store,user,id,{kind:'记忆闪卡',cards:[{
   heading:'复习要点 '+i,text,evidence:text,source,label:'第 1 页',review:'pass'
  }]});
  const task=store.personal[student].studioTasks[0];
  task.run={backend:'gateway',modelId:1,model:'fixture',revision:1,inputRate:'1',outputRate:'1',digest:id,
   createdAt:Date.now(),events:[{type:'completed',step:1,at:Date.now()}]};
 }
 return {store,notes,tasks:store.personal[student].studioTasks};
}

// Count actual disk operations on each fresh document, including reads made
// before the application renders. An unbounded getAll would bypass get().
function instrument(dbName){
 const trace=window.learningTrace={bodies:[],tasks:[],batches:[],progress:[]};
 const proto=IDBObjectStore.prototype;
 const isLearning=table=>table.transaction.db.name===dbName&&table.name==='records';
 const {get,getAll,put}=proto;
 proto.get=function(key){
  const req=get.call(this,key);
  if(isLearning(this)&&Array.isArray(key)&&key[1]===0){
   const [,id]=JSON.parse(key[2].slice(key[2].indexOf(':')+1));
   if(key[2].startsWith('task:'))trace.tasks.push(id);
   if(key[2].startsWith('artifact:')){
    trace.bodies.push(id);
    // Hold one successful response, not the transaction itself. Deliver it
    // after a different detail is open to exercise out-of-order completion.
    if(trace.delay===id){
     delete trace.delay;
     req.addEventListener('success',e=>{
      e.stopImmediatePropagation();
      trace.release=()=>req.dispatchEvent(new Event('success'));
     },{once:true});
    }
   }
  }
  return req;
 };
 proto.getAll=function(...args){
  const req=getAll.apply(this,args);
  if(isLearning(this))req.addEventListener('success',()=>{
   trace.batches.push(req.result.length);
   for(const row of req.result)if(row.key?.startsWith('artifact:')&&row.value?.content)trace.bodies.push(row.value.id);
  });
  return req;
 };
 proto.put=function(row,...args){
  const req=put.call(this,row,...args);
  if(isLearning(this)&&row?.key?.startsWith('progress:')){
   this.transaction.addEventListener('complete',()=>trace.progress.push(row.key),{once:true});
  }
  return req;
 };
}

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const vite=await createServer({cacheDir:'node_modules/.vite-learning-pages',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await vite.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const context=await browser.newContext({viewport:{width:1440,height:950}});
 const page=await context.newPage(),errors=[];
 const {store,notes,tasks}=fixture();
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/seed.html')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Seed</title>'});
  return route.continue();
 });
 await page.goto(origin+'/seed.html');
 await page.evaluate(({store,key,session,student})=>{
  localStorage.setItem(key,JSON.stringify(store));sessionStorage.setItem(session,student);
 },{store,key:STORE_KEY,session:SESSION_KEY,student});
 const route=name=>origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent(name);
 const workspace=page.locator('.artifact-workspace'),rows=workspace.locator('.artifact-table tbody tr');
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const detail=page.getByRole('dialog',{name:'学习产物详情'});
 const bodyReads=()=>page.evaluate(()=>learningTrace.bodies);
 await page.goto(route('学习产物'));
 await rows.first().waitFor();
 // Reopen after migration. The fixture is never re-injected on reload.
 await page.addInitScript(instrument,learningDB);
 await page.reload();
 await rows.first().waitFor();
 await button(workspace,'查看历史笔记、报告及其他成果').click();
 const batches=await page.evaluate(()=>learningTrace.batches);
 assert.ok(batches.length>1&&batches.every(n=>n<=catalogPageSize),JSON.stringify(batches));
 await workspace.getByLabel('成果类型').selectOption({label:'学习笔记快照'});
 await rows.first().getByText(notes[0].title,{exact:true}).waitFor();
 assert.equal(await rows.count(),10);
 await button(workspace.locator('.artifact-pagination'),'下一页').click();
 await rows.first().getByText(notes[10].title,{exact:true}).waitFor();
 assert.deepEqual(await bodyReads(),[],'boot, metadata filters and page changes should fetch no bodies');

 await button(rows.first(),'查看').click();
 const text=detail.locator('.note-full-content');
 await text.waitFor();
 assert.equal(await text.textContent(),notes[10].content);
 assert.deepEqual(await bodyReads(),[notes[10].id]);
 const download=page.waitForEvent('download');
 await button(detail,'下载文本').click();
 const stream=await (await download).createReadStream(),chunks=[];
 for await(const chunk of stream)chunks.push(chunk);
 assert.equal(Buffer.concat(chunks).toString('utf8'),[notes[10].title,notes[10].kind,notes[10].content].join('\n\n'));
 await button(detail,'关闭产物').click();

 await page.evaluate(id=>{learningTrace.delay=id},notes[11].id);
 await button(rows.nth(1),'查看').click();
 await page.waitForFunction(()=>!!learningTrace.release);
 await button(detail,'关闭产物').click();
 await button(rows.nth(2),'查看').click();
 await text.waitFor();
 assert.equal(await text.textContent(),notes[12].content);
 await page.evaluate(async()=>{
  learningTrace.release();
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
 });
 assert.equal(await text.textContent(),notes[12].content,'late response replaced the selected body');
 await button(detail,'关闭产物').click();
 const search=workspace.getByLabel('搜索学习产物');
 await search.fill('最后一页正文末尾');
 await rows.first().getByText(notes.at(-1).title,{exact:true}).waitFor();
 assert.equal(await rows.count(),1);
 const reads=await bodyReads();
 assert.ok(reads.includes(notes.at(-1).id));
 assert.ok(!reads.includes('hidden'));
 await button(workspace,'清除筛选').click();
 await workspace.getByLabel('成果类型').selectOption({label:'学习笔记快照'});
 await rows.first().getByText(notes[0].title,{exact:true}).waitFor();
 assert.equal(await rows.count(),10);
 assert.equal((await bodyReads()).length,reads.length);
 console.log('Paged catalog, authorized full-text search, delayed detail and complete download passed');

 await page.goto(origin+'/seed.html');
 await page.goto(route('AI学习工作台'));
 const list=page.locator('.studio-task-list'),taskRows=list.locator('.studio-task-row');
 const taskPage=page.locator('.studio-task-list + .artifact-pagination');
 const openSecondPage=async()=>{
  await button(page,'Studio 创作').click();
  await taskRows.first().locator('.studio-run-history').waitFor();
  assert.equal(await taskRows.count(),10);
  assert.deepEqual(await page.evaluate(()=>learningTrace.tasks),tasks.slice(0,10).map(t=>t.id));
  await button(taskPage,'下一页').click();
  await taskRows.first().locator('.studio-run-history').waitFor();
  assert.equal(await taskRows.count(),10);
  assert.deepEqual(await page.evaluate(()=>learningTrace.tasks),tasks.slice(0,20).map(t=>t.id));
  assert.deepEqual(await bodyReads(),[]);
 };
 await openSecondPage();
 const target=tasks[10];
 const first=taskRows.first();
 await first.locator('.studio-run-history summary').click();
 await first.locator('.studio-quality').waitFor();
 assert.deepEqual(await bodyReads(),[target.artifactId]);
 await first.locator('.studio-run-history summary').click();
 await button(first,'查看').click();
 const question=button(detail,'翻开答案'),answer=button(detail,'返回问题面');
 assert.match(await question.innerText(),/复习要点 10/);
 assert.equal(await detail.getByRole('progressbar',{name:'闪卡浏览进度'}).getAttribute('aria-valuenow'),'1');
 await question.click();
 assert.match(await answer.innerText(),/第 10 份闪卡的完整答案和原文/);
 await answer.click();
 await question.waitFor();
 const beforeProgress=await bodyReads();
 await button(detail,'标记已掌握').click();
 await page.waitForFunction(key=>learningTrace.progress.includes(key),'progress:'+JSON.stringify([student,target.artifactId]));
 await button(detail,'取消掌握').waitFor();
 assert.deepEqual(await bodyReads(),beforeProgress,'progress must not cause another body read');
 await page.reload();
 await openSecondPage();
 await button(first,'查看').click();
 await button(detail,'取消掌握').waitFor();
 assert.deepEqual(await bodyReads(),[target.artifactId]);
 await button(detail,'取消掌握').click();
 await button(detail,'标记已掌握').waitFor();
 assert.deepEqual(await bodyReads(),[target.artifactId]);
 await button(detail,'关闭产物').click();
 await button(taskPage,'下一页').click();
 await first.locator('.studio-run-history').waitFor();
 assert.equal(await taskRows.count(),3);
 assert.ok(await button(taskPage,'下一页').isDisabled());
 assert.deepEqual(await page.evaluate(()=>learningTrace.tasks),tasks.map(t=>t.id));
 assert.deepEqual(errors,[]);
 console.log('Studio task pages, lazy quality checks, flashcard progress and reopen passed');
}finally{await browser?.close();await vite.close()}
