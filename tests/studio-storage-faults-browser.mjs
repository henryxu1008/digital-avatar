import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {learningDB} from '../src/learning-database.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore,waitForStored} from './persisted-store.mjs';

// Abort a real readwrite transaction after the matching task put succeeds.
// Earlier writes in that same transaction must roll back with the task.
// Explicit abort can reject with a null transaction.error. It must still block payment.
async function abortStep(page,phase){
 await page.evaluate(({name,phase})=>{
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(cell,...args){
   const request=put.call(this,cell,...args),task=cell?.value;
   if(this.transaction.db.name===name&&this.name==='records'&&cell.key?.startsWith('task:')&&
      (phase==='dispatch'?task.run?.pending:task.partialQuiz?.length===1&&!task.run.pending)){
    IDBObjectStore.prototype.put=put;
    this.transaction.addEventListener('abort',()=>{window.abortedTask=task.id},{once:true});
    request.addEventListener('success',()=>this.transaction.abort(),{once:true});
   }
   return request;
  };
 },{name:learningDB,phase});
}

async function exercise(browser,origin,phase){
 const context=await browser.newContext({viewport:{width:1440,height:900}});
 try{
  const store=legacySeedStore(),model=store.models[0];
  Object.assign(model,{name:'fixture',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
  store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
  const config={modelId:model.id,model:model.name,revision:1,enabled:true,...model.pointRates};
  await context.addInitScript(({key,session,store})=>{
   if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(store));
   sessionStorage.setItem(session,'S001');
  },{key:STORE_KEY,session:SESSION_KEY,store});
  const calls=[],queries=[],errors=[];
  const release=Promise.withResolvers();
  let receipt;
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   if(!url.pathname.startsWith('/api/'))return route.continue();
   if(url.pathname!=='/api/skill-gateway'||req.method()!=='POST')return route.abort();
   const b=req.postDataJSON();
   if(b.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[config]}});
   if(b.action==='course-ai-status')return route.fulfill({json:{config}});
   if(b.action==='course-ai-studio-receipt'){
    queries.push([b.id,b.digest]);
    return route.fulfill({json:receipt?{state:'complete',result:receipt}:{state:'unknown'}});
   }
   if(b.action!=='course-ai-quiz')return route.abort();
   calls.push(b.id);
   if(phase==='peers')await release.promise;
   const source=JSON.parse(b.input).sources[0];
   const digest=createHash('sha256').update(JSON.stringify([b.action,b.modelId,b.revision,b.courseId,b.input])).digest('hex');
   const question={source:source.id,evidence:source.text.slice(0,12),question:'知识应用题',options:['甲','乙','丙','丁'],correct:0,explanation:'依据原文判断。'};
   receipt={digest,model:model.name,inputTokens:100,outputTokens:50,points:0.2,...model.pointRates,text:JSON.stringify({questions:[question]})};
   return route.fulfill({json:receipt});
  });
  async function open(){
   const page=await context.newPage();
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
   await page.getByRole('button',{name:'Studio 创作',exact:true}).click();
   return page;
  }
  const page=await open(),before=await readPersistedStore(page);
  if(phase!=='peers')await abortStep(page,phase);
  else await page.evaluate(key=>{
   const set=Storage.prototype.setItem,stringify=JSON.stringify;
   window.writes={roots:0,snapshots:0};
   Storage.prototype.setItem=function(k,value){if(k===key)writes.roots++;return set.call(this,k,value)};
   JSON.stringify=function(data,...rest){if(data?.__learning?.space||data?.personal&&data.courses)writes.snapshots++;return stringify(data,...rest)};
  },STORE_KEY);
  await page.getByRole('button',{name:'自测题',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'生成学习资源'});
  await dialog.getByRole('spinbutton',{name:'题量',exact:true}).fill('1');
  const started=phase==='peers'?page.waitForRequest(r=>r.url().endsWith('/api/skill-gateway')&&r.postDataJSON().action==='course-ai-quiz'):null;
  await dialog.getByRole('button',{name:'生成',exact:true}).click();
  if(started){
   const request=await started,id=request.postDataJSON().id.replace(/-step-1$/,'');
   let peer;
   try{
    peer=await open();
    const task=(await readPersistedStore(peer)).personal.S001.studioTasks.find(t=>t.id===id);
    assert.equal(task.run.pending.id,id+'-step-1');
   }finally{release.resolve()}
   for(const tab of [page,peer]){
    await tab.locator('.studio-task-row').filter({hasText:'自测题'}).first().getByText(/已完成/).waitFor();
    assert.equal(await tab.getByRole('alert').count(),0);
   }
   await peer.evaluate(()=>navigator.locks.request('studio:S001',{signal:AbortSignal.timeout(30000)},()=>{}));
   const final=await readPersistedStore(peer);
   assert.deepEqual(calls,[id+'-step-1']);
   assert.deepEqual(queries,[]);
   assert.equal(final.personal.S001.points,before.personal.S001.points-0.2);
   assert.equal(final.personal.S001.learningArtifacts.filter(a=>a.taskId===id).length,1);
   assert.equal(final.tokenUsage.filter(t=>t.id.includes(id)).length,1);
   assert.deepEqual(await page.evaluate(()=>window.writes),{roots:0,snapshots:0});
   assert.deepEqual(errors,[]);
   return;
  }
  await page.getByRole('alert').filter({hasText:'浏览器存储失败'}).waitFor();
  // Wait for the runner to finish handling the failure before counting calls.
  const id=await page.evaluate(()=>navigator.locks.request('studio:S001',{signal:AbortSignal.timeout(30000)},()=>window.abortedTask));
  const saved=await readPersistedStore(page),account=saved.personal.S001;
  const task=account.studioTasks.find(t=>t.id===id);
  assert.equal(task?.status,'生成中');
  assert.equal(task.run.events.at(-1).type,phase==='dispatch'?'started':'dispatched');
  assert.equal(task.partialQuiz?.length||0,0);
  assert.deepEqual(account.ledger,before.personal.S001.ledger);
  assert.equal(account.points,before.personal.S001.points);
  assert.deepEqual(account.learningArtifacts,before.personal.S001.learningArtifacts);
  assert.deepEqual(saved.tokenUsage,before.tokenUsage);
  assert.deepEqual(queries,[]);
  assert.deepEqual(errors,[]);
  if(phase==='dispatch'){
   assert.equal(task.run.pending,undefined);
   assert.deepEqual(calls,[],'request must not leave before pending is durable');
   // User retries the disk write. The runner must remount and check the
   // original ID, but an unknown payment must still await explicit retry.
   await page.getByRole('button',{name:'重试保存'}).click();
   await page.getByRole('alert').filter({hasText:'浏览器存储失败'}).waitFor({state:'hidden'});
   await page.locator('.studio-task-row').filter({hasText:'自测题'}).first().getByRole('button',{name:'重试',exact:true}).waitFor();
   assert.deepEqual(calls,[]);
   assert.deepEqual(queries.map(q=>q[0]),[id+'-step-1']);
   return;
  }
  const step=id+'-step-1';
  assert.deepEqual(calls,[step]);
  assert.equal(task.run.pending.id,step);
  assert.equal(task.run.pending.digest,receipt.digest);
  await page.close();
  const reopened=await open();
  await reopened.locator('.studio-task-row').filter({hasText:'自测题'}).first().getByText(/已完成/).waitFor();
  const final=await waitForStored(reopened,s=>s.personal.S001.studioTasks.find(t=>t.id===id)?.status==='已完成');
  const student=final.personal.S001,recovered=student.studioTasks.find(t=>t.id===id);
  assert.deepEqual(queries,[[step,receipt.digest]]);
  assert.deepEqual(calls,[step],'restoring the paid answer must not repeat generation');
  assert.equal(recovered.run.pending,undefined);
  assert.equal(recovered.run.events.filter(e=>e.type==='recovered').length,1);
  assert.equal(student.points,before.personal.S001.points-0.2);
  assert.equal(student.ledger.length,before.personal.S001.ledger.length+1);
  assert.equal(student.ledger[0].amount,-0.2);
  assert.equal(final.tokenUsage.filter(u=>u.id==='studio:S001:'+step).length,1);
  assert.deepEqual(student.learningArtifacts.filter(a=>a.taskId===id).map(a=>a.studio.quiz.map(q=>q.question)),[['知识应用题']]);
  assert.deepEqual(errors,[]);
 }finally{await context.close()}
}

const vite=await createServer({cacheDir:'node_modules/.vite-studio-storage-faults',logLevel:'error',server:{host:'127.0.0.1',port:4676,strictPort:true,hmr:false}});
let browser;
try{
 await vite.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 for(const phase of ['dispatch','settlement','peers']){
  await exercise(browser,'http://127.0.0.1:4676',phase);
  console.log('Studio storage verified at '+phase);
 }
}finally{await browser?.close();await vite.close()}
