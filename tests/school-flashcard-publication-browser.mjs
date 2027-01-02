import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createServer} from 'vite';
import {schoolFlashcardWeb} from './school-flashcard-web-fixture.mjs';
import {cardDeckFixture,material,fixtureCards,hash} from './studio-card-deck-fixture.mjs';
import {studioPlanInput} from '../shared/studio-batch.mjs';
import {insertBatch} from '../server/teaching/studio-records.ts';

test('teacher edits/publishes in existing Studio, student reads the shared version on desktop/mobile, teacher withdraws cross-device',{timeout:240000},async t=>{
 const f=await cardDeckFixture(t,{produce:input=>input.cardCount===1?{cards:[{heading:'学生复习问题 '+(input.previous.length+1),text:'学生复习答案',source:input.sources[0].id,evidence:input.sources[0].text.slice(0,12)}]}:fixtureCards(input.sources[0])});await f.redis(['SET','wallet:units:T001',1000000]);const runtime=await schoolFlashcardWeb(t,f);
 const site=await createServer({cacheDir:'node_modules/.vite-school-flashcard-publication',server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 const pages=[],errors=[];let closing=false;
 async function device(sub,role,width,path){
  const p=await browser.newPage({viewport:{width,height:844},serviceWorkers:'block',acceptDownloads:true});pages.push(p);p.setDefaultTimeout(40000);p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),endpoint=url.pathname;
   try{
    if(closing)return route.abort();if(url.origin!==origin)return route.abort();
    if(req.isNavigationRequest()){const res=await route.fetch();return route.fulfill({response:res,body:(await res.text()).replace('<head>','<head><meta name="school-login" content="oidc">')})}
    if(!endpoint.startsWith('/api/'))return route.continue();
    if(endpoint==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'flashcard-test',expiresAt:Math.floor(Date.now()/1000)+600}});
    if(endpoint==='/api/school/changes')return route.fulfill({status:204});
    if(!endpoint.startsWith('/api/teaching/')&&endpoint!=='/api/skill-gateway')return route.fulfill({status:503,json:{error:'已隔离外部服务'}});
    const forwarded=Object.fromEntries(Object.entries(req.headers()).filter(([k])=>['accept','content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256'].includes(k)));
    const res=await fetch((endpoint.startsWith('/api/teaching/')?runtime.base:f.base)+endpoint+url.search,{method:req.method(),body:req.postDataBuffer()??undefined,headers:{...forwarded,origin:f.env.PLATFORM_ORIGIN,authorization:f.authorization(sub)},redirect:'error'});
    return route.fulfill({status:res.status,headers:{'content-type':res.headers.get('content-type')||'application/json'},body:Buffer.from(await res.arrayBuffer())});
   }catch(e){if(!closing&&!p.isClosed()&&!req.failure())throw e}
  });
  await p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(path),{waitUntil:'domcontentloaded'});return p;
 }
 const btn=(p,name)=>p.getByRole('button',{name,exact:true}),title='教师确认版闪卡';
 try{
  const teacher=await device('T001','教师端',1280,'AI学习工作台');
  await teacher.getByRole('heading',{name:'教学工作台',exact:true}).waitFor({timeout:65000});
  await teacher.getByRole('checkbox',{name:new RegExp(material)}).first().check();
  const tools=btn(teacher,'教学工具');if(await tools.isVisible())await tools.click();
  await teacher.locator('.teach-studio-tools').getByRole('button',{name:/记忆闪卡/}).click();
  const generator=teacher.getByRole('dialog',{name:'生成学习资源'});await generator.getByRole('textbox').fill('生成课堂四张闪卡');
  await generator.getByLabel('闪卡数量',{exact:true}).fill('4');await btn(generator,'生成并放入会话').click();
  const turn=teacher.locator('article').filter({hasText:'生成课堂四张闪卡'});await btn(turn,'编辑、发布闪卡').click({timeout:65000});
  const dialog=teacher.getByRole('dialog',{name:'编辑与发布闪卡'});await dialog.getByLabel('闪卡标题').fill(title);
  await dialog.getByLabel('第 1 张问题').fill('老师审核的学习问题');await dialog.getByLabel('第 1 张答案').fill('教师审核的正式答案');
  await btn(dialog,'保存闪卡').click();
  const target=dialog.getByRole('checkbox',{name:/人工智能一班/});await target.check();
  assert.equal(await dialog.getByRole('checkbox',{name:/人工智能二班/}).count(),0);
  await btn(dialog,'发布给学生').click();await dialog.getByText(/当前分享版本 V1/).waitFor();
  await btn(dialog,'关闭闪卡发布').click();
  await teacher.close();
  async function share(sub,width){
   const p=await device(sub,'学生端',width,'学习产物');await btn(p,'教师分享').click({timeout:65000});return p;
  }
  const first=await share('S001',1280),second=await share('S002',390),other=await share('S003',390);
  await first.getByRole('columnheader',{name:'类型',exact:true}).waitFor();await first.getByRole('columnheader',{name:'发布时间',exact:true}).waitFor();
  const search=first.getByLabel('搜索教师分享');
  await search.fill('不存在的闪卡');await first.getByText('本页暂无可查看的教师分享闪卡。',{exact:true}).waitFor();
  await search.fill(title);await first.getByText('共 1 条 · 1/1 页',{exact:true}).waitFor();
  await search.fill('');
  await first.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'),{waitUntil:'domcontentloaded'});
  await first.getByRole('region',{name:'校园教师分享'}).getByText(title,{exact:true}).waitFor();
  await first.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习产物'),{waitUntil:'domcontentloaded'});await btn(first,'教师分享').click();
  for(const p of [first,second]){
   const row=p.getByRole('region',{name:'校园教师分享'}).getByRole('row').filter({hasText:title});
   await btn(row,'查看与复习').click();
   const view=p.getByRole('dialog',{name:'教师分享闪卡'});await view.getByText('老师审核的学习问题').waitFor();
   await view.getByRole('button',{name:/翻开答案/}).first().click();await view.getByText('教师审核的正式答案',{exact:true}).waitFor();
   assert.equal(await btn(view,'下载 PDF').count(),0,'sharing grants review, not export');
  }
  await other.getByText('本页暂无可查看的教师分享闪卡。',{exact:true}).waitFor();
  assert.equal(await other.getByText(title).count(),0);
  const teacher2=await device('T001','教师端',390,'学习产物');
  const archive=teacher2.getByRole('region',{name:'教师会话已保存成果'});
  await btn(archive.locator('p').filter({hasText:title}),'查看').click({timeout:65000});
  const teacherPdf=btn(archive,'下载 PDF');
  const [teacherFile]=await Promise.all([teacher2.waitForEvent('download'),teacherPdf.click()]);
  assert.equal(teacherFile.suggestedFilename(),title+'.pdf');
  assert.ok((await readFile(await teacherFile.path())).subarray(0,8).equals(Buffer.from('%PDF-1.4')));
  await btn(archive,'编辑、发布闪卡').click();
  const editor=teacher2.getByRole('dialog',{name:'编辑与发布闪卡'});await editor.getByText(/当前分享版本 V1/).waitFor();
  teacher2.once('dialog',d=>d.accept());await btn(editor,'取消发布').click();
  for(const p of [first,second]){await p.getByRole('dialog',{name:'教师分享闪卡'}).waitFor({state:'hidden'});await p.getByText('本页暂无可查看的教师分享闪卡。',{exact:true}).waitFor()}
  await btn(editor,'关闭闪卡发布').click();
  // Student's own generated task is different from a shared review. The
  // originating device has a recorded immutable file ID for this exact draft.
  await first.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'),{waitUntil:'domcontentloaded'});
  const source=first.locator('label').filter({hasText:material}).getByRole('checkbox').first();
  if(await btn(first,'学习来源').isVisible())await btn(first,'学习来源').click();
  await source.check();if(await btn(first,'Studio 创作').isVisible())await btn(first,'Studio 创作').click();
  await btn(first,'记忆闪卡').click();const create=first.getByRole('dialog',{name:'生成学习资源'});
  await create.getByLabel('闪卡数量',{exact:true}).fill('2');await btn(create,'生成').click();
  const ownRow=first.locator('.studio-task-row').filter({hasText:'记忆闪卡'}).first();
  await btn(ownRow,'查看').click({timeout:65000});
  const own=first.getByRole('dialog',{name:'学习产物详情'}),ownPdf=btn(own,'下载 PDF');
  const [studentFile]=await Promise.all([first.waitForEvent('download'),ownPdf.click()]);
  assert.ok((await readFile(await studentFile.path())).subarray(0,8).equals(Buffer.from('%PDF-1.4')));
  const [{data:stored,output:storedOutput}]=(await f.pool.query("SELECT data,output FROM teaching.studio_batches WHERE owner_id='S001'")).rows;
  const plan=stored.plan;
  assert.deepEqual(plan.sourceRefs,[{material,edition:f.edition,revision:1,fileId:f.fileId}]);
  assert.equal(plan.count,2);assert.equal(stored.steps.length,2);
  const {sourceRefs:_,...unboundPlan}=plan,unbound={...unboundPlan,id:randomUUID()};
  const submit=plan=>f.send({action:'course-ai-studio-batch',op:'submit',ownerId:'S001',courseId:f.courseId,id:plan.id,plan,digest:hash(studioPlanInput(plan))});
  const rejectedUnbound=await submit(unbound);assert.equal(rejectedUnbound.status,409);assert.match(rejectedUnbound.data.error,/绑定原件版本/);
  const replay=await submit(plan);assert.equal(replay.status,200);assert.equal(replay.data.state,'completed');
  assert.equal(f.calls.length,3);assert.equal(Number(await f.redis(['GET',f.wallet])),996000);
  const restore=(user='S001')=>f.send({action:'course-ai-studio-batch',op:'restore',ownerId:user,courseId:f.courseId,id:plan.id},user);
  assert.equal((await restore('S002')).status,404);
  // A separate browser retrieves the authoritative pins instead of inferring
  // them from today's source catalogue. It can download the same full task.
  const ownSecond=await device('S001','学生端',390,'学习产物');
  await btn(ownSecond,'找回云端任务').click({timeout:65000});
  const cloud=ownSecond.getByRole('region',{name:'云端生成记录'});
  await btn(cloud.locator('.studio-library-row').filter({hasText:'记忆闪卡'}),'找回').click();
  await cloud.waitFor({state:'hidden'});
  await btn(ownSecond,'开始复习').click();
  const restoredPdf=btn(ownSecond.getByRole('dialog',{name:'学习产物详情'}),'下载 PDF');
  const [restoredFile]=await Promise.all([ownSecond.waitForEvent('download'),restoredPdf.click()]);
  assert.ok((await readFile(await restoredFile.path())).subarray(0,8).equals(Buffer.from('%PDF-1.4')));
  assert.equal(restoredFile.suggestedFilename(),studentFile.suggestedFilename());
  assert.equal(f.calls.length,3);assert.equal(Number(await f.redis(['GET',f.wallet])),996000);
  // A pre-upgrade exact ID can still be looked up/replayed; the new guard
  // rejects only admission of an entirely new unpinned task.
  const legacyDigest=hash(studioPlanInput(unbound)),legacyKey=hash(JSON.stringify([stored.owner.iss,stored.owner.sub,stored.owner.role,unbound.id]));
  await insertBatch(f.pool,legacyKey,{...stored,plan:unbound,digest:legacyDigest,context:{...stored.context,batchId:unbound.id}},'completed',1,storedOutput);
  const legacyReplay=await submit(unbound);assert.equal(legacyReplay.status,200);assert.equal(legacyReplay.data.state,'completed');
  assert.equal(f.calls.length,3);assert.equal(Number(await f.redis(['GET',f.wallet])),996000);
  // Withdraw the exact original after both dialogs have been opened. No
  // additional model dispatch, source download or exported old PDF follows.
  await f.revise(1,true);
  assert.equal((await restore()).status,404);
  const forged={...plan,id:randomUUID()},rejected=await submit(forged);
  assert.equal(rejected.status,404);
  let unexpected=0;for(const p of [teacher2,first,ownSecond])p.on('download',()=>unexpected++);
  if(await teacherPdf.isVisible())await teacherPdf.click();
  if(await ownPdf.isVisible())await ownPdf.click();
  if(await restoredPdf.isVisible())await restoredPdf.click();
  for(const [p,b] of [[teacher2,teacherPdf],[first,ownPdf],[ownSecond,restoredPdf]])if(await b.isVisible())await p.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='正在准备文件…'));
  assert.equal(unexpected,0);assert.equal(f.calls.length,3);assert.equal(Number(await f.redis(['GET',f.wallet])),996000);assert.deepEqual(errors,[]);
 }catch(e){for(const p of pages)if(!p.isClosed())t.diagnostic((await p.locator('body').innerText()).slice(-3000));throw e}
 finally{closing=true;await browser.close();await site.close();await runtime.close()}
});
