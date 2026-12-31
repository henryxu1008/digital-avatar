import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {fixture,env as memoryEnv,token} from './memory-fixture.mjs';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

test('upstream conversation survives lost acknowledgement, interrupted stream, cross-device preferences, older pages and FAQ, Studio, memory and voice recovery',{timeout:240000},async t=>{
 const backend=await teachingTestServer(t,{browser:false});
 backend.env.P3_TEST_MODEL='true';
 await backend.restart();
 const site=await createServer({cacheDir:'node_modules/.vite-school-conversations',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const memory=fixture();
 t.after(()=>memory.close());
 await memory.configure();
 const voice=createAvatarVoiceService({env:{...memoryEnv,PLATFORM_ORIGIN:origin,VOICE_DB:':memory:',
  VOICE_PROVIDER:'gateway',VOICE_GATEWAY_URL:'https://voice.example.edu',VOICE_GATEWAY_KEY:'fixture-only',
  VOICE_PRESETS_JSON:'[]',VOICE_CLONE_POINTS:'2',VOICE_PREVIEW_POINTS:'0.1'},
  fetcher:()=>assert.fail('No live voice calls')});
 t.after(()=>voice.close());
 const errors=[],writes=[],devices=[],studio=[],voiceActions=[],previews=[];
 let drop=true,dropCursor=true;
 const releaseMessage=Promise.withResolvers();
 const recovered=new Set();
 async function classroom(sub,action='学习首页'){
  const role=sub==='T001'?'教师端':'学生端';
  const page=await browser.newPage({serviceWorkers:'block'});
  devices.push(page);
  page.setDefaultNavigationTimeout(60000);
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.accept());
  // Simulate campus sign-in and an empty Studio listing. Conversation and
  // FAQ requests hit the teaching HTTP server. Memory and voice use their
  // existing isolated service fixtures without paid external providers.
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'assignment-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   const headers=r.headers();
   if(headers['x-school-session']!=='assignment-test'||headers.authorization)errors.push('session '+path);
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/avatar-voice'){
    const body=r.method()==='POST'?r.postDataJSON():undefined;
    if(body?.action==='preview'){
     previews.push(body.requestId);
     if(previews.length===1)return route.abort();
     return route.fulfill({status:409,json:{error:'该预览已结算，请重新生成。'}});
    }
    const data=await voice.handle({method:r.method(),headers:{origin,authorization:'Bearer '+token(role,sub)}},body);
    voiceActions.push([sub,body?.action??'catalog']);
    return route.fulfill({json:data});
   }
   if(path==='/api/skill-gateway'&&r.method()==='POST'){
    const body=r.postDataJSON();
    if(body.action==='memory'){
     const actor={role,sub,permissions:['memory:use']};
     const result=await memory.request(actor,body.op,body);
     return route.fulfill({status:result.status,json:result.body});
    }
    if(body.action==='course-ai-studio-batch'){
     studio.push(body);
     return route.fulfill({json:{rows:[]}});
    }
   }
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(k)));
   if(drop&&r.method()==='POST'&&path.endsWith('/messages'))await releaseMessage.promise;
   const response=await fetch(backend.origin+path+url.search,{method:r.method(),body:r.postData()??undefined,redirect:'error',
    headers:{...forwarded,origin:backend.env.PLATFORM_ORIGIN,authorization:backend.authorization(sub)}});
   const body=await response.json();
   if(!response.ok)errors.push([path,response.status,body.error]);
   if(path.includes('/receipts/')&&response.ok)recovered.add(body.requestId);
   if(r.method()==='POST'){
    writes.push({sub,path,body:r.postDataJSON(),key:headers['idempotency-key'],receipt:body});
    if(drop&&path.endsWith('/messages')&&response.ok){drop=false;return route.abort()}
   }
   if(dropCursor&&path.includes('/conversation-tasks/')&&response.ok){dropCursor=false;return route.abort()}
   return route.fulfill({status:response.status,json:body});
  });
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(action));
  await page.getByRole('navigation',{name:role+'导航'}).waitFor({timeout:45000});
  return page;
 }
 const reload=page=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
 try{
  const first=await classroom('S001'),q='跨端续读校验';
  await first.getByLabel('会话消息',{exact:true}).fill(q);
  const sending=first.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/messages'));
  const draft='下条未发送的问题';
  try{
   await first.getByLabel('会话消息',{exact:true}).press('Enter');
   await sending;
   await first.getByLabel('会话消息',{exact:true}).fill(draft);
  }finally{releaseMessage.resolve()}
  await first.getByText('第一段第二段已完成',{exact:true}).first().waitFor({timeout:25000});
  assert.equal(await first.getByLabel('会话消息',{exact:true}).inputValue(),draft);
  assert.equal(drop,false);
  assert.equal(dropCursor,false);
  assert.ok(recovered.has(writes.find(w=>w.path.endsWith('/messages')).key));
  assert.equal(writes.filter(w=>w.path.endsWith('/messages')).length,1);
  const second=await classroom('S001');
  const row=p=>p.locator('.chat-session-row').filter({hasText:q}).first();
  await row(second).locator('.chat-session-open').click();
  await second.getByText('第一段第二段已完成',{exact:true}).first().waitFor();
  await row(second).locator('.chat-row-favorite').click();
  await row(second).getByRole('button',{name:'取消收藏'}).waitFor();
  await reload(first);
  await row(first).getByRole('button',{name:'取消收藏'}).waitFor();
  const path='/conversations/'+writes.find(w=>w.path.endsWith('/messages')).receipt.conversationId+'/messages';
  for(let i=0;i<51;i++){
   const sent=await backend.request('S001',path,{body:{text:'历史'+i,expectedRevision:3+i},key:crypto.randomUUID()});
   assert.equal(sent.status,200);
  }
  await reload(first);
  const log=first.locator('.chat-new-history');
  await log.getByText('历史50',{exact:true}).first().waitFor();
  await log.getByRole('button',{name:'上一页'}).click();
  await log.getByText('第一段第二段已完成',{exact:true}).first().waitFor();
  const other=await classroom('S002');
  await other.getByLabel('会话消息',{exact:true}).waitFor();
  assert.equal(await row(other).count(),0);
  // School group projection explains the unavailable paid market and private attachments.
  await first.getByRole('button',{name:'小组讨论',exact:true}).click();
  await first.getByRole('dialog',{name:'小组讨论'}).getByRole('button',{name:'创建小组',exact:true}).click();
  const setup=first.getByRole('dialog',{name:'创建小组讨论'});
  assert.equal(await setup.getByRole('tab',{name:/智能服务/}).isDisabled(),true);
  await setup.getByRole('button',{name:'取消',exact:true}).click();
  const group=await backend.request('S001','/conversations',{body:{title:'政策讨论组',courseId:backend.courseId,participants:['S002']},key:crypto.randomUUID()});
  assert.equal(group.status,200);
  await reload(first);
  await first.locator('.chat-session-row').filter({hasText:'政策讨论组'}).locator('.chat-session-open').click();
  await first.locator('.room-compose-status').getByText(/不支持调用付费市场商品/).waitFor();
  assert.equal(await first.getByRole('button',{name:'上传文件',exact:true}).isDisabled(),true);
  const groupInput=first.getByLabel('群聊消息，输入 @ 可提及成员和智能体');
  await groupInput.fill('组内普通讨论');
  await groupInput.press('Enter');
  await first.getByRole('log',{name:'群聊记录'}).getByText('组内普通讨论',{exact:true}).waitFor();
  const groupWrite=writes.find(w=>w.path.includes(group.data.conversationId)&&w.path.endsWith('/messages'));
  assert.ok(groupWrite&&!groupWrite.body.generate&&!groupWrite.body.attachments&&!groupWrite.receipt.taskId);

  // An FAQ hit is recorded in the existing course Q&A without a model call.
  const learn=await classroom('S001','AI学习工作台');
  await learn.getByLabel('学习问题',{exact:true}).fill('什么是泛化能力？');
  await learn.getByLabel('学习问题',{exact:true}).press('Enter');
  await learn.getByText(/模型对新数据保持预测能力的表现/).first().waitFor();
  const learn2=await classroom('S001','AI学习工作台');
  await learn2.getByText(/模型对新数据保持预测能力的表现/).first().waitFor();
  assert.equal(writes.filter(w=>w.path.endsWith('/questions')).length,1);
  assert.equal(writes.find(w=>w.path.endsWith('/questions')).body.publishedOnly,true);
  const btn=(p,name)=>p.getByRole('button',{name,exact:true});
  if(!await btn(learn,'找回云端任务').isVisible())await btn(learn,'Studio 创作').click();
  await btn(learn,'找回云端任务').click();
  await learn.getByText('本课程暂无云端生成记录。',{exact:true}).waitFor();
  assert.deepEqual(studio.map(b=>[b.ownerId,b.courseId,b.op]),[['S001',backend.courseId,'list']]);
  const switchPage=(p,name)=>p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent(name));
  await switchPage(learn,'记忆管理');
  const enabled=page=>page.getByRole('switch',{name:'使用记忆',exact:true});
  await btn(learn,'记忆设置').click();
  await enabled(learn).click();
  await learn.locator('button[aria-label="使用记忆"][aria-checked=true]').waitFor();
  await switchPage(learn2,'记忆管理');
  await btn(learn2,'记忆设置').click();
  assert.equal(await enabled(learn2).getAttribute('aria-checked'),'true');
  await enabled(learn2).click();
  await learn2.locator('button[aria-label="使用记忆"][aria-checked=false]').waitFor();
  // The original tab still carries read=true. Changing another checkbox
  // there must not grant access after the other device withdrew consent.
  await learn.getByRole('switch',{name:'自动提取',exact:true}).click();
  await learn.getByText(/记忆设置已变更/).first().waitFor();
  await btn(learn,'重新连接').click();
  await learn.locator('button[aria-label="使用记忆"][aria-checked=false]').waitFor();
  await switchPage(learn,'我的声音库');
  await learn.getByText('还没有私人音色',{exact:true}).waitFor();
  assert.ok(voiceActions.some(([owner,action])=>owner==='S001'&&action==='library'));
  await learn.evaluate(async()=>{
   const {previewVoice}=await import('/src/avatar-voice-client.ts');
   const play=()=>previewVoice(123,{kind:'preset',id:'fixture'},'声音播放');
   await play().catch(()=>{});
   await play().catch(error=>{if(error.status!==409)throw error});
   await new Promise(resolve=>setTimeout(resolve,10));
   await play().catch(error=>{if(error.status!==409)throw error});
  });
  assert.equal(previews.length,3);
  assert.equal(previews[0],previews[1]);
  assert.notEqual(previews[1],previews[2]);
  await first.evaluate(async()=>{
   const {operationKey,reserveAction,confirmAction}=await import('/src/school-paid-action.ts');
   const me={school:'example',role:'学生端',userId:'S001'};
   for(const kind of ['course-ai-chat','voice','studio']){
    const data={payload:'never persisted'},key=operationKey(me,kind,data);
    if(key.includes(data.payload)||key===operationKey({...me,userId:'S002'},kind,data))throw Error('scope');
    const [a,b]=await Promise.all([reserveAction(key,'A'),reserveAction(key,'B')]);
    if(a!==b||await reserveAction(key,'reloaded')!==a)throw Error('lost receipt');
    await confirmAction(key,'older-action');
    if(await reserveAction(key,'retry')!==a)throw Error('stale ack');
    await confirmAction(key,a);
    await new Promise(resolve=>setTimeout(resolve,10));
    if(await reserveAction(key,'next')!=='next')throw Error('new action');
   }
  });
  assert.equal((await backend.pool.query('SELECT count(*)::int AS n FROM teaching.conversation_tasks')).rows[0].n,1);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const p of devices)t.diagnostic((await p.locator('body').innerText()).slice(-800));
  t.diagnostic(JSON.stringify({errors,writes:writes.map(w=>[w.path,w.receipt.revision])}));
  throw error;
 }finally{
  // Finish pending workspace refreshes before the fixture stops its HTTP server.
  try{await Promise.all(devices.map(page=>page.unrouteAll({behavior:'wait'})))}
  finally{await browser.close()}
 }
});
