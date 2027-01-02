import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';
import {once} from 'node:events';
import {createProductionServer} from '../server/production.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';

const button=(scope,name)=>scope.getByRole('button',{name,exact:true});

test('original experiment submission and feedback pages recover a lost write on separate devices',{timeout:180000},async t=>{
 const backend=await teachingTestServer(t,{browser:false,experiments:true});
 const {pool,courseId}=backend;
 const redis=await teachingTestWallet(t);
 const production=createProductionServer({env:{...backend.env,MARKET_ENABLED:'true',TEACHING_CONVERSATION_DISPATCH:'false'},redis});
 production.listen(0,'127.0.0.1');await once(production,'listening');
 const api='http://127.0.0.1:'+production.address().port;
 t.after(async()=>{production.close();await production.teachingClosed});
 const session='ops-test',iss=backend.env.SKILL_SESSION_ISSUER;
 const {data:me}=await backend.request('T001','/me');
 const path='/courses/'+courseId+'/experiments';
 const job=await backend.request('T001',path+'/assignments',{key:randomUUID(),body:{
  assignmentId:randomUUID(),templateId:'E01',templateVersion:1,rosterVersion:me.courses.find(c=>c.id===courseId).rosterVersion,
  dueAt:new Date(Date.now()+86400000*3).toISOString(),studentIds:['S001']
 }});
 assert.equal(job.status,200);
 const site=await createServer({cacheDir:'node_modules/.vite-school-ops',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],devices=[],cases=[],traffic=[];
 let drop=true,dropCase=true,failCount=false;
 async function workspace(sub,action){
  const role=sub==='T001'?'教师端':sub==='A001'?'管理端':'学生端';
  const page=await browser.newPage({serviceWorkers:'block'});
  devices.push(page);
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:session,expiresAt:Math.floor(Date.now()/1000)+300}});
   const headers=r.headers();
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/market'||path==='/api/operations'){
    assert.equal(headers['x-school-session'],session);
    const payload=r.method()==='POST'?r.postDataJSON():undefined;
    if(payload)assert.equal(payload.actorId,sub);
    if(failCount&&payload?.action==='ops-ticket-count')return route.fulfill({status:503,json:{error:'工单计数暂不可用'}});
    const reply=await fetch(api+path,{method:r.method(),headers:{origin:backend.env.PLATFORM_ORIGIN,
     'content-type':'application/json','x-ops-owner':headers['x-ops-owner']||sub,
     authorization:backend.authorization(sub,role==='管理端'?{permissions:['products:operate','ops:read']}:{})},
     body:r.postDataBuffer()??undefined});
    const json=await reply.json();traffic.push([payload?.action??'metrics',reply.status]);
    if(!reply.ok)errors.push([path,reply.status,json.error]);
    if(payload?.action==='ops-open'){cases.push(payload.requestId);if(dropCase){dropCase=false;return route.abort()}}
    return route.fulfill({status:reply.status,json});
   }
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(k)));
   const response=await fetch(backend.origin+path+url.search,{method:r.method(),body:r.postDataBuffer()??undefined,
    headers:{...forwarded,origin:backend.env.PLATFORM_ORIGIN,authorization:backend.authorization(sub,role==='管理端'?{permissions:['products:operate','ops:read']}:{})}});
   const body=await response.json();
   if(!response.ok)errors.push([path,response.status,body.error]);
   if(drop&&path.endsWith('/submissions')&&response.ok){drop=false;return route.abort()}
   return route.fulfill({status:response.status,json:body});
  });
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(action),{timeout:60000});
  await page.getByRole('navigation',{name:role+'导航'}).waitFor({timeout:45000});
  return page;
 }
 try{
  const student=await workspace('S001','实验项目');
  await button(student,'开始实验').first().click();
  await button(student,'提交审核').first().click();
  const dialog=student.getByRole('dialog',{name:'提交实验成果'});
  await dialog.getByLabel('操作记录与成果说明').fill('已验证五种学习模式');
  await button(dialog,'提交审核').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(drop,false);
  const teacher=await workspace('T001','实验成果');
  await button(teacher,'教师初验').first().click();
  await teacher.getByLabel('验收意见').fill('验收已复核');
  await button(teacher,'初验通过并提交终验').click();
  await teacher.getByText('初验通过，已提交平台终验',{exact:true}).first().waitFor();
  const {data:results}=await backend.request('S001',path);
  assert.equal(results.items[0].submissionVersion,1);
  assert.equal(results.items[0].status,'待平台终验');
  const reporter=await workspace('S001','我的反馈与申诉');
  await reporter.getByLabel('标题',{exact:true}).fill('跨班课程问题');
  await reporter.getByLabel('说明',{exact:true}).fill('请核对实验反馈');
  await button(reporter,'提交反馈').click();
  await reporter.getByText('反馈 · 跨班课程问题',{exact:true}).waitFor();
  assert.equal(cases.length,2);assert.equal(cases[0],cases[1]);
  const reviewer=await workspace('A001','申诉管理');
  await button(reviewer,'查看详情').click();
  await reviewer.getByLabel('处理说明').fill('已经核实');
  await reviewer.locator('.modal-actions .primary').click();
  await reviewer.getByText('处理结果已保存',{exact:true}).first().waitFor();
  await reporter.reload();
  await button(reporter,'查看详情').click();
  await reporter.getByText('处理答复：已经核实',{exact:true}).first().waitFor();
  const applicant=await workspace('S001','服务支持');
  await applicant.getByLabel('问题标题').fill('投影暂时没有画面');
  await applicant.getByLabel('问题描述').fill('请帮忙检查设备');
  await button(applicant,'提交申请').click();
  await applicant.getByRole('cell',{name:'投影暂时没有画面'}).waitFor();
  const desk=await workspace('A001','人工受理台');
  await desk.setViewportSize({width:390,height:844});
  const ticket=desk.getByRole('row').filter({hasText:'投影暂时没有画面'});
  await button(ticket,'查看详情').click();
  const panel=desk.getByRole('dialog',{name:'服务申请详情'});
  await panel.getByLabel('优先级').selectOption('紧急');
  await panel.getByLabel('处理说明').fill('师傅已到，请稍候');
  await button(panel,'受理').click();
  await panel.waitFor({state:'hidden'});
  await ticket.getByText('紧急',{exact:true}).waitFor();
  await applicant.reload();
  await button(applicant,'查看详情').click();
  await applicant.getByText('师傅已到，请稍候',{exact:true}).waitFor();
  await button(ticket,'查看详情').click();
  await panel.getByLabel('处理说明').fill('已接好投影');
  await button(panel,'标记已解决').click();
  await panel.waitFor({state:'hidden'});
  await applicant.reload();await button(applicant,'查看详情').click();
  await applicant.getByLabel('处理说明').fill('已能使用');
  await button(applicant,'确认解决').click();
  await applicant.getByText('状态：已关闭',{exact:true}).waitFor();
  await button(desk,'刷新工单').click();
  await ticket.getByText('已关闭',{exact:true}).waitFor();
  const {rows:[{n}]}=await pool.query("SELECT count(*)::int AS n FROM teaching.market_cases WHERE iss=$1 AND form->>'subject'=$2",[iss,'投影暂时没有画面']);
  assert.equal(n,1);
  // A harmless refused gateway request supplies a real process alert, without dispatching a model.
  const refused=await fetch(api+'/api/skill-gateway',{method:'GET'});assert.ok(refused.status>=400);
  const dashboard=await workspace('A001','运维概览');
  await dashboard.getByRole('heading',{name:'学校服务队列',exact:true}).waitFor();
  await dashboard.getByText('等待超过 5 分钟的调用',{exact:true}).or(dashboard.getByText('尚无后台采样，不能判断队列状态。',{exact:true})).waitFor();
  await dashboard.getByText('仅当前 Web 进程，不含其他实例。自', {exact:false}).waitFor();
  const pending=dashboard.locator('.ometrics section').filter({has:button(dashboard,'待处理工单')});
  const expectCount=n=>pending.locator('strong').filter({hasText:new RegExp('^'+n+'$')}).waitFor();
  await expectCount(0);
  await applicant.reload();
  await applicant.getByLabel('问题标题').fill('另一台设备新增工单');
  await applicant.getByLabel('问题描述').fill('等待运维概览的明确刷新');
  await button(applicant,'提交申请').click();await applicant.getByRole('cell',{name:'另一台设备新增工单'}).waitFor();
  const refresh=button(dashboard,'刷新');
  await Promise.all([dashboard.waitForResponse(res=>res.request().postData()?.includes('ops-health')===true),refresh.click()]);await expectCount(1);
  await button(dashboard,'查看详情').first().click();
  await button(dashboard,'转为工单').click();
  const newTicket=dashboard.getByRole('dialog',{name:'新建工单'});
  await newTicket.getByLabel('问题描述').fill('真实进程告警生成的支持工单');
  await button(newTicket,'提交工单').click();await newTicket.waitFor({state:'hidden'});
  await expectCount(2);
  failCount=true;await refresh.click();await pending.getByText('工单计数暂不可用').waitFor();
  assert.equal(await pending.locator('strong').innerText(),'—');
  failCount=false;await refresh.click();await expectCount(2);
  const logs=await workspace('A001','日志与审计');
  await logs.getByRole('heading',{name:'学校工单审计'}).waitFor();
  await logs.getByRole('cell',{name:'关闭',exact:true}).first().waitFor();
  const officialNotices=await workspace('A001','版本公告');
  await officialNotices.getByText('发布本校文字公告。受众按当前学校身份核对，停用后不再推送。').waitFor();
  assert.equal(await officialNotices.getByRole('button',{name:'＋ 新增公告'}).isEnabled(),true);
  // The original header switch on device A persists server-side; B reloads it,
  // while another active school identity on the same school stays independent.
  const lang=applicant.locator('.workspace-header-tools .language-switch');
  await lang.getByRole('button',{name:'English',exact:true}).click();
  await applicant.waitForFunction(()=>document.documentElement.lang==='en');
  await reporter.reload();
  await reporter.waitForFunction(()=>document.documentElement.lang==='en');
  assert.equal((await backend.request('S001','/me/preferences')).data.language,'en');
  assert.equal((await backend.request('T001','/me/preferences')).data.language,null);
  assert.equal(await teacher.locator('.workspace-header-tools button[lang="zh-CN"]').getAttribute('aria-pressed'),'true');
  assert.equal(await applicant.evaluate(()=>localStorage.getItem('digital-avatar-ui-language')),null);
  await dashboard.locator('.workspace-header-tools .language-switch').getByRole('button',{name:'English',exact:true}).click();
  await dashboard.getByRole('heading',{name:'School service queue',exact:true}).waitFor();
  await dashboard.getByRole('button',{name:'Refresh queue',exact:true}).waitFor();
  assert.deepEqual(errors,[]);
 }catch(e){
  for(const page of devices)t.diagnostic((await page.locator('body').innerText()).slice(-390));
  t.diagnostic(JSON.stringify({errors,traffic}));
  throw e;
 }finally{
  try{await Promise.all(devices.map(p=>p.unrouteAll({behavior:'wait'})))}finally{await browser.close()}
 }
});
